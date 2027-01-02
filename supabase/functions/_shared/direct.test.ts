import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { fakeDb } from './fake-db.ts'

const env: Record<string, string> = {}
;(globalThis as any).Deno = { env: { get: (k: string) => env[k] } }
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-25T05:00:00Z') })
mock.method(console, 'error', () => {})
const { respond, respondReceipt, selectTransaction } = await import('./assistant.ts')

const categories = [
  ['1', null, 'Makanan & Minuman'], ['2', '1', 'Kopi & Kafe'], ['3', null, 'Transportasi'], ['5', null, 'Kesehatan'], ['6', '3', 'Bensin & BBM'],
].map(([id, parent_id, name]) => ({ id, parent_id, name, account_id: null, slug: `s${id}`, is_active: true }))
const rule = (term: string, category_id: string, subcategory_id: string | null) => ({ term, category_id, subcategory_id, match_type: 'contains', is_active: true, account_id: null, priority: 1, confidence: 1 })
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
const say = (message: string, extra = {}) => respond(db.client, { account, message, messageLogId: `log${++log}`, web: false, ...extra })
const active = () => db.tables.transactions.filter((t) => !t.deleted_at)
const added = () => active().slice(1).map((t) => [t.item_description, t.amount])
const waiting = () => db.tables.conversation_state?.[0]?.pending_data?.plan?.items || []

beforeEach(() => {
  mock.timers.setTime(Date.parse('2026-12-25T05:00:00Z'))
  calls = []
  db = fakeDb({
    categories: [...categories] as any, merchant_rules: [], recurring_bills: [],
    keyword_rules: [rule('kopi', '1', '2'), rule('bensin', '3', '6')],
    transactions: [{ id: 't1', account_id: 'a', amount: 25000, currency_code: 'IDR', merchant: 'Warteg', item_description: null, payment_method: null, category_id: '1', subcategory_id: null, occurred_on: '2026-12-20', created_at: '2026-12-20T03:00:00Z', deleted_at: null }],
    budgets: [{ id: 'b1', account_id: 'a', currency_code: 'IDR', category_id: '1', subcategory_id: null, period_type: 'monthly', period_start: '2026-12-01', period_end: '2026-12-31', amount: 1000000 }],
  })
  ai([])
})

test('ketikan langsung tersimpan, tanpa YA dan tanpa AI', async () => {
  const { reply, quickReplies } = await say('kopi 18k, bensin 50k')
  assert.match(reply, /Tercatat[^]*1\. \*Kopi\*[^]*2\. \*Bensin\*[^]*Total Rp68\.000[^]*yang pertama 20k.*UNDO/)
  assert.equal(quickReplies[0].value, 'undo')
  assert.deepEqual(added(), [['Kopi', 18000], ['Bensin', 50000]])
  assert.equal(waiting().length, 0)
  assert.match((await say('ya')).reply, /tidak perlu balas YA/)
  assert.equal(active().length, 3)
  assert.equal(calls.length, 0)
})

test('perbaikan langsung sesuai nomor yang ditampilkan', async () => {
  await say('kopi 18k, bensin 50k')
  assert.match((await say('yang pertama 20k')).reply, /Diperbaiki[^]*Rp18\.000 → \*Rp20\.000\*/)
  await say('nomor 2 jadi 45k')
  assert.deepEqual(added(), [['Kopi', 20000], ['Bensin', 45000]])
  assert.match((await say('buang nomor 1')).reply, /Terhapus[^]*Kopi/)
  assert.deepEqual(added(), [['Bensin', 45000]])
  await say('kopi 18k')
  await say('jadi 19k')
  assert.deepEqual(added(), [['Bensin', 45000], ['Kopi', 19000]])
  assert.equal(calls.length, 0)
})

test('undo dan batal membatalkan yang baru dicatat, tidak pernah lebih jauh', async () => {
  await say('kopi 18k')
  await say('bensin 50k')
  assert.match((await say('undo')).reply, /Tidak jadi dicatat[^]*Bensin/)
  assert.deepEqual(added(), [['Kopi', 18000]])
  assert.match((await say('undo')).reply, /Cek dulu[^]*Hapus \*Kopi\*/)
  await say('batal')
  assert.match((await say('batal')).reply, /Tidak ada yang berubah/)
  assert.equal(active().length, 2)
  await say('bensin 50k')
  assert.match((await say('ga jadi')).reply, /Tidak jadi dicatat/)
  await say('bensin 50k')
  assert.match((await say('tidak')).reply, /Tidak ada yang berubah/)
  mock.timers.setTime(Date.parse('2026-12-25T06:00:00Z'))
  assert.match((await say('batal')).reply, /Tidak ada yang berubah/)
  assert.equal(active().length, 3)
})

test('dua undo bersamaan hanya membatalkan satu penyimpanan', async () => {
  await say('kopi 18k'); await say('bensin 50k')
  await Promise.all([say('undo'), say('undo')])
  assert.deepEqual(added(), [['Kopi', 18000]])
})

test('undo setelah perubahan lain ditanyakan dulu', async () => {
  await say('kopi 18k')
  ai([{ do: 'edit', find: { text: 'warteg' }, set: { amount: 30000 } }])
  assert.match((await say('warteg harusnya 30rb')).reply, /Cek dulu/)
  await say('ya')
  assert.match((await say('undo')).reply, /Cek dulu/)
  assert.equal(active().length, 2)
})

test('kategori belum jelas: hanya itu yang ditanya, lalu langsung tersimpan', async () => {
  ai([{ do: 'record', amount: 90000, item: 'zzz' }, { do: 'record', amount: 18000, item: 'kopi' }])
  const { reply } = await say('zzz itu ya 90rb terus kopi 18k')
  assert.match(reply, /Tercatat[^]*Kopi[^]*Masuk kategori apa[^]*Zzz[^]*Transportasi/)
  assert.doesNotMatch(reply, /Balas \*YA\*/)
  assert.deepEqual(added(), [['Kopi', 18000]])
  assert.match((await say('ya')).reply, /Kategorinya belum jelas/)
  assert.match((await say('kesehatan')).reply, /Tercatat[^]*Zzz/)
  assert.deepEqual([active().at(-1)!.amount, active().at(-1)!.category_id, waiting().length], [90000, '5', 0])
})

test('beberapa kategori belum jelas diselesaikan satu per satu', async () => {
  ai([{ do: 'record', amount: 90000, item: 'zzz' }, { do: 'record', amount: 5000, item: 'qqq' }])
  await say('zzz itu ya 90rb terus qqq 5rb')
  assert.match((await say('nomor 2 ganti transportasi')).reply, /Tercatat[^]*Qqq[^]*Masuk kategori apa[^]*Zzz/)
  await say('batal')
  assert.deepEqual(added(), [['Qqq', 5000]])
})

test('pesan campuran: catat dulu, jawaban sudah menghitungnya, hapus tetap ditanya', async () => {
  ai([{ do: 'budget_view', category: 'Makanan & Minuman' }, { do: 'record', amount: 18000, item: 'kopi' }, { do: 'delete', find: { text: 'warteg' } }])
  const { reply } = await say('sisa budget makan, terus kopi 18k, hapus warteg')
  assert.match(reply, /Tercatat[^]*Sisa \*Rp957\.000[^]*Cek dulu[^]*Hapus \*Warteg\*/)
  assert.equal(active().length, 2)
  await say('ya')
  assert.deepEqual(active().map((t) => t.item_description), ['Kopi'])
})

test('ubah dan hapus catatan lama, budget, dan mata uang tetap menunggu YA', async () => {
  const cases: Array<[string, unknown[]]> = [
    ['warteg harusnya 30rb', [{ do: 'edit', find: { text: 'warteg' }, set: { amount: 30000 } }]],
    ['hapus warteg', [{ do: 'delete', find: { text: 'warteg' } }]],
    ['budget kesehatan 100rb', [{ do: 'budget_set', category: 'Kesehatan', amount: 100000 }]],
    ['ganti mata uang yen', []],
    ['ingatkan kos 1,5jt tiap tanggal 1', []],
  ]
  for (const [message, actions] of cases) {
    ai(actions)
    assert.match((await say(message)).reply, /belum disimpan/i, message)
    await say('batal')
  }
  assert.deepEqual(db.money(), [])
})

test('voice note dan foto struk tetap diperlihatkan dulu; ketikan lain tidak ikut menunggu', async () => {
  assert.match((await say('kopi 18k', { review: true })).reply, /Cek dulu/)
  await respondReceipt(db.client, { account, message: 'Foto struk', messageLogId: 'foto', web: false }, { amount: 85000, currency: 'IDR', merchant: 'Kopi Tuku', item: null, payment: null, date: '2026-12-23' })
  assert.deepEqual(db.money(), [])
  assert.match((await say('bensin 50k')).reply, /Tercatat[^]*Bensin[^]*2 hal masih menunggu/)
  assert.equal(active().length, 2)
  await say('ya')
  assert.equal(active().length, 4)
})

test('AI melihat yang baru dicatat dan memperbaiki nomor yang benar', async () => {
  await say('kopi 18k, bensin 50k')
  ai([{ do: 'edit', find: { recent: 2 }, set: { amount: 45000 } }])
  assert.match((await say('eh bensinnya 45rb')).reply, /Diperbaiki/)
  assert.match(calls[0].messages[1].content, /BARU DICATAT[^]*1\. Kopi[^]*2\. Bensin/)
  assert.deepEqual(added(), [['Kopi', 18000], ['Bensin', 45000]])
  mock.timers.setTime(Date.parse('2026-12-25T05:30:00Z'))
  await say('eh bensinnya 40rb')
  assert.doesNotMatch(calls.at(-1).messages[1].content, /BARU DICATAT/)
  assert.deepEqual(added(), [['Kopi', 18000], ['Bensin', 45000]])
})

test('transaksi yang dipilih dari Analitik tidak tertukar dengan yang baru dicatat', async () => {
  await say('kopi 18k')
  await selectTransaction(db.client, account, 't1')
  assert.match((await say('jadi 27k')).reply, /Cek dulu[^]*Rp25\.000 → \*Rp27\.000/)
  assert.deepEqual(added(), [['Kopi', 18000]])
})

test('pertanyaan, gaji orang lain, dan rencana tidak pernah tercatat', async () => {
  ai(null)
  for (const message of ['kalau beli sepatu 500rb masih aman?', 'gaji pembantu 500rb', 'mau beli kopi 18k', 'patungan makan 150rb']) {
    assert.doesNotMatch((await say(message)).reply, /Tercatat/, message)
  }
  assert.deepEqual(db.money(), [])
})

test('gagal menyimpan: jujur, menunggu, dan YA mencoba lagi sekali saja', async () => {
  Object.assign(db.fail, { table: 'transactions', op: 'upsert' })
  assert.match((await say('kopi 18k')).reply, /belum tersimpan[^]*YA/)
  assert.equal(active().length, 1)
  db.fail.table = ''
  assert.match((await say('ya')).reply, /Tersimpan/)
  assert.deepEqual(added(), [['Kopi', 18000]])
})

test('pesan bersamaan semuanya tersimpan; pesan yang sama tidak dua kali', async () => {
  await Promise.all([say('kopi 18k'), say('bensin 50k'), say('kopi 20k')])
  assert.equal(active().length, 4)
  const again = () => respond(db.client, { account, message: 'kopi 9k', messageLogId: 'sama', web: false })
  await again(); await again()
  assert.equal(active().length, 5)
})

test('kata sambung bukan nama barang', async () => {
  await say('kopi 18k'); await say('sama kopi susu 12rb'); await say('terus bensin 50k')
  assert.deepEqual(added().map(([name]) => name), ['Kopi', 'Kopi Susu', 'Bensin'])
  assert.equal(calls.length, 0)
})

test('tanggal baru yang salah masuk ke pencarian tetap mengenai yang baru dicatat', async () => {
  await say('kopi 18k, bensin 50k')
  ai([{ do: 'edit', find: { text: 'kopi', from: '2026-12-24', to: '2026-12-24' }, set: { date: '2026-12-24' } }])
  assert.match((await say('kopinya kemarin deh')).reply, /Diperbaiki[^]*kemarin/)
  assert.deepEqual(active().slice(1).map((t) => t.occurred_on), ['2026-12-24', '2026-12-25'])
})
