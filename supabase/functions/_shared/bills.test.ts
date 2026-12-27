import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { fakeDb } from './fake-db.ts'

const env: Record<string, string> = {}
;(globalThis as any).Deno = { env: { get: (k: string) => env[k] } }
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-25T05:00:00Z') })
const { respond } = await import('./assistant.ts')
const { runAlerts } = await import('./alerts.ts')
const { billStatus } = await import('./bills.ts')

const categories = [
  ['1', null, 'Makanan & Minuman'], ['2', null, 'Tempat Tinggal & Rumah'], ['3', '2', 'Sewa & Kos'], ['4', null, 'Hiburan & Rekreasi'], ['5', null, 'Belanja & Kebutuhan'],
].map(([id, parent_id, name]) => ({ id, parent_id, name, account_id: null, slug: `s${id}`, is_active: true }))
const account = { account: { id: 'a', timezone: 'Asia/Jakarta', auth_user_id: 'u' }, phone: { id: 'p' }, activeCurrency: 'IDR' } as any
let db: ReturnType<typeof fakeDb>
let log = 0
let n = 0
let calls = 0
let out: string[] = []
let broken = false

function ai(actions: unknown[] | null) {
  env.AI_PRIMARY_BASE_URL = 'https://ai.test'; env.AI_PRIMARY_API_KEY = 'x'; env.AI_PRIMARY_MODEL = 'm'
  globalThis.fetch = (async () => {
    calls++
    return actions ? new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ actions }) } }] })) : new Response('penuh', { status: 429 })
  }) as any
}
const spend = (date: string, amount: number, name: string, category_id = '1') => db.tables.transactions.push({
  id: `t${++n}`, account_id: 'a', amount, currency_code: 'IDR', merchant: null, item_description: name, payment_method: null, category_id, subcategory_id: null, occurred_on: date, created_at: `${date}T01:00:00Z`, deleted_at: null,
})
const bill = (name: string, amount: number, due_day: number, extra = {}) => db.tables.recurring_bills.push({
  id: `r${++n}`, account_id: 'a', name, name_key: name.toLowerCase(), amount, currency_code: 'IDR', category_id: '2', subcategory_id: '3', due_day, created_at: '2026-10-01T00:00:00Z', ...extra,
})
const budget = (amount: number, category_id: string | null = null) => db.tables.budgets.push({
  id: `b${++n}`, account_id: 'a', currency_code: 'IDR', category_id, subcategory_id: null, period_type: 'monthly', period_start: '2026-12-01', period_end: '2026-12-31', amount,
})
const say = (message: string, web = true) => respond(db.client, { account, message, messageLogId: `log${++log}`, web })
/** Waktu Jakarta. */
const at = (local: string) => mock.timers.setTime(Date.parse(`${local}:05:00+07:00`))
const tick = async (local: string) => { at(local); const before = out.length; const result = await runAlerts(db.client, async (_phone, message) => { if (broken) throw new Error('fonnte mati'); out.push(message) }); return { ...result, messages: out.slice(before) } }

beforeEach(() => {
  mock.timers.setTime(Date.parse('2026-12-25T05:00:00Z'))
  calls = 0; out = []; broken = false
  db = fakeDb({
    categories: categories as any, keyword_rules: [], merchant_rules: [], transactions: [], budgets: [], recurring_bills: [], notification_delivery_log: [],
    accounts: [{ id: 'a', username: 'x', timezone: 'Asia/Jakarta', status: 'active' }],
    account_phones: [{ id: 'p', account_id: 'a', phone_e164: '+620', is_primary: true, is_verified: true }],
    notification_preferences: [{ account_id: 'a', enabled: true, budget_alerts: true, daily_summary: false, daily_summary_hour: 20, weekly_summary: false }],
  })
  ai(null)
})

test('daftar tagihan: dikonfirmasi dulu, lalu tersimpan sekali', async () => {
  ai([{ do: 'bill_set', name: 'kos', amount: 1500000, day: 1, category: 'Tempat Tinggal & Rumah', sub: 'Sewa & Kos' }])
  const { reply } = await say('tolong tiap awal bulan ingetin bayar kos 1,5jt')
  assert.match(reply, /belum disimpan[^]*Kos\* · \*Rp1\.500\.000\*[^]*tiap tanggal 1 · Sewa & Kos/)
  assert.equal(db.tables.recurring_bills.length, 0)
  await say('ya'); await say('ya')
  assert.deepEqual(db.tables.recurring_bills.map((b: any) => [b.name, b.name_key, b.amount, b.due_day, b.subcategory_id]), [['Kos', 'kos', 1500000, 1, '3']])
  assert.equal(db.tables.transactions.length, 0)
})

test('ubah tagihan memperlihatkan sebelum dan sesudah, tidak menggandakan', async () => {
  bill('Kos', 1500000, 1)
  ai([{ do: 'bill_set', name: 'kos', amount: 1600000 }])
  assert.match((await say('tagihan kos jadi 1,6jt')).reply, /Rp1\.500\.000 → \*Rp1\.600\.000\*[^]*tiap tanggal 1/)
  ai([{ do: 'bill_set', name: 'kos', day: 5 }])
  assert.match((await say('eh tanggalnya 5')).reply, /Rp1\.600\.000[^]*tanggal 1 → \*tiap tanggal 5\*/)
  await say('ya')
  assert.deepEqual(db.tables.recurring_bills.map((b: any) => [b.amount, b.due_day]), [[1600000, 5]])
})

test('tagihan bernama mirip tidak saling menimpa', async () => {
  bill('Kos Adik', 900000, 3)
  await say('ingatkan kos 1500000 tiap tanggal 1')
  assert.equal(calls > 0, true) // kategori ditebak AI, kalimatnya tidak
  bill('Kos', 1500000, 1)
  const bills = db.tables.recurring_bills.map((b: any) => ({ id: b.id, name: b.name, amount: b.amount, currency: 'IDR', category: null, sub: null, day: b.due_day, since: '2026-10-01' })) as any
  spend('2026-12-24', 900000, 'Kos Adik', '2')
  const state = (name: string) => billStatus(bills.find((b: any) => b.name === name), bills, db.tables.transactions, '2026-12-25').paid
  assert.equal(state('Kos'), null)
  assert.equal(state('Kos Adik'), '2026-12-24')
})

test('hanya yang lengkap yang diterima', async () => {
  ai([{ do: 'bill_set', name: 'netflix', amount: 54000 }])
  assert.match((await say('ingetin netflix 54rb tiap bulan')).reply, /tiap tanggal berapa/)
  ai([{ do: 'bill_set', name: 'netflix', day: 5 }])
  assert.match((await say('ingetin netflix tiap tgl 5')).reply, /Berapa nominal/)
  assert.deepEqual(db.money(), [])
})

test('jatuh tempo: akhir bulan pendek, kosmetik bukan kos, cicilan kecil bukan pelunasan', () => {
  const b = { id: 'x', name: 'Kos', amount: 1000000, currency: 'IDR', category: null, sub: null, day: 31, since: '2026-01-01' } as any
  const row = (occurred_on: string, amount: number, item_description: string) => ({ occurred_on, amount, item_description, merchant: null, currency_code: 'IDR' })
  assert.equal(billStatus(b, [b], [], '2027-02-20').due, '2027-02-28')
  assert.equal(billStatus(b, [b], [], '2027-02-10').due, '2027-01-31')
  assert.equal(billStatus({ ...b, day: 1 }, [b], [], '2026-12-25').due, '2027-01-01')
  assert.equal(billStatus({ ...b, day: 1 }, [], [row('2026-12-20', 1000000, 'Kosmetik'), row('2026-12-21', 100000, 'kos')], '2026-12-25').paid, null)
  assert.equal(billStatus({ ...b, day: 1 }, [], [row('2026-12-28', 950000, 'bayar kos')], '2026-12-31').paid, '2026-12-28')
})

test('SUDAH langsung mencatat satu tagihan, lalu tidak dicatat dua kali', async () => {
  at('2026-12-31T10'); bill('Kos', 1500000, 1); bill('Netflix', 54000, 20)
  spend('2026-12-20', 54000, 'Netflix', '4')
  const { reply } = await say('sudah')
  assert.match(reply, /Tercatat[^]*Kos\* · \*Rp1\.500\.000/)
  assert.doesNotMatch(reply, /Netflix/)
  await say('ya')
  assert.deepEqual(db.tables.transactions.slice(1).map((t: any) => [t.item_description, t.amount, t.category_id, t.occurred_on]), [['Kos', 1500000, '2', '2026-12-31']])
  assert.match((await say('kos sudah dibayar')).reply, /sudah tercatat/)
  assert.match((await say('sudah')).reply, /Tidak ada tagihan/)
  assert.equal(calls, 0)
})

test('SUDAH untuk beberapa tagihan sekaligus tetap diperlihatkan dulu', async () => {
  at('2026-12-31T10'); bill('Kos', 1500000, 1); bill('Wifi', 300000, 1)
  assert.match((await say('sudah')).reply, /belum disimpan[^]*Kos[^]*Wifi/)
  assert.equal(db.tables.transactions.length, 0)
  assert.match((await say('batal')).reply, /Dibatalkan/)
  assert.match((await say('sudah wifi')).reply, /Tercatat[^]*Wifi/)
})

test('"sudah" dengan nominal, pertanyaan, atau hal lain tidak dianggap balasan pengingat', async () => {
  bill('Kos', 1500000, 25)
  ai([{ do: 'record', amount: 1600000, item: 'kos', category: 'Tempat Tinggal & Rumah' }])
  assert.match((await say('sudah bayar kos 1,6jt')).reply, /Rp1\.600\.000/)
  await say('batal')
  ai([{ do: 'bill_view' }])
  assert.match((await say('kos sudah dibayar?')).reply, /Tagihan rutin/)
  ai([{ do: 'bill_paid', name: 'kos', date: '2026-12-24' }])
  assert.match((await say('kosan beres ya kemarin')).reply, /Kos[^]*kemarin/)
  ai([{ do: 'bill_paid', name: 'gym' }])
  assert.match((await say('gym udah gue bayar kemaren')).reply, /Berapa nominal/)
})

test('hapus tagihan tidak menghapus catatan pengeluaran', async () => {
  bill('Netflix', 54000, 5); spend('2026-12-05', 54000, 'Netflix', '4')
  assert.match((await say('hapus tagihan rutin netflix')).reply, /Catatan pengeluarannya tetap ada/)
  assert.equal(db.tables.recurring_bills.length, 1)
  await say('ya')
  assert.equal(db.tables.recurring_bills.length, 0)
  assert.equal(db.tables.transactions.length, 1)
})

test('daftar tagihan menawarkan pola rutin, tidak membuatnya sendiri', async () => {
  for (const m of ['09', '10', '11', '12']) { spend(`2026-${m}-05`, 54000, 'Netflix', '4'); spend(`2026-${m}-07`, 20000, 'Kopi'); spend(`2026-${m}-09`, 20000, 'Kopi') }
  const { reply, quickReplies } = await say('daftar tagihan')
  assert.match(reply, /Belum ada tagihan rutin[^]*ingatkan netflix 54000 tiap tanggal 5/)
  assert.doesNotMatch(reply, /kopi/i)
  assert.equal(db.tables.recurring_bills.length, 0)
  assert.match((await say(quickReplies[0].value)).reply, /belum disimpan[^]*Netflix\* · \*Rp54\.000/)
})

test('"masih aman?" menyisihkan tagihan bulan ini yang belum dibayar', async () => {
  budget(2000000); spend('2026-10-01', 1000, 'x'); bill('Internet', 400000, 28)
  spend('2026-10-28', 400000, 'Internet', '2'); spend('2026-11-28', 400000, 'Internet', '2')
  ai([{ do: 'advise', amount: 1700000, item: 'hp', category: 'Belanja & Kebutuhan' }])
  assert.match((await say('kalau beli hp 1,7jt aman?')).reply, /Lewat Rp100\.000[^]*Sisa Rp1\.600\.000[^]*disisihkan Rp400\.000 untuk Internet/)
  ai([{ do: 'advise', amount: 1500000, item: 'hp', category: 'Belanja & Kebutuhan' }])
  // Internet tidak dihitung dua kali sebagai kebiasaan akhir bulan.
  assert.match((await say('kalau beli hp 1,5jt aman?')).reply, /🟢 \*Aman\*/)
  spend('2026-12-25', 400000, 'Internet', '2')
  const today = (await say('hari ini boleh jajan berapa')).reply
  assert.match(today, /Aman sampai Rp228\.000 hari ini/)
  assert.doesNotMatch(today, /disisihkan/)
})

test('budget kurang untuk tagihan dikatakan apa adanya', async () => {
  budget(300000); bill('Internet', 400000, 28)
  assert.match((await say('hari ini boleh jajan berapa')).reply, /kurang untuk tagihan[^]*Kurang \*Rp100\.000/)
})

test('pengingat sehari sebelumnya mulai jam 9, digabung, dan hanya sekali', async () => {
  bill('Kos', 1500000, 1); bill('Internet', 400000, 1); bill('Netflix', 54000, 1); bill('Gym', 200000, 10)
  spend('2026-12-29', 54000, 'Netflix', '4')
  assert.equal((await tick('2026-12-30T09')).sent, 0)
  assert.equal((await tick('2026-12-31T08')).sent, 0)
  const { messages } = await tick('2026-12-31T09')
  assert.equal(messages.length, 1)
  assert.match(messages[0], /besok\*\n• Kos · \*Rp1\.500\.000\*\n• Internet[^]*SUDAH/)
  assert.doesNotMatch(messages[0], /Netflix|Gym/)
  assert.equal((await tick('2026-12-31T10')).sent, 0)
  assert.equal((await tick('2027-01-01T09')).sent, 0)
})

test('gagal kirim dicoba lagi, paling banyak tiga kali, dan bukan di jam tenang', async () => {
  bill('Kos', 1500000, 1)
  broken = true
  assert.equal((await tick('2026-12-31T19')).errors.length, 1)
  assert.equal((await tick('2026-12-31T20')).errors.length, 1)
  broken = false
  assert.equal((await tick('2026-12-31T21')).sent, 0)
  assert.match((await tick('2027-01-01T09')).messages[0], /hari ini\*\n• Kos/)
  assert.equal((await tick('2027-01-01T10')).sent, 0)
  bill('Gym', 200000, 5)
  broken = true
  for (const h of ['09', '10', '11']) assert.equal((await tick(`2027-01-04T${h}`)).errors.length, 1)
  assert.equal((await tick('2027-01-04T12')).errors.length, 0)
})

test('peringatan budget menunggu pagi', async () => {
  budget(100000); spend('2026-12-25', 90000, 'Pesta')
  for (const t of ['2026-12-25T21', '2026-12-25T23', '2026-12-26T03', '2026-12-26T07']) assert.equal((await tick(t)).sent, 0, t)
  assert.match((await tick('2026-12-26T08')).messages[0], /Budget sudah 80%[^]*Rp90\.000 \/ Rp100\.000/)
  assert.equal((await tick('2026-12-26T09')).sent, 0)
})

test('ringkasan harian tetap di jam pilihan pengguna, termasuk malam', async () => {
  Object.assign(db.tables.notification_preferences[0], { daily_summary: true, daily_summary_hour: 22 })
  assert.equal((await tick('2026-12-25T22')).sent, 0) // tidak ada pengeluaran
  spend('2026-12-25', 18000, 'Kopi')
  assert.equal((await tick('2026-12-25T23')).sent, 0) // tidak memulai yang baru setelah jamnya lewat
  spend('2026-12-26', 18000, 'Kopi')
  assert.match((await tick('2026-12-26T22')).messages[0], /Ringkasan hari ini[^]*Rp18\.000 · 1 transaksi/)
})

test('rekap mingguan: mati sampai dinyalakan lewat konfirmasi', async () => {
  spend('2026-12-15', 200000, 'Makan'); spend('2026-12-22', 100000, 'Makan'); spend('2026-12-27', 50000, 'Baju', '5'); budget(1000000); bill('Kos', 1500000, 1)
  assert.equal((await tick('2026-12-27T19')).sent, 0)
  assert.match((await say('nyalakan rekap mingguan')).reply, /belum disimpan[^]*Nyalakan \*rekap mingguan/)
  assert.equal(db.tables.notification_preferences[0].weekly_summary, false)
  await say('ya')
  assert.deepEqual([db.tables.notification_preferences[0].weekly_summary, db.tables.notification_preferences[0].budget_alerts], [true, true])
  assert.equal((await tick('2026-12-26T19')).sent, 0) // Sabtu
  assert.equal((await tick('2026-12-27T18')).sent, 0)
  const { messages } = await tick('2026-12-27T19')
  assert.match(messages[0], /21 Des 2026 – 27 Des 2026[^]*\*Rp150\.000\*\n↓ 25% dari minggu lalu \(Rp200\.000\)\nTerbesar: Makanan & Minuman Rp100\.000/)
  assert.match(messages[0], /Sisa budget Rp650\.000 · Rp162\.500 per hari[^]*Kos Rp1\.500\.000/)
  assert.equal((await tick('2026-12-27T20')).sent, 0)
})

test('notifikasi utama mati: tidak ada yang dikirim', async () => {
  db.tables.notification_preferences[0].enabled = false
  bill('Kos', 1500000, 1)
  assert.equal((await tick('2026-12-31T09')).sent, 0)
  await say('nyalakan rekap mingguan')
  assert.match((await say('ya')).reply, /Notifikasi utama masih mati/)
})

test('pengingat yang bukan bulanan ditolak dengan jujur', async () => {
  ai([{ do: 'bill_set', name: 'Pajak Motor', amount: 300000, day: 27 }])
  for (const m of ['ingetin besok bayar pajak motor 300rb', 'ingetin tiap minggu bayar pajak motor 300rb', 'ingatkan pajak motor 300rb tiap tahun tanggal 27']) assert.match((await say(m)).reply, /baru ada untuk \*tagihan bulanan/, m)
  ai([{ do: 'bill_delete', name: 'Listrik' }])
  bill('Listrik', 400000, 20)
  assert.doesNotMatch((await say('hapus tagihan listrik kemarin')).reply, /Cek dulu/)
  assert.deepEqual(db.money(), [])
})

test('kartu tagihan bisa dikoreksi dengan kalimat pendek', async () => {
  await say('ingatkan listrik 400000 tiap tanggal 20')
  assert.match((await say('jadi 450k')).reply, /Listrik\* · \*Rp450\.000/)
  await say('ya')
  assert.equal(db.tables.recurring_bills[0].amount, 450000)
})

test('rekap menyisihkan tagihan yang belum dibayar bulan ini', async () => {
  db.tables.notification_preferences[0].weekly_summary = true
  budget(1000000); spend('2026-12-22', 200000, 'Makan'); bill('Internet', 400000, 29)
  assert.match((await tick('2026-12-27T19')).messages[0], /Sisa budget Rp400\.000 · Rp100\.000 per hari\n   sudah disisihkan Rp400\.000/)
  spend('2026-12-26', 500000, 'Pesta')
  db.tables.notification_delivery_log = []
  assert.match((await tick('2026-12-27T19')).messages.at(-1)!, /kurang Rp100\.000 untuk tagihan/)
  spend('2026-12-26', 400000, 'Pesta'); db.tables.notification_delivery_log = []
  assert.match((await tick('2026-12-27T19')).messages.at(-1)!, /Budget lewat Rp100\.000/)
})

test('link dashboard hanya di ringkasan dan rekap, sekali per pesan', async () => {
  env.DASHBOARD_URL = 'https://contoh.test/'
  db.tables.accounts[0].auth_user_id = 'u'
  Object.assign(db.tables.notification_preferences[0], { daily_summary: true, daily_summary_hour: 19, weekly_summary: true })
  bill('Kos', 1500000, 1); budget(100000); spend('2026-12-27', 90000, 'Makan')
  const first = (await tick('2026-12-27T09')).messages[0]
  assert.match(first, /Budget sudah 80%/)
  assert.doesNotMatch(first, /contoh\.test|DASHBOARD/)
  const both = (await tick('2026-12-27T19')).messages
  assert.equal(both.length, 1)
  assert.match(both[0], /Rekap minggu ini[^]*Ringkasan hari ini[^]*\n\n📈 Lihat grafiknya: https:\/\/contoh\.test$/)
  assert.equal(both[0].split('contoh.test').length, 2)
  assert.doesNotMatch((await tick('2026-12-31T09')).messages[0], /contoh\.test/)
  db.tables.accounts[0].auth_user_id = null
  spend('2026-12-28', 5000, 'Kopi')
  const noLogin = (await tick('2026-12-28T19')).messages[0]
  assert.match(noLogin, /Balas \*DASHBOARD\*$/)
  assert.doesNotMatch(noLogin, /contoh\.test/)
  db.tables.accounts[0].auth_user_id = 'u'; env.DASHBOARD_URL = ''
  spend('2026-12-29', 5000, 'Kopi')
  assert.match((await tick('2026-12-29T19')).messages[0], /1 transaksi$/)
})
