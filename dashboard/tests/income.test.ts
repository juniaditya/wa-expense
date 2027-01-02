import assert from 'node:assert/strict'
import test from 'node:test'
import { balance, readIncome, readSalary, slipLines } from '../lib/income.ts'

test('sisa dihitung dari gaji bersih', () => {
  assert.deepEqual(balance([{ amount: 200_000 }], 124_000), { total: 200_000, left: 76_000, percent: 62 })
  assert.deepEqual(balance([{ amount: 200_000 }], 199_999).percent, 99)
  assert.deepEqual(balance([{ amount: 200_000 }], 250_000), { total: 200_000, left: -50_000, percent: 125 })
  assert.equal(balance([], 5).percent, 0)
})

test('rincian slip selalu pas dengan kotor dan bersih', () => {
  const lines = slipLines({ amount: 200_000, gross: 260_000, deductions: [{ name: 'Pensiun', amount: 24_000 }] })
  assert.deepEqual(lines, [{ name: 'Pensiun', amount: 24_000 }, { name: 'Lainnya', amount: 36_000 }])
  assert.deepEqual(slipLines({ amount: 200_000, gross: 260_000, deductions: [] }), [{ name: 'Potongan', amount: 60_000 }])
  assert.deepEqual(slipLines({ amount: 200_000, gross: null, deductions: [] }), [])
})

test('data yang aneh tidak merusak halaman', () => {
  assert.deepEqual(readIncome({ id: '1', name: 'Gaji', amount: '5', received_on: '2026-12-25', gross: null, deductions: null }), { id: '1', name: 'Gaji', amount: 5, date: '2026-12-25', gross: null, deductions: [] })
  assert.deepEqual(readSalary(null, 'JPY'), { enabled: false, amount: 0, currency: 'JPY', day: 25 })
})
