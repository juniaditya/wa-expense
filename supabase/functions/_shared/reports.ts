import type { AdminClient } from './supabase.ts'
import type { AccountContext, CategoryRecord, CurrencyCode } from './types.ts'
import { hasAmountLikeToken } from './amount.ts'
import { dateRange, resolveNamedMonthRange } from './date.ts'
import { normalizeRuleText } from './normalize.ts'
import { categoryMaps, loadAvailableCategories } from './categories.ts'
import { knownPaymentFromText } from './payment.ts'
import { APP } from './config.ts'
import { parseReportIntentWithAi, type AiReportIntent } from './ai.ts'

type ReportMetric = NonNullable<AiReportIntent['metric']>
type ReportPeriod = NonNullable<AiReportIntent['period']>
type ReportSort = NonNullable<AiReportIntent['sort']>

type ReportIntent = {
  metric: ReportMetric
  period: ReportPeriod
  range_start: string | null
  range_end: string | null
  range_label: string | null
  currency: CurrencyCode | null
  category_slug: string | null
  subcategory_slug: string | null
  merchant: string | null
  payment_method: string | null
  limit: number
  sort: ReportSort
}

type ReportContext = Partial<ReportIntent>

export function formatMoney(amount: number, currency: CurrencyCode): string {
  const value = Math.round(Number(amount) || 0).toLocaleString('id-ID')
  return currency === 'JPY' ? `¥${value}` : `Rp${value}`
}

function isFollowUpPhrase(text: string): boolean {
  return /^(?:yang\b|cuma\b|hanya\b|khusus\b|totalnya\b|berapa total\b|apa saja\b|apa aja\b|rinciannya\b|detailnya\b|semua\b|urutkan\b|tampilkan\b|lihat\b|paling mahal\b|terbesar\b|sisanya\b)/i.test(text)
}

export function looksLikeReport(message: string): boolean {
  const text = normalizeRuleText(message)
  if (!text) return false

  const reportWords = /(laporan|rekap|berapa|total(?:nya)?|pengeluaran|habis|boros|terbesar|termahal|paling mahal|terakhir|bulan ini|bulan lalu|minggu ini|hari ini|kemarin|tahun ini|merchant|kategori|toko|tempat|apa saja|apa aja|rincian|detail|tampilkan|urutkan|transaksi)/i
  const clearlyReport = reportWords.test(text) || isFollowUpPhrase(text)
  if (!clearlyReport) return false

  // Kalimat transaksi seperti "habis 20k buat makan" tetap masuk parser transaksi,
  // kecuali ada kata yang jelas meminta laporan/rincian.
  if (
    hasAmountLikeToken(message) &&
    /\b(?:beli|bayar|makan|belanja|transfer)\b/.test(text) &&
    !/(laporan|rekap|total|berapa|transaksi|terakhir|terbesar|apa saja|apa aja|rincian|detail|tampilkan|urutkan)/.test(text)
  ) {
    return false
  }

  return true
}

function detectExplicitPeriod(text: string): ReportPeriod | null {
  if (/bulan lalu|bulan kemarin|bulan sebelumnya|bulan sebelum ini/.test(text)) return 'last_month'
  if (/tahun ini|tahunan|tahun/.test(text)) return 'year'
  if (/minggu ini|7 hari|mingguan/.test(text)) return 'week'
  if (/kemarin/.test(text)) return 'yesterday'
  if (/hari ini|harian|today/.test(text)) return 'today'
  if (/bulan ini|bulanan/.test(text)) return 'month'
  return null
}

function detectCurrency(text: string): CurrencyCode | null {
  if (/\b(?:jpy|yen)\b|円|¥/.test(text)) return 'JPY'
  if (/\b(?:idr|rupiah)\b|\brp\b/.test(text)) return 'IDR'
  return null
}

function detectExplicitMetric(text: string): ReportMetric | null {
  if (/banding|lebih boros|dibanding|vs\b|versus/.test(text)) return 'compare_months'
  if (/kategori.*(?:terbesar|paling|tertinggi)|paling banyak.*kategori/.test(text)) return 'top_categories'
  if (/(merchant|toko|tempat).*(?:terbesar|paling|tertinggi)|paling banyak.*(?:merchant|toko|tempat)/.test(text)) return 'top_merchants'
  if (/terbesar|termahal|paling mahal/.test(text)) return 'largest'
  if (/berapa kali|jumlah transaksi|berapa transaksi/.test(text)) return 'count'
  if (/transaksi terakhir|\bterakhir\b/.test(text)) return 'recent'
  if (/apa saja|apa aja|rincian|detail|daftar|list|tampilkan|lihat transaksi|semua transaksi/.test(text)) return 'list'
  if (/urutkan|teratas/.test(text)) return 'list'
  if (/total(?:nya)?|berapa|habis|pengeluaran/.test(text)) return 'total'
  return null
}

function detectSort(text: string): ReportSort | null {
  if (/terbesar|termahal|paling mahal|urutkan.*(?:besar|mahal)|teratas/.test(text)) return 'amount_desc'
  if (/terkecil|termurah|urutkan.*(?:kecil|murah)/.test(text)) return 'amount_asc'
  if (/terlama|paling awal|dari awal/.test(text)) return 'time_asc'
  if (/terbaru|terakhir/.test(text)) return 'time_desc'
  return null
}

function detectLimit(text: string): number | null {
  const match = text.match(/\b(\d{1,2})\s*(?:transaksi|item|pengeluaran|merchant|toko|kategori)?\s*(?:teratas|terbesar|terakhir)?\b/)
  if (!match) return /\bsemua\b/.test(text) ? 20 : null
  const value = Number(match[1])
  if (!Number.isFinite(value) || value < 1) return null
  return Math.min(value, 20)
}

function detectCategoryFilters(text: string, categories: CategoryRecord[]) {
  let categorySlug: string | null = null
  let subcategorySlug: string | null = null

  for (const c of categories.filter((x) => x.parent_id)) {
    const normalizedName = normalizeRuleText(c.name)
    if (normalizedName && text.includes(normalizedName)) {
      subcategorySlug = c.slug
      const parent = categories.find((x) => x.id === c.parent_id)
      categorySlug = parent?.slug || null
      return { categorySlug, subcategorySlug }
    }
  }

  for (const c of categories.filter((x) => !x.parent_id)) {
    const normalizedName = normalizeRuleText(c.name)
    const words = normalizedName.split(' ').filter((w) => w.length >= 4)
    if (normalizedName && (text.includes(normalizedName) || words.some((w) => text.includes(w)))) {
      categorySlug = c.slug
      break
    }
  }

  return { categorySlug, subcategorySlug }
}

function detectMerchant(text: string): string | null {
  const match = text.match(/(?:di|merchant|toko|tempat)\s+([\p{L}\p{N}.'\- ]{2,40}?)(?:\s+(?:bulan|minggu|hari|tahun|berapa|total|saja|aja)|$)/u)
  return match?.[1]?.trim() || null
}

function explicitIntent(
  message: string,
  categories: CategoryRecord[],
  timeZone: string,
): Partial<ReportIntent> {
  const text = normalizeRuleText(message)
  const cats = detectCategoryFilters(text, categories)
  const payment = knownPaymentFromText(message)
  const clearFilters = /^(?:semua|hapus filter|reset filter|tanpa filter)$/.test(text)
  const explicitPeriod = detectExplicitPeriod(text)
  const namedMonth = resolveNamedMonthRange(message, timeZone)

  return {
    ...(clearFilters
      ? {
          metric: 'list' as ReportMetric,
          category_slug: null,
          subcategory_slug: null,
          merchant: null,
          payment_method: null,
        }
      : {}),
    ...(detectExplicitMetric(text) ? { metric: detectExplicitMetric(text)! } : {}),
    ...(namedMonth
      ? {
          period: 'month' as ReportPeriod,
          range_start: namedMonth.start,
          range_end: namedMonth.end,
          range_label: namedMonth.label,
        }
      : explicitPeriod
        ? {
            period: explicitPeriod,
            range_start: null,
            range_end: null,
            range_label: null,
          }
        : {}),
    ...(detectCurrency(text) ? { currency: detectCurrency(text)! } : {}),
    ...(cats.categorySlug ? { category_slug: cats.categorySlug } : {}),
    ...(cats.subcategorySlug ? { subcategory_slug: cats.subcategorySlug } : {}),
    ...(detectMerchant(text) ? { merchant: detectMerchant(text)! } : {}),
    ...(payment ? { payment_method: payment } : {}),
    ...(detectLimit(text) ? { limit: detectLimit(text)! } : {}),
    ...(detectSort(text) ? { sort: detectSort(text)! } : {}),
  }
}

async function loadPreviousReportContext(
  supabase: AdminClient,
  account: AccountContext,
): Promise<ReportContext | null> {
  const { data, error } = await supabase
    .from('conversation_state')
    .select('pending_intent, pending_data, context_expires_at')
    .eq('phone_id', account.phone.id)
    .maybeSingle()
  if (error) throw error
  if (!data || data.pending_intent !== 'report_context') return null
  if (data.context_expires_at && new Date(data.context_expires_at).getTime() < Date.now()) return null
  if (!data.pending_data || typeof data.pending_data !== 'object') return null
  return data.pending_data as ReportContext
}

async function saveReportContext(
  supabase: AdminClient,
  account: AccountContext,
  intent: ReportIntent,
  messageLogId?: string | null,
) {
  const expiresAt = new Date(Date.now() + APP.contextMinutes() * 60_000).toISOString()
  const { error } = await supabase.from('conversation_state').upsert(
    {
      account_id: account.account.id,
      phone_id: account.phone.id,
      last_message_log_id: messageLogId || null,
      pending_intent: 'report_context',
      pending_data: intent,
      context_expires_at: expiresAt,
      last_message_at: new Date().toISOString(),
    },
    { onConflict: 'phone_id' },
  )
  if (error) throw error
}

function normalizeIntent(value: Partial<ReportIntent>, fallback?: ReportContext | null): ReportIntent {
  const merged = { ...(fallback || {}), ...value }
  return {
    metric: (merged.metric || 'total') as ReportMetric,
    period: (merged.period || 'month') as ReportPeriod,
    range_start: typeof merged.range_start === 'string' ? merged.range_start : null,
    range_end: typeof merged.range_end === 'string' ? merged.range_end : null,
    range_label: typeof merged.range_label === 'string' ? merged.range_label : null,
    currency: (merged.currency ?? null) as CurrencyCode | null,
    category_slug: merged.category_slug ?? null,
    subcategory_slug: merged.subcategory_slug ?? null,
    merchant: merged.merchant ?? null,
    payment_method: merged.payment_method ?? null,
    limit: Math.min(Math.max(Number(merged.limit || 20), 1), 20),
    sort: (merged.sort || 'time_desc') as ReportSort,
  }
}

function isLikelyFollowUp(message: string, previous: ReportContext | null) {
  if (!previous) return false
  const text = normalizeRuleText(message)
  return isFollowUpPhrase(text) || text.split(/\s+/).length <= 5
}

function cleanAiIntent(ai: AiReportIntent | null): Partial<ReportIntent> {
  if (!ai || typeof ai !== 'object') return {}
  const result: Partial<ReportIntent> = {}
  if (ai.metric) result.metric = ai.metric
  if (ai.period) result.period = ai.period
  if (ai.currency === 'IDR' || ai.currency === 'JPY') result.currency = ai.currency
  if (typeof ai.category_slug === 'string') result.category_slug = ai.category_slug || null
  if (typeof ai.subcategory_slug === 'string') result.subcategory_slug = ai.subcategory_slug || null
  if (typeof ai.merchant === 'string') result.merchant = ai.merchant.trim() || null
  if (typeof ai.payment_method === 'string') result.payment_method = ai.payment_method.trim() || null
  if (ai.limit != null && Number.isFinite(Number(ai.limit))) result.limit = Math.min(Math.max(Number(ai.limit), 1), 20)
  if (['time_desc', 'time_asc', 'amount_desc', 'amount_asc'].includes(String(ai.sort))) result.sort = ai.sort as ReportSort
  return result
}

function ymdToDate(ymd: string) {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function formatDateId(ymd: string, options?: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('id-ID', options || { day: 'numeric', month: 'short', year: 'numeric' }).format(ymdToDate(ymd))
}

function periodTitle(period: ReportPeriod, range: { start: string; end: string }): string {
  if (period === 'today') return `hari ini · ${formatDateId(range.start)}`
  if (period === 'yesterday') return `kemarin · ${formatDateId(range.start)}`
  if (period === 'week') return `7 hari terakhir · ${formatDateId(range.start, { day: 'numeric', month: 'short' })}–${formatDateId(range.end, { day: 'numeric', month: 'short' })}`
  if (period === 'month') return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(ymdToDate(range.start))
  if (period === 'last_month') return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(ymdToDate(range.start))
  return String(ymdToDate(range.start).getUTCFullYear())
}

function summarizeByCurrency(rows: any[]) {
  const map = new Map<CurrencyCode, { total: number; count: number }>()
  for (const row of rows) {
    const code = row.currency_code as CurrencyCode
    const current = map.get(code) || { total: 0, count: 0 }
    current.total += Number(row.amount || 0)
    current.count += 1
    map.set(code, current)
  }
  return map
}

function scopeLabel(intent: ReportIntent, category: CategoryRecord | null, subcategory: CategoryRecord | null) {
  const parts: string[] = []
  if (subcategory?.name) parts.push(subcategory.name)
  else if (category?.name) parts.push(category.name)
  if (intent.merchant) parts.push(intent.merchant)
  if (intent.payment_method) parts.push(intent.payment_method)
  return parts.join(' · ')
}

function sortRows(rows: any[], sort: ReportSort) {
  return [...rows].sort((a, b) => {
    if (sort === 'amount_desc') return Number(b.amount || 0) - Number(a.amount || 0)
    if (sort === 'amount_asc') return Number(a.amount || 0) - Number(b.amount || 0)
    const at = new Date(a.created_at || `${a.occurred_on}T00:00:00Z`).getTime()
    const bt = new Date(b.created_at || `${b.occurred_on}T00:00:00Z`).getTime()
    return sort === 'time_asc' ? at - bt : bt - at
  })
}

function renderTransactionList(
  rows: any[],
  intent: ReportIntent,
  byId: Map<string, CategoryRecord>,
  title: string,
) {
  const ordered = sortRows(rows, intent.sort)
  const visible = ordered.slice(0, intent.limit)
  const byCurrency = new Map<CurrencyCode, any[]>()
  for (const row of visible) {
    const code = row.currency_code as CurrencyCode
    if (!byCurrency.has(code)) byCurrency.set(code, [])
    byCurrency.get(code)!.push(row)
  }

  const blocks = [...byCurrency].map(([code, items]) => {
    const lines = items.map((row, index) => {
      const category = byId.get(row.category_id)?.name || 'Lainnya'
      const subcategory = byId.get(row.subcategory_id)?.name || null
      const label = row.merchant || row.item_description || category
      const detail = [row.item_description && row.merchant ? row.item_description : null, subcategory || category, row.payment_method]
        .filter(Boolean)
        .join(' · ')
      return `${index + 1}. *${formatMoney(row.amount, code)}* · ${label}${detail ? `\n   ${detail}` : ''}`
    })

    const allCurrencyRows = rows.filter((row) => row.currency_code === code)
    const total = allCurrencyRows.reduce((sum, row) => sum + Number(row.amount || 0), 0)
    return `${byCurrency.size > 1 ? `*${code}*\n` : ''}${lines.join('\n\n')}\n\n*Total ${formatMoney(total, code)}*\n${allCurrencyRows.length} transaksi`
  })

  const hidden = Math.max(rows.length - visible.length, 0)
  return `📊 *${title}*\n\n${blocks.join('\n\n')}${hidden > 0 ? `\n\nMenampilkan ${visible.length} dari ${rows.length} transaksi.` : ''}`.trim()
}

export async function generateReport(
  supabase: AdminClient,
  args: {
    account: AccountContext
    message: string
    messageLogId?: string | null
  },
): Promise<string> {
  const categories = await loadAvailableCategories(supabase, args.account.account.id)
  const previous = await loadPreviousReportContext(supabase, args.account)
  const explicit = explicitIntent(
    args.message,
    categories,
    args.account.account.timezone,
  )
  const followUp = isLikelyFollowUp(args.message, previous)

  let intent = normalizeIntent(explicit, followUp ? previous : null)
  const text = normalizeRuleText(args.message)

  // Untuk pertanyaan detail seperti "pengeluaran hari ini apa saja", pilih list,
  // bukan total. Follow-up mempertahankan konteks query sebelumnya.
  if (!explicit.metric && !followUp && /(apa saja|apa aja|rincian|detail|tampilkan)/.test(text)) {
    intent.metric = 'list'
  }

  const localLooksWeak =
    Object.keys(explicit).length === 0 ||
    (followUp && Object.keys(explicit).length <= 1) ||
    /\b(?:mana|gimana|bagaimana|coba|saja|aja|tadi)\b/.test(text)

  if (localLooksWeak) {
    const aiIntent = await parseReportIntentWithAi(supabase, {
      accountId: args.account.account.id,
      messageLogId: args.messageLogId,
      message: args.message,
      categories,
      previousContext: followUp ? (previous as AiReportIntent | null) : null,
    })
    const cleaned = cleanAiIntent(aiIntent)
    if (Object.keys(cleaned).length) {
      intent = normalizeIntent(cleaned, followUp ? previous : intent)
    }
  }

  await saveReportContext(supabase, args.account, intent, args.messageLogId)

  const { bySlug, byId } = categoryMaps(categories)
  const category = intent.category_slug ? bySlug.get(intent.category_slug) || null : null
  const subcategory = intent.subcategory_slug ? bySlug.get(intent.subcategory_slug) || null : null

  if (intent.metric === 'recent') {
    let query = supabase
      .from('transactions')
      .select('id, amount, currency_code, merchant, item_description, payment_method, occurred_on, created_at, category_id, subcategory_id')
      .eq('account_id', args.account.account.id)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(intent.limit)

    if (intent.currency) query = query.eq('currency_code', intent.currency)
    if (intent.payment_method) query = query.ilike('payment_method', intent.payment_method)
    const { data, error } = await query
    if (error) throw error
    if (!data?.length) return '📊 *Belum ada pengeluaran*\n\nTidak ada transaksi yang cocok.'

    return renderTransactionList(data, { ...intent, sort: 'time_desc' }, byId, `${data.length} transaksi terakhir`)
  }

  if (intent.metric === 'compare_months') {
    const current = dateRange('month', args.account.account.timezone)
    const previousMonth = dateRange('last_month', args.account.account.timezone)
    const { data, error } = await supabase
      .from('transactions')
      .select('amount, currency_code, occurred_on')
      .eq('account_id', args.account.account.id)
      .is('deleted_at', null)
      .gte('occurred_on', previousMonth.start)
      .lte('occurred_on', current.end)
    if (error) throw error

    const currencies = new Set<CurrencyCode>()
    const curr = new Map<CurrencyCode, number>()
    const prev = new Map<CurrencyCode, number>()
    for (const row of data || []) {
      const code = row.currency_code as CurrencyCode
      if (intent.currency && code !== intent.currency) continue
      currencies.add(code)
      const target = row.occurred_on >= current.start ? curr : prev
      target.set(code, (target.get(code) || 0) + Number(row.amount || 0))
    }
    if (!currencies.size) return '📊 *Belum ada data*\n\nBelum ada pengeluaran untuk dibandingkan.'

    const blocks = [...currencies].map((code) => {
      const a = curr.get(code) || 0
      const b = prev.get(code) || 0
      const delta = b > 0 ? ((a - b) / b) * 100 : null
      return `*${code}*\nBulan ini · *${formatMoney(a, code)}*\nBulan lalu · ${formatMoney(b, code)}${delta === null ? '' : `\nPerubahan · ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%`}`
    })
    return `📊 *Perbandingan pengeluaran*\n\n${blocks.join('\n\n')}`
  }

  // WA Expense v1.15: month-aware reports + optimized menu
  const range =
    intent.range_start && intent.range_end
      ? { start: intent.range_start, end: intent.range_end }
      : dateRange(intent.period, args.account.account.timezone)
  let query = supabase
    .from('transactions')
    .select('id, amount, currency_code, merchant, item_description, payment_method, category_id, subcategory_id, occurred_on, created_at')
    .eq('account_id', args.account.account.id)
    .is('deleted_at', null)
    .gte('occurred_on', range.start)
    .lte('occurred_on', range.end)

  if (intent.currency) query = query.eq('currency_code', intent.currency)
  if (category) query = query.eq('category_id', category.id)
  if (subcategory) query = query.eq('subcategory_id', subcategory.id)
  if (intent.merchant) query = query.ilike('merchant', `%${intent.merchant}%`)
  if (intent.payment_method) query = query.ilike('payment_method', intent.payment_method)

  const { data, error } = await query
  if (error) throw error
  const rows = data || []
  if (!rows.length) return '📊 *Belum ada pengeluaran*\n\nTidak ada transaksi untuk periode atau filter ini.'

  const scope = scopeLabel(intent, category, subcategory)
  const label = intent.range_label || periodTitle(intent.period, range)
  const titleScope = scope ? ` · ${scope}` : ''

  if (intent.metric === 'list') {
    return renderTransactionList(rows, intent, byId, `Pengeluaran ${label}${titleScope}`)
  }

  if (intent.metric === 'count') {
    const summary = summarizeByCurrency(rows)
    const lines = [...summary].map(([code, s]) => `${code}: ${s.count} transaksi`)
    return `📊 *Jumlah transaksi ${label}${titleScope}*\n\n${lines.join('\n')}`
  }

  if (intent.metric === 'largest') {
    const byCurrency = new Map<CurrencyCode, any>()
    for (const row of rows) {
      const code = row.currency_code as CurrencyCode
      if (!byCurrency.has(code) || Number(row.amount) > Number(byCurrency.get(code).amount)) byCurrency.set(code, row)
    }
    const lines = [...byCurrency].map(([code, row]) => {
      const categoryName = byId.get(row.category_id)?.name || 'Lainnya'
      const labelName = row.merchant || row.item_description || categoryName
      const details = [row.item_description && row.merchant ? row.item_description : null, categoryName, row.payment_method]
        .filter(Boolean)
        .join(' · ')
      return `*${formatMoney(row.amount, code)}* · ${labelName}${details ? `\n${details}` : ''}`
    })
    return `💸 *Terbesar ${label}${titleScope}*\n\n${lines.join('\n\n')}`
  }

  if (intent.metric === 'top_categories') {
    const groups = new Map<string, { code: CurrencyCode; category: string; total: number; count: number }>()
    for (const row of rows) {
      const code = row.currency_code as CurrencyCode
      const cat = byId.get(row.category_id)?.name || 'Lainnya'
      const key = `${code}:${cat}`
      const current = groups.get(key) || { code, category: cat, total: 0, count: 0 }
      current.total += Number(row.amount || 0)
      current.count += 1
      groups.set(key, current)
    }
    const currencies = [...new Set([...groups.values()].map((x) => x.code))]
    const blocks = currencies.map((code) => {
      const items = [...groups.values()].filter((x) => x.code === code).sort((a, b) => b.total - a.total).slice(0, intent.limit)
      return `${currencies.length > 1 ? `${code}\n` : ''}${items.map((x, i) => `${i + 1}. ${x.category} — ${formatMoney(x.total, code)} (${x.count} trx)`).join('\n')}`
    })
    return `📊 *Kategori terbesar ${label}${titleScope}*\n\n${blocks.join('\n\n')}`
  }

  if (intent.metric === 'top_merchants') {
    const groups = new Map<string, { code: CurrencyCode; merchant: string; total: number; count: number }>()
    for (const row of rows) {
      if (!row.merchant) continue
      const code = row.currency_code as CurrencyCode
      const key = `${code}:${normalizeRuleText(row.merchant)}`
      const current = groups.get(key) || { code, merchant: row.merchant, total: 0, count: 0 }
      current.total += Number(row.amount || 0)
      current.count += 1
      groups.set(key, current)
    }
    if (!groups.size) return '📊 *Belum ada data merchant*\n\nTidak ada merchant yang cocok pada periode ini.'
    const currencies = [...new Set([...groups.values()].map((x) => x.code))]
    const blocks = currencies.map((code) => {
      const items = [...groups.values()].filter((x) => x.code === code).sort((a, b) => b.total - a.total).slice(0, intent.limit)
      return `${currencies.length > 1 ? `${code}\n` : ''}${items.map((x, i) => `${i + 1}. ${x.merchant} — ${formatMoney(x.total, code)} (${x.count}x)`).join('\n')}`
    })
    return `📊 *Merchant terbesar ${label}${titleScope}*\n\n${blocks.join('\n\n')}`
  }

  const summary = summarizeByCurrency(rows)
  const lines = [...summary].map(([code, s]) => `*${formatMoney(s.total, code)}*\n${s.count} transaksi`)
  return `📊 *Pengeluaran ${label}${titleScope}*\n\n${lines.join('\n\n')}`
}
