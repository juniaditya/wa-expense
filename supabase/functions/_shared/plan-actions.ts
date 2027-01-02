import { knownPaymentFromText } from './payment.ts'
import type { AdminClient } from './supabase.ts'
import type { AccountContext, CategoryRecord, Classification, CurrencyCode, ParsedDraft } from './types.ts'
import { type Action, type Ask, type Deduction, type Fields, type Income, type IncomeSet, type Find, MAX_AMOUNT, type PlanItem, type PlanState, type QuickReply, type ReportMetric, type ReportQuery, type Row } from './plan-types.ts'
import { setActiveCurrency } from './account.ts'
import { type BudgetMatch, budgetRowLabel, findBudget, loadBudgets, monthRange, saveMonthlyBudget, viewBudgets } from './budgets.ts'
import { classifyDeterministically, learnKeywordRule, learnMerchantRule } from './classifier.ts'
import { classifyDraftsWithAi } from './ai.ts'
import { AI } from './config.ts'
import { dateRange, shiftYmd, todayYmd } from './date.ts'
import { generateInsights } from './insights.ts'
import { normalizeRuleText, titleCaseSimple } from './normalize.ts'
import { dateLabel } from './response-formatters.ts'
import { runReport } from './reports.ts'
import { fresh, PLAN_TTL } from './plan-state.ts'
import { type About, analyze } from './analysis.ts'
import { advise, monthOf } from './advice.ts'
import { billKey, billStatuses, type BillStatus, loadBills, matchBill, suggestionText, viewBills } from './bills.ts'
import { findCategory, findTransactions, namesSub, toRow } from './transactions-find.ts'
import { describeItem } from './plan-format.ts'
import { resolveIncome, saveIncomes, slipProblem, updateIncome } from './income.ts'

const MAX_ROWS = 500
const CHUNK = 100

// ---------------------------------------------------------------- validasi

// deno-lint-ignore no-explicit-any
type Raw = Record<string, any>

const text = (value: unknown, max = 80) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined
const oneOf = <T extends string>(value: unknown, options: readonly T[]) => options.includes(value as T) ? value as T : undefined
const currencyOf = (value: unknown) => oneOf<CurrencyCode>(value, ['IDR', 'JPY'])

function amountOf(value: unknown) {
  const amount = typeof value === 'number' ? Math.round(value) : NaN
  return amount > 0 && amount <= MAX_AMOUNT ? amount : undefined
}

function dateOf(value: unknown) {
  const ymd = text(value, 10)
  if (!ymd || !/^20\d{2}-\d{2}-\d{2}$/.test(ymd)) return undefined
  const date = new Date(`${ymd}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(ymd) ? ymd : undefined
}

function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
}

/** "gopay", "Gopay", dan "GoPay" harus tersimpan dengan satu ejaan. */
function paymentOf(value: unknown): string | undefined {
  const raw = text(value, 40)
  return raw && (knownPaymentFromText(raw) || raw)
}

const fieldsOf = (raw: Raw): Fields => compact({
  amount: amountOf(raw.amount),
  currency: currencyOf(raw.currency),
  item: text(raw.item),
  merchant: text(raw.merchant),
  payment: paymentOf(raw.payment),
  date: dateOf(raw.date),
  category: text(raw.category),
  sub: text(raw.sub),
})

function findOf(value: unknown): Find {
  const raw = (value && typeof value === 'object' ? value : {}) as Raw
  let from = dateOf(raw.from)
  let to = dateOf(raw.to)
  if (from && to && from > to) [from, to] = [to, from]
  return compact({
    text: text(raw.text),
    category: text(raw.category),
    sub: text(raw.sub),
    payment: paymentOf(raw.payment),
    currency: currencyOf(raw.currency),
    amount: amountOf(raw.amount),
    from: from || to,
    to: to || from,
    last: raw.last === true || undefined,
    selected: raw.selected === true || undefined,
    recent: Number.isInteger(raw.recent) && raw.recent > 0 ? raw.recent as number : undefined,
    all: raw.all === true || undefined,
  })
}

const KINDS: Ask['kind'][] = ['category', 'expensive', 'why', 'often', 'save', 'enough', 'weekend', 'forecast', 'small', 'nospend', 'tips']
const WHATS = ['refund', 'payday', 'returned', 'cash', 'saving', 'others', 'reminder', 'recurring', 'export', 'other'] as const
const METRICS: ReportMetric[] = ['total', 'count', 'list', 'largest', 'top_categories', 'top_merchants', 'recent', 'average', 'compare']

const isMonth = (value: unknown) => /^20\d{2}-(?:0[1-9]|1[0-2])$/.test(String(value || ''))

function deductionsOf(value: unknown): Deduction[] {
  return (Array.isArray(value) ? value : []).slice(0, 15).flatMap((raw) => {
    const amount = amountOf(raw?.amount)
    return amount ? [{ name: titleCaseSimple(text(raw?.name, 40) || 'Potongan'), amount }] : []
  })
}

export function reportOf(raw: Raw, zone: string): ReportQuery {
  const month = dateRange('month', zone)
  let from = dateOf(raw.from) || dateOf(raw.to) || month.start
  let to = dateOf(raw.to) || dateOf(raw.from) || month.end
  if (from > to) [from, to] = [to, from]
  let vsFrom = dateOf(raw.vs_from)
  let vsTo = dateOf(raw.vs_to)
  if (vsFrom && vsTo && vsFrom > vsTo) [vsFrom, vsTo] = [vsTo, vsFrom]
  let metric = oneOf(raw.metric, METRICS) || 'total'
  if (metric === 'compare' && !(vsFrom && vsTo)) metric = 'total'
  const { text: words, category, sub, payment, currency } = findOf(raw.find)
  return {
    metric, from, to,
    ...(metric === 'compare' ? { vs_from: vsFrom, vs_to: vsTo } : {}),
    find: compact({ text: words, category, sub, payment, currency }),
    limit: Math.min(Math.max(Math.round(Number(raw.limit)) || 20, 1), 20),
    sort: oneOf(raw.sort, ['time_desc', 'time_asc', 'amount_desc', 'amount_asc'] as const) || 'time_desc',
  }
}

/** Keluaran AI tidak pernah dipercaya: hanya bentuk dan nilai yang sah yang diteruskan. */
export function parseActions(raws: unknown[], zone: string): Action[] {
  const thisMonth = todayYmd(zone).slice(0, 7)
  return raws.slice(0, 40).flatMap((value): Action[] => {
    if (!value || typeof value !== 'object') return []
    const raw = value as Raw
    const n = Number.isInteger(raw.n) && raw.n > 0 ? raw.n as number : 0
    const scope = {
      category: text(raw.category) || '',
      sub: text(raw.sub),
      month: /^20\d{2}-(?:0[1-9]|1[0-2])$/.test(String(raw.month || '')) ? String(raw.month) : thisMonth,
      currency: currencyOf(raw.currency),
    }
    switch (raw.do) {
      case 'record': {
        const fields = fieldsOf(raw)
        const name = fields.merchant || fields.item
        return fields.amount
          ? [{ do: 'record', ...fields, amount: fields.amount }]
          : [{ do: 'ask', question: `Berapa nominal${name ? ` untuk ${name}` : 'nya'}?` }]
      }
      case 'amend': return n ? [compact({ do: 'amend' as const, n, ...fieldsOf(raw), gross: amountOf(raw.gross) })] : []
      case 'drop': return n ? [{ do: 'drop', n }] : []
      case 'edit': return [{ do: 'edit', find: findOf(raw.find), set: fieldsOf((raw.set || {}) as Raw) }]
      case 'delete': return [{ do: 'delete', find: findOf(raw.find) }]
      case 'budget_set': return [{
        do: 'budget_set', ...scope,
        amount: amountOf(raw.amount) ?? null,
        mode: oneOf(raw.mode, ['set', 'add', 'subtract'] as const) || 'set',
        repeat: typeof raw.repeat === 'boolean' ? raw.repeat : null,
      }]
      case 'budget_delete': return [{ do: 'budget_delete', ...scope }]
      case 'budget_view': return [{ do: 'budget_view', ...scope }]
      case 'advise': return [{ do: 'advise', amount: amountOf(raw.amount) ?? null, item: text(raw.item) || text(raw.merchant), category: text(raw.category), sub: text(raw.sub), currency: scope.currency || undefined, month: scope.month }]
      case 'currency': return scope.currency ? [{ do: 'currency', currency: scope.currency }] : [{ do: 'ask', question: 'Mata uang yang didukung hanya IDR dan JPY. Pakai yang mana?' }]
      case 'bill_set': {
        const name = text(raw.name) || text(raw.item) || text(raw.merchant)
        const day = Number.isInteger(raw.day) && raw.day >= 1 && raw.day <= 31 ? raw.day as number : undefined
        return name ? [compact({ do: 'bill_set' as const, name, amount: amountOf(raw.amount), day, category: text(raw.category), sub: text(raw.sub), currency: currencyOf(raw.currency) })]
          : [{ do: 'ask', question: 'Tagihan apa yang mau diingatkan? Tulis misalnya *ingatkan kos 1,5jt tiap tanggal 1*.' }]
      }
      case 'bill_delete': return [{ do: 'bill_delete', name: text(raw.name) || text(raw.item) || '' }]
      case 'bill_paid': return [{ do: 'bill_paid', name: text(raw.name) || text(raw.item) || '', date: dateOf(raw.date) }]
      case 'bill_view': return [{ do: 'bill_view' }]
      case 'notify': {
        const what = oneOf(raw.what, ['weekly', 'daily', 'budget', 'all'] as const)
        return what && typeof raw.on === 'boolean' ? [{ do: 'notify', what, on: raw.on }] : []
      }
      case 'report': return [{ do: 'report', query: reportOf(raw, zone) }]
      case 'analyze': {
        const kind = oneOf(raw.kind, KINDS)
        const { from, to, find } = reportOf({ from: raw.from, to: raw.to, find: raw }, zone)
        if (!kind) return []
        if ((kind === 'often' || kind === 'save') && !find.text && !find.category) return [{ do: 'ask', question: 'Barang apa yang mau dianalisis? Tulis misalnya *seberapa sering beli kopi*.' }]
        return [compact({ do: 'analyze' as const, kind, category: find.category || undefined, sub: find.sub || undefined, text: find.text || undefined, currency: find.currency || undefined, from, to })]
      }
      case 'usual': {
        const name = text(raw.text) || text(raw.item) || text(raw.merchant)
        return name ? [compact({ do: 'usual' as const, text: name, payment: paymentOf(raw.payment), date: dateOf(raw.date) })] : []
      }
      case 'income': {
        const deductions = deductionsOf(raw.deductions)
        return [compact({
          do: 'income' as const, name: text(raw.name) && titleCaseSimple(text(raw.name)!), amount: amountOf(raw.amount), gross: amountOf(raw.gross),
          deductions: deductions.length ? deductions : undefined, currency: currencyOf(raw.currency), date: dateOf(raw.date),
        })]
      }
      case 'income_edit': {
        const set = (raw.set || {}) as Raw
        return [compact({
          do: 'income_edit' as const, last: raw.last === true || undefined, month: isMonth(raw.month) ? String(raw.month) : undefined, name: text(raw.name),
          set: compact({ amount: amountOf(set.amount), gross: amountOf(set.gross), currency: currencyOf(set.currency), date: dateOf(set.date), name: text(set.name) }) as IncomeSet,
        })]
      }
      case 'income_delete': return [compact({ do: 'income_delete' as const, month: isMonth(raw.month) ? String(raw.month) : undefined, name: text(raw.name) })]
      case 'income_cut': return [{ do: 'income_cut', deductions: deductionsOf(raw.deductions) }]
      case 'income_view': return [{ do: 'income_view', month: scope.month }]
      case 'payday': return [{ do: 'payday' }]
      case 'insight': return [{ do: 'insight' }]
      case 'unsupported': return [{ do: 'unsupported', what: oneOf(raw.what, WHATS) || 'other' }]
      case 'ask': return [{ do: 'ask', question: text(raw.question, 300) || 'Bisa diperjelas maksudnya?' }]
      case 'chat': return [{ do: 'chat', kind: oneOf(raw.kind, ['greeting', 'thanks', 'other'] as const) || 'other' }]
      default: return []
    }
  })
}

// ---------------------------------------------------------------- dari maksud menjadi rencana pasti

export type Resolved = {
  items: PlanItem[]
  amends: Array<{ key: string; fields: Fields }>
  drops: string[]
  answers: string[]
  select?: PlanState['select']
  target?: PlanState['target']
  report?: PlanState['report']
  offer?: PlanState['offer']
  buttons?: QuickReply[]
  salary?: PlanState['salary']
  /** Yang dibahas jawaban ini, dasar pilihan analisis berikutnya. */
  about?: About
}

type Context = {
  account: AccountContext
  categories: CategoryRecord[]
  state: PlanState
  /** Yang baru saja dicatat, sesuai urutan yang ditampilkan. */
  recent?: Row[]
  /** Nomor awal bila sebagian isi pesan ini sudah diproses lebih dulu. */
  base?: number
  /** Semuanya diperlihatkan dulu, misalnya dari foto atau voice note. */
  review?: boolean
  message: string
  messageLogId: string
  source: Classification['source']
  provider: string | null
  model: string | null
}

const UNSUPPORTED: Record<Extract<Action, { do: 'unsupported' }>['what'], string> = {
  refund: '💡 *Uang belanja yang kembali* bukan pendapatan, jadi tidak saya catat.\n\nSupaya totalnya pas, ubah atau hapus catatan belanjanya, misalnya *hapus sepatu kemarin*.',
  payday: '💴 Pengingat gajian ada di *Pengaturan → Gaji tetap* pada aplikasi atau website.\n\nGajinya sudah masuk? Tulis saja, misalnya *gaji 200rb yen*.',
  returned: '💡 Ini terlihat seperti *uang yang kembali* ke Anda, jadi tidak saya catat sebagai pengeluaran.\n\nPinjamannya dulu tercatat? Hapus supaya totalnya pas, misalnya *hapus pinjaman budi*.',
  cash: '💡 *Tarik tunai* bukan pengeluaran, uangnya hanya pindah ke dompet. Catat saat dibelanjakan, supaya tidak terhitung dua kali.\n\nAda biayanya? Tulis *biaya admin 7500*.',
  saving: '💡 *Target tabungan* belum tersedia, jadi belum ada yang saya simpan. Uang yang ditabung juga bukan pengeluaran.\n\nSaya bisa bantu cari yang bisa dihemat.',
  others: '💡 Saya tidak bisa membandingkan dengan orang lain. Yang bisa saya lihat hanya catatan Anda sendiri.',
  reminder: '💡 Pengingat baru ada untuk *tagihan bulanan*, misalnya *ingatkan kos 1,5jt tiap tanggal 1*. Yang lain belum bisa, jadi belum ada yang dijadwalkan.',
  recurring: '💡 Saya belum bisa mencatat otomatis berulang, tapi bisa *mengingatkan* tiap bulan. Tulis misalnya *ingatkan netflix 54rb tiap tanggal 5*.',
  export: '💡 *Kirim file atau Excel* belum tersedia. Riwayat lengkap ada di halaman Transaksi pada dashboard.',
  other: '💡 Yang itu belum bisa saya lakukan. Ketik *MENU* untuk melihat yang bisa.',
}
const CHAT: Record<Extract<Action, { do: 'chat' }>['kind'], string> = {
  greeting: '👋 Halo! Tulis pengeluaranmu, misalnya *kopi 18k*, atau tanya *bulan ini habis berapa*.',
  thanks: '👍 Sama-sama!',
  other: '💬 Saya bisa bantu catat, cari, ubah, dan rangkum pengeluaran, juga catat gaji. Ketik *MENU* untuk contohnya.',
}

const ref = (c: CategoryRecord | null) => c ? { id: c.id, name: c.name } : null
const asMatch = (scope: ReturnType<typeof findCategory>): BudgetMatch => ({ category: scope.category, subcategory: scope.sub })

function draftOf(fields: Fields & { amount: number }, account: AccountContext, raw: string): ParsedDraft {
  return {
    raw,
    amount: fields.amount,
    currency_code: fields.currency || account.activeCurrency,
    payment_method: fields.payment || null,
    occurred_on: fields.date || todayYmd(account.account.timezone),
    merchant: fields.merchant || null,
    item_description: fields.item ? titleCaseSimple(fields.item) : null,
    descriptionText: normalizeRuleText(`${fields.merchant || ''} ${fields.item || ''}`),
  }
}

async function resolveRecords(supabase: AdminClient, ctx: Context, actions: Array<Extract<Action, { do: 'record' }>>): Promise<Array<Extract<PlanItem, { kind: 'record' }>>> {
  const drafts = actions.map((action) => draftOf(action, ctx.account, ctx.message))
  const rules = await Promise.all(drafts.map((draft) =>
    classifyDeterministically(supabase, { accountId: ctx.account.account.id, draft, categories: ctx.categories })))

  const bySlug = (slug: string | null | undefined) => slug ? ctx.categories.find((c) => c.slug === slug) || null : null
  const items = actions.map((action, index) => {
    const draft = drafts[index]
    const rule = rules[index]
    const scope = findCategory(ctx.categories, action.category, action.sub)
    // Kebiasaan yang pernah dikoreksi pengguna menang, kecuali pesan ini menyebut kategorinya.
    const useRule = rule && (!scope.category || (rule.source === 'user_rule' && !/\bkategori\b/i.test(ctx.message)))
    const category = useRule ? ctx.categories.find((c) => c.id === rule.category_id) || null : scope.category
    const sub = useRule ? ctx.categories.find((c) => c.id === rule.subcategory_id) || null : scope.sub
    return {
      key: `${ctx.messageLogId}:${index}`,
      kind: 'record' as const,
      logId: ctx.messageLogId,
      index,
      raw: ctx.message,
      amount: draft.amount,
      currency: draft.currency_code,
      merchant: draft.merchant || (useRule ? rule.merchant : null),
      item: useRule && !draft.merchant ? rule.item_description : draft.item_description,
      payment: draft.payment_method,
      date: draft.occurred_on,
      category: ref(category),
      sub: ref(sub),
      source: useRule ? rule.source : category ? ctx.source : 'unknown' as const,
      confidence: useRule ? rule.confidence : null,
      provider: useRule ? null : ctx.provider,
      model: useRule ? null : ctx.model,
    }
  })

  const unknown = items.flatMap((item, index) => item.category ? [] : [index])
  if (unknown.length && AI.enabled()) {
    try {
      const ai = await classifyDraftsWithAi(supabase, {
        accountId: ctx.account.account.id, messageLogId: ctx.messageLogId, categories: ctx.categories, drafts: unknown.map((i) => drafts[i]),
      })
      for (const guess of ai.items) {
        const item = items[unknown[Number(guess.index)]]
        const category = bySlug(guess.category_slug)
        if (!item || !category || category.parent_id) continue
        const sub = bySlug(guess.subcategory_slug)
        const confidence = Number(guess.confidence)
        Object.assign(item, {
          category: ref(category),
          sub: sub?.parent_id === category.id ? ref(sub) : null,
          merchant: item.merchant || text(guess.merchant) || null,
          item: guess.merchant ? text(guess.item_description) || null : item.item,
          source: ai.provider === AI.primary()?.name ? 'ai_primary' : 'ai_fallback',
          confidence: confidence >= 0 && confidence <= 1 ? confidence : null,
          provider: ai.provider,
          model: ai.model,
        })
      }
    } catch (error) {
      console.error('AI classification failed:', error)
    }
  }
  return items
}

async function resolveRows(supabase: AdminClient, ctx: Context, find: Find, verb: 'edit' | 'delete'): Promise<{ rows: Row[]; exact: boolean }> {
  const { account, categories, state } = ctx
  if (find.recent) return { rows: ctx.recent?.slice(find.recent - 1, find.recent) || [], exact: true }
  if (find.selected && fresh(state.target?.at)) return { rows: [state.target!.row], exact: true }

  const criteria = Boolean(find.text || find.category || find.sub || find.payment || find.amount || find.from)
  if (!criteria) {
    if (find.all) return { rows: [], exact: false } // "hapus semua" tanpa batas tidak pernah ditebak
    if (!find.last && verb === 'delete') return { rows: [], exact: false }
    return { rows: await lastRows(supabase, ctx), exact: verb === 'delete' }
  }
  const rows = (await findTransactions(supabase, account, find, categories)).map((row) => toRow(row, categories))
  // "Kopinya kemarin deh": tanggal barunya kadang ikut terbaca sebagai pencarian, padahal maksudnya yang baru dicatat.
  if (!rows.length && find.text && !find.all && verb === 'edit') {
    const words = normalizeRuleText(find.text)
    const just = (ctx.recent || []).filter((row) => normalizeRuleText(`${row.merchant || ''} ${row.item || ''}`).includes(words))
    if (just.length) return { rows: just, exact: just.length === 1 }
  }
  if (find.last) return { rows: rows.slice(0, 1), exact: true }
  return { rows, exact: Boolean(find.all) || rows.length === 1 }
}

export async function lastRows(supabase: AdminClient, ctx: Pick<Context, 'account' | 'categories' | 'state'>): Promise<Row[]> {
  const base = () => supabase
    .from('transactions')
    .select('id,amount,currency_code,merchant,item_description,payment_method,category_id,subcategory_id,occurred_on,created_at')
    .eq('account_id', ctx.account.account.id)
    .is('deleted_at', null)
  if (ctx.state.batch?.length) {
    const { data, error } = await base().in('id', ctx.state.batch.slice(0, CHUNK))
    if (error) throw error
    const order = ctx.state.batch
    if (data?.length) return data.map((row) => toRow(row, ctx.categories)).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  }
  const { data, error } = await base().order('created_at', { ascending: false }).limit(1)
  if (error) throw error
  return (data || []).map((row) => toRow(row, ctx.categories))
}

type EditSet = Extract<PlanItem, { kind: 'edit' }>['set']

function editSet(fields: Fields, categories: CategoryRecord[]): EditSet | string {
  const { category, sub, ...rest } = fields
  if (!category && !sub) return rest
  const scope = findCategory(categories, category, sub)
  if (!scope.category) return `❓ Kategori *${category || sub}* tidak ada. Tulis nama kategori yang ada, misalnya *Transportasi*.`
  return { ...rest, category: ref(scope.category)!, sub: ref(scope.sub) }
}

const changesRow = (row: Row, set: EditSet) =>
  (set.amount !== undefined && set.amount !== row.amount) ||
  (set.currency !== undefined && set.currency !== row.currency) ||
  (set.date !== undefined && set.date !== row.date) ||
  (set.payment !== undefined && set.payment !== row.payment) ||
  (set.merchant !== undefined && set.merchant !== row.merchant) ||
  (set.item !== undefined && set.item !== row.item) ||
  (set.category !== undefined && (set.sub?.name || set.category.name) !== row.category)

export function changeItem(key: string, rows: Row[], set: EditSet | null): PlanItem {
  return set ? { key, kind: 'edit', rows, set } : { key, kind: 'delete', rows }
}

type Advise = Extract<Action, { do: 'advise' }>

/** Beberapa barang dalam satu pertanyaan dihitung bersama, bukan seolah-olah dibeli sendiri-sendiri. */
async function resolveAdvice(supabase: AdminClient, ctx: Context, questions: Advise[], out: Resolved) {
  const { account, categories } = ctx
  if (questions.some((q) => q.month !== todayYmd(account.account.timezone).slice(0, 7))) {
    out.answers.push('💡 Pertimbangan baru bisa dihitung untuk *bulan ini*. Untuk bulan lain, coba *sisa budget bulan depan*.')
    return
  }
  const priced = questions.filter((q): q is Advise & { amount: number } => q.amount !== null)
  const groups = new Map<CurrencyCode, Array<Advise & { amount: number }>>()
  for (const q of priced) {
    const currency = q.currency || account.activeCurrency
    groups.set(currency, [...(groups.get(currency) || []), q])
  }
  const waiting = (currency: CurrencyCode) => [...(ctx.state.plan && fresh(ctx.state.plan.at, PLAN_TTL) ? ctx.state.plan.items : []), ...out.items]
    .filter((item) => item.kind === 'record' && item.currency === currency).length

  const offers: NonNullable<PlanState['offer']>['items'] = []
  for (const [currency, list] of groups) {
    // Kategorinya ditentukan dengan aturan yang sama seperti saat benar-benar dicatat.
    const items = await resolveRecords(supabase, ctx, list.map((q) => ({ do: 'record', amount: q.amount, item: q.item, category: q.category, sub: q.sub, currency })))
    const buys = items.flatMap((item) => {
      offers.push(item)
      const name = item.merchant || item.item || 'Pembelian ini'
      return [{ amount: item.amount, label: name, category: item.category?.id || null, sub: item.sub?.id || null }]
    })
    out.answers.push(await advise(supabase, account, { buys, about: { category: null, sub: null }, currency, waiting: waiting(currency) }, categories))
  }
  if (offers.length && offers.every((item) => item.item || item.merchant)) out.offer = { at: Date.now(), items: offers.map((item, index) => ({ ...item, index })) }

  for (const q of priced.length ? [] : questions.slice(0, 1)) {
    const scope = findCategory(categories, q.category, q.sub)
    const currency = q.currency || account.activeCurrency
    out.answers.push(await advise(supabase, account, { buys: [], about: { category: scope.category?.id || null, sub: scope.sub?.id || null }, currency, waiting: waiting(currency) }, categories))
  }
}

async function resolveBill(supabase: AdminClient, ctx: Context, action: Extract<Action, { do: 'bill_set' }>, key: string, out: Resolved) {
  const { account } = ctx
  const bills = await loadBills(supabase, account)
  // Lengkap dengan nominal dan tanggal berarti tagihan sendiri: "kos" tidak boleh menimpa "Kos Adik".
  const saved = action.amount && action.day ? bills.find((bill) => billKey(bill.name) === billKey(action.name)) : matchBill(bills, action.name, true)
  // Koreksi atas tagihan yang masih menunggu ("eh tanggal 5") melanjutkan isinya, bukan mulai dari kosong.
  const live = ctx.state.plan && fresh(ctx.state.plan.at, PLAN_TTL) ? ctx.state.plan.items : []
  const waiting = live.filter((item) => item.kind === 'bill_set').find((item) => billKey(item.name) === billKey(saved?.name || action.name))
  // Hanya bulanan. "Ingetin besok" dan "tiap minggu" tidak boleh diam-diam menjadi pengingat bulanan.
  const said = normalizeRuleText(ctx.message)
  const monthly = /\b(?:(?:tiap|setiap)(?: awal| akhir)? (?:bulan|tanggal|tgl|\d)|per bulan|bulanan)/.test(said)
  if (/\b(?:tiap|setiap|per) (?:hari|minggu|pekan|tahun|senin|selasa|rabu|kamis|jumat|sabtu)\b/.test(said) || (!saved && !waiting && !monthly && /\b(?:besok|lusa|nanti|depan)\b/.test(said))) {
    out.answers.push(UNSUPPORTED.reminder)
    return
  }
  const name = saved?.name || titleCaseSimple(action.name)
  const amount = action.amount ?? waiting?.amount ?? saved?.amount
  const day = action.day ?? waiting?.day ?? saved?.day
  const currency = action.currency || waiting?.currency || saved?.currency || account.activeCurrency
  if (!amount) { out.answers.push(`❓ Berapa nominal *${name}* per bulan? Tulis misalnya *ingatkan ${billKey(name)} 100rb tiap tanggal ${day || 5}*.`); return }
  if (!day) { out.answers.push(`❓ *${name}* jatuh tempo tiap tanggal berapa? Tulis misalnya *ingatkan ${billKey(name)} ${amount}${currency === 'JPY' ? ' yen' : ''} tiap tanggal 5*.`); return }
  const byId = (id: string | null | undefined) => ref(ctx.categories.find((c) => c.id === id) || null)
  let scope = waiting ? { category: waiting.category, sub: waiting.sub } : { category: byId(saved?.category), sub: byId(saved?.sub) }
  if (!scope.category || action.category) {
    const [item] = await resolveRecords(supabase, ctx, [{ do: 'record', amount, item: action.name, category: action.category, sub: action.sub, currency }])
    if (item.category) scope = { category: item.category, sub: item.sub }
  }
  const before = saved ? { amount: saved.amount, currency: saved.currency, day: saved.day } : null
  out.items.push({ key, kind: 'bill_set', name, amount, currency, day, ...scope, before })
}

/** Balasan "sudah" atas pengingat. null berarti kalimatnya bukan tentang tagihan rutin. */
export async function resolvePaid(supabase: AdminClient, ctx: Pick<Context, 'account' | 'categories' | 'message' | 'messageLogId'>, name: string, date?: string, base = 0): Promise<Resolved | null> {
  const { account, categories } = ctx
  const today = todayYmd(account.account.timezone)
  const all = await billStatuses(supabase, account, categories)
  const out: Resolved = { items: [], amends: [], drops: [], answers: [] }
  let chosen: BillStatus[]
  if (name) {
    const bill = matchBill(all.map((item) => item.bill), name, true)
    if (!bill) return null
    chosen = all.filter((item) => item.bill === bill)
    if (chosen[0].paid) return { ...out, answers: [`✅ *${bill.name}* sudah tercatat tanggal ${dateLabel(chosen[0].paid)}. Tidak saya catat dua kali.`] }
  } else {
    chosen = all.filter((item) => item.active && !item.paid && item.due <= shiftYmd(today, 1))
    if (!chosen.length) return { ...out, answers: ['👌 Tidak ada tagihan rutin yang sedang menunggu dibayar.'] }
  }
  const find = (id: string | null) => ref(categories.find((c) => c.id === id) || null)
  out.items = chosen.map(({ bill }, i) => ({
    key: `${ctx.messageLogId}:${base + i}`, kind: 'record', logId: ctx.messageLogId, index: base + i, raw: ctx.message,
    amount: bill.amount, currency: bill.currency, item: bill.name, merchant: null, payment: null, date: date && date <= today ? date : today,
    category: find(bill.category), sub: find(bill.sub), source: 'manual', confidence: 1, provider: null, model: null,
  }))
  return out
}

export async function resolveActions(supabase: AdminClient, ctx: Context, actions: Action[]): Promise<Resolved> {
  const out: Resolved = { items: [], amends: [], drops: [], answers: [] }
  const { account, categories, state } = ctx
  const records = actions.filter((action) => action.do === 'record')
  if (records.length) out.items.push(...await resolveRecords(supabase, ctx, records))

  const questions = actions.filter((action) => action.do === 'advise')
  if (questions.length) await resolveAdvice(supabase, ctx, questions, out)

  let order = (ctx.base || 0) + records.length
  for (const action of actions) {
    const key = `${ctx.messageLogId}:${order++}`
    if (action.do === 'amend' || action.do === 'drop') {
      const item = state.plan?.items[action.n - 1]
      if (!item) out.answers.push(`❓ Tidak ada nomor ${action.n} di daftar yang menunggu.`)
      else if (action.do === 'drop') out.drops.push(item.key)
      else {
        const { do: _do, n: _n, ...fields } = action
        out.amends.push({ key: item.key, fields })
      }
    } else if (action.do === 'edit' || action.do === 'delete') {
      const set = action.do === 'edit' ? editSet(action.set, categories) : null
      if (typeof set === 'string') { out.answers.push(set); continue }
      const { from, text: words, category, sub, payment, amount, id, last, selected } = action.find
      // Pengubahan yang hanya dibatasi tanggal hampir selalu berarti nama barangnya terlewat dibaca.
      if (set && from && !(words || category || sub || payment || amount || id || last || selected)) {
        out.answers.push('❓ Transaksi mana yang mau diubah? Sebutkan nama barang, tempat, atau kategorinya.')
        continue
      }
      const single = actions.filter((a) => a.do === 'edit' || a.do === 'delete').length === 1
      const all = action.find.all || (single && /\b(?:semua|semuanya|seluruh)\b/i.test(ctx.message)) || undefined
      const found = await resolveRows(supabase, ctx, { ...action.find, all }, action.do)
      const verb = action.do === 'edit' ? 'diubah' : 'dihapus'
      if (!found.rows.length) {
        out.answers.push(Object.keys(action.find).some((k) => !['last', 'all'].includes(k))
          ? `🔎 Tidak ada transaksi yang cocok untuk ${verb}.`
          : `❓ Transaksi mana yang mau ${verb}? Sebutkan nama, tanggal, atau nominalnya.`)
        continue
      }
      if (found.rows.length > MAX_ROWS) {
        out.answers.push(`⚠️ Ada ${found.rows.length} transaksi yang cocok. Batasnya ${MAX_ROWS} sekali jalan, jadi persempit periodenya.`)
        continue
      }
      if (set && !Object.keys(set).length) {
        if (found.rows.length === 1) {
          out.target = { at: Date.now(), row: found.rows[0] }
          out.answers.push(readyToEdit(found.rows[0]))
        } else out.select = { at: Date.now(), rows: found.rows, set }
        continue
      }
      const rows = set ? found.rows.filter((row) => changesRow(row, set)) : found.rows
      if (!rows.length) { out.answers.push('✅ Sudah sesuai, tidak ada yang perlu diubah.'); continue }
      if (found.exact || rows.length === 1) out.items.push(changeItem(key, rows, set))
      else out.select = { at: Date.now(), rows, set }
    } else if (action.do === 'budget_set' || action.do === 'budget_delete' || action.do === 'budget_view') {
      const [year, month] = action.month.split('-').map(Number)
      const range = monthRange(year, month)
      const wide = /^(?:total|semua)?$/i.test(action.category)
      const scope = wide ? { category: null, sub: null } : findCategory(categories, action.category, action.sub)
      if (!wide && !scope.category) {
        out.answers.push(`❓ Budget untuk kategori apa? *${action.category}* belum saya kenali, jadi belum ada yang diubah.`)
        continue
      }
      // "budget makan" kadang dibaca AI sebagai subkategori ("Makan di Luar") yang tidak pernah disebut pengguna.
      if (scope.sub && scope.category && !namesSub(ctx.message, scope.category.name, scope.sub.name)
        && !(await loadBudgets(supabase, account, range, action.currency || null, asMatch(scope))).length) scope.sub = null
      const match = asMatch(scope)
      if (action.do === 'budget_view') {
        // Tidak ada budget sesempit yang ditanya? Tampilkan yang menaunginya, bukan "belum ada".
        const wider: BudgetMatch[] = [match, { category: match.category, subcategory: null }, { category: null, subcategory: null }]
        for (const [i, option] of wider.entries()) {
          if (i < 2 && !(await loadBudgets(supabase, account, range, action.currency || null, option)).length) continue
          out.answers.push(await viewBudgets(supabase, account, option, range, action.currency || null, categories))
          break
        }
        continue
      }
      const currency = action.currency || account.activeCurrency
      if (action.do === 'budget_delete') {
        const byId = new Map(categories.map((c) => [c.id, c]))
        const all = /^semua$/i.test(action.category)
        if (wide && !all && !/^total$/i.test(action.category)) { out.answers.push('❓ Budget mana yang dihapus? Sebutkan kategorinya.'); continue }
        const one = all ? null : await findBudget(supabase, account, match, range, currency)
        const budgets = all
          ? (await loadBudgets(supabase, account, range, action.currency || null, match)).map((b) => ({ id: b.id, label: budgetRowLabel(b, byId), amount: Number(b.amount), currency: b.currency_code }))
          : one ? [{ id: one.id, label: budgetRowLabel({ category_id: scope.category?.id || null, subcategory_id: scope.sub?.id || null }, byId), amount: one.amount, currency }] : []
        if (!budgets.length) out.answers.push(`💰 Belum ada budget itu di ${range.label}.`)
        else out.items.push({ key, kind: 'budget_delete', budgets, start: range.start })
        continue
      }
      if (!action.category) { out.answers.push('❓ Budget untuk kategori apa? Belum ada yang diubah.'); continue }
      const before = (await findBudget(supabase, account, match, range, currency))?.amount ?? null
      const relative = action.mode !== 'set' || action.amount === null
      if (relative && before === null) {
        out.answers.push(`💰 Belum ada budget itu di ${range.label}. Buat dulu, misalnya *budget ${scope.sub?.name || scope.category?.name || 'total'} 1jt*.`)
        continue
      }
      // AI kadang mengisi "repeat" tanpa diminta, dan itu bisa mematikan pengulangan diam-diam.
      const repeat = /\b(?:tiap|setiap|per bulan|bulanan|rutin|\w*ulang\w*)\b/i.test(ctx.message) ? action.repeat : null
      if (action.amount === null && repeat === null) { out.answers.push('❓ Berapa nominal budgetnya?'); continue }
      const amount = action.amount === null ? before!
        : action.mode === 'add' ? before! + action.amount
          : action.mode === 'subtract' ? before! - action.amount : action.amount
      if (amount <= 0 || amount > MAX_AMOUNT) { out.answers.push('⚠️ Hasil budgetnya tidak masuk akal, jadi tidak saya ubah.'); continue }
      out.items.push({ key, kind: 'budget_set', category: ref(scope.category), sub: ref(scope.sub), start: range.start, currency, before, amount, repeat })
    } else if (action.do === 'income' || action.do === 'income_edit' || action.do === 'income_delete' || action.do === 'income_cut' || action.do === 'income_view' || action.do === 'payday') {
      await resolveIncome(supabase, ctx, action, order, out)
    } else if (action.do === 'currency') {
      if (action.currency === account.activeCurrency) out.answers.push(`💱 Mata uang aktif sudah *${action.currency}*.`)
      else out.items.push({ key, kind: 'currency', currency: action.currency })
    } else if (action.do === 'bill_set') await resolveBill(supabase, ctx, action, key, out)
    else if (action.do === 'bill_delete') {
      // Menyebut waktu berarti catatan pengeluarannya, bukan tagihan rutinnya.
      if (/\b(?:kemarin|kemaren|tadi|hari ini|barusan|terakhir)\b/.test(normalizeRuleText(ctx.message)) && actions.length === 1) {
        out.answers.push(`❓ Mau hapus catatannya? Tulis *hapus pengeluaran ${action.name.toLowerCase()} kemarin*. Untuk pengingatnya, tulis *hapus tagihan rutin ${action.name.toLowerCase()}*.`)
        continue
      }
      const bills = await loadBills(supabase, account)
      const bill = matchBill(bills, action.name)
      if (bill) out.items.push({ key, kind: 'bill_delete', id: bill.id, name: bill.name, amount: bill.amount, currency: bill.currency })
      else out.answers.push(bills.length
        ? `❓ Tagihan rutin mana yang dihapus? Yang ada: ${bills.map((item) => `*${item.name}*`).join(', ')}.`
        : '🔔 Belum ada tagihan rutin, jadi tidak ada yang dihapus.')
    } else if (action.do === 'bill_paid') {
      const paid = await resolvePaid(supabase, ctx, action.name, action.date, order * 100)
      if (paid) { out.items.push(...paid.items); out.answers.push(...paid.answers) }
      else out.answers.push(`❓ Berapa nominal untuk *${action.name}*?`)
    } else if (action.do === 'bill_view') {
      const { answer, suggestions } = await viewBills(supabase, account, categories)
      out.answers.push(answer)
      out.buttons = suggestions.map((item) => ({ label: `Ingatkan ${item.name}`.slice(0, 40), value: suggestionText(item) }))
    } else if (action.do === 'notify') out.items.push({ key, kind: 'notify', what: action.what, on: action.on })
    else if (action.do === 'report') {
      out.answers.push(await runReport(supabase, account, action.query, categories))
      out.report = { at: Date.now(), query: action.query }
      const { find, from, to } = action.query
      // Pertanyaan yang disaring nama barang atau metode bayar tidak sama cakupannya dengan analisis.
      if (!find.text && !find.payment && from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') && to === monthOf(from).end) {
        out.about = { category: find.category || null, sub: find.sub, currency: find.currency || undefined, from, to }
      }
    } else if (action.do === 'analyze') {
      const { do: _do, ...ask } = action
      if (ask.kind === 'forecast' && /\bbulan depan\b/i.test(ctx.message)) {
        const next = monthOf(todayYmd(account.account.timezone), 1)
        Object.assign(ask, { from: next.start, to: next.end })
      }
      // "analisis makan" kadang dibaca AI sebagai "Makan di Luar", yang tidak pernah disebut pengguna.
      if (ask.category && ask.sub && !namesSub(ctx.message, ask.category, ask.sub)) ask.sub = undefined
      let result = await analyze(supabase, account, ask, categories)
      // Kategori yang hanya terbawa dari obrolan sebelumnya dan ternyata kosong tidak dipakai.
      const said = normalizeRuleText(ctx.message)
      const named = normalizeRuleText(`${ask.category || ''} ${ask.sub || ''}`).split(/[^a-z]+/).some((word) => word.length > 3 && said.includes(word.slice(0, 5)))
      if (result.empty && ask.category && !ask.text && !named) {
        ask.category = ask.sub = undefined
        result = await analyze(supabase, account, ask, categories)
      }
      out.answers.push(result.answer)
      out.about = { category: ask.category || null, sub: ask.sub, text: ask.text, currency: result.ask.currency, from: result.ask.from, to: result.ask.to, shown: ask.kind }
    } else if (action.do === 'insight') {
      out.answers.push(await generateInsights(supabase, account))
      out.about = { category: null }
    }
    else if (action.do === 'unsupported') {
      out.answers.push(UNSUPPORTED[action.what])
      if (action.what === 'saving') out.about = { category: null, prefer: 'tips' }
      if (action.what === 'others') out.about = { category: null, prefer: 'why' }
    }
    else if (action.do === 'ask') out.answers.push(`❓ ${action.question}`)
    else if (action.do === 'chat') out.answers.push(CHAT[action.kind])
  }
  return out
}

export function readyToEdit(row: Row) {
  return `✏️ *Siap dikoreksi*\n\n*${row.label}* · ${row.date}\n${[row.amount.toLocaleString('id-ID') + ` ${row.currency}`, row.category, row.payment].filter(Boolean).join(' · ')}\n\nTulis perubahannya, misalnya *jadi 48k*, *pakai qris*, atau *kategori Transportasi*.`
}

/** Terapkan koreksi ke rencana yang menunggu. Mengembalikan pesan bila koreksinya tidak bisa dipakai. */
export function amendItem(item: PlanItem, { gross, ...fields }: Fields, categories: CategoryRecord[]): string | null {
  if (item.kind === 'income') {
    const name = fields.item || fields.merchant
    const next = {
      ...item, amount: fields.amount ?? item.amount, currency: fields.currency || item.currency, date: fields.date || item.date,
      name: name ? titleCaseSimple(name) : item.name, gross: gross ?? item.gross,
    }
    if (next.gross === next.amount) next.gross = null
    // Potongan yang tidak lagi cocok dengan angka barunya dibuang, sisanya dihitung ulang.
    if (!next.gross || next.deductions.reduce((total, cut) => total + cut.amount, 0) > next.gross - next.amount) next.deductions = []
    const problem = slipProblem(next)
    if (problem) return problem
    Object.assign(item, next, { twin: undefined })
    return null
  }
  const set = editSet(fields, categories)
  if (typeof set === 'string') return set
  if (!Object.keys(set).length) return '❓ Apa yang mau diubah?'
  if (item.kind === 'record') {
    const { category, sub, ...rest } = set
    Object.assign(item, rest, category ? { category, sub: sub || null, source: 'manual', confidence: 1, provider: null, model: null } : {})
    return null
  }
  if (item.kind === 'edit') {
    item.set = { ...item.set, ...set }
    return null
  }
  if (item.kind === 'budget_set' && set.amount) {
    item.amount = set.amount
    return null
  }
  if (item.kind === 'bill_set') {
    if (set.amount) item.amount = set.amount
    if (set.currency) item.currency = set.currency
    if (set.date) item.day = Number(set.date.slice(8))
    if (set.category) { item.category = set.category; item.sub = set.sub || null }
    if ((set.item || set.merchant) && !item.before) item.name = titleCaseSimple(set.item || set.merchant!)
    return null
  }
  return '❓ Bagian itu tidak bisa diubah. Balas *BATAL*, lalu tulis perintahnya lagi.'
}

/** Perintah baru untuk hal yang sama menggantikan yang lama, supaya daftar tidak berisi dua hal yang bertentangan. */
export function replaces(next: PlanItem, old: PlanItem): boolean {
  if (next.kind === 'currency') return old.kind === 'currency'
  if (next.kind === 'notify') return old.kind === 'notify' && old.what === next.what
  if (next.kind === 'bill_set' || next.kind === 'bill_delete') return (old.kind === 'bill_set' || old.kind === 'bill_delete') && billKey(old.name) === billKey(next.name)
  if (next.kind === 'income_edit' || next.kind === 'income_delete') return (old.kind === 'income_edit' || old.kind === 'income_delete') && old.row.id === next.row.id
  if (next.kind === 'budget_set' && old.kind === 'budget_set') {
    return next.start === old.start && next.currency === old.currency && next.category?.id === old.category?.id && next.sub?.id === old.sub?.id
  }
  if ((next.kind === 'edit' || next.kind === 'delete') && (old.kind === 'edit' || old.kind === 'delete')) {
    const ids = new Set(next.rows.map((row) => row.id))
    const same = old.rows.every((row) => ids.has(row.id))
    if (next.kind === 'delete') return same
    return old.kind === 'delete' ? same : same && Object.keys(old.set).every((key) => key in next.set)
  }
  return false
}

// ---------------------------------------------------------------- satu-satunya jalur tulis

async function updateRows(supabase: AdminClient, account: AccountContext, ids: string[], values: Record<string, unknown>) {
  let count = 0
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await supabase.from('transactions').update(values)
      .eq('account_id', account.account.id).is('deleted_at', null).in('id', ids.slice(i, i + CHUNK)).select('id')
    if (error) throw error
    count += (data || []).length
  }
  return count
}

async function learn(supabase: AdminClient, account: AccountContext, item: Extract<PlanItem, { kind: 'edit' }>) {
  const { category, sub } = item.set
  if (!category) return
  const rule = { accountId: account.account.id, categoryId: category.id, subcategoryId: sub?.id || null }
  const merchants = [...new Set(item.rows.map((row) => row.merchant).filter(Boolean))] as string[]
  const words = [...new Set(item.rows.filter((row) => !row.merchant && row.item).map((row) => normalizeRuleText(row.item!).split(' ').slice(0, 4).join(' ')))]
  for (const merchant of merchants.slice(0, 20)) await learnMerchantRule(supabase, { ...rule, merchant, source: 'correction' })
  for (const term of words.slice(0, 20)) if (term) await learnKeywordRule(supabase, { ...rule, term })
}

/** Jalankan rencana yang sudah disetujui. `done` diisi bertahap agar kegagalan di tengah tetap jujur. */
export async function executePlan(
  supabase: AdminClient,
  account: AccountContext,
  items: PlanItem[],
  done: { keys: Set<string>; lines: string[]; batch: string[]; incomes: Income[] },
) {
  const today = todayYmd(account.account.timezone)
  const finish = (item: PlanItem, note = '') => {
    done.keys.add(item.key)
    done.lines.push(describeItem(item, today, true) + note)
  }

  const records = items.filter((item) => item.kind === 'record')
  if (records.length) {
    const { data, error } = await supabase.from('transactions').upsert(records.map((item) => ({
      account_id: account.account.id,
      source_phone_id: account.phone.id,
      source_message_log_id: item.logId,
      source_item_index: item.index,
      amount: item.amount,
      currency_code: item.currency,
      category_id: item.category!.id,
      subcategory_id: item.sub?.id || null,
      merchant: item.merchant,
      item_description: item.item,
      payment_method: item.payment,
      occurred_on: item.date,
      original_message: item.raw,
      input_mode: 'whatsapp_text',
      classification_source: item.source,
      classification_confidence: item.confidence,
      ai_provider: item.provider,
      ai_model: item.model,
      metadata: { segment: item.raw },
    })), { onConflict: 'source_message_log_id,source_item_index', ignoreDuplicates: true }).select('id')
    if (error) throw error
    done.batch = (data || []).map((row) => row.id)
    records.forEach((item) => finish(item))
    for (const item of records) {
      if (!item.merchant || !item.source.startsWith('ai_')) continue
      try {
        await learnMerchantRule(supabase, {
          accountId: account.account.id, merchant: item.merchant, categoryId: item.category!.id, subcategoryId: item.sub?.id || null,
          source: 'ai', confidence: item.confidence ?? 0.8,
        })
      } catch (error) {
        console.error('merchant learning failed:', error)
      }
    }
  }

  const incomes = items.filter((item) => item.kind === 'income')
  if (incomes.length) {
    done.incomes = await saveIncomes(supabase, account, incomes)
    incomes.forEach((item) => finish(item))
  }

  for (const item of items) {
    if (item.kind === 'record' || item.kind === 'income') continue
    if (item.kind === 'edit') {
      const { set } = item
      const values = compact({
        amount: set.amount, currency_code: set.currency, occurred_on: set.date, payment_method: set.payment,
        merchant: set.merchant, item_description: set.item,
        ...(set.category ? { category_id: set.category.id, subcategory_id: set.sub?.id || null, classification_source: 'manual', classification_confidence: 1 } : {}),
      })
      const count = await updateRows(supabase, account, item.rows.map((row) => row.id), values)
      finish(item, count < item.rows.length ? `\n   ⚠️ ${item.rows.length - count} sudah tidak ada` : '')
      try {
        await learn(supabase, account, item)
      } catch (error) {
        console.error('category learning failed:', error)
      }
    } else if (item.kind === 'delete') {
      const count = await updateRows(supabase, account, item.rows.map((row) => row.id), {
        deleted_at: new Date().toISOString(), deletion_reason: 'confirmed via chat',
      })
      finish(item, count < item.rows.length ? `\n   ⚠️ ${item.rows.length - count} sudah tidak ada` : '')
    } else if (item.kind === 'income_edit') {
      const { set } = item
      const ok = await updateIncome(supabase, account, item.row.id, compact({
        name: set.name, amount: set.amount, currency_code: set.currency, received_on: set.date, gross: set.gross, deductions: set.deductions,
      }))
      finish(item, ok ? '' : '\n   ⚠️ Catatannya sudah tidak ada')
    } else if (item.kind === 'income_delete') {
      const ok = await updateIncome(supabase, account, item.row.id, { deleted_at: new Date().toISOString() })
      finish(item, ok ? '' : '\n   ⚠️ Catatannya sudah tidak ada')
    } else if (item.kind === 'budget_set') {
      const [year, month] = item.start.split('-').map(Number)
      await saveMonthlyBudget(supabase, account, {
        match: { category: item.category, subcategory: item.sub }, range: monthRange(year, month), currency: item.currency, amount: item.amount, repeat: item.repeat,
      })
      finish(item)
    } else if (item.kind === 'budget_delete') {
      const { error } = await supabase.from('budgets').delete().eq('account_id', account.account.id).in('id', item.budgets.map((b) => b.id))
      if (error) throw error
      finish(item)
    } else if (item.kind === 'bill_set') {
      const { error } = await supabase.from('recurring_bills').upsert({
        account_id: account.account.id, name: item.name, name_key: billKey(item.name), amount: item.amount, currency_code: item.currency,
        category_id: item.category?.id || null, subcategory_id: item.sub?.id || null, due_day: item.day, updated_at: new Date().toISOString(),
      }, { onConflict: 'account_id,name_key' })
      if (error) throw error
      finish(item)
    } else if (item.kind === 'bill_delete') {
      const { error } = await supabase.from('recurring_bills').delete().eq('account_id', account.account.id).eq('id', item.id)
      if (error) throw error
      finish(item)
    } else if (item.kind === 'notify') {
      const column = { weekly: 'weekly_summary', daily: 'daily_summary', budget: 'budget_alerts', all: 'enabled' }[item.what]
      const { data, error } = await supabase.from('notification_preferences').upsert({
        account_id: account.account.id, [column]: item.on,
        // "Matikan" berarti berhenti di mana pun, termasuk di aplikasi.
        ...(item.what === 'all' ? { push_enabled: item.on } : item.on ? {} : { [{ weekly: 'push_weekly', daily: 'push_daily', budget: 'push_budget' }[item.what]]: false }),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'account_id' }).select('enabled').single()
      if (error) throw error
      finish(item, item.on && data?.enabled === false ? '\n   ⚠️ Notifikasi utama masih mati. Tulis *nyalakan semua notifikasi*.' : '')
    } else {
      await setActiveCurrency(supabase, account.account.id, item.currency)
      finish(item)
    }
  }
}
