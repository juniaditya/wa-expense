import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { fakeDb } from './fake-db.ts'

const env: Record<string, string> = {}
;(globalThis as any).Deno = { env: { get: (k: string) => env[k] } }
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-25T05:00:00Z') })
const { respond, respondReceipt, selectTransaction } = await import('./assistant.ts')
const { alignComparison, rangeLabel } = await import('./reports.ts')
const { parseActions } = await import('./plan-actions.ts')

const categories = [
  ['1', null, 'Makanan & Minuman'], ['2', '1', 'Kopi & Kafe'], ['3', null, 'Transportasi'], ['4', '3', 'Ojek Online'],
  ['5', null, 'Kesehatan'], ['6', '3', 'Bensin & BBM'], ['7', '3', 'Parkir'],
].map(([id, parent_id, name]) => ({ id, parent_id, name, account_id: null, slug: `s${id}`, is_active: true }))
const rule = (term: string, category_id: string, subcategory_id: string | null) => ({ term, category_id, subcategory_id, match_type: 'contains', is_active: true, account_id: null, priority: 1, confidence: 1 })
const account = { account: { id: 'a', timezone: 'Asia/Jakarta', auth_user_id: 'u' }, phone: { id: 'p' }, activeCurrency: 'IDR' } as any
const tx = (id: string, label: string, amount: number, date: string, extra = {}) => ({
  id, account_id: 'a', amount, currency_code: 'IDR', merchant: label, item_description: null, payment_method: 'QRIS',
  category_id: '1', subcategory_id: null, occurred_on: date, created_at: `${date}T03:00:00Z`, deleted_at: null, ...extra,
})

let db: ReturnType<typeof fakeDb>
let log = 0
let aiCalls: any[] = []

/** Jawaban AI palsu. null = AI mati. */
function ai(actions: unknown[] | null) {
  env.AI_PRIMARY_BASE_URL = 'https://ai.test'; env.AI_PRIMARY_API_KEY = 'x'; env.AI_PRIMARY_MODEL = 'm'
  globalThis.fetch = (async (_url: string, init: any) => {
    aiCalls.push(JSON.parse(init.body))
    if (!actions) return new Response('habis kuota', { status: 429 })
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ actions }) } }] }))
  }) as any
}
/** Tes di berkas ini memakai jalur voice note, yang catatannya menunggu persetujuan. Jalur ketikan ada di direct.test.ts. */
const say = (message: string, web = true) => respond(db.client, { account, message, messageLogId: `log${++log}`, web, review: true })
const active = () => db.tables.transactions.filter((t) => !t.deleted_at)

beforeEach(() => {
  mock.timers.setTime(Date.parse('2026-12-25T05:00:00Z'))
  aiCalls = []
  db = fakeDb({
    categories: [...categories] as any,
    keyword_rules: [rule('kopi', '1', '2'), rule('bensin', '3', '6'), rule('parkir', '3', '7')],
    merchant_rules: [],
    transactions: [
      tx('t1', 'Grab', 20000, '2026-12-02'), tx('t2', 'Grab', 30000, '2026-12-10'), tx('t3', 'Grab', 15000, '2026-11-20'),
      tx('t4', 'Bensin', 50000, '2026-12-24', { category_id: '3' }), tx('t5', 'Warteg', 25000, '2026-11-28'),
    ],
    budgets: [],
  })
  ai([])
})

test('tidak ada satu pun perubahan sebelum disetujui', async () => {
  const cases: Array<[string, unknown[]]> = [
    ['kopi 18k, bensin 50k', []],
    ['undo', []],
    ['ganti mata uang yen', []],
    ['semua grab ke transportasi', [{ do: 'edit', find: { text: 'grab', all: true }, set: { category: 'Transportasi' } }]],
    ['hapus bensin', [{ do: 'delete', find: { text: 'bensin' } }]],
    ['budget makan 1jt', [{ do: 'budget_set', category: 'Makanan & Minuman', amount: 1e6 }]],
  ]
  for (const [message, actions] of cases) {
    ai(actions)
    const { reply, quickReplies } = await say(message)
    assert.match(reply, /belum disimpan/i, message)
    assert.equal(quickReplies[0].value, 'ya', message)
    assert.deepEqual(db.money(), [], message)
    await say('batal')
    assert.deepEqual(db.money(), [], message)
  }
})

test('foto struk juga menunggu persetujuan', async () => {
  const receipt = { amount: 85000, currency: 'IDR' as const, merchant: 'Kopi Tuku', item: null, payment: 'QRIS', date: '2026-12-23' }
  const { reply } = await respondReceipt(db.client, { account, message: 'Foto struk', messageLogId: 'foto', web: true }, receipt)
  assert.match(reply, /Kopi Tuku.*Rp85\.000/s)
  assert.deepEqual(db.money(), [])
  await say('ya')
  assert.deepEqual([active().at(-1)!.amount, active().at(-1)!.occurred_on, active().at(-1)!.payment_method], [85000, '2026-12-23', 'QRIS'])
})

test('yang disimpan persis yang ditampilkan, tanpa memanggil AI lagi', async () => {
  await say('kopi 18k, bensin 50k qris kemarin')
  const { reply } = await say('Ya.')
  assert.match(reply, /Tersimpan/)
  assert.deepEqual(active().slice(5).map((t) => [t.item_description, t.amount, t.category_id, t.subcategory_id, t.occurred_on]),
    [['Kopi', 18000, '1', '2', '2026-12-25'], ['Bensin', 50000, '3', '6', '2026-12-24']])
  assert.equal(aiCalls.length, 0)
})

test('catatan berikutnya digabung, koreksi dan buang memakai nomor', async () => {
  await say('kopi 18k')
  await say('bensin 50k')
  const { reply } = await say('parkir 5k')
  assert.match(reply, /1\..*Kopi.*2\..*Bensin.*3\..*Parkir.*Total baru Rp73\.000/s)
  await say('nomor 1 jadi 20k')
  await say('buang nomor 2')
  await say('ya')
  assert.deepEqual(active().slice(5).map((t) => [t.item_description, t.amount]), [['Kopi', 20000], ['Parkir', 5000]])
})

test('koreksi lewat AI mengenai nomor yang benar dan AI melihat daftarnya', async () => {
  await say('kopi 18k, bensin 50k')
  ai([{ do: 'amend', n: 2, amount: 45000, date: '2026-12-24' }])
  const { reply } = await say('eh bensinnya 45rb kemarin')
  assert.match(aiCalls[0].messages[1].content, /MENUNGGU[^]*1\. Kopi[^]*2\. Bensin/)
  assert.match(reply, /Bensin.*Rp45\.000/)
  await say('oke simpan')
  assert.deepEqual(active().slice(5).map((t) => t.amount), [18000, 45000])
})

test('"ya tapi ..." bukan persetujuan', async () => {
  await say('kopi 18k')
  ai([{ do: 'amend', n: 1, amount: 20000 }])
  await say('ya tapi kopinya 20k')
  assert.deepEqual(db.money(), [])
  assert.equal((await say('ya')).reply.includes('Rp20.000'), true)
})

test('dua "ya" bersamaan hanya menyimpan sekali', async () => {
  await say('kopi 18k')
  await Promise.all([say('ya'), say('ya')])
  assert.equal(active().length, 6)
})

test('dua pesan bersamaan sama-sama masuk daftar', async () => {
  await Promise.all([say('kopi 18k'), say('bensin 50k'), say('parkir 5k')])
  await say('ya')
  assert.equal(active().length, 8)
})

test('beberapa perintah dalam satu pesan: catat, budget naik, dan pertanyaan', async () => {
  db.tables.budgets.push({ id: 'b1', account_id: 'a', currency_code: 'IDR', category_id: '1', subcategory_id: null, period_type: 'monthly', period_start: '2026-12-01', period_end: '2026-12-31', amount: 1000000 })
  ai([
    { do: 'record', amount: 18000, item: 'kopi', category: 'Makanan & Minuman', sub: 'Kopi & Kafe' },
    { do: 'budget_set', category: 'Makanan & Minuman', amount: 200000, mode: 'add' },
    { do: 'report', metric: 'count', from: '2026-12-01', to: '2026-12-31', find: { text: 'grab' } },
  ])
  const { reply } = await say('kopi 18k terus naikin budget makan 200rb, bulan ini berapa kali grab')
  assert.match(reply, /2x.*Rp50\.000/s)
  assert.match(reply, /Rp1\.000\.000 → \*Rp1\.200\.000\*/)
  await say('ya')
  assert.equal(db.tables.budgets[0].amount, 1200000)
  assert.equal(active().length, 6)
})

test('ubah massal hanya mengenai yang cocok dan periodenya', async () => {
  ai([{ do: 'edit', find: { text: 'grab', from: '2026-12-01', to: '2026-12-31', all: true }, set: { category: 'Transportasi', sub: 'Ojek Online' } }])
  const { reply, quickReplies } = await say('semua grab bulan ini pindahin ke ojek online')
  assert.match(reply, /Ubah 2 transaksi.*Rp50\.000/s)
  assert.equal(quickReplies[0].label, '✅ Ubah 2')
  await say('ya')
  assert.deepEqual(['t1', 't2', 't3'].map((id) => db.tables.transactions.find((t) => t.id === id)!.subcategory_id), ['4', '4', null])
})

test('AI yang lupa nama barang tidak bisa melebarkan perubahan ke seluruh bulan', async () => {
  ai([{ do: 'edit', find: { from: '2026-12-01', to: '2026-12-31', all: true }, set: { category: 'Transportasi' } }])
  assert.match((await say('semua grab bulan ini pindahin ke transportasi')).reply, /Transaksi mana/)
  await say('ya')
  assert.deepEqual(db.money(), [])
})

test('kata "semua" di pesan cukup walau AI lupa menandainya', async () => {
  ai([{ do: 'edit', find: { text: 'grab' }, set: { category: 'Transportasi' } }])
  assert.match((await say('ganti semua grab jadi transportasi')).reply, /Ubah 3 transaksi/)
})

test('beberapa yang cocok: diminta memilih, lalu tetap konfirmasi', async () => {
  ai([{ do: 'delete', find: { text: 'grab' } }])
  const { quickReplies } = await say('hapus grab')
  assert.equal(quickReplies.length, 5)
  assert.match((await say('2')).reply, /belum disimpan/)
  assert.deepEqual(db.money(), [])
  await say('ya')
  assert.deepEqual(db.tables.transactions.filter((t) => t.deleted_at).map((t) => t.id), ['t1'])
})

test('hapus semua tanpa batas tidak pernah disiapkan', async () => {
  ai([{ do: 'delete', find: { all: true } }])
  assert.match((await say('hapus semua')).reply, /Transaksi mana/)
  ai([{ do: 'delete', find: { category: 'Kategori Palsu', all: true } }])
  assert.match((await say('hapus semua yang palsu')).reply, /Tidak ada transaksi/)
  await say('ya')
  assert.equal(active().length, 5)
})

test('undo menargetkan seluruh penyimpanan terakhir', async () => {
  await say('kopi 18k, parkir 5k')
  await say('ya')
  assert.match((await say('undo')).reply, /Tidak jadi dicatat[^]*Kopi[^]*Parkir/)
  assert.equal(active().length, 5)
})

test('gaji, pengingat, dan patungan tidak lagi salah catat, termasuk saat AI mati', async () => {
  for (const message of ['gajian 5 juta', 'ingetin bayar listrik tiap tanggal 20', 'makan bertiga 150rb patungan, bagianku 50rb', 'kalau beli sepatu 500rb masih aman?']) {
    ai(null)
    const { reply } = await say(message)
    assert.doesNotMatch(reply, /Cek dulu/, message)
    assert.deepEqual(db.tables.conversation_state?.[0]?.pending_data?.plan, undefined, message)
  }
  ai([{ do: 'unsupported', what: 'income' }])
  assert.match((await say('gajian 5 juta')).reply, /uang masuk.*tidak saya catat/s)
})

test('AI mati: catat, tanya, ubah, hapus, dan budget tetap jalan dan tetap dikonfirmasi', async () => {
  ai(null)
  assert.match((await say('hapus warteg')).reply, /Hapus \*Warteg\*/)
  await say('batal')
  assert.match((await say('bensin kemarin harusnya 48k')).reply, /Rp50\.000 → \*Rp48\.000\*/)
  await say('batal')
  assert.match((await say('budget kesehatan 300rb')).reply, /Budget \*Kesehatan\* · \*Rp300\.000\*/)
  await say('batal')
  assert.match((await say('pengeluaran november')).reply, /November 2026.*Rp40\.000/s)
  assert.deepEqual(db.money(), [])
})

test('gagal di tengah: jujur, sisanya masih menunggu, coba lagi tidak menggandakan', async () => {
  ai([{ do: 'record', amount: 18000, item: 'kopi' }, { do: 'budget_set', category: 'Kesehatan', amount: 300000 }])
  await say('kopi 18k dan bikin budget kesehatan 300rb')
  Object.assign(db.fail, { table: 'budgets', op: 'insert' })
  const { reply } = await say('ya')
  assert.match(reply, /1 perubahan belum tersimpan.*sudah tersimpan:\nKopi|1 perubahan belum tersimpan[^]*\*Kopi\*/)
  db.fail.table = ''
  await say('ya')
  assert.equal(active().length, 6)
  assert.equal(db.tables.budgets.length, 1)
})

test('daftar lebih dari 24 jam tidak disimpan; hapus yang sudah lama ditanya ulang', async () => {
  await say('kopi 18k')
  mock.timers.setTime(Date.parse('2026-12-26T06:00:00Z'))
  assert.match((await say('ya')).reply, /tidak disimpan/)
  ai([{ do: 'delete', find: { text: 'warteg' } }])
  await say('hapus warteg')
  mock.timers.setTime(Date.parse('2026-12-26T07:00:00Z'))
  assert.match((await say('ya')).reply, /belum disimpan/)
  assert.deepEqual(db.money(), [])
  await say('ya')
  assert.equal(active().length, 4)
})

test('transaksi pilihan dari Analitik dikoreksi tanpa AI, lewat konfirmasi', async () => {
  await selectTransaction(db.client, account, 't5')
  assert.match((await say('jadi 27k')).reply, /Rp25\.000 → \*Rp27\.000\*/)
  assert.deepEqual(db.money(), [])
  await say('ya')
  assert.equal(db.tables.transactions.find((t) => t.id === 't5')!.amount, 27000)
})

test('kategori tidak jelas ditahan sampai disebutkan', async () => {
  ai([{ do: 'record', amount: 90000, item: 'zzz' }])
  await say('zzz itu ya 90rb')
  assert.match((await say('ya')).reply, /Kategorinya belum jelas/)
  assert.deepEqual(db.money(), [])
  await say('kategori kesehatan')
  await say('ya')
  assert.equal(active().at(-1)!.category_id, '5')
})

test('laporan rentang bebas membaca lebih dari 1.000 transaksi', async () => {
  for (let i = 0; i < 1500; i++) db.tables.transactions.push(tx(`x${i}`, 'Teh', 1000, '2026-08-15'))
  ai([{ do: 'report', metric: 'total', from: '2026-07-01', to: '2026-12-31' }])
  assert.match((await say('pengeluaran Juli sampai Desember')).reply, /Jul–Des 2026.*Rp1\.640\.000.*1505 transaksi/s)
})

test('perbandingan bulan berjalan memakai jumlah hari yang sama dan ikut filter', async () => {
  assert.deepEqual(alignComparison('2026-12-01', '2026-12-31', '2026-11-01', '2026-11-30', '2026-12-25'), { from: '2026-12-01', to: '2026-12-25', vsFrom: '2026-11-01', vsTo: '2026-11-25' })
  assert.equal(alignComparison('2026-03-01', '2026-03-31', '2026-02-01', '2026-02-28', '2026-03-30').vsTo, '2026-02-28')
  assert.equal(alignComparison('2026-11-01', '2026-11-30', '2026-10-01', '2026-10-31', '2026-12-25').vsTo, '2026-10-31')
  ai([{ do: 'report', metric: 'compare', from: '2026-12-01', to: '2026-12-31', vs_from: '2026-11-01', vs_to: '2026-11-30', find: { category: 'Makanan & Minuman' } }])
  const { reply } = await say('bandingkan makan bulan ini dan bulan lalu')
  assert.match(reply, /Rp50\.000/) // tanpa Bensin
  assert.match(reply, /Rp15\.000/) // tanpa Warteg tanggal 28
})

test('label rentang', () => {
  assert.equal(rangeLabel('2026-12-01', '2026-12-31', '2026-12-25'), 'Desember 2026')
  assert.equal(rangeLabel('2026-12-01', '2026-12-10', '2026-12-25'), '1 Des–10 Des 2026')
})

test('keluaran AI yang aneh dibuang', () => {
  assert.deepEqual(parseActions([null, 'x', { do: 'sql' }, { do: 'drop', n: -1 }, { do: 'amend' }], 'Asia/Jakarta'), [])
  assert.equal(parseActions([{ do: 'record', amount: '18000', item: 'kopi' }], 'Asia/Jakarta')[0].do, 'ask')
  assert.equal(parseActions([{ do: 'record', amount: -5 }], 'Asia/Jakarta')[0].do, 'ask')
  assert.equal((parseActions([{ do: 'record', amount: 5, date: '2026-02-31' }], 'Asia/Jakarta')[0] as any).date, undefined)
})

test('pertanyaan saat ada yang menunggu tidak menghilangkan daftarnya', async () => {
  await say('kopi 18k')
  const { reply } = await say('bulan ini')
  assert.match(reply, /Desember 2026.*1 hal masih menunggu/s)
  await say('ya')
  assert.equal(active().length, 6)
})

test('perintah baru untuk hal yang sama menggantikan yang lama', async () => {
  ai([{ do: 'edit', find: { text: 'warteg' }, set: { amount: 30000 } }, { do: 'budget_set', category: 'Kesehatan', amount: 100000 }])
  await say('warteg harusnya 30rb dan budget kesehatan 100rb')
  ai([{ do: 'edit', find: { text: 'warteg' }, set: { amount: 35000 } }, { do: 'budget_set', category: 'Kesehatan', amount: 200000 }])
  await say('eh warteg harusnya 35rb, budget kesehatan 200rb')
  assert.deepEqual(db.tables.conversation_state[0].pending_data.plan.items.map((i: any) => i.amount || i.set.amount), [35000, 200000])
})

test('pengulangan budget tidak berubah kalau tidak disebut, walau AI mengisinya', async () => {
  ai([{ do: 'budget_set', category: 'Kesehatan', amount: 100000, repeat: false }])
  assert.doesNotMatch((await say('bikin budget kesehatan 100rb')).reply, /diulang/)
  ai([{ do: 'budget_set', category: 'Kesehatan', amount: 100000, repeat: true }])
  assert.match((await say('budget kesehatan 100rb tiap bulan')).reply, /tiap bulan/)
})

test('sisa budget subkategori memperlihatkan budget yang menaunginya', async () => {
  db.tables.budgets.push({ id: 'b1', account_id: 'a', currency_code: 'IDR', category_id: '1', subcategory_id: null, period_type: 'monthly', period_start: '2026-12-01', period_end: '2026-12-31', amount: 1000000 })
  ai([{ do: 'budget_view', category: 'Kopi & Kafe', month: '2026-12' }])
  assert.match((await say('masih bisa ngopi berapa')).reply, /Makanan & Minuman.*Sisa \*Rp950\.000/s)
})

test('metode bayar dari AI disimpan dengan satu ejaan', () => {
  const [record] = parseActions([{ do: 'record', amount: 5000, item: 'Teh', payment: 'Gopay' }], 'Asia/Jakarta') as any
  assert.equal(record.payment ?? record.fields?.payment, 'GoPay')
})

test('nama hari dan tanggal tanpa tahun dibaca ke belakang', async () => {
  const dates = async (message: string) => {
    await say(message)
    const item = db.tables.conversation_state[0].pending_data.plan.items[0]
    await say('batal')
    return [item.date, item.item]
  }
  assert.deepEqual(await dates('kopi 18k senin kemarin'), ['2026-12-21', 'Kopi'])
  assert.deepEqual(await dates('kopi 18k jumat lalu'), ['2026-12-18', 'Kopi']) // hari ini Jumat
  assert.deepEqual(await dates('kopi 18k hari minggu'), ['2026-12-20', 'Kopi'])
  assert.deepEqual(await dates('kopi 18k tanggal 28'), ['2026-11-28', 'Kopi'])
  assert.equal(aiCalls.length, 0)
  mock.timers.setTime(Date.parse('2027-01-02T05:00:00Z'))
  assert.deepEqual(await dates('kopi 18k 31 desember'), ['2026-12-31', 'Kopi'])
  assert.deepEqual(await dates('kopi 18k tanggal 30'), ['2026-12-30', 'Kopi'])
  mock.timers.setTime(Date.parse('2026-12-25T05:00:00Z'))
  await say('puasa senin 20k')
  assert.match(aiCalls[0].messages[1].content, /Senin 2026-12-21/)
})

test('"budget makan" tidak dibelokkan AI ke subkategori yang tidak disebut', async () => {
  const cat = (id: string, name: string) => ({ id, parent_id: '1', name, account_id: null, slug: `s${id}`, is_active: true })
  db.tables.categories.push(cat('8', 'Makan di Luar'))
  db.tables.budgets.push({ id: 'b1', account_id: 'a', currency_code: 'IDR', category_id: '1', subcategory_id: null, period_type: 'monthly', period_start: '2026-12-01', period_end: '2026-12-31', amount: 1000000 })
  ai([{ do: 'budget_set', category: 'Makanan & Minuman', sub: 'Makan di Luar', amount: 200000, mode: 'add' }])
  assert.match((await say('kopi enak, naikin budget makan 200rb')).reply, /Makanan & Minuman\* · Rp1\.000\.000 → \*Rp1\.200\.000/)
  await say('batal')
  ai([{ do: 'budget_set', category: 'Makanan & Minuman', sub: 'Makan di Luar', amount: 200000 }])
  assert.match((await say('budget makan di luar 200rb')).reply, /Makan di Luar\* · \*Rp200\.000/)
  await say('batal')
  ai([{ do: 'budget_set', category: 'Makanan & Minuman', sub: 'Kopi & Kafe', amount: 50000 }])
  assert.match((await say('bikin budget ngopi 50rb')).reply, /Kopi & Kafe/)
})

test('AI mati: tidak pernah menjawab dengan angka untuk pertanyaan lain', async () => {
  ai(null)
  db.tables.categories.push({ id: '8', parent_id: '1', name: 'Makan di Luar', account_id: null, slug: 's8', is_active: true })
  assert.match((await say('bandingkan makan bulan ini dan bulan lalu')).reply, /Makanan & Minuman/)
  assert.match((await say('pengeluaran makan november')).reply, /Rp40\.000/)
  db.tables.categories.push({ id: '9', parent_id: null, name: 'Kebutuhan Harian', account_id: null, slug: 's9', is_active: true })
  assert.doesNotMatch((await say('total 7 hari terakhir')).reply, /Harian/)
  for (const message of ['bandingkan makan Oktober dan November', 'pengeluaran sepeda bulan ini', 'berapa kali naik gojek bulan ini', 'kopi 18k terus naikin budget makan 200rb', 'kopi 18k, naikin budget makan 200rb']) {
    const { reply } = await say(message)
    assert.match(reply, /sedang penuh/, `${message}: ${reply}`)
    assert.doesNotMatch(reply, /Rp/, message)
  }
  assert.deepEqual(db.money(), [])
})

test('kuota per menit habis sebentar: dicoba lagi, bukan langsung menyerah', async () => {
  ai([{ do: 'record', amount: 18000, item: 'kopi' }])
  const real = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => ++calls <= 2 ? new Response('', { status: 429, headers: { 'retry-after': '1' } }) : real(...args)) as any
  assert.match((await say('ngopi ya tadi 18k')).reply, /Cek dulu/)
  assert.equal(calls, 3)
})
