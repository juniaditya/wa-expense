import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { fakeDb } from './fake-db.ts'

const env: Record<string, string> = {}
;(globalThis as any).Deno = { env: { get: (k: string) => env[k] } }
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-25T05:00:00Z') })
mock.method(console, 'error', () => {})
const { respond, respondReceipt } = await import('./assistant.ts')
const { plainAnalysis, plainRecords } = await import('./local-plan.ts')
const { parseActions } = await import('./plan-actions.ts')

const categories = ([
  ['1', null, 'Makanan & Minuman', 'food_drink'], ['2', '1', 'Kopi & Kafe', 'kopi'], ['4', '1', 'Makan di Luar', 'luar'], ['3', null, 'Transportasi', 'transport'], ['6', '3', 'Bensin & BBM', 'bbm'],
  ['5', null, 'Kesehatan', 'health'], ['7', null, 'Sosial, Hadiah & Keluarga', 'social_gifts'], ['8', null, 'Tempat Tinggal & Rumah', 'housing'],
] as const).map(([id, parent_id, name, slug]) => ({ id, parent_id, name, account_id: null, slug, is_active: true })) as any[]
const rule = (term: string, category_id: string, subcategory_id: string | null) => ({ term, category_id, subcategory_id, match_type: 'contains', is_active: true, account_id: null, priority: 1, confidence: 1 })
const account = { account: { id: 'a', timezone: 'Asia/Jakarta', auth_user_id: 'u' }, phone: { id: 'p' }, activeCurrency: 'IDR' } as any

let db: ReturnType<typeof fakeDb>
let log = 0
const say = (message: string, extra = {}) => respond(db.client, { account, message, messageLogId: `log${++log}`, web: false, ...extra })
const active = () => db.tables.transactions.filter((t) => t.account_id === 'a' && !t.deleted_at)
const tx = (item: string, amount: number, date: string, category_id: string, subcategory_id: string | null = null, extra = {}) =>
  db.tables.transactions.push({ id: `t${db.tables.transactions.length}`, account_id: 'a', amount, currency_code: 'IDR', merchant: null, item_description: item, payment_method: null, category_id, subcategory_id, occurred_on: date, created_at: `${date}T03:00:00Z`, deleted_at: null, ...extra })
const two = (n: number) => String(n).padStart(2, '0')
const budget = (amount: number, category_id: string | null = '1') => db.tables.budgets.push({ id: `b${amount}`, account_id: 'a', currency_code: 'IDR', category_id, subcategory_id: null, period_type: 'monthly', period_start: '2026-12-01', period_end: '2026-12-31', amount })
const options = () => (db.tables.conversation_state?.[0]?.pending_data?.next?.options || []).map((o: any) => o.label)

beforeEach(() => {
  mock.timers.setTime(Date.parse('2026-12-25T05:00:00Z'))
  for (const key of Object.keys(env)) delete env[key]
  db = fakeDb({
    categories: [...categories], merchant_rules: [], recurring_bills: [], budgets: [], transactions: [],
    keyword_rules: [rule('kopi', '1', '2'), rule('bakmi', '1', '4'), rule('bensin', '3', '6'), rule('obat', '5', null), rule('ramen', '1', '4')],
  })
})
/** November: kopi 4x, makan 3x = 162.000. Desember: kopi 8x, makan 3x + satu mahal = 419.000. */
function history() {
  for (let d = 1; d <= 4; d++) tx('Kopi', 18000, `2026-11-${two(d * 5)}`, '1', '2')
  for (let d = 1; d <= 3; d++) tx('Makan Siang', 30000, `2026-11-${two(d * 7)}`, '1', '4')
  for (let d = 1; d <= 8; d++) tx('Kopi', 18000, `2026-12-${two(d * 2)}`, '1', '2')
  for (let d = 1; d <= 3; d++) tx('Makan Siang', 30000, `2026-12-${two(d * 7)}`, '1', '4')
  tx('Makan Malam', 185000, '2026-12-12', '1', '4')
  tx('Gaji Pembantu', 1, '2026-10-30', '8')
}

test('nota tersimpan: tiga pilihan sesuai kategorinya, lalu angka membuka detailnya', async () => {
  history()
  const receipt = { amount: 95000, currency: 'IDR' as const, merchant: 'Bakmi GM', item: null, payment: null, date: '2026-12-25' }
  const shown = await respondReceipt(db.client, { account, message: 'Foto struk', messageLogId: 'foto', web: false }, receipt)
  assert.doesNotMatch(shown.reply, /Mau lihat/)
  const { reply, quickReplies } = await say('ya')
  assert.match(reply, /Tersimpan[^]*Bakmi GM[^]*Mau lihat[^]*1️⃣ Analisis makanan bulan ini\n2️⃣ Makanan termahal bulan ini\n3️⃣ Kenapa makanan naik 3,2x lipat$/)
  assert.deepEqual(quickReplies.map((b) => b.value), [...options(), 'undo'])

  const detail = (await say('1')).reply
  // 8×18.000 + 3×30.000 + 185.000 + 95.000 = 514.000; 1–25 Nov 162.000
  assert.match(detail, /Makanan bulan ini\*\n\n\*Rp514\.000\* · 13x[^]*Naik 217% dari 1–25 Nov \(Rp162\.000\)/)
  assert.match(detail, /\*Makan di Luar\* · Rp370\.000\n▓▓▓▓▓▓▓░░░ 72% · 5x[^]*\*Kopi & Kafe\* · Rp144\.000\n▓▓▓░░░░░░░ 28% · 8x/)
  assert.match((await say('termahal makanan bulan ini')).reply, /1\. \*Rp185\.000\* · Makan Malam[^]*2\. \*Rp95\.000\* · Bakmi GM · hari ini/)
  assert.equal(active().length, 21)
})

test('kenapa naik: selisihnya terurai dan jumlahnya pas', async () => {
  history()
  const { reply } = await say('kenapa makanan naik')
  // 419.000 − 162.000
  assert.match(reply, /naik Rp257\.000[^]*1–25 Des · \*Rp419\.000\*\n1–25 Nov · Rp162\.000[^]*\+\*Rp185\.000\* Makan di Luar \(Makan Malam, 12 Des\)\n\+\*Rp72\.000\* Kopi & Kafe \(4x → 8x\)/)
})

test('barang lebih mahal dari biasanya ditandai', async () => {
  history()
  tx('Kopi', 45000, '2026-12-20', '1', '2')
  assert.match((await say('cek makanan mahal bulan ini')).reply, /\*Rp45\.000\* · Kopi · 20 Des\n   👀 2,5x dari biasanya \(Rp18\.000\)/)
})

test('barang yang sering dibeli menawarkan frekuensi dan hemat, obat tidak', async () => {
  history()
  assert.match((await say('kopi 18k')).reply, /1️⃣ Analisis makanan bulan ini\n2️⃣ Seberapa sering beli kopi bulan ini\n3️⃣ Hemat berapa kalau kopi dikurangi$/)
  assert.match((await say('3')).reply, /Bulan ini 9x · Rp162\.000[^]*Jadi 5x → hemat sekitar \*Rp72\.000\*\nJadi 3x → hemat sekitar \*Rp108\.000\*/)
  assert.match((await say('seberapa sering beli kopi')).reply, /Kopi bulan ini: 9x[^]*1–25 Nov: 4x/)
  for (let d = 1; d <= 8; d++) tx('Obat', 20000, `2026-12-${two(d)}`, '5')
  const { reply } = await say('obat 20k')
  assert.match(reply, /Seberapa sering beli obat/)
  assert.doesNotMatch(reply, /Hemat/)
})

test('budget menipis didahulukan, dan jawabannya memakai hitungan yang sama', async () => {
  history(); budget(450000)
  assert.match((await say('kopi 18k')).reply, /1️⃣ Budget makanan cukup sampai akhir bulan\?/)
  assert.match((await say('1')).reply, /Budget Makanan & Minuman[^]*Sisa \*Rp13\.000\* untuk 7 hari[^]*\*Rp1\.000\* per hari/)
  assert.match((await say('bakmi 50k')).reply, /1️⃣ Budget makanan lewat berapa\?/)
  assert.match((await say('1')).reply, /Lewat Rp37\.000/)
})

test('data sedikit: pilihan tidak dipaksakan', async () => {
  assert.doesNotMatch((await say('kopi 18k')).reply, /Mau lihat/)
  assert.doesNotMatch((await say('kopi 19k')).reply, /Mau lihat/)
  assert.match((await say('kopi 18k')).reply, /1️⃣ Analisis makanan bulan ini$/)
  assert.match((await say('kenapa makanan naik')).reply, /Belum bisa dibandingkan/)
  // Catatan yang baru dimulai pertengahan bulan lalu tidak boleh terbaca sebagai "naik".
  for (let d = 20; d <= 24; d++) tx('Kopi', 1000, `2026-11-${d}`, '1', '2')
  assert.doesNotMatch((await say('analisis makanan')).reply, /Naik/)
})

test('awal bulan memakai bulan lalu', async () => {
  history()
  mock.timers.setTime(Date.parse('2027-01-01T05:00:00Z'))
  assert.match((await say('bakmi 40k')).reply, /1️⃣ Analisis makanan bulan lalu\n2️⃣ Makanan termahal bulan lalu\n3️⃣ Kenapa makanan naik 159% bulan lalu$/)
  assert.match((await say('1')).reply, /Makanan bulan lalu\*\n\n\*Rp419\.000\*/)
})

test('beberapa catatan: kategori terbesar yang dibahas', async () => {
  history()
  for (let d = 1; d <= 3; d++) tx('Bensin', 50000, `2026-12-${two(d)}`, '3', '6')
  assert.match((await say('kopi 18k, bensin 50k')).reply, /1️⃣ Analisis transportasi bulan ini/)
})

test('masih ada yang menunggu jawaban: tidak ada pilihan, dan angka tidak salah arti', async () => {
  history()
  await say('kopi 18k')
  assert.equal(options().length, 3)
  assert.doesNotMatch((await say('kopi 20k', { review: true })).reply, /Mau lihat/)
  assert.deepEqual(options(), [])
  const before = active().length
  await say('1')
  assert.equal(active().length, before)
  await say('batal')
  await say('kopi 18k')
  assert.match((await say('9')).reply, /Pilih angka 1–3/)
  assert.match((await say('2️⃣')).reply, /Kopi bulan ini: 10x/)
})

test('saran bisa dimatikan dan dinyalakan lagi, analisis tetap bisa diminta', async () => {
  history()
  assert.match((await say('matikan saran')).reply, /Saran dimatikan/)
  assert.doesNotMatch((await say('kopi 18k')).reply, /Mau lihat/)
  assert.match((await say('analisis makanan')).reply, /Makanan bulan ini/)
  await say('nyalakan saran')
  assert.match((await say('kopi 18k')).reply, /Mau lihat/)
})

test('undo tetap bekerja setelah membaca analisis, dan membaca tidak pernah mengubah data', async () => {
  history()
  await say('kopi 18k')
  const writes = db.money().length
  for (const message of ['1', '2', 'kenapa bulan ini boros', 'barang termahal bulan ini', 'analisis bulan ini']) await say(message)
  assert.equal(db.money().length, writes)
  assert.match((await say('undo')).reply, /Tidak jadi dicatat[^]*Kopi/)
})

test('pilihan gagal disiapkan: catatan tetap dilaporkan tersimpan', async () => {
  history()
  Object.assign(db.fail, { table: 'recurring_bills', op: 'select' })
  const { reply } = await say('kopi 18k')
  assert.match(reply, /Tercatat/)
  assert.doesNotMatch(reply, /Mau lihat/)
})

test('mata uang tidak dicampur dan akun lain tidak ikut', async () => {
  history()
  for (let d = 1; d <= 3; d++) tx('Ramen', 1500, `2026-12-${two(d)}`, '1', '4', { currency_code: 'JPY' })
  tx('Rahasia', 9_000_000, '2026-12-05', '1', '4', { account_id: 'lain' })
  const { reply } = await say('analisis makanan')
  assert.match(reply, /Rp419\.000\*[^]*3 catatan mata uang lain tidak ikut dihitung/)
  await say('ramen 1500 yen')
  assert.match((await say('1')).reply, /¥6\.000/)
  assert.doesNotMatch((await say('termahal bulan ini')).reply, /Rahasia/)
})

test('tagihan rutin tidak disebut barang mahal', async () => {
  history()
  tx('Kos', 1500000, '2026-12-01', '8')
  db.tables.recurring_bills.push({ id: 'r', account_id: 'a', name: 'Kos', amount: 1500000, currency_code: 'IDR', category_id: '8', subcategory_id: null, due_day: 1, created_at: '2026-09-01T00:00:00Z' })
  const { reply } = await say('barang mahal bulan ini')
  assert.doesNotMatch(reply, /Kos/)
  assert.match(reply, /Tagihan rutin tidak dihitung/)
})

test('laporan juga menawarkan lanjutan; laporan yang disaring tidak', async () => {
  history()
  assert.match((await say('pengeluaran bulan ini')).reply, /1️⃣ Analisis pengeluaran bulan ini/)
  assert.doesNotMatch((await say('pengeluaran hari ini')).reply, /Mau lihat/)
})

test('kalimat baku dikenali tanpa AI, yang ragu diserahkan ke AI', () => {
  const read = (message: string) => { const a = plainAnalysis(message, account, categories)?.[0] as any; return a && [a.kind, a.category, a.sub || a.text, a.from] }
  assert.deepEqual(read('analisa kategori makanan'), ['category', 'Makanan & Minuman', undefined, '2026-12-01'])
  assert.deepEqual(read('cek makanan mahal bulan ini'), ['expensive', 'Makanan & Minuman', undefined, '2026-12-01'])
  assert.deepEqual(read('analisis kopi bulan lalu'), ['category', 'Makanan & Minuman', 'Kopi & Kafe', '2026-11-01'])
  assert.deepEqual(read('kenapa bulan ini boros'), ['why', undefined, undefined, '2026-12-01'])
  assert.deepEqual(read('analisis sosial november'), ['category', 'Sosial, Hadiah & Keluarga', undefined, '2026-11-01'])
  for (const message of ['kopi mahal banget', 'analisis makanan dan transportasi', 'makan mahal 200rb', 'kalau beli sepatu 500rb cukup?', 'analisis zzz', 'analisis minggu ini', 'kopi 18k', 'kenapa']) assert.equal(read(message), null ?? undefined, message)
  assert.equal(plainRecords('analisis makanan', account), null)
  for (const { name } of categories.filter((c) => !c.parent_id)) {
    const short = name.split(/ & |, /)[0].toLowerCase()
    for (const label of [`Analisis ${short} bulan lalu`, `${short} termahal bulan ini`, `Kenapa ${short} naik 18%`, `Kenapa ${short} naik 3,5x lipat bulan lalu`, `Budget ${short} cukup sampai akhir bulan?`, `Budget ${short} lewat berapa?`]) assert.equal(read(label)?.[1], name, label)
  }
})

test('keluaran AI untuk analisis disaring', () => {
  const [a] = parseActions([{ do: 'analyze', kind: 'often', text: 'kopi', from: 'ngawur' }], 'Asia/Jakarta') as any[]
  assert.deepEqual([a.kind, a.text, a.from, a.to], ['often', 'kopi', '2026-12-01', '2026-12-31'])
  assert.deepEqual(parseActions([{ do: 'analyze', kind: 'hapus' }], 'Asia/Jakarta'), [])
  assert.equal(parseActions([{ do: 'analyze', kind: 'save' }], 'Asia/Jakarta')[0].do, 'ask')
})

test('pilihan untuk subkategori membuka subkategori itu, bukan induknya', async () => {
  history()
  assert.match((await say('analisis kopi')).reply, /1️⃣ Seberapa sering beli kopi bulan ini/)
  const { reply } = await say('1')
  const at = reply.match(/(\d)️⃣ Analisis kopi & kafe bulan ini/)
  assert.ok(at, reply)
  assert.match((await say(at![1])).reply, /Kopi & kafe bulan ini\*\n\n\*Rp144\.000\* · 8x/)
})

test('kategori terbawa dari obrolan sebelumnya tidak menghasilkan jawaban kosong', async () => {
  history()
  const { resolveActions } = await import('./plan-actions.ts')
  const range = { from: '2026-12-01', to: '2026-12-31' }
  const ask = async (message: string) => (await resolveActions(db.client, { account, categories, message, messageLogId: 'x', web: false, state: {} } as any, [{ do: 'analyze', kind: 'why', category: 'Kesehatan', ...range }] as any)).answers.join()
  assert.match(await ask('bulan ini kok lebih gede ya'), /Pengeluaran naik/)
  assert.match(await ask('kesehatan kok lebih gede ya'), /Belum ada catatan/)
})
