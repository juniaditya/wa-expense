import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchAll } from '../lib/fetch-all.ts'

const source = Array.from({ length: 2345 }, (_, id) => ({ id }))
const server = (cap: number) => async (from: number, to: number) => ({
  data: source.slice(from, Math.min(to + 1, from + cap)), count: source.length, error: null,
})

test('mengambil semua baris, juga saat server membatasi lebih kecil dari permintaan', async () => {
  assert.deepEqual(await fetchAll(server(1000)), source)
  assert.deepEqual(await fetchAll(server(300)), source)
})

test('gagal di tengah dilempar, bukan hasil yang kurang', async () => {
  const flaky = async (from: number, to: number) => from ? { data: null, count: null, error: new Error('putus') } : server(1000)(from, to)
  await assert.rejects(fetchAll(flaky), /putus/)
})
