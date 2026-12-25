import assert from 'node:assert/strict'
import test from 'node:test'
import { compactMoney } from '../lib/money.ts'
import { treemap } from '../lib/treemap.ts'

test('luas kotak sebanding dengan nilai', () => {
  const tiles = treemap([50, 25, 15, 10].map((value, i) => ({ name: String(i), value })))
  for (const tile of tiles) assert.ok(Math.abs(tile.w * tile.h / 100 - tile.value) < 1e-9)
})

test('angka ringkas', () => {
  assert.equal(compactMoney(25_000, 'IDR'), '25rb')
  assert.equal(compactMoney(2_480_000, 'IDR'), '2,5jt')
  assert.equal(compactMoney(999_900, 'IDR'), '1jt')
  assert.equal(compactMoney(850, 'JPY'), '¥850')
  assert.equal(compactMoney(-74_000, 'IDR'), '−74rb')
})
