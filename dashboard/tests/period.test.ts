import assert from 'node:assert/strict'
import test from 'node:test'
import { buckets, parsePeriod, periodLabel, periodQuery, previousPeriod } from '../lib/period.ts'

const TODAY = '2026-12-25'
const p = (from?: string, to?: string) => parsePeriod({ from, to }, TODAY)

test('default adalah bulan berjalan', () => {
  assert.deepEqual(p(), { from: '2026-12-01', to: '2026-12-31', mode: 'month' })
  assert.deepEqual(p('ngawur', '2026-99'), p())
})

test('rentang bulan bebas, urutan terbalik dibetulkan', () => {
  assert.deepEqual(p('2026-07', '2026-12'), { from: '2026-07-01', to: '2026-12-31', mode: 'month' })
  assert.deepEqual(p('2026-12', '2026-07'), p('2026-07', '2026-12'))
  assert.deepEqual(p('2026-02'), { from: '2026-02-01', to: '2026-02-28', mode: 'month' })
})

test('masa depan dan rentang di atas 24 bulan dipotong', () => {
  assert.deepEqual(p('2026-11', '2027-05'), p('2026-11', '2026-12'))
  assert.deepEqual(p('2020-01', '2026-12'), p('2025-01', '2026-12'))
  assert.equal(p('2026-12-20', '2027-01-05').to, TODAY)
  assert.deepEqual(p('2028-01', '2028-02'), p())
  assert.deepEqual(p('2020-01-01', '2026-12-25'), { from: '2025-01-01', to: TODAY, mode: 'day' })
})

test('tanggal yang tidak ada ditolak', () => {
  assert.deepEqual(p('2026-02-31', '2026-03-05'), p())
})

test('pembanding sama panjang dan dipotong di tanggal yang sama', () => {
  assert.deepEqual(previousPeriod(p('2026-07', '2026-12'), TODAY), { from: '2026-01-01', to: '2026-06-25' })
  assert.deepEqual(previousPeriod(p('2026-09', '2026-11'), TODAY), { from: '2026-06-01', to: '2026-08-31' })
  assert.deepEqual(previousPeriod(parsePeriod({}, '2026-03-31'), '2026-03-31'), { from: '2026-02-01', to: '2026-02-28' })
  assert.deepEqual(previousPeriod(p('2026-12-10', '2026-12-16'), TODAY), { from: '2026-12-03', to: '2026-12-09' })
})

test('batang: harian, mingguan, bulanan', () => {
  assert.equal(buckets(p()).length, 31)
  assert.equal(buckets(p('2026-07', '2026-12')).length, 6)
  assert.equal(buckets(p('2026-07', '2026-12'))[0].kind, 'month')
  const week = buckets(p('2026-10-01', '2026-11-11'))
  assert.equal(week[0].kind, 'week')
  assert.equal(week.length, 6)
  const cut = buckets(p('2026-07-15', '2026-12-10'))
  assert.deepEqual([cut[0].from, cut[0].to, cut.at(-1)!.to], ['2026-07-15', '2026-07-31', '2026-12-10'])
})

test('batang menutup seluruh rentang tanpa celah atau tumpang tindih', () => {
  for (const x of [p('2025-01', '2026-12'), p('2026-10-03', '2026-12-20'), p('2026-01-15', '2026-12-20'), p('2026-02')]) {
    const list = buckets(x)
    assert.equal(list[0].from, x.from)
    assert.equal(list.at(-1)!.to, x.to)
    for (let i = 1; i < list.length; i++) {
      assert.equal(Date.parse(list[i].from) - Date.parse(list[i - 1].to), 86400000)
    }
  }
})

test('label dan query', () => {
  assert.equal(periodLabel(p('2026-07', '2026-12')), 'Jul – Des 2026')
  assert.equal(periodLabel(p('2025-11', '2026-02')), 'Nov 2025 – Feb 2026')
  assert.equal(periodLabel(p()), 'Des 2026')
  assert.equal(periodLabel(p('2026-12-03', '2026-12-09')), '3 – 9 Des 2026')
  assert.deepEqual(p(...periodQuery(p('2026-07', '2026-12'))), p('2026-07', '2026-12'))
  assert.deepEqual(p(...periodQuery(p('2026-12-03', '2026-12-09'))), p('2026-12-03', '2026-12-09'))
})
