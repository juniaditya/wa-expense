import assert from 'node:assert/strict'
import test from 'node:test'
import { budgetScope, budgetStatus, forecast, inScope, perDay, spentFor, suggestions, withRepeats } from '../lib/budget.ts'

const b = (category: string | null, amount: number, subcategory: string | null = null) => ({ category, subcategory, amount })
const t = (category: string | null, amount: number, date = '2026-12-05', subcategory: string | null = null) => ({ category, subcategory, amount, date })

test('budget total dipakai apa adanya, tidak ditambah budget kategori', () => {
  const scope = budgetScope([b(null, 3000), b('Makan', 1000)])
  assert.equal(scope.limit, 3000)
  assert.equal(inScope(t('Apa saja', 1), scope), true)
  assert.equal(inScope(t(null, 1), scope), true)
})

test('tanpa budget total: jumlah kategori, subkategori tidak dihitung dua kali', () => {
  const scope = budgetScope([b('Makan', 1000), b('Makan', 300, 'Kopi'), b('Transport', 500, 'Bensin')])
  assert.equal(scope.limit, 1500)
  assert.equal(inScope(t('Makan', 1, undefined, 'Kopi'), scope), true)
  assert.equal(inScope(t('Transport', 1, undefined, 'Bensin'), scope), true)
  assert.equal(inScope(t('Transport', 1, undefined, 'Ojek'), scope), false)
  assert.equal(inScope(t('Hiburan', 1), scope), false)
})

test('tanpa budget sama sekali limit null', () => {
  assert.equal(budgetScope([]).limit, null)
})

test('pemakaian per budget', () => {
  const rows = [t('Makan', 100, undefined, 'Kopi'), t('Makan', 50), t('Lain', 9)]
  assert.equal(spentFor(b('Makan', 1), rows), 150)
  assert.equal(spentFor(b('Makan', 1, 'Kopi'), rows), 100)
  assert.equal(spentFor(b(null, 1), rows), 159)
})

test('status', () => {
  const now = { month: '2026-12', today: '2026-12-25' }
  assert.equal(budgetStatus(101, 100, now.month, now.today), 'over')
  assert.equal(budgetStatus(100, 100, now.month, now.today), 'fast')
  assert.equal(budgetStatus(85, 100, now.month, now.today), 'fast')
  assert.equal(budgetStatus(80, 100, now.month, now.today), 'near')
  assert.equal(budgetStatus(60, 100, now.month, now.today), 'ok')
  assert.equal(budgetStatus(40, 100, '2026-12', '2026-12-02'), 'ok', 'awal bulan belum dinilai lajunya')
  assert.equal(budgetStatus(90, 100, '2026-11', now.today), 'ok', 'bulan lalu yang tidak lewat adalah aman')
})

test('aman per hari menghitung hari ini dan tidak pernah negatif', () => {
  assert.equal(perDay(700, '2026-12', '2026-12-25'), 100)
  assert.equal(perDay(-5, '2026-12', '2026-12-25'), 0)
  assert.equal(perDay(700, '2026-11', '2026-12-25'), null)
  assert.equal(perDay(310, '2027-01', '2026-12-25'), null)
})

test('perkiraan mulai tanggal 5', () => {
  assert.equal(forecast(100, '2026-12', '2026-12-04'), null)
  assert.equal(forecast(100, '2026-12', '2026-12-10'), 310)
  assert.equal(forecast(100, '2026-11', '2026-12-10'), null)
})

test('saran: rata-rata 3 bulan sebelumnya, tanpa yang sudah punya budget', () => {
  const rows = [t('Hadiah', 300, '2026-11-02'), t('Hadiah', 300, '2026-09-02'), t('Hadiah', 999, '2026-12-02'), t('Makan', 900, '2026-10-01'), t(null, 5000, '2026-10-01'), t('Tua', 9999, '2026-08-31')]
  assert.deepEqual(suggestions(rows, [b('Makan', 1)], '2026-12'), [{ category: 'Hadiah', average: 200 }])
})

test('budget berulang muncul di bulan berikutnya tanpa menimpa yang sudah diatur', () => {
  const item = (category: string | null, month: string, repeat: boolean) => ({ category, subcategory: null, amount: 1, month, repeat })
  const rows = [item('A', '2026-12', true), item('B', '2026-12', false), item('C', '2026-12', true), item('C', '2027-01', false), item('D', '2026-11', true), item('D', '2026-12', false)]
  const added = (month: string) => withRepeats(rows, month, '2026-12-25').filter((row) => row.planned).map((row) => row.category)
  assert.deepEqual(added('2027-01'), ['A'])
  assert.deepEqual(added('2026-12'), [])
  assert.deepEqual(added('2026-11'), [])
})
