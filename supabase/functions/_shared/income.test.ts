import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { fakeDb } from './fake-db.ts'

const env: Record<string, string> = {}
;(globalThis as any).Deno = { env: { get: (k: string) => env[k] } }
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-25T05:00:00Z') })
mock.method(console, 'error', () => {})
const { openNotification, respond, respondSlip } = await import('./assistant.ts')
const { runAlerts } = await import('./alerts.ts')
const { parseAmount } = await import('./amount.ts')
const { readSlip } = await import('./media.ts')

const categories = [['1', null, 'Makanan & Minuman'], ['2', '1', 'Kopi & Kafe']].map(([id, parent_id, name]) => ({ id, parent_id, name, account_id: null, slug: `s${id}`, is_active: true }))
const account = { account: { id: 'a', timezone: 'Asia/Jakarta', auth_user_id: 'u' }, phone: { id: 'p' }, activeCurrency: 'IDR' } as any
let db: ReturnType<typeof fakeDb>
let log = 0
let calls: any[] = []
function ai(actions: unknown[] | null) {
  Object.assign(env, { AI_PRIMARY_BASE_URL: 'https://ai.test', AI_PRIMARY_API_KEY: 'x', AI_PRIMARY_MODEL: 'm' })
  globalThis.fetch = (async (_url: string, init: any) => {
    calls.push(JSON.parse(init.body))
    return actions ? new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ actions }) } }] })) : new Response('penuh', { status: 429 })
  }) as any
}
const say = (message: string, extra = {}) => respond(db.client, { account, message, messageLogId: `log${++log}`, web: true, ...extra })
const incomes = () => db.tables.incomes.filter((row) => !row.deleted_at)
const short = () => incomes().map((row) => [row.name, row.amount, row.currency_code, row.received_on, row.gross])
const spent = () => db.tables.transactions.filter((row) => !row.deleted_at)

beforeEach(() => {
  mock.timers.setTime(Date.parse('2026-12-25T05:00:00Z'))
  calls = []
  db = fakeDb({
    categories: [...categories] as any, merchant_rules: [], recurring_bills: [], budgets: [], incomes: [], salary_settings: [], notification_delivery_log: [],
    keyword_rules: [{ term: 'kopi', category_id: '1', subcategory_id: '2', match_type: 'contains', is_active: true, account_id: null, priority: 1, confidence: 1 }],
    transactions: [{ id: 't1', account_id: 'a', amount: 124000, currency_code: 'JPY', merchant: 'Sewa', item_description: null, payment_method: null, category_id: '1', subcategory_id: null, occurred_on: '2026-12-02', created_at: '2026-12-02T03:00:00Z', deleted_at: null }],
  })
  ai(null)
})

test('yen dengan satuan dibaca sebagai yen', () => {
  const read = (text: string, active: 'IDR' | 'JPY' = 'IDR') => { const found = parseAmount(text, active); return found && [found.amount, found.currencyCode] }
  assert.deepEqual(read('gaji 200rb yen'), [200000, 'JPY'])
  assert.deepEqual(read('¥200rb'), [200000, 'JPY'])
  assert.deepEqual(read('20万円'), [200000, 'JPY'])
  assert.deepEqual(read('1.5k yen'), [1500, 'JPY'])
  assert.deepEqual(read('ramen 1500 yen'), [1500, 'JPY'])
  assert.deepEqual(read('¥1.500'), [1500, 'JPY'])
  assert.deepEqual(read('kopi 18rb'), [18000, 'IDR'])
  assert.deepEqual(read('kopi 18rb', 'JPY'), [18000, 'IDR'])
  assert.deepEqual(read('3 man kaos 50rb'), [50000, 'IDR'])
})

test('gaji yang diketik langsung tersimpan, terpisah dari pengeluaran, tanpa AI', async () => {
  const { reply, quickReplies } = await say('gaji 200rb yen')
  assert.match(reply, /Pendapatan tercatat[^]*💴 Gaji · \*¥200\.000\*\n   hari ini · masuk rekening/)
  assert.deepEqual(quickReplies.map((item) => item.label), ['↩️ Batalkan', '➕ Tambah potongan'])
  assert.deepEqual(short(), [['Gaji', 200000, 'JPY', '2026-12-25', null]])
  assert.equal(spent().length, 1)
  assert.equal(calls.length, 0)
})

test('berbagai cara menulis gaji', async () => {
  for (const [message, want] of [
    ['gajian 5 juta', ['Gaji', 5000000, 'IDR', '2026-12-25', null]],
    ['gaji bulan ini masuk 200.000 yen', ['Gaji', 200000, 'JPY', '2026-12-25', null]],
    ['bonus 30rb yen kemarin', ['Bonus', 30000, 'JPY', '2026-12-24', null]],
    ['dapet gaji 20 man nih', ['Gaji', 200000, 'JPY', '2026-12-25', null]],
    ['thr 2jt', ['THR', 2000000, 'IDR', '2026-12-25', null]],
    ['gaji 200rb yen 20 desember', ['Gaji', 200000, 'JPY', '2026-12-20', null]],
    ['gaji kotor 260rb yen bersih 200rb', ['Gaji', 200000, 'JPY', '2026-12-25', 260000]],
    ['gaji bersih 200rb yen, kotor 260rb', ['Gaji', 200000, 'JPY', '2026-12-25', 260000]],
  ] as const) {
    db.tables.incomes = []
    await say(message)
    assert.deepEqual(short(), [want], message)
  }
  assert.equal(calls.length, 0)
})

test('membayar gaji orang lain tidak pernah menjadi pendapatan', async () => {
  for (const message of ['gaji pembantu 500rb', 'bayar gaji tukang 300rb', 'gaji karyawan 2jt', 'gaji berapa ya idealnya 5jt?']) await say(message)
  assert.deepEqual(incomes(), [])
  ai([{ do: 'record', amount: 500000, item: 'Gaji Pembantu', category: 'Makanan & Minuman' }])
  assert.match((await say('gaji pembantu 500rb')).reply, /✅ \*Tercatat/)
  assert.deepEqual(incomes(), [])
})

test('batalkan, dan satu undo untuk pesan campuran', async () => {
  await say('gaji 200rb yen')
  assert.match((await say('undo')).reply, /Tidak jadi dicatat[^]*Gaji · ¥200\.000/)
  assert.deepEqual(incomes(), [])
  ai([{ do: 'income', name: 'gaji', amount: 200000, currency: 'JPY' }, { do: 'record', amount: 500, currency: 'JPY', item: 'Kopi', category: 'Makanan & Minuman' }])
  const { reply } = await say('gaji masuk 200rb yen terus beli kopi 500 yen')
  assert.match(reply, /Pendapatan tercatat[^]*Tercatat[^]*Kopi/)
  assert.deepEqual([incomes().length, spent().length], [1, 2])
  await say('undo')
  assert.deepEqual([incomes().length, spent().length], [0, 1])
})

test('hanya gaji kotor: yang masuk rekening ditanyakan dulu', async () => {
  assert.match((await say('gaji kotor 260rb yen')).reply, /Berapa yang masuk rekening/)
  assert.deepEqual(incomes(), [])
  await say('200rb')
  assert.deepEqual(short(), [['Gaji', 200000, 'JPY', '2026-12-25', 260000]])
  db.tables.incomes = []
  await say('gaji kotor 260rb yen')
  const { reply } = await say('potongan 60rb')
  assert.match(reply, /Sudah cocok\?[^]*Kotor ¥260\.000\nPotongan −¥60\.000\n\*Bersih ¥200\.000/)
  assert.deepEqual(incomes(), [], 'hasil hitungan diperlihatkan dulu')
  await say('ya')
  assert.deepEqual(short(), [['Gaji', 200000, 'JPY', '2026-12-25', 260000]])
  await say('gaji kotor 260rb yen')
  assert.match((await say('batal')).reply, /Tidak ada yang dicatat/)
  assert.equal(incomes().length, 1)
})

test('tambah potongan: bersih tetap, kotor dihitung, tidak jadi pengeluaran', async () => {
  await say('gaji 200rb yen')
  assert.match((await say('tambah potongan')).reply, /Potongan apa saja/)
  const { reply } = await say('pensiun 24rb, asuransi kesehatan 13.000 dan pajak 5rb')
  assert.match(reply, /Potongan tercatat[^]*Kotor ¥242\.000\nPensiun −¥24\.000\nAsuransi Kesehatan −¥13\.000\nPajak −¥5\.000\n\*Bersih ¥200\.000/)
  assert.deepEqual(short(), [['Gaji', 200000, 'JPY', '2026-12-25', 242000]])
  assert.equal(spent().length, 1)
  await say('jadi 210rb')
  assert.deepEqual([short()[0], incomes()[0].deductions.length], [['Gaji', 210000, 'JPY', '2026-12-25', 252000], 3])
})

test('menunggu potongan: belanja biasa tetap pengeluaran, dan batal tidak menghapus gaji', async () => {
  await say('gaji 200rb yen')
  await say('tambah potongan')
  assert.match((await say('batal')).reply, /Gajimu tetap tercatat/)
  assert.equal(incomes().length, 1)
  await say('tambah potongan')
  assert.match((await say('kopi 500 yen')).reply, /✅ \*Tercatat/)
  assert.deepEqual(incomes()[0].deductions, [])
})

test('membetulkan yang baru dicatat langsung, yang lama dikonfirmasi', async () => {
  await say('gaji 200rb')
  assert.match((await say('yen')).reply, /Diperbaiki[^]*Rp200\.000 → \*¥200\.000/)
  await say('jadi 210rb')
  assert.deepEqual(short(), [['Gaji', 210000, 'JPY', '2026-12-25', null]])
  assert.match((await say('undo')).reply, /Tidak jadi|Hapus/)
  db.tables.incomes.forEach((row) => { row.deleted_at = null })
  mock.timers.setTime(Date.parse('2026-12-26T05:00:00Z'))
  ai([{ do: 'income_delete', month: '2026-12' }])
  const card = await say('hapus gaji desember')
  assert.match(card.reply, /Cek dulu[^]*Hapus pendapatan \*Gaji\*/)
  assert.equal(incomes().length, 1)
  assert.match((await say('ya')).reply, /Terhapus/)
  assert.equal(incomes().length, 0)
})

test('slip gaji selalu dicocokkan dulu, bisa dibetulkan, lalu disimpan sekali', async () => {
  const slip = readSlip({ currency: 'JPY', salary: { gross: 260000, net: 200000, pay_date: '2026-12-25', deductions: [{ name: 'Pensiun', amount: 24000 }, { name: 'Asuransi kesehatan', amount: 13000 }] } }, 'IDR', '2026-12-26')
  const { reply, quickReplies } = await respondSlip(db.client, { account, message: 'Foto slip gaji', messageLogId: 's1', web: true }, slip)
  assert.match(reply, /Cocok dengan slipnya\?[^]*Kotor ¥260\.000\nPensiun −¥24\.000\nAsuransi kesehatan −¥13\.000\nLainnya −¥23\.000\n\*Bersih ¥200\.000/)
  assert.deepEqual(quickReplies.slice(0, 2).map((item) => item.label), ['✅ Simpan', '✏️ Ubah'])
  assert.deepEqual(incomes(), [])
  assert.match((await say('bersih 201rb')).reply, /Lainnya −¥22\.000\n\*Bersih ¥201\.000/)
  await Promise.all([say('ya'), say('ya')])
  assert.deepEqual(short(), [['Gaji', 201000, 'JPY', '2026-12-25', 260000]])
})

test('angka slip yang tidak cocok tidak dipaksakan', () => {
  const read = (salary: object) => readSlip({ currency: 'JPY', salary }, 'IDR', '2026-12-26')
  assert.deepEqual(read({ gross: 100, net: 200000, pay_date: '2026-13-40', deductions: [] }), { amount: 200000, gross: null, deductions: [], currency: 'JPY', date: '2026-12-26' })
  assert.deepEqual(read({ gross: 260000, net: 200000, deductions: [{ name: 'Total', amount: 90000 }] }).deductions, [])
  assert.throws(() => read({ gross: 260000 }), /bersih/)
})

test('angka yang mustahil ditanyakan, tidak disimpan', async () => {
  assert.match((await say('gaji kotor 100rb yen bersih 200rb')).reply, /lebih besar/)
  assert.deepEqual(incomes(), [])
})

test('gaji yang sama dua kali diberi peringatan', async () => {
  await say('gaji 200rb yen')
  assert.match((await say('gaji 200rb yen')).reply, /sudah ada yang sama persis/)
})

test('pendapatan bulan ini: sisa, persen, dan mata uang lain terpisah', async () => {
  await say('gaji 200rb yen')
  await say('kopi 18k')
  const { reply } = await say('pendapatan bulan ini')
  assert.match(reply, /\*Sisa ¥76\.000\*[^]*62% terpakai[^]*Pendapatan ¥200\.000[^]*Pengeluaran ¥124\.000[^]*rupiah dihitung terpisah: Rp18\.000/)
  assert.match((await say('sisa gaji')).reply, /Sisa ¥76\.000/)
  assert.match((await say('uangku tinggal berapa bulan ini')).reply, /Sisa ¥76\.000/)
  assert.match((await say('duit saya sisa berapa')).reply, /Sisa ¥76\.000/)
  assert.match((await say('gaji november berapa')).reply, /Belum ada pendapatan di November 2026/)
  assert.equal(calls.length, 0)
})

test('voice note memperlihatkan gaji dulu', async () => {
  assert.match((await say('gaji 200rb yen', { review: true })).reply, /Cek dulu[^]*Gaji/)
  assert.deepEqual(incomes(), [])
})

test('gagal menyimpan: jujur, lalu YA mencoba lagi sekali saja', async () => {
  Object.assign(db.fail, { table: 'incomes', op: 'upsert' })
  assert.match((await say('gaji 200rb yen')).reply, /belum tersimpan/)
  db.fail.table = ''
  await say('ya')
  assert.equal(incomes().length, 1)
})

test('pengingat gaji diarahkan ke Pengaturan, tagihan gaji pembantu tetap tagihan', async () => {
  assert.match((await say('ingatkan gajian tiap tanggal 25')).reply, /Pengaturan → Gaji tetap/)
  assert.match((await say('ingatkan gaji pembantu 500rb tiap tanggal 25')).reply, /🔔 \*Gaji Pembantu\*|🔔 \*gaji pembantu\*/i)
})

// ---------------------------------------------------------------- hari gajian

const setting = (extra = {}) => { db.tables.salary_settings = [{ account_id: 'a', enabled: true, amount: 200000, currency_code: 'JPY', pay_day: 25, ...extra }] }
const tick = async (local: string, devices = true) => {
  db.tables.accounts = [{ id: 'a', username: 'x', timezone: 'Asia/Jakarta', status: 'active', auth_user_id: 'u' }]
  db.tables.account_phones = [{ id: 'p', account_id: 'a', phone_e164: '+62', is_primary: true, is_verified: true }]
  db.tables.notification_preferences = [{ account_id: 'a', enabled: true, push_enabled: true, push_reminder: false, push_insights: false }]
  db.tables.push_subscriptions = devices ? [{ id: 'd', account_id: 'a', endpoint: 'https://fcm.googleapis.com/1', updated_at: '1' }] : []
  mock.timers.setTime(Date.parse(`${local}:05:00+07:00`))
  const app: any[] = []; const wa: string[] = []
  const result = await runAlerts(db.client, async (_, message) => { wa.push(message) }, async (_, message) => { app.push(message); return 'sent' })
  assert.deepEqual(result.errors, [])
  return { app, wa }
}

test('hari gajian: satu notifikasi, lalu satu ketukan untuk mencatat', async () => {
  setting()
  assert.equal((await tick('2026-12-24T09')).app.length, 0)
  assert.equal((await tick('2026-12-25T07')).app.length, 0)
  const { app, wa } = await tick('2026-12-25T09')
  assert.deepEqual([app.length, app[0].title, app[0].body, wa.length], [1, '💴 Gaji sudah masuk?', 'Ketuk untuk mencatat.', 0])
  assert.equal((await tick('2026-12-25T10')).app.length, 0)
  const opened = await openNotification(db.client, { account, message: 'x', messageLogId: 'm', web: true }, app[0].url.split('buka=')[1])
  assert.deepEqual(opened.quickReplies.map((item) => item.label), ['✅ Sudah, sama', '✏️ Beda jumlah'])
  assert.deepEqual(incomes(), [], 'membuka notifikasi tidak mencatat')
  assert.match((await say(opened.quickReplies[0].value)).reply, /Pendapatan tercatat[^]*¥200\.000/)
  assert.match((await say('sudah gajian')).reply, /sudah tercatat/)
  assert.equal(incomes().length, 1)
})

test('beda jumlah: angkanya saja cukup, mata uangnya mengikuti gaji tetap', async () => {
  setting()
  assert.match((await say('gaji beda jumlah')).reply, /Berapa yang masuk rekening/)
  await say('210rb')
  assert.deepEqual(short(), [['Gaji', 210000, 'JPY', '2026-12-25', null]])
})

test('tidak mengingatkan bila mati, atau gajinya sudah dicatat lebih awal', async () => {
  setting({ enabled: false })
  assert.equal((await tick('2026-12-25T09')).app.length, 0)
  setting()
  mock.timers.setTime(Date.parse('2026-12-23T05:00:00Z'))
  await say('gaji 200rb yen')
  assert.equal((await tick('2026-12-25T09')).app.length, 0)
})

test('tanpa aplikasi, pengingatnya lewat WhatsApp; tanggal 31 berarti akhir bulan', async () => {
  setting({ pay_day: 31 })
  const { app, wa } = await tick('2026-11-30T09', false)
  assert.equal(app.length, 0)
  assert.match(wa[0], /Gaji sudah masuk\?[^]*¥200\.000[^]*SUDAH GAJIAN/)
})
