import assert from 'node:assert/strict'
import test from 'node:test'

;(globalThis as any).Deno = { env: { get: () => undefined } }
const { handleBudgetCommand, setBudgetFromDashboard, deleteBudgetFromDashboard } = await import('./budgets.ts')

const categories = [['1', null, 'Makanan & Minuman'], ['2', '1', 'Kopi & Kafe'], ['3', null, 'Kesehatan']]
  .map(([id, parent_id, name]) => ({ id, parent_id, name, account_id: null, slug: id, is_active: true }))
const account = { account: { id: 'a', timezone: 'Asia/Jakarta' }, phone: { id: 'p' }, activeCurrency: 'IDR' } as any

function fake(existing: unknown = null) {
  const writes: any[] = []
  const from = (table: string) => {
    let op = 'select'
    let value: unknown
    const filters: any[] = []
    const query: any = new Proxy({}, {
      get(_, key: string) {
        if (key === 'then') return (resolve: any) => {
          if (op !== 'select') writes.push({ table, op, value, filters })
          resolve({ data: table === 'categories' ? categories : table === 'budgets' ? existing : null, error: null })
        }
        return (...args: any[]) => {
          if (['insert', 'update', 'delete'].includes(key)) { op = key; value = args[0] }
          else if (['eq', 'is'].includes(key)) filters.push(args)
          return query
        }
      },
    })
    return query
  }
  return { client: { from } as any, writes }
}

test('kategori tak dikenal bertanya balik dan tidak menyentuh budget total', async () => {
  for (const message of ['buat budget gym 300rb bulan ini', 'buat budget gym total 300rb', 'buat budget 300rb']) {
    const db = fake({ id: 'total' })
    assert.match((await handleBudgetCommand(db.client, account, message))!, /kategori apa/i)
    assert.deepEqual(db.writes, [])
  }
})

test('budget total tetap bisa dibuat kalau diminta', async () => {
  for (const message of ['buat budget total 3jt', 'buat budget semua pengeluaran 3jt', 'buat total budget 3jt']) {
    const db = fake()
    await handleBudgetCommand(db.client, account, message)
    assert.equal(db.writes[0].op, 'insert')
    assert.equal(db.writes[0].value.category_id, null)
    assert.equal(db.writes[0].value.amount, 3_000_000)
  }
})

test('budget kategori lewat chat tetap bekerja', async () => {
  const db = fake()
  await handleBudgetCommand(db.client, account, 'buat budget makan 1jt bulan ini')
  assert.equal(db.writes[0].value.category_id, '1')
})

test('dashboard menyimpan ke kategori yang tepat, baru maupun lama', async () => {
  const input = { category: 'Makanan & Minuman', subcategory: 'Kopi & Kafe', amount: 250000, month: '2026-12', currency: 'IDR' }
  const created = fake()
  await setBudgetFromDashboard(created.client, account, input)
  assert.deepEqual(created.writes[0].value, {
    account_id: 'a', currency_code: 'IDR', category_id: '1', subcategory_id: '2',
    period_type: 'monthly', period_start: '2026-12-01', period_end: '2026-12-31', amount: 250000, repeat_monthly: false,
  })
  const updated = fake({ id: 'b1' })
  await setBudgetFromDashboard(updated.client, account, input)
  assert.equal(updated.writes[0].op, 'update')
  assert.deepEqual(updated.writes[0].filters, [['account_id', 'a'], ['id', 'b1']])
})

test('dashboard menolak masukan salah tanpa menulis apa pun', async () => {
  const good = { category: 'Kesehatan', amount: 1000, month: '2026-12', currency: 'IDR' }
  for (const bad of [{ category: 'Gym' }, { category: undefined }, { category: '' }, { amount: 0 }, { amount: -1 }, { amount: 1.5 }, { amount: '5' }, { amount: 1e15 }, { month: '2026-13' }, { currency: 'USD' }, { subcategory: 'Kopi & Kafe' }]) {
    const db = fake()
    await assert.rejects(setBudgetFromDashboard(db.client, account, { ...good, ...bad }))
    assert.deepEqual(db.writes, [])
  }
})

test('dashboard: category null berarti budget total, hapus hanya budget itu', async () => {
  const db = fake()
  await setBudgetFromDashboard(db.client, account, { category: null, amount: 5, month: '2026-12', currency: 'JPY' })
  assert.equal(db.writes[0].value.category_id, null)
  const removed = fake({ id: 'b9' })
  await deleteBudgetFromDashboard(removed.client, account, { category: 'Kesehatan', month: '2026-12', currency: 'IDR' })
  assert.deepEqual(removed.writes, [{ table: 'budgets', op: 'delete', value: undefined, filters: [['account_id', 'a'], ['id', 'b9']] }])
})

test('ulangi tiap bulan lewat chat', async () => {
  for (const [message, repeat] of [
    ['buat budget makan 1jt tiap bulan', true], ['budget makan 1jt per bulan', true],
    ['ubah budget makan 1jt jangan diulang', false], ['buat budget makan 1jt', false],
  ] as const) {
    const db = fake()
    await handleBudgetCommand(db.client, account, message)
    assert.equal(db.writes[0].value.amount, 1_000_000, message)
    assert.equal(db.writes[0].value.category_id, '1', message)
    assert.equal(db.writes[0].value.repeat_monthly, repeat, message)
  }
  for (const [message, repeat] of [['ulangi budget makan tiap bulan', true], ['stop ulangi budget makan', false]] as const) {
    const db = fake({ id: 'b1' })
    await handleBudgetCommand(db.client, account, message)
    assert.deepEqual(db.writes[0].value, { repeat_monthly: repeat }, message)
  }
  const unknown = fake({ id: 'total' })
  await handleBudgetCommand(unknown.client, account, 'ulangi budget gym tiap bulan')
  assert.deepEqual(unknown.writes, [])
})

test('mengubah nominal tidak mematikan pengulangan, budget baru mengikuti bulan sebelumnya', async () => {
  const kept = fake({ id: 'b1' })
  await handleBudgetCommand(kept.client, account, 'ubah budget makan 2jt')
  assert.deepEqual(kept.writes[0].value, { amount: 2_000_000 })
  const inherited = fake({ repeat_monthly: true })
  await handleBudgetCommand(inherited.client, account, 'buat budget makan bulan depan 2jt')
  assert.equal(inherited.writes[0].value.repeat_monthly, true)
})
