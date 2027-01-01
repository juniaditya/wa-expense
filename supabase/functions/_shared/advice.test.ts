import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { fakeDb } from './fake-db.ts'

const env: Record<string, string> = {}
;(globalThis as any).Deno = { env: { get: (k: string) => env[k] } }
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-25T05:00:00Z') })
const { respond } = await import('./assistant.ts')

const categories = [
  ['1', null, 'Makanan & Minuman'], ['2', '1', 'Kopi & Kafe'], ['3', null, 'Belanja & Kebutuhan'], ['4', '3', 'Pakaian & Fashion'], ['5', null, 'Tagihan & Utilitas'],
].map(([id, parent_id, name]) => ({ id, parent_id, name, account_id: null, slug: `s${id}`, is_active: true }))
const account = { account: { id: 'a', timezone: 'Asia/Jakarta', auth_user_id: 'u' }, phone: { id: 'p' }, activeCurrency: 'IDR' } as any
let db: ReturnType<typeof fakeDb>
let log = 0
let n = 0
let calls = 0

function ai(actions: unknown[] | null) {
  env.AI_PRIMARY_BASE_URL = 'https://ai.test'; env.AI_PRIMARY_API_KEY = 'x'; env.AI_PRIMARY_MODEL = 'm'
  globalThis.fetch = (async () => {
    calls++
    return actions ? new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ actions }) } }] })) : new Response('penuh', { status: 429 })
  }) as any
}
const spend = (date: string, amount: number, category_id = '3', extra = {}) => db.tables.transactions.push({
  id: `t${++n}`, account_id: 'a', amount, currency_code: 'IDR', merchant: 'X', item_description: null, payment_method: null, category_id, subcategory_id: null, occurred_on: date, created_at: `${date}T01:00:00Z`, deleted_at: null, ...extra,
})
const budget = (amount: number, category_id: string | null, subcategory_id: string | null = null, currency_code = 'IDR') => db.tables.budgets.push({
  id: `b${++n}`, account_id: 'a', currency_code, category_id, subcategory_id, period_type: 'monthly', period_start: '2026-12-01', period_end: '2026-12-31', amount,
})
const say = (message: string, web = true) => respond(db.client, { account, message, messageLogId: `log${++log}`, web })
const shoes = { do: 'advise', amount: 500000, item: 'sepatu', category: 'Belanja & Kebutuhan', sub: 'Pakaian & Fashion' }

beforeEach(() => {
  mock.timers.setTime(Date.parse('2026-12-25T05:00:00Z'))
  calls = 0
  db = fakeDb({ categories: categories as any, keyword_rules: [], merchant_rules: [], transactions: [], budgets: [] })
  ai([shoes])
})

test('aman, mepet, dan lewat dihitung dari sisa budget dan kebiasaan sisa bulan', async () => {
  budget(2_000_000, '3')
  spend('2026-12-05', 1_380_000)
  spend('2026-09-01', 1000, '1') // catatan sudah ada sejak September
  for (const month of ['09', '10', '11']) spend(`2026-${month}-28`, 150_000)
  let { reply } = await say('kalau beli sepatu 500rb masih aman?')
  assert.match(reply, /mepet/)
  assert.match(reply, /Sisa Rp620\.000 → \*Rp120\.000\*/)
  assert.match(reply, /Per hari Rp88\.000 → \*Rp17\.000\* \(7 hari lagi\)/)
  assert.match(reply, /Biasanya butuh Rp150\.000/)
  ai([{ ...shoes, amount: 400000 }])
  ;({ reply } = await say('kalau beli sepatu 400rb masih aman?'))
  assert.match(reply, /🟢 \*Aman\*/)
  ai([{ ...shoes, amount: 700000 }])
  ;({ reply } = await say('kalau beli sepatu 700rb masih aman?'))
  assert.match(reply, /Lewat Rp80\.000/)
  assert.deepEqual(db.money(), [])
})

test('tagihan awal bulan yang sudah lewat tidak ikut dianggap kebutuhan', async () => {
  budget(5_000_000, null)
  for (const month of ['09', '10', '11', '12']) { spend(`2026-${month}-01`, 3_000_000, '5'); spend(`2026-${month}-10`, 1_000_000, '1') }
  assert.match((await say('kalau beli sepatu 500rb masih aman?')).reply, /🟢 \*Aman\*/)
})

test('batas paling ketat yang menentukan, budget lain tetap terlihat', async () => {
  budget(2_000_000, '3'); budget(3_000_000, null)
  spend('2026-12-05', 2_700_000, '1')
  const { reply } = await say('kalau beli sepatu 500rb masih aman?')
  assert.match(reply, /Lewat Rp200\.000/)
  assert.match(reply, /Semua pengeluaran\nSisa Rp300\.000 → \*−Rp200\.000\*[^]*Belanja & Kebutuhan\nSisa Rp2\.000\.000 → \*Rp1\.500\.000\*/)
})

test('budget subkategori ikut dicek, budget kategori lain tidak', async () => {
  budget(300_000, '3', '4'); budget(100, '1')
  const { reply } = await say('kalau beli sepatu 500rb masih aman?')
  assert.match(reply, /Pakaian & Fashion\nSisa Rp300\.000 → \*−Rp200\.000\*/)
  assert.doesNotMatch(reply, /Makanan/)
})

test('beberapa barang dihitung bersama', async () => {
  budget(700_000, '3')
  ai([shoes, { ...shoes, item: 'tas', amount: 300000 }])
  const { reply, quickReplies } = await say('kalau beli sepatu 500rb dan tas 300rb aman?')
  assert.match(reply, /Lewat Rp100\.000/)
  assert.equal(quickReplies[0].label, 'Catat 2 barang')
})

test('jadi beli: langsung tersimpan, sekali, tanpa AI lagi', async () => {
  budget(2_000_000, '3')
  const { quickReplies } = await say('kalau beli sepatu 500rb masih aman?')
  assert.deepEqual(quickReplies.map((b: any) => b.label), ['Catat Sepatu', 'Lihat budget'])
  const seen = calls
  assert.match((await say('lihat budget')).reply, /Rp0 \/ Rp2\.000\.000/)
  assert.equal(calls, seen)
  const used = calls
  assert.match((await say('catat itu')).reply, /Tercatat[^]*Sepatu[^]*Rp500\.000/)
  await say('ya')
  await say('ya')
  assert.equal(calls, used)
  assert.deepEqual(db.tables.transactions.map((t: any) => [t.amount, t.category_id, t.subcategory_id, t.occurred_on]), [[500000, '3', '4', '2026-12-25']])
  assert.doesNotMatch((await say('catat')).reply, /Cek dulu/)
})

test('tawaran catat kedaluwarsa dan tidak merebut "catat" untuk daftar yang menunggu', async () => {
  budget(2_000_000, '3')
  ai([{ do: 'record', amount: 18000, item: 'teh', category: 'Makanan & Minuman' }])
  await respond(db.client, { account, message: 'teh 18rb ya?', messageLogId: 'suara', web: true, review: true })
  ai([shoes])
  assert.match((await say('kalau beli sepatu 500rb masih aman?')).reply, /Belum termasuk 1 catatan/)
  await say('catat')
  assert.deepEqual(db.tables.transactions.map((t: any) => t.amount), [18000])
  mock.timers.setTime(Date.parse('2026-12-25T05:20:00Z'))
  ai(null)
  assert.doesNotMatch((await say('catat itu')).reply, /Sepatu/)
})

test('jatah hari ini memperhitungkan yang sudah dipakai hari ini, tanpa AI', async () => {
  budget(1_000_000, null)
  spend('2026-12-05', 685_000, '1')
  assert.match((await say('hari ini boleh jajan berapa?')).reply, /Aman sampai Rp45\.000 hari ini[^]*Sisa Rp315\.000 untuk 7 hari/)
  spend('2026-12-25', 20_000, '1')
  assert.match((await say('aku masih bisa jajan berapa hari ini')).reply, /Aman sampai Rp25\.000 lagi hari ini[^]*Sudah terpakai hari ini Rp20\.000/)
  spend('2026-12-25', 100_000, '1')
  assert.match((await say('hari ini boleh jajan berapa')).reply, /Jatah hari ini sudah habis[^]*Mulai besok Rp32\.000/)
  spend('2026-12-25', 500_000, '1')
  assert.match((await say('hari ini boleh jajan berapa')).reply, /Budget sudah lewat[^]*Rp305\.000/)
  assert.equal(calls, 0)
})

test('tanpa budget total, budget kategori digabung tanpa menghitung subkategori dua kali', async () => {
  budget(700_000, '1'); budget(300_000, '1', '2'); budget(700_000, '3')
  spend('2026-12-05', 900_000, '5') // tidak punya budget
  assert.match((await say('hari ini boleh jajan berapa')).reply, /Aman sampai Rp200\.000[^]*Gabungan budget kategori\nSisa Rp1\.400\.000/)
})

test('hari terakhir bulan', async () => {
  mock.timers.setTime(Date.parse('2026-12-31T05:00:00Z'))
  budget(100_000, null)
  assert.match((await say('hari ini boleh jajan berapa')).reply, /Aman sampai Rp100\.000[^]*untuk 1 hari/)
  spend('2026-12-31', 100_000)
  assert.match((await say('hari ini boleh jajan berapa')).reply, /Budget sudah habis/)
})

test('belum ada budget: dibanding kebiasaan dan dikatakan bukan budget', async () => {
  spend('2026-09-01', 600_000); spend('2026-10-05', 600_000); spend('2026-11-05', 600_000); spend('2026-12-05', 200_000)
  const { reply } = await say('kalau beli sepatu 500rb masih aman?')
  assert.match(reply, /Di atas kebiasaan[^]*Rp200\.000 → \*Rp700\.000\*[^]*Biasanya Rp600\.000[^]*bukan budget/)
  db.tables.transactions = []
  assert.match((await say('kalau beli sepatu 500rb masih aman?')).reply, /Belum bisa dinilai/)
})

test('kategori tidak jelas tidak pernah dinilai aman dari budget kategori', async () => {
  budget(9_000_000, '1')
  ai([{ do: 'advise', amount: 500000, item: 'zzz' }])
  assert.doesNotMatch((await say('kalau beli zzz 500rb aman?')).reply, /Aman/)
})

test('mata uang dipisah', async () => {
  budget(9_000_000, null); budget(3000, null, null, 'JPY')
  ai([{ ...shoes, amount: 5000, currency: 'JPY' }])
  assert.match((await say('kalau beli sepatu 5000 yen aman?')).reply, /Lewat ¥2\.000/)
})

test('bulan lain tidak dijawab dengan angka bulan ini', async () => {
  budget(9_000_000, null)
  ai([{ ...shoes, month: '2027-01' }])
  assert.doesNotMatch((await say('kalau bulan depan beli sepatu 500rb aman?')).reply, /Aman|Rp/)
})

test('AI mati: pertanyaan sederhana tetap dihitung, yang rumit jujur', async () => {
  ai(null)
  budget(900_000, null)
  const { reply } = await say('kalau beli sepatu 500rb masih aman?', false)
  assert.match(reply, /Sepatu\* · \*Rp500\.000[^]*Sisa Rp900\.000 → \*Rp400\.000/)
  assert.match(reply, /CATAT ITU/)
  assert.match((await say('kalau beli hp 2 juta aman?')).reply, /Lewat Rp1\.100\.000/)
  for (const m of ['kalau beli sepatu 500rb dan tas 300rb aman?', 'kalau bulan depan beli sepatu 500rb aman?', 'cukup gak buat cicilan 3x 500rb']) assert.match((await say(m)).reply, /sedang penuh/, m)
  assert.deepEqual(db.money(), [])
})

test('lebih dari 1.000 transaksi tetap terhitung semua', async () => {
  budget(2_000_000, null)
  for (let i = 0; i < 1500; i++) spend('2026-12-10', 1000)
  assert.match((await say('kalau beli sepatu 500rb masih aman?')).reply, /Sisa Rp500\.000 → \*Rp0\*/)
})

test('pertanyaan tidak pernah terbaca sebagai pengeluaran tanpa AI', async () => {
  ai(null)
  for (const m of ['sanggup gak ya beli hp 3 juta bulan depan', 'worth it gak hp 3 juta', 'kopi 18k?', 'beli tas 300rb gimana']) {
    assert.doesNotMatch((await say(m)).reply, /Cek dulu/, m)
  }
})
