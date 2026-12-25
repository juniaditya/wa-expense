import type { AdminClient } from './supabase.ts'
import type { AccountContext, CategoryRecord, CurrencyCode } from './types.ts'
import type { ReportQuery } from './plan-types.ts'
import { shiftYmd, todayYmd } from './date.ts'
import { categoryMaps } from './categories.ts'
import { formatMoney } from './response-formatters.ts'
import { findCategory, findTransactions, type TransactionRow } from './transactions-find.ts'

const DAY = 86_400_000
const toDate = (ymd: string) => new Date(`${ymd}T00:00:00Z`)
const daysBetween = (from: string, to: string) => Math.round((toDate(to).getTime() - toDate(from).getTime()) / DAY) + 1
const monthEnd = (ymd: string) => {
  const [y, m] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

function dateText(ymd: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('id-ID', { ...options, timeZone: 'UTC' }).format(toDate(ymd))
}

export function rangeLabel(from: string, to: string, today: string): string {
  const full: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }
  if (from === to) {
    if (from === today) return `hari ini · ${dateText(from, full)}`
    if (from === shiftYmd(today, -1)) return `kemarin · ${dateText(from, full)}`
    return dateText(from, full)
  }
  if (from.endsWith('-01') && to === monthEnd(from)) return dateText(from, { month: 'long', year: 'numeric' })
  if (from.endsWith('-01-01') && to === `${from.slice(0, 4)}-12-31`) return from.slice(0, 4)
  if (from.endsWith('-01') && to === monthEnd(to)) {
    return `${dateText(from, { month: 'short', year: from.slice(0, 4) === to.slice(0, 4) ? undefined : 'numeric' })}–${dateText(to, { month: 'short', year: 'numeric' })}`
  }
  return `${dateText(from, { day: 'numeric', month: 'short', year: from.slice(0, 4) === to.slice(0, 4) ? undefined : 'numeric' })}–${dateText(to, full)}`
}

/** Bulan yang belum selesai dibandingkan dengan jumlah hari yang sama, bukan dengan bulan penuh. */
export function alignComparison(from: string, to: string, vsFrom: string, vsTo: string, today: string) {
  if (today < from || today >= to) return { from, to, vsFrom, vsTo }
  const matching = shiftYmd(vsFrom, daysBetween(from, today) - 1)
  return { from, to: today, vsFrom, vsTo: matching < vsTo ? matching : vsTo }
}

function byCurrency(rows: TransactionRow[]) {
  const groups = new Map<CurrencyCode, TransactionRow[]>()
  for (const row of rows) groups.set(row.currency_code, [...(groups.get(row.currency_code) || []), row])
  return groups
}

const sum = (rows: TransactionRow[]) => rows.reduce((total, row) => total + Number(row.amount || 0), 0)

function sortRows(rows: TransactionRow[], sort: ReportQuery['sort']) {
  const time = (row: TransactionRow) => `${row.occurred_on} ${row.created_at || ''}`
  return [...rows].sort((a, b) =>
    sort === 'amount_desc' ? Number(b.amount) - Number(a.amount)
      : sort === 'amount_asc' ? Number(a.amount) - Number(b.amount)
        : sort === 'time_asc' ? time(a).localeCompare(time(b))
          : time(b).localeCompare(time(a)))
}

function renderList(rows: TransactionRow[], query: ReportQuery, categories: CategoryRecord[], title: string) {
  const { byId } = categoryMaps(categories)
  const visible = sortRows(rows, query.sort).slice(0, query.limit)
  const groups = byCurrency(visible)
  const manyDays = new Set(visible.map((row) => row.occurred_on)).size > 1
  const blocks = [...groups].map(([code, items]) => {
    const lines = items.map((row, index) => {
      const category = byId.get(row.subcategory_id)?.name || byId.get(row.category_id)?.name || 'Lainnya'
      const detail = [
        row.merchant && row.item_description ? row.item_description : null,
        category,
        row.payment_method,
        manyDays ? dateText(row.occurred_on, { day: 'numeric', month: 'short' }) : null,
      ].filter(Boolean).join(' · ')
      return `${index + 1}. *${formatMoney(row.amount, code)}* · ${row.merchant || row.item_description || category}\n   ${detail}`
    })
    const all = rows.filter((row) => row.currency_code === code)
    return `${groups.size > 1 ? `*${code}*\n` : ''}${lines.join('\n\n')}\n\n*Total ${formatMoney(sum(all), code)}*\n${all.length} transaksi`
  })
  return `📊 *${title}*\n\n${blocks.join('\n\n')}${rows.length > visible.length ? `\n\nMenampilkan ${visible.length} dari ${rows.length} transaksi.` : ''}`
}

function renderRanking(rows: TransactionRow[], limit: number, title: string, nameOf: (row: TransactionRow) => string | null) {
  const groups = byCurrency(rows)
  const blocks = [...groups].flatMap(([code, items]) => {
    const totals = new Map<string, { name: string; total: number; count: number }>()
    for (const row of items) {
      const name = nameOf(row)
      if (!name) continue
      const entry = totals.get(name.toLowerCase()) || { name, total: 0, count: 0 }
      entry.total += Number(row.amount || 0)
      entry.count += 1
      totals.set(name.toLowerCase(), entry)
    }
    if (!totals.size) return []
    const lines = [...totals.values()].sort((a, b) => b.total - a.total).slice(0, limit)
      .map((x, i) => `${i + 1}. ${x.name} — ${formatMoney(x.total, code)} (${x.count}x)`)
    return [`${groups.size > 1 ? `*${code}*\n` : ''}${lines.join('\n')}`]
  })
  return blocks.length ? `📊 *${title}*\n\n${blocks.join('\n\n')}` : `📊 *${title}*\n\nBelum ada data.`
}

export async function runReport(
  supabase: AdminClient,
  account: AccountContext,
  query: ReportQuery,
  categories: CategoryRecord[],
): Promise<string> {
  const today = todayYmd(account.account.timezone)
  const scope = findCategory(categories, query.find.category, query.find.sub)
  const scopeText = [scope.sub?.name || scope.category?.name || query.find.category, query.find.text, query.find.payment]
    .filter(Boolean).join(' · ')
  const suffix = scopeText ? ` · ${scopeText}` : ''
  const load = (from: string | null, to: string | null) =>
    findTransactions(supabase, account, { ...query.find, from, to }, categories)

  if (query.metric === 'recent') {
    const rows = (await load(null, null)).slice(0, query.limit)
    if (!rows.length) return `📊 *Belum ada pengeluaran${suffix}*`
    return renderList(rows, { ...query, sort: 'time_desc' }, categories, `${rows.length} transaksi terakhir${suffix}`)
  }

  if (query.metric === 'compare' && query.vs_from && query.vs_to) {
    const r = alignComparison(query.from, query.to, query.vs_from, query.vs_to, today)
    const [current, before] = await Promise.all([load(r.from, r.to), load(r.vsFrom, r.vsTo)])
    const codes = [...new Set([...current, ...before].map((row) => row.currency_code as CurrencyCode))]
    if (!codes.length) return `📊 *Belum ada data untuk dibandingkan${suffix}*`
    const blocks = codes.map((code) => {
      const a = sum(current.filter((row) => row.currency_code === code))
      const b = sum(before.filter((row) => row.currency_code === code))
      const change = b > 0 ? ((a - b) / b) * 100 : null
      return `${codes.length > 1 ? `*${code}*\n` : ''}${rangeLabel(r.from, r.to, today)}\n*${formatMoney(a, code)}*\n\n` +
        `${rangeLabel(r.vsFrom, r.vsTo, today)}\n*${formatMoney(b, code)}*` +
        (change === null ? '' : `\n\n${change > 0 ? '🔺 Naik' : change < 0 ? '🔻 Turun' : 'Sama,'} ${Math.abs(change).toFixed(1)}%`)
    })
    return `📊 *Perbandingan${suffix}*\n\n${blocks.join('\n\n')}`
  }

  const rows = await load(query.from, query.to)
  const title = `${rangeLabel(query.from, query.to, today)}${suffix}`
  if (!rows.length) return `📊 *Belum ada pengeluaran*\n\n${title}`

  if (query.metric === 'list') return renderList(rows, query, categories, `Pengeluaran ${title}`)
  if (query.metric === 'top_categories') {
    const { byId } = categoryMaps(categories)
    return renderRanking(rows, query.limit, `Kategori terbesar ${title}`, (row) => byId.get(row.category_id)?.name || 'Lainnya')
  }
  if (query.metric === 'top_merchants') {
    return renderRanking(rows, query.limit, `Merchant terbesar ${title}`, (row) => row.merchant || null)
  }
  if (query.metric === 'largest') {
    const top = [...byCurrency(rows).values()].flatMap((items) => sortRows(items, 'amount_desc').slice(0, 1))
    const { byId } = categoryMaps(categories)
    const lines = top.map((row) => {
      const category = byId.get(row.category_id)?.name || 'Lainnya'
      const detail = [row.merchant && row.item_description ? row.item_description : null, category, row.payment_method, dateText(row.occurred_on, { day: 'numeric', month: 'short' })]
      return `*${formatMoney(row.amount, row.currency_code)}* · ${row.merchant || row.item_description || category}\n${detail.filter(Boolean).join(' · ')}`
    })
    return `💸 *Terbesar ${title}*\n\n${lines.join('\n\n')}`
  }

  const lastDay = query.to > today && query.from <= today ? today : query.to
  const days = daysBetween(query.from, lastDay)
  const lines = [...byCurrency(rows)].map(([code, items]) => {
    if (query.metric === 'count') return `*${items.length}x* · total ${formatMoney(sum(items), code)}`
    if (query.metric === 'average') return `*${formatMoney(sum(items) / days, code)}* per hari\n${formatMoney(sum(items), code)} dalam ${days} hari`
    return `*${formatMoney(sum(items), code)}*\n${items.length} transaksi`
  })
  const head = query.metric === 'count' ? 'Jumlah transaksi' : query.metric === 'average' ? 'Rata-rata' : 'Pengeluaran'
  return `📊 *${head} ${title}*\n\n${lines.join('\n\n')}`
}
