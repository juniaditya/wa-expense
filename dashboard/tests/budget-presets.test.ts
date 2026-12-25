import assert from 'node:assert/strict'
import test from 'node:test'
import { budgetPresets, stepBudget } from '../lib/budget-presets.ts'
import { compactMoney } from '../lib/money.ts'

test('pilihan cepat memakai kebiasaan, tanpa nol atau kembar', () => {
  assert.deepEqual(budgetPresets([640_000, 676_000, 724_000], 'IDR', false).map((p) => p.amount), [680_000, 720_000, 500_000, 1_000_000, 2_000_000])
  assert.deepEqual(budgetPresets([0, 0, 0], 'IDR', false).map((p) => p.amount), [500_000, 1_000_000, 2_000_000])
  assert.deepEqual(budgetPresets([500_000, 500_000, 500_000], 'IDR', false).map((p) => p.label), ['Rata-rata', '', ''])
  assert.deepEqual(budgetPresets([0, 0, 0], 'JPY', false).map((p) => p.amount), [10_000, 50_000, 100_000])
})

test('nominal yang diisi sama dengan yang tertulis di tombol', () => {
  const read = (label: string) => {
    const [, digits, unit] = label.match(/([\d,]+)(jt|rb)?$/)!
    return Math.round(Number(digits.replace(',', '.')) * (unit === 'jt' ? 1e6 : unit === 'rb' ? 1e3 : 1))
  }
  for (const currency of ['IDR', 'JPY']) {
    for (let value = 700; value < 90_000_000; value = Math.round(value * 1.037)) {
      const { amount } = budgetPresets([value, value, value], currency, true)[0]
      assert.equal(read(compactMoney(amount, currency)), amount, `${currency} ${value}`)
    }
  }
})

test('tambah dan kurang berhenti di kelipatan', () => {
  assert.equal(stepBudget(680_000, 50_000, 1), 700_000)
  assert.equal(stepBudget(680_000, 50_000, -1), 650_000)
  assert.equal(stepBudget(700_000, 50_000, -1), 650_000)
  assert.equal(stepBudget(30_000, 50_000, -1), 0)
})
