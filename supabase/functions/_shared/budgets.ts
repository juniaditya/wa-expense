import type { AdminClient } from './supabase.ts'
import type { AccountContext, CategoryRecord, CurrencyCode } from './types.ts'
import { parseAmount } from './amount.ts'
import { loadAvailableCategories } from './categories.ts'
import { normalizeRuleText } from './normalize.ts'
import { todayYmd } from './date.ts'

const MONTHS = [
  'januari', 'februari', 'maret', 'april', 'mei', 'juni',
  'juli', 'agustus', 'september', 'oktober', 'november', 'desember',
]

type MonthRange = { start: string; end: string; label: string }
type BudgetMatch = { category: CategoryRecord | null; subcategory: CategoryRecord | null }

type BudgetRow = {
  id: string
  currency_code: CurrencyCode
  category_id: string | null
  subcategory_id: string | null
  period_start: string
  period_end: string
  amount: number
}

function toYmd(y: number, m: number, d: number) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function monthRange(year: number, month: number): MonthRange {
  const end = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const label = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, 1)))
  return { start: toYmd(year, month, 1), end: toYmd(year, month, end), label }
}

function shiftMonth(year: number, month: number, delta: number) {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1))
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 }
}

function resolveMonth(message: string, timeZone: string): MonthRange {
  const text = normalizeRuleText(message)
  const today = todayYmd(timeZone)
  let [year, month] = today.split('-').map(Number)

  const ym = text.match(/\b(20\d{2})[-/](\d{1,2})\b/)
  if (ym) return monthRange(Number(ym[1]), Math.min(12, Math.max(1, Number(ym[2]))))

  for (let i = 0; i < MONTHS.length; i++) {
    if (!text.includes(MONTHS[i])) continue
    month = i + 1
    const explicitYear = text.match(new RegExp(`${MONTHS[i]}\\s+(20\\d{2})`))
    if (explicitYear) year = Number(explicitYear[1])
    return monthRange(year, month)
  }

  if (/bulan depan/.test(text)) {
    const shifted = shiftMonth(year, month, 1)
    return monthRange(shifted.year, shifted.month)
  }
  if (/bulan lalu|bulan kemarin/.test(text)) {
    const shifted = shiftMonth(year, month, -1)
    return monthRange(shifted.year, shifted.month)
  }
  return monthRange(year, month)
}

function tokenize(value: string) {
  return normalizeRuleText(value)
    .split(/\s+/)
    .filter((x) => x.length >= 4 && !['budget', 'bulan', 'tahun', 'untuk', 'semua', 'pengeluaran', 'tiap', 'setiap', 'ulangi', 'diulang', 'bulanan'].includes(x))
}

function categoryScore(messageTokens: string[], category: CategoryRecord) {
  const catTokens = tokenize(category.name)
  let score = 0
  for (const m of messageTokens) {
    for (const c of catTokens) {
      if (m === c) score = Math.max(score, 3)
      else if (m.length >= 4 && c.length >= 4 && (m.startsWith(c) || c.startsWith(m))) score = Math.max(score, 2)
    }
  }
  return score
}

function isTotalBudgetRequest(text: string) {
  return /\b(?:semua|keseluruhan|total)\s+(?:pengeluaran|budget|anggaran)\b|\b(?:budget|anggaran)\s+(?:semua|keseluruhan|total)\b/.test(text)
}

/** true = minta diulang, false = minta berhenti, null = tidak disebut. */
function repeatRequest(text: string): boolean | null {
  const repeat = '(?:ulangi|diulang|(?:tiap|setiap|per) bulan|bulanan)'
  if (new RegExp(`\\b(?:jangan|tidak|nggak|gak|ga|stop|berhenti|hentikan|tanpa)\\b.*\\b${repeat}\\b`).test(text)) return false
  return new RegExp(`\\b${repeat}\\b`).test(text) ? true : null
}

function findBudgetCategory(message: string, categories: CategoryRecord[]): BudgetMatch {
  const text = normalizeRuleText(message)
  if (isTotalBudgetRequest(text)) {
    return { category: null, subcategory: null }
  }

  const messageTokens = tokenize(text)
  const subs = categories.filter((c) => c.parent_id)
  let bestSub: CategoryRecord | null = null
  let bestSubScore = 0
  for (const sub of subs) {
    const score = categoryScore(messageTokens, sub)
    if (score > bestSubScore) {
      bestSubScore = score
      bestSub = sub
    }
  }
  if (bestSub && bestSubScore >= 2) {
    const parent = categories.find((c) => c.id === bestSub!.parent_id) || null
    return { category: parent, subcategory: bestSub }
  }

  const mains = categories.filter((c) => !c.parent_id)
  let bestMain: CategoryRecord | null = null
  let bestMainScore = 0
  for (const main of mains) {
    const score = categoryScore(messageTokens, main)
    if (score > bestMainScore) {
      bestMainScore = score
      bestMain = main
    }
  }
  return bestMain && bestMainScore >= 2
    ? { category: bestMain, subcategory: null }
    : { category: null, subcategory: null }
}

function explicitCurrency(message: string): CurrencyCode | null {
  const text = normalizeRuleText(message)
  if (/\b(?:jpy|yen)\b|円|¥/.test(text)) return 'JPY'
  if (/\b(?:idr|rupiah)\b|\brp\b/.test(text)) return 'IDR'
  return null
}

function formatMoney(amount: number, currency: CurrencyCode) {
  const value = Math.round(Number(amount) || 0).toLocaleString('id-ID')
  return currency === 'JPY' ? `¥${value}` : `Rp${value}`
}

function budgetScopeLabel(match: BudgetMatch) {
  if (match.subcategory) return `${match.category?.name || ''} › ${match.subcategory.name}`.trim()
  return match.category?.name || 'Semua pengeluaran'
}

export function looksLikeBudgetCommand(message: string): boolean {
  const text = normalizeRuleText(message)
  if (!/\b(?:budget|anggaran)\b/.test(text)) return false
  return /\b(?:buat|bikin|set|atur|pasang|tambah|ubah|ganti|hapus|batalkan|sisa|status|lihat|cek|berapa|terpakai|tersisa|budget|anggaran)\b/.test(text)
}

async function loadBudgets(
  supabase: AdminClient,
  account: AccountContext,
  range: MonthRange,
  currency: CurrencyCode | null,
  match: BudgetMatch,
): Promise<BudgetRow[]> {
  let query = supabase
    .from('budgets')
    .select('id, currency_code, category_id, subcategory_id, period_start, period_end, amount')
    .eq('account_id', account.account.id)
    .eq('period_type', 'monthly')
    .eq('period_start', range.start)
    .eq('period_end', range.end)
    .order('currency_code')

  if (currency) query = query.eq('currency_code', currency)
  if (match.subcategory) query = query.eq('subcategory_id', match.subcategory.id)
  else if (match.category) query = query.eq('category_id', match.category.id).is('subcategory_id', null)

  const { data, error } = await query
  if (error) throw error
  return (data || []) as BudgetRow[]
}

async function sumSpent(
  supabase: AdminClient,
  accountId: string,
  budget: BudgetRow,
): Promise<number> {
  let query = supabase
    .from('transactions')
    .select('amount')
    .eq('account_id', accountId)
    .eq('currency_code', budget.currency_code)
    .is('deleted_at', null)
    .gte('occurred_on', budget.period_start)
    .lte('occurred_on', budget.period_end)

  if (budget.subcategory_id) query = query.eq('subcategory_id', budget.subcategory_id)
  else if (budget.category_id) query = query.eq('category_id', budget.category_id)

  const { data, error } = await query
  if (error) throw error
  return (data || []).reduce((sum, row: any) => sum + Number(row.amount || 0), 0)
}

async function saveDeleteConfirmation(
  supabase: AdminClient,
  account: AccountContext,
  ids: string[],
  label: string,
) {
  const { error } = await supabase.from('conversation_state').upsert(
    {
      account_id: account.account.id,
      phone_id: account.phone.id,
      pending_intent: 'budget_delete_confirm',
      pending_data: { budget_ids: ids, label },
      context_expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      last_message_at: new Date().toISOString(),
    },
    { onConflict: 'phone_id' },
  )
  if (error) throw error
}

async function confirmPendingBudgetDelete(
  supabase: AdminClient,
  account: AccountContext,
  message: string,
): Promise<string | null> {
  const text = normalizeRuleText(message)
  if (!/^(?:konfirmasi hapus budget|ya hapus budget|hapus budget ya)$/.test(text)) return null

  const { data, error } = await supabase
    .from('conversation_state')
    .select('pending_intent, pending_data, context_expires_at')
    .eq('phone_id', account.phone.id)
    .maybeSingle()
  if (error) throw error
  if (!data || data.pending_intent !== 'budget_delete_confirm') return 'Tidak ada penghapusan budget yang menunggu konfirmasi.'
  if (data.context_expires_at && new Date(data.context_expires_at).getTime() < Date.now()) {
    await supabase.from('conversation_state').update({
      pending_intent: null,
      pending_data: {},
      context_expires_at: null,
      last_message_at: new Date().toISOString(),
    }).eq('phone_id', account.phone.id)
    return 'Konfirmasi penghapusan budget sudah kedaluwarsa. Kirim perintah hapus budget lagi.'
  }

  const ids = Array.isArray((data.pending_data as any)?.budget_ids)
    ? (data.pending_data as any).budget_ids.map(String)
    : []
  if (!ids.length) return 'Budget yang akan dihapus tidak ditemukan.'

  const { error: deleteError } = await supabase
    .from('budgets')
    .delete()
    .eq('account_id', account.account.id)
    .in('id', ids)
  if (deleteError) throw deleteError

  await supabase.from('conversation_state').update({
    pending_intent: null,
    pending_data: {},
    context_expires_at: null,
    last_message_at: new Date().toISOString(),
  }).eq('phone_id', account.phone.id)

  return `🗑️ *Budget dihapus*\n\n${(data.pending_data as any)?.label || 'Budget'}`
}

// deno-lint-ignore no-explicit-any
function whereScope(query: any, match: BudgetMatch) {
  if (match.subcategory) return query.eq('subcategory_id', match.subcategory.id)
  if (match.category) return query.eq('category_id', match.category.id).is('subcategory_id', null)
  return query.is('category_id', null).is('subcategory_id', null)
}

/** Budget baru mengikuti budget terakhir di kategori yang sama. */
async function previousRepeats(
  supabase: AdminClient,
  account: AccountContext,
  match: BudgetMatch,
  range: MonthRange,
  currency: CurrencyCode,
): Promise<boolean> {
  const { data, error } = await whereScope(supabase
    .from('budgets')
    .select('repeat_monthly')
    .eq('account_id', account.account.id)
    .eq('currency_code', currency)
    .eq('period_type', 'monthly')
    .lt('period_start', range.start), match)
    .order('period_start', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data?.repeat_monthly === true
}

async function findMonthlyBudgetId(
  supabase: AdminClient,
  account: AccountContext,
  match: BudgetMatch,
  range: MonthRange,
  currency: CurrencyCode,
): Promise<string | null> {
  const { data, error } = await whereScope(supabase
    .from('budgets')
    .select('id')
    .eq('account_id', account.account.id)
    .eq('currency_code', currency)
    .eq('period_type', 'monthly')
    .eq('period_start', range.start)
    .eq('period_end', range.end), match)
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data?.id || null
}

async function saveMonthlyBudget(
  supabase: AdminClient,
  account: AccountContext,
  args: { match: BudgetMatch; range: MonthRange; currency: CurrencyCode; amount: number; repeat: boolean | null },
): Promise<'created' | 'updated'> {
  const { match, range, currency, amount, repeat } = args
  const id = await findMonthlyBudgetId(supabase, account, match, range, currency)
  if (id) {
    const { error } = await supabase
      .from('budgets')
      .update(repeat === null ? { amount } : { amount, repeat_monthly: repeat })
      .eq('account_id', account.account.id)
      .eq('id', id)
    if (error) throw error
    return 'updated'
  }

  const { error } = await supabase.from('budgets').insert({
    account_id: account.account.id,
    currency_code: currency,
    category_id: match.category?.id || null,
    subcategory_id: match.subcategory?.id || null,
    period_type: 'monthly',
    period_start: range.start,
    period_end: range.end,
    amount,
    repeat_monthly: repeat ?? await previousRepeats(supabase, account, match, range, currency),
  })
  if (error) throw error
  return 'created'
}

function budgetSavedReply(result: 'created' | 'updated', match: BudgetMatch, range: MonthRange, currency: CurrencyCode, amount: number, repeat: boolean | null) {
  const note = repeat === null ? '' : repeat ? '\n🔁 Diulang tiap bulan' : '\nTidak diulang bulan depan'
  return `✅ *Budget ${result === 'updated' ? 'diperbarui' : 'dibuat'}*\n\n*${budgetScopeLabel(match)}*\n${range.label}\n\n*${formatMoney(amount, currency)}*${note}`
}

const MAX_BUDGET_AMOUNT = 1_000_000_000_000

/** Dashboard mengirim kategori yang dipilih, jadi harus cocok persis. null = semua pengeluaran. */
async function resolveDashboardBudget(supabase: AdminClient, account: AccountContext, input: Record<string, unknown>) {
  const month = String(input.month || '')
  if (!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month)) throw new Error('Bulan budget tidak valid.')
  const currency = String(input.currency || '')
  if (currency !== 'IDR' && currency !== 'JPY') throw new Error('Mata uang budget tidak valid.')

  const match: BudgetMatch = { category: null, subcategory: null }
  if (input.category !== null) {
    const categories = await loadAvailableCategories(supabase, account.account.id)
    match.category = categories.find((c) => !c.parent_id && c.name === input.category) || null
    if (!match.category) throw new Error('Kategori budget tidak ditemukan.')
    if (input.subcategory) {
      match.subcategory = categories.find((c) => c.parent_id === match.category!.id && c.name === input.subcategory) || null
      if (!match.subcategory) throw new Error('Subkategori budget tidak ditemukan.')
    }
  }
  const [year, monthNumber] = month.split('-').map(Number)
  return { match, range: monthRange(year, monthNumber), currency: currency as CurrencyCode }
}

export async function setBudgetFromDashboard(supabase: AdminClient, account: AccountContext, input: Record<string, unknown>): Promise<string> {
  const amount = input.amount
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > MAX_BUDGET_AMOUNT) {
    throw new Error('Nominal budget tidak valid.')
  }
  const repeat = typeof input.repeat === 'boolean' ? input.repeat : null
  const { match, range, currency } = await resolveDashboardBudget(supabase, account, input)
  const result = await saveMonthlyBudget(supabase, account, { match, range, currency, amount, repeat })
  return budgetSavedReply(result, match, range, currency, amount, repeat)
}

export async function deleteBudgetFromDashboard(supabase: AdminClient, account: AccountContext, input: Record<string, unknown>): Promise<string> {
  const { match, range, currency } = await resolveDashboardBudget(supabase, account, input)
  const id = await findMonthlyBudgetId(supabase, account, match, range, currency)
  if (!id) throw new Error('Budget tidak ditemukan. Muat ulang halaman.')
  const { error } = await supabase.from('budgets').delete().eq('account_id', account.account.id).eq('id', id)
  if (error) throw error
  return `🗑️ *Budget dihapus*\n\n${budgetScopeLabel(match)} · ${range.label}`
}

export async function handleBudgetCommand(
  supabase: AdminClient,
  account: AccountContext,
  message: string,
): Promise<string | null> {
  const confirmed = await confirmPendingBudgetDelete(supabase, account, message)
  if (confirmed) return confirmed

  if (!looksLikeBudgetCommand(message)) return null

  const text = normalizeRuleText(message)
  const categories = await loadAvailableCategories(supabase, account.account.id)
  const match = findBudgetCategory(message, categories)
  const range = resolveMonth(message, account.account.timezone)
  const parsedAmount = parseAmount(message, account.activeCurrency)
  const currency = explicitCurrency(message) || parsedAmount?.currencyCode || account.activeCurrency

  const isDelete = /\b(?:hapus|batalkan)\b.*\b(?:budget|anggaran)\b|\b(?:budget|anggaran)\b.*\b(?:hapus|batalkan)\b/.test(text)
  const repeat = repeatRequest(text)
  const isCreate = (repeat !== null && Boolean(parsedAmount)) || /\b(?:buat|bikin|set|atur|pasang|tambah|ubah|ganti)\b.*\b(?:budget|anggaran)\b|\b(?:budget|anggaran)\b.*\b(?:buat|bikin|set|atur|pasang|tambah|ubah|ganti)\b/.test(text)

  if (isDelete) {
    const explicitWholeBudget = /\b(?:semua|keseluruhan|total)\b/.test(text)
    if (!match.category && !match.subcategory && !explicitWholeBudget) {
      return '❓ *Budget mana yang dihapus?*\n\nSebutkan kategorinya, atau tulis:\n*hapus semua budget bulan ini*'
    }
    const rows = await loadBudgets(supabase, account, range, explicitCurrency(message), match)
    if (!rows.length) return `💰 *Belum ada budget*\n\n${budgetScopeLabel(match)} · ${range.label}`
    await saveDeleteConfirmation(supabase, account, rows.map((x) => x.id), `${budgetScopeLabel(match)} · ${range.label}`)
    return `⚠️ *Hapus budget?*\n\n${budgetScopeLabel(match)} · ${range.label}\n${rows.length} budget\n\nKetik *KONFIRMASI HAPUS BUDGET*\nBerlaku 10 menit.`
  }

  if (repeat !== null && !parsedAmount) {
    if (!match.category && !isTotalBudgetRequest(text)) {
      return '❓ *Budget mana?*\n\nContoh:\n*ulangi budget makan tiap bulan*\n*stop ulangi budget makan*'
    }
    const id = await findMonthlyBudgetId(supabase, account, match, range, currency)
    if (!id) return `💰 *Belum ada budget*\n\n${budgetScopeLabel(match)} · ${range.label}\n\nContoh:\n*buat budget makan 1jt tiap bulan*`
    const { error } = await supabase.from('budgets').update({ repeat_monthly: repeat }).eq('account_id', account.account.id).eq('id', id)
    if (error) throw error
    return `${repeat ? '🔁 *Budget diulang tiap bulan*' : '⏹️ *Budget tidak diulang lagi*'}\n\n${budgetScopeLabel(match)}`
  }

  if (isCreate) {
    if (!parsedAmount || parsedAmount.amount <= 0) {
      return '⚠️ *Nominal budget belum terbaca*\n\nContoh:\n*buat budget makan 1jt bulan ini*'
    }

    if (!match.category && !isTotalBudgetRequest(text)) {
      const amount = formatMoney(parsedAmount.amount, currency)
      return `❓ *Budget untuk kategori apa?*\n\nKategorinya belum saya kenali, jadi belum ada yang disimpan.\n\nContoh:\n*buat budget makan ${amount}*\n\nUntuk semua pengeluaran:\n*buat budget total ${amount}*`
    }

    const result = await saveMonthlyBudget(supabase, account, { match, range, currency, amount: parsedAmount.amount, repeat })
    return budgetSavedReply(result, match, range, currency, parsedAmount.amount, repeat)
  }

  const rows = await loadBudgets(supabase, account, range, explicitCurrency(message), match)
  if (!rows.length) {
    return `💰 *Belum ada budget*\n\n${budgetScopeLabel(match)} · ${range.label}\n\nContoh:\n*buat budget makan 1jt bulan ini*`
  }

  const byId = new Map(categories.map((c) => [c.id, c]))
  const lines: string[] = []
  for (const budget of rows.slice(0, 12)) {
    const spent = await sumSpent(supabase, account.account.id, budget)
    const remaining = Number(budget.amount || 0) - spent
    const pct = Number(budget.amount || 0) > 0 ? (spent / Number(budget.amount)) * 100 : 0
    const category = budget.subcategory_id
      ? `${byId.get(budget.category_id || '')?.name || 'Kategori'} › ${byId.get(budget.subcategory_id)?.name || 'Subkategori'}`
      : byId.get(budget.category_id || '')?.name || 'Semua pengeluaran'
    lines.push(
      `*${category}*\n` +
      `*${formatMoney(spent, budget.currency_code)} / ${formatMoney(budget.amount, budget.currency_code)}* · ${pct.toFixed(0)}%\n` +
      `${remaining >= 0 ? 'Sisa' : 'Melebihi'} *${formatMoney(Math.abs(remaining), budget.currency_code)}*`,
    )
  }

  return `💰 *Budget ${range.label}*\n\n${lines.join('\n\n')}`
}
