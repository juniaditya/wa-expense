import type { AdminClient } from './supabase.ts'
import type { AccountContext, CategoryRecord, CurrencyCode } from './types.ts'
import { type Bill, billStatus, isBillRow, loadBills } from './bills.ts'
import { loadBudgets, monthRange } from './budgets.ts'
import { shiftYmd, todayYmd } from './date.ts'
import { formatMoney } from './response-formatters.ts'
import { findTransactions, type TransactionRow } from './transactions-find.ts'

type Scope = { category: string | null; sub: string | null }
/** bill: pembayaran tagihan rutin, tidak dihitung sebagai kebiasaan belanja harian. */
export type Spend = Scope & { amount: number; date: string; bill?: boolean }
/** Tagihan bulan ini yang belum tercatat dibayar. */
export type Reserve = Scope & { amount: number; name: string }
export type Buy = Scope & { amount: number; label: string }
/** Batas yang dicek. Beberapa cakupan hanya untuk gabungan budget kategori. */
export type Limit = { label: string; amount: number; scopes: Scope[] }

const inScope = (item: Scope, scopes: Scope[]) =>
  scopes.some((scope) => !scope.category || (item.category === scope.category && (!scope.sub || item.sub === scope.sub)))
const sum = (rows: Array<{ amount: number }>) => rows.reduce((total, row) => total + row.amount, 0)
export const toSpend = (rows: TransactionRow[], bills: Bill[]): Spend[] => rows.map((row) => ({
  category: row.category_id, sub: row.subcategory_id, amount: Number(row.amount || 0), date: row.occurred_on,
  bill: bills.some((bill) => isBillRow(bill, row)),
}))
export const monthOf = (ymd: string, delta = 0) => {
  const at = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1 + delta, 1))
  return monthRange(at.getUTCFullYear(), at.getUTCMonth() + 1)
}

export type Check = {
  limit: Limit
  verdict: 'safe' | 'tight' | 'over'
  days: number
  /** Sisa setelah disisihkan untuk tagihan yang belum dibayar. */
  left: number
  reserved: Reserve[]
  after: number
  /** Perkiraan kebutuhan sampai akhir bulan. */
  need: number
  usual: boolean
  spentToday: number
  /** Sisa jatah untuk hari ini saja, sebelum pembelian yang ditanyakan. */
  today: number
}

/** Sisa budget dibanding kebutuhan pada sisa hari yang sama di bulan-bulan sebelumnya. */
export function check(limit: Limit, rows: Spend[], buys: Buy[], today: string, first: string | null, reserves: Reserve[] = []): Check {
  const month = monthOf(today)
  const days = Number(month.end.slice(8)) - Number(today.slice(8)) + 1
  const mine = rows.filter((row) => inScope(row, limit.scopes))
  const between = (from: string, to: string) => sum(mine.filter((row) => !row.bill && row.date >= from && row.date <= to))
  const spentToday = between(today, today)
  const reserved = reserves.filter((item) => inScope(item, limit.scopes))
  const left = limit.amount - sum(mine.filter((row) => row.date >= month.start && row.date <= month.end)) - sum(reserved)
  const after = left - sum(buys.filter((buy) => inScope(buy, limit.scopes)))

  // Sisa hari yang sama, supaya tagihan awal bulan yang sudah dibayar tidak ikut dihitung lagi.
  const tails = [-1, -2, -3].map((delta) => monthOf(today, delta).end)
    .map((end) => ({ from: shiftYmd(end, 1 - days), end }))
    .filter((tail) => first !== null && first <= tail.from)
    .map((tail) => between(tail.from, tail.end))
  const usual = tails.length > 0
  const expected = usual ? tails.reduce((a, b) => a + b, 0) / tails.length : (limit.amount / Number(month.end.slice(8))) * days
  const need = Math.max(0, expected - spentToday)
  return {
    limit, days, left, reserved, after, need, usual, spentToday,
    today: (left + spentToday) / days - spentToday,
    verdict: after < 0 ? 'over' : after < need ? 'tight' : 'safe',
  }
}

/** Tagihan bulan ini yang belum dibayar, supaya sisanya tidak dianggap bebas dipakai. */
export function reservesOf(bills: Bill[], rows: TransactionRow[], currency: CurrencyCode, today: string): Reserve[] {
  const month = monthOf(today)
  return bills.filter((bill) => bill.currency === currency).map((bill) => billStatus(bill, bills, rows, today))
    .filter((item) => item.active && !item.paid && item.due >= month.start && item.due <= month.end)
    .map(({ bill }) => ({ category: bill.category, sub: bill.sub, amount: bill.amount, name: bill.name }))
}

const RANK = { over: 0, tight: 1, safe: 2 }
const tightest = (checks: Check[]) => [...checks].sort((a, b) => RANK[a.verdict] - RANK[b.verdict] || a.after - b.after)[0]

/** Budget yang berlaku untuk pertanyaan ini, dari yang paling sempit sampai total. */
export async function loadLimits(supabase: AdminClient, account: AccountContext, currency: CurrencyCode, today: string, about: Scope[], buying: boolean, categories: CategoryRecord[]): Promise<Limit[]> {
  const name = (id: string | null) => categories.find((c) => c.id === id)?.name
  const all: Limit[] = (await loadBudgets(supabase, account, monthOf(today), currency, { category: null, subcategory: null })).map((row) => ({
    label: name(row.subcategory_id) || name(row.category_id) || 'Semua pengeluaran',
    amount: Number(row.amount || 0),
    scopes: [{ category: row.category_id, sub: row.subcategory_id }],
  }))
  const total = all.find((limit) => !limit.scopes[0].category)
  if (about.some((scope) => scope.category)) return all.filter((limit) => about.some((scope) => inScope(scope, limit.scopes)))
  if (total) return [total]
  // Barang tanpa kategori tidak terhitung di budget kategori mana pun, jadi tidak boleh dinilai "aman" dari sana.
  if (buying) return []
  // Tanpa budget total, budget kategori dijumlahkan; subkategori sudah termasuk induknya.
  const parents = new Set(all.filter((limit) => !limit.scopes[0].sub).map((limit) => limit.scopes[0].category))
  const parts = all.filter((limit) => !limit.scopes[0].sub || !parents.has(limit.scopes[0].category))
  return parts.length ? [{ label: 'Gabungan budget kategori', amount: sum(parts), scopes: parts.flatMap((part) => part.scopes) }] : []
}

/** Bulan penuh sebelum ini yang sudah ada catatannya. */
function usualMonth(rows: Spend[], scopes: Scope[], today: string, first: string | null) {
  const months = [-1, -2, -3].map((delta) => monthOf(today, delta)).filter((month) => first !== null && first <= `${month.start.slice(0, 8)}03`)
  if (!months.length) return null
  return sum(rows.filter((row) => inScope(row, scopes) && months.some((m) => row.date >= m.start && row.date <= m.end))) / months.length
}

/** Semua angka di sini dihitung kode. Tidak ada yang disimpan. */
export async function advise(
  supabase: AdminClient,
  account: AccountContext,
  args: { buys: Buy[]; about: Scope; currency: CurrencyCode; waiting: number },
  categories: CategoryRecord[],
): Promise<string> {
  const { buys, currency } = args
  const today = todayYmd(account.account.timezone)
  const month = monthOf(today)
  const money = (value: number) => formatMoney(value, currency)
  /** Jatah harian dibulatkan ke bawah: lebih mudah dibaca dan tidak pernah melebihi sisa. */
  const daily = (value: number) => { const unit = currency === 'JPY' ? 10 : 1000; return money(value >= unit ? Math.floor(value / unit) * unit : Math.floor(value)) }
  const about: Scope[] = buys.length ? buys : [args.about]
  const label = (scope: Scope) => categories.find((c) => c.id === (scope.sub || scope.category))?.name

  const [limits, found, bills] = await Promise.all([
    loadLimits(supabase, account, currency, today, about, buys.length > 0, categories),
    findTransactions(supabase, account, { from: monthOf(today, -3).start, to: month.end, currency }, categories),
    loadBills(supabase, account),
  ])
  const rows = toSpend(found, bills)
  const reserves = reservesOf(bills, found, currency, today)
  const first = rows.reduce<string | null>((min, row) => min === null || row.date < min ? row.date : min, null)
  const cost = sum(buys)
  const title = buys.length ? `🛍️ ${buys.map((buy) => `*${buy.label}* · *${money(buy.amount)}*`).join('\n🛍️ ')}` : ''
  const note = args.waiting ? `\n\nBelum termasuk ${args.waiting} catatan yang masih menunggu.` : ''

  if (!limits.length) {
    const known = about.filter((scope) => scope.category)
    const scopes = known.length ? known.map((scope) => ({ category: scope.category, sub: null })) : [{ category: null, sub: null }]
    const names = known.length ? [...new Set(scopes.map(label))].join(' + ') : 'semua pengeluaran'
    const spent = sum(rows.filter((row) => row.date >= month.start && inScope(row, scopes)))
    const usual = usualMonth(rows, scopes, today, first)
    const start = title ? `${title}\n` : ''
    const make = `\n\nBuat budget supaya lebih pasti, misalnya *budget ${known.length ? names.split(' + ')[0] : 'total'} ${currency === 'JPY' ? '50000 yen' : '1jt'}*.`
    if (!usual) return `${start}❓ *Belum bisa dinilai*\n\nBelum ada budget untuk ${names}, dan catatan bulan sebelumnya belum cukup.\nTerpakai bulan ini *${money(spent)}*.${make}${note}`
    const over = spent + cost - usual
    return `${start}${over > 0 ? '⚠️ *Di atas kebiasaan*' : '🟢 *Masih di bawah kebiasaan*'}\n\n${names}\n` +
      `Bulan ini ${cost ? `${money(spent)} → *${money(spent + cost)}*` : `*${money(spent)}*`}\nBiasanya ${money(usual)} per bulan\n\n` +
      `Ini kebiasaan, bukan budget.${make}${note}`
  }

  const checks = limits.map((limit) => check(limit, rows, buys, today, first, reserves))
  const held = (item: Check) => item.reserved.length ? `\n🔔 Sudah disisihkan ${money(sum(item.reserved))} untuk ${item.reserved.map((bill) => bill.name).join(', ')}` : ''
  /** Budgetnya sendiri masih ada, tapi habis untuk tagihan yang belum dibayar. */
  const forBills = (item: Check) => item.left < 0 && item.left + sum(item.reserved) >= 0

  if (!buys.length) {
    const main = [...checks].sort((a, b) => a.today - b.today)[0]
    const used = main.spentToday ? `\nSudah terpakai hari ini ${money(main.spentToday)}` : ''
    const base = `${main.limit.label}\n`
    if (forBills(main)) return `🔴 *Sisa budget kurang untuk tagihan*\n\n${base}Kurang *${money(-main.left)}*${held(main)}${note}`
    if (main.left <= 0) return `🔴 *${main.left < 0 ? 'Budget sudah lewat' : 'Budget sudah habis'}*\n\n${base}${main.left < 0 ? `Kelebihan *${money(-main.left)}*` : 'Sisa *' + money(0) + '*'}, masih ${main.days} hari lagi.${held(main)}${note}`
    const amount = Math.floor(main.today)
    if (amount <= 0) {
      const next = main.days > 1 ? `\nMulai besok ${daily(main.left / (main.days - 1))} per hari` : ''
      return `⚠️ *Jatah hari ini sudah habis*\n\n${base}Sisa ${money(main.left)} untuk ${main.days} hari${used}${next}${held(main)}${note}`
    }
    return `🟢 *Aman sampai ${daily(amount)}${main.spentToday ? ' lagi' : ''} hari ini*\n\n${base}Sisa ${money(main.left)} untuk ${main.days} hari${used}${held(main)}${note}`
  }

  const main = tightest(checks)
  const before = main.left < 0 && !forBills(main)
  const heading = main.verdict === 'over' ? before ? '🔴 *Budgetnya sudah lewat*' : `🔴 *Lewat ${money(-main.after)}*`
    : main.verdict === 'tight' ? '⚠️ *Bisa, tapi mepet*' : '🟢 *Aman*'
  const signed = (value: number) => value < 0 ? `−${money(-value)}` : money(value)
  const lines = [main, ...checks.filter((item) => item !== main)].map((item) => `${item.limit.label}\nSisa ${signed(item.left)} → *${signed(item.after)}*` + (item === main && item.after >= 0
    ? `\nPer hari ${item.left > 0 ? daily(item.left / item.days) : money(0)} → *${daily(item.after / item.days)}* (${item.days} hari lagi)${item.verdict === 'tight' ? `\n${item.usual ? 'Biasanya butuh' : 'Jatah rata'} ${money(item.need)} sampai akhir bulan` : ''}`
    : '') + held(item))
  const unclear = buys.some((buy) => !buy.category) ? '\n\nKategorinya belum jelas, jadi hanya budget total yang dicek.' : ''
  return `${title}\n${heading}\n\n${lines.join('\n\n')}${unclear}${note}`
}
