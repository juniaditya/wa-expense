import type { AdminClient } from './supabase.ts'
import type { AccountContext, CurrencyCode } from './types.ts'
import { loadAvailableCategories } from './categories.ts'
import { normalizeRuleText } from './normalize.ts'
import { todayYmd } from './date.ts'

function formatMoney(amount: number, currency: CurrencyCode) {
  const value = Math.round(Number(amount) || 0).toLocaleString('id-ID')
  return currency === 'JPY' ? `¥${value}` : `Rp${value}`
}

function parseYmd(value: string) {
  const [y, m, d] = value.split('-').map(Number)
  return { y, m, d }
}

function toYmd(y: number, m: number, d: number) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function lastDay(y: number, m: number) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

function monthComparableRanges(timeZone: string) {
  const today = todayYmd(timeZone)
  const { y, m, d } = parseYmd(today)
  const current = { start: toYmd(y, m, 1), end: today }
  const prevDate = new Date(Date.UTC(y, m - 2, 1))
  const py = prevDate.getUTCFullYear()
  const pm = prevDate.getUTCMonth() + 1
  const prevEndDay = Math.min(d, lastDay(py, pm))
  return {
    current,
    previous: { start: toYmd(py, pm, 1), end: toYmd(py, pm, prevEndDay) },
    label: new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1))),
  }
}

export function looksLikeInsightRequest(message: string) {
  const text = normalizeRuleText(message)
  return /\b(?:insight|analisis|ringkasan pintar|apa yang perlu diperhatikan|saya boros di mana|boros dimana|pola pengeluaran)\b/.test(text)
}

export async function generateInsights(
  supabase: AdminClient,
  account: AccountContext,
): Promise<string> {
  const ranges = monthComparableRanges(account.account.timezone)
  const categories = await loadAvailableCategories(supabase, account.account.id)
  const byId = new Map(categories.map((c) => [c.id, c]))

  const { data, error } = await supabase
    .from('transactions')
    .select('amount, currency_code, category_id, merchant, occurred_on')
    .eq('account_id', account.account.id)
    .is('deleted_at', null)
    .gte('occurred_on', ranges.previous.start)
    .lte('occurred_on', ranges.current.end)
  if (error) throw error

  const rows = data || []
  if (!rows.length) return 'Belum cukup data untuk membuat insight pengeluaran.'

  const currencies: CurrencyCode[] = [...new Set<CurrencyCode>(rows.map((r: any) => r.currency_code as CurrencyCode))]
  const blocks: string[] = []

  for (const currency of currencies) {
    const currentRows = rows.filter((r: any) => r.currency_code === currency && r.occurred_on >= ranges.current.start)
    if (!currentRows.length) continue
    const previousRows = rows.filter((r: any) => r.currency_code === currency && r.occurred_on >= ranges.previous.start && r.occurred_on <= ranges.previous.end)

    const currentTotal = currentRows.reduce((s: number, r: any) => s + Number(r.amount || 0), 0)
    const previousTotal = previousRows.reduce((s: number, r: any) => s + Number(r.amount || 0), 0)
    const delta = previousTotal > 0 ? ((currentTotal - previousTotal) / previousTotal) * 100 : null

    const categoriesMap = new Map<string, number>()
    const merchantsMap = new Map<string, number>()
    const daysMap = new Map<string, number>()
    for (const row of currentRows as any[]) {
      const cat = byId.get(row.category_id)?.name || 'Lainnya'
      categoriesMap.set(cat, (categoriesMap.get(cat) || 0) + Number(row.amount || 0))
      if (row.merchant) merchantsMap.set(row.merchant, (merchantsMap.get(row.merchant) || 0) + Number(row.amount || 0))
      daysMap.set(row.occurred_on, (daysMap.get(row.occurred_on) || 0) + Number(row.amount || 0))
    }

    const topCategory = [...categoriesMap].sort((a, b) => b[1] - a[1])[0]
    const topMerchant = [...merchantsMap].sort((a, b) => b[1] - a[1])[0]
    const topDay = [...daysMap].sort((a, b) => b[1] - a[1])[0]
    const categoryShare = topCategory && currentTotal > 0 ? (topCategory[1] / currentTotal) * 100 : 0

    const lines = [
      `*${currency} · ${formatMoney(currentTotal, currency)}*`,
      delta === null
        ? 'Belum ada periode pembanding yang cukup.'
        : `${delta >= 0 ? 'Naik' : 'Turun'} ${Math.abs(delta).toFixed(1)}% dibanding periode tanggal yang sama bulan lalu.`,
      topCategory ? `Kategori terbesar\n${topCategory[0]} · ${formatMoney(topCategory[1], currency)} · ${categoryShare.toFixed(0)}%` : null,
      topMerchant ? `Merchant terbesar\n${topMerchant[0]} · ${formatMoney(topMerchant[1], currency)}` : null,
      topDay ? `Hari tertinggi\n${topDay[0]} · ${formatMoney(topDay[1], currency)}` : null,
    ].filter(Boolean)

    blocks.push(lines.join('\n'))
  }

  const { data: budgets, error: budgetError } = await supabase
    .from('budgets')
    .select('id, currency_code, category_id, subcategory_id, amount, period_start, period_end')
    .eq('account_id', account.account.id)
    .eq('period_type', 'monthly')
    .eq('period_start', ranges.current.start)
  if (budgetError) throw budgetError

  const warnings: string[] = []
  for (const budget of (budgets || []) as any[]) {
    let query = supabase
      .from('transactions')
      .select('amount')
      .eq('account_id', account.account.id)
      .eq('currency_code', budget.currency_code)
      .is('deleted_at', null)
      .gte('occurred_on', budget.period_start)
      .lte('occurred_on', ranges.current.end)
    if (budget.subcategory_id) query = query.eq('subcategory_id', budget.subcategory_id)
    else if (budget.category_id) query = query.eq('category_id', budget.category_id)
    const { data: spentRows, error: spentError } = await query
    if (spentError) throw spentError
    const spent = (spentRows || []).reduce((s: number, r: any) => s + Number(r.amount || 0), 0)
    const pct = Number(budget.amount || 0) > 0 ? (spent / Number(budget.amount)) * 100 : 0
    if (pct < 80) continue
    const label = budget.subcategory_id
      ? byId.get(budget.subcategory_id)?.name || 'Subkategori'
      : byId.get(budget.category_id)?.name || 'Semua pengeluaran'
    warnings.push(`${label}: ${pct.toFixed(0)}% budget terpakai (${formatMoney(spent, budget.currency_code)} / ${formatMoney(budget.amount, budget.currency_code)}).`)
  }

  return `✨ *Insight ${ranges.label}*\n\n${blocks.join('\n\n')}${warnings.length ? `\n\n⚠️ *Perlu diperhatikan*\n${warnings.map((x) => `• ${x}`).join('\n')}` : ''}`
}
