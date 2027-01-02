import type { AdminClient } from './supabase.ts'
import type { AccountContext, CurrencyCode } from './types.ts'
import type { Action, Deduction, Income, PlanItem, PlanState, QuickReply } from './plan-types.ts'
import { parseAmount as parse } from './amount.ts'
import { dateRange, parseNaturalDate, resolveNamedMonthRange, shiftYmd, todayYmd } from './date.ts'
import { normalizeRuleText, titleCaseSimple } from './normalize.ts'
import { fresh } from './plan-state.ts'
import { dateLabel, formatMoney } from './response-formatters.ts'
import { findTransactions } from './transactions-find.ts'

export const SALARY = 'Gaji'
/** Gaji sering masuk lebih awal bila tanggalnya jatuh di hari libur. */
const EARLY = 7
const sum = (items: Array<{ amount: number }>) => items.reduce((total, item) => total + item.amount, 0)

// ---------------------------------------------------------------- membaca kalimat

const TOKEN = /(?:rp\.?\s*|¥\s*)?\d[\d.,]*(?:\s*(?:rb|ribu|k|jt|juta|man)\b|\s*万)?(?:\s*(?:yen|jpy|rupiah|idr)\b|\s*円)?/gi
const YEN = /¥|円|万|\b(?:yen|jpy|\d+ ?man)\b|\d(?:yen|jpy)\b/i
const RUPIAH = /\brp\.?\s*\d|\b(?:rp|rupiah|idr)\b/i
const FILLER = /\b(?:aku|saya|gue|gw|udah|sudah|udh|sdh|baru|barusan|tadi|hari|ini|bulan|alhamdulillah|dapat|dapet|terima|menerima|masuk|ke|rekening|rek|cair|turun|bersih|bersihnya|sebesar|total|totalnya|jumlahnya|dari|kantor|nih|ya|dong|ku|nya|catat|tolong|uang|sekarang|segini)\b/g
const CUTS = /\b(?:potongan|pensiun|nenkin|asuransi|kesehatan|hoken|koyou|kenkou|pajak|pph|bpjs|jht|jp|iuran|koperasi|serikat|penduduk|penghasilan|tenaga|kerja|ketenagakerjaan|asrama|mess|sewa|listrik|lain|lainnya|kasbon)\b/
const LABELS: Record<string, string> = { gaji: SALARY, gajian: SALARY, gajiku: SALARY, upah: SALARY, bonus: 'Bonus', thr: 'THR', lembur: 'Lembur', lemburan: 'Lembur', tunjangan: 'Tunjangan', honor: 'Honor' }
const NAME = Object.keys(LABELS).join('|')

/** "Sudah gajian", juga isi tombol pengingat hari gajian. */
const PAYDAY = /^(?:(?:aku|saya|udah|sudah|udh|sdh|baru|barusan|hari ini|tadi) )*(?:gajian|gaji(?:ku)?(?: (?:aku|saya))? (?:sudah |udah |udh )?(?:masuk|cair))(?: (?:nih|ya|sama|dong|sudah|udah))*$/
export const isPayday = (text: string) => PAYDAY.test(text)

const plain = (message: string) => normalizeRuleText(message).replace(/[.,]$/, '')

/** "20 man" selalu yen; di luar pembahasan gaji, "man" bisa berarti hal lain. */
const parseAmount = (token: string, currency: CurrencyCode) => parse(/\dman$|\d man$/i.test(token.trim()) ? `${token} yen` : token, currency)

function valueOf(token: string, all: string, fallback: CurrencyCode): { amount: number; currency: CurrencyCode } | null {
  const found = parseAmount(token, fallback)
  if (!found) return null
  const currency = YEN.test(all) ? 'JPY' : RUPIAH.test(all) ? 'IDR' : found.currencyCode
  // "gaji 5" tidak jelas satuannya; lebih baik ditanyakan.
  return found.amount < 1000 ? null : { amount: found.amount, currency }
}

/** "pensiun 18rb, pajak 5rb" menjadi daftar potongan. null bila ada bagian yang tidak jelas. */
export function parseDeductions(message: string, currency: CurrencyCode): Deduction[] | null {
  const text = plain(message).replace(/^(?:tambah )?potongan(?:nya)?(?: gaji)?\b(?=.*[a-z]{3,}.*\d)/, '').trim()
  const tokens = [...text.matchAll(TOKEN)]
  if (!tokens.length || !CUTS.test(normalizeRuleText(message))) return null
  let from = 0
  const out = tokens.map((match): Deduction | null => {
    const name = text.slice(from, match.index).replace(/^[\s,.;+&-]+|[\s,.;:=-]+$/g, '').replace(/^(?:dan|sama|terus|lalu)\s+/, '').trim()
    from = match.index! + match[0].length
    // Di sini mata uangnya sudah pasti: sama dengan gajinya.
    const amount = parseAmount(match[0], currency)?.amount
    return amount && name.length <= 40 && !/\d/.test(name) ? { name: titleCaseSimple(name || 'Potongan'), amount } : null
  })
  return out.every(Boolean) && !text.slice(from).replace(/[\s,.]/g, '') ? out as Deduction[] : null
}

/** Pendapatan dengan kalimat yang jelas. Ada kata yang tidak dikenali ("gaji pembantu"): null, biar AI yang membaca. */
export function plainIncome(message: string, account: AccountContext, state: PlanState): Action[] | null {
  const zone = account.account.timezone
  const text = plain(message)
  const asked = fresh(state.salary?.at) ? state.salary : undefined
  const tokens = [...text.matchAll(TOKEN)].map((match) => match[0])
  const first = (fallback: CurrencyCode) => tokens.length === 1 ? valueOf(tokens[0], text, fallback) : null

  // Jawaban atas pertanyaan bot.
  if (asked?.need === 'cut') {
    const deductions = parseDeductions(message, asked.currency)
    if (deductions) return [{ do: 'income_cut', deductions, id: asked.id }]
  }
  if (asked?.need === 'net') {
    const rest = tokens.length === 1 ? text.replace(tokens[0], ' ').replace(FILLER, ' ').trim() : '-'
    // Satuan rupiah tanpa kata "rupiah" mengikuti mata uang yang sedang dibahas.
    const value = tokens.length === 1 ? parseAmount(tokens[0], asked.currency) : null
    if (value && value.amount >= 1000 && /^(?:potongan)?$/.test(rest)) {
      const currency = YEN.test(text) ? 'JPY' : RUPIAH.test(text) ? 'IDR' : asked.currency
      const gross = asked.gross && currency === asked.currency ? asked.gross : undefined
      if (!rest) return [{ do: 'income', name: asked.name, date: asked.date, currency, amount: value.amount, gross }]
      if (gross) return [{ do: 'income', name: asked.name, date: asked.date, currency, gross, deductions: [{ name: 'Potongan', amount: value.amount }] }]
    }
  }

  // Membetulkan kartu yang menunggu atau yang baru saja dicatat.
  const waiting = state.plan?.items.length === 1 && state.plan.items[0].kind === 'income' ? state.plan.items[0] : null
  const fix = text.match(/^(?:(?:salah|eh|harusnya|ubah|ganti|jadi) )*(kotor|bersih)(?:nya)? (?:jadi |harusnya )?(.+)$/)
  const saved = !state.plan?.items.length && fresh(state.batchAt) && !state.batch?.length && state.incomes?.length === 1 ? state.incomes[0] : null
  const context = waiting?.currency || saved?.currency
  if (context && fix && tokens.length === 1 && fix[2].trim() === tokens[0].trim()) {
    const amount = parseAmount(tokens[0], context)?.amount
    const set = fix[1] === 'kotor' ? { gross: amount } : { amount }
    if (amount) return waiting ? [{ do: 'amend', n: 1, ...set }] : [{ do: 'income_edit', last: true, set }]
  }
  const unit = text.match(/^(?:(?:salah|eh|itu|harusnya|maksudnya|pakai|pake|dalam|jadi|ganti|ubah) )*(yen|jpy|rupiah|idr)$/)
  if (context && unit) {
    const set = { currency: /yen|jpy/.test(unit[1]) ? 'JPY' as const : 'IDR' as const }
    return waiting ? [{ do: 'amend', n: 1, ...set }] : [{ do: 'income_edit', last: true, set }]
  }
  if (saved && tokens.length === 1) {
    const rest = text.replace(tokens[0], ' ').replace(/\b(?:salah|eh|jadi|harusnya|seharusnya|mestinya|ganti|ubah|gaji|gajinya|bersih)\b/g, ' ').trim()
    const value = parseAmount(tokens[0], saved.currency)
    if (!rest && value && value.amount >= 1000 && /\b(?:jadi|harusnya|seharusnya|mestinya|ganti|ubah)\b/.test(text)) {
      return [{ do: 'income_edit', last: true, set: { amount: value.amount, ...(YEN.test(text) ? { currency: 'JPY' as const } : RUPIAH.test(text) ? { currency: 'IDR' as const } : {}) } }]
    }
  }

  if (/^(?:tambah|isi|catat) potongan(?: gaji)?$/.test(text)) return [{ do: 'income_cut', deductions: [] }]
  if (/^(?:gaji )?beda jumlah(?:nya)?$/.test(text)) return [{ do: 'income', name: SALARY }]
  if (PAYDAY.test(text)) return [{ do: 'payday' }]
  if (!/[,\n]/.test(message.trim()) && /^(?:ingat|inget)(?:kan|in)? (?:saya |aku )?(?:tanggal )?gaji(?:an)?\b(?! (?!(?:tiap|setiap|saya|aku|bulan|tanggal)\b)[a-z])/.test(text)) return [{ do: 'unsupported', what: 'payday' }]

  // "pendapatan bulan ini", "sisa gaji", "gaji april berapa".
  const left = text.replace(/^(?:uang|duit)(?:ku| saya| aku)? (?:(?:tinggal|sisa|masih)(?:nya)? )+berapa(?: lagi)?/, 'sisa uang')
  const view = left.match(/^(?:(?:lihat|cek|berapa|total|daftar|rincian) )*(sisa (?:gaji|pendapatan|uang)|gaji|pendapatan|pemasukan|penghasilan)(?:ku)?(?: (?:aku|saya))?((?: [a-z]+)?(?: [a-z]+)?(?: 20\d\d)?)$/)
  if (view) {
    const named = resolveNamedMonthRange(message, zone)
    const rest = view[2].replace(/\b(?:berapa|tinggal)\b/g, ' ').trim()
    const month = /^(?:bulan ini)?$/.test(rest) ? dateRange('month', zone).start
      : /^bulan (?:lalu|kemarin)$/.test(rest) ? dateRange('last_month', zone).start
        : named && named.matchedText === rest ? named.start : null
    if (month && (rest || view[1] !== 'gaji' || /\bberapa\b/.test(text))) return [{ do: 'income_view', month: month.slice(0, 7) }]
  }

  // "gaji 200rb yen", "gaji kotor 260rb yen bersih 200rb".
  const date = parseNaturalDate(message, zone)
  const body = (date.matchedText ? text.replace(normalizeRuleText(date.matchedText), ' ') : text).replace(/\s+/g, ' ').trim()
  const named = body.match(new RegExp(`\\b(${NAME})\\b`))
  if (!named || /\?/.test(message)) return null
  const amounts = [...body.matchAll(TOKEN)]
  let rest = body.replace(new RegExp(`\\b(?:${NAME})\\b`, 'g'), ' ')
  let gross: number | undefined
  let net: number | undefined
  let cut: number | undefined
  let currency: CurrencyCode | undefined
  let from = 0
  for (const match of amounts) {
    const value = valueOf(match[0], body, account.activeCurrency)
    if (!value) return null
    const label = body.slice(from, match.index).match(/\b(kotor|bersih|potongan)(?:nya)?\s*$/)?.[1]
    from = match.index! + match[0].length
    if (label === 'kotor' && gross === undefined) gross = value.amount
    else if (label === 'potongan' && cut === undefined) cut = value.amount
    else if (label !== 'potongan' && net === undefined) net = value.amount
    else return null
    currency = value.currency
    rest = rest.replace(match[0], ' ')
  }
  rest = rest.replace(/\b(?:kotor|bersih|potongan)(?:nya)?\b/g, ' ').replace(FILLER, ' ').replace(/[,.\s]/g, '')
  if (rest || new Set(body.match(new RegExp(`\\b(?:${NAME})\\b`, 'g'))).size > 1) return null
  // "gaji 260rb potongan 60rb": yang pertama berarti gaji kotornya.
  if (cut !== undefined && gross === undefined) [gross, net] = [net, undefined]
  return [{
    do: 'income', name: LABELS[named[1]], currency, ...(date.matchedText ? { date: date.occurredOn } : {}),
    ...(net ? { amount: net } : {}), ...(gross ? { gross } : {}), ...(cut ? { deductions: [{ name: 'Potongan', amount: cut }] } : {}),
  }]
}

// ---------------------------------------------------------------- data

const COLUMNS = 'id,name,amount,currency_code,received_on,gross,deductions'

// deno-lint-ignore no-explicit-any
const toIncome = (row: Record<string, any>): Income => ({
  id: row.id, name: row.name, amount: Number(row.amount), currency: row.currency_code === 'JPY' ? 'JPY' : 'IDR', date: String(row.received_on),
  gross: row.gross === null || row.gross === undefined ? null : Number(row.gross),
  deductions: Array.isArray(row.deductions) ? row.deductions.map((item: Deduction) => ({ name: String(item.name), amount: Number(item.amount) })) : [],
})

export async function loadIncomes(supabase: AdminClient, account: AccountContext, find: { ids?: string[]; from?: string; to?: string } = {}): Promise<Income[]> {
  let query = supabase.from('incomes').select(COLUMNS).eq('account_id', account.account.id).is('deleted_at', null)
  if (find.ids) query = query.in('id', find.ids)
  if (find.from) query = query.gte('received_on', find.from)
  if (find.to) query = query.lte('received_on', find.to)
  const { data, error } = await query.order('received_on', { ascending: false }).order('created_at', { ascending: false }).limit(200)
  if (error) throw error
  return (data || []).map(toIncome)
}

export type SalarySetting = { amount: number; currency: CurrencyCode; day: number }

export async function loadSalary(supabase: AdminClient, account: AccountContext): Promise<SalarySetting | null> {
  const { data, error } = await supabase.from('salary_settings').select('enabled,amount,currency_code,pay_day').eq('account_id', account.account.id).maybeSingle()
  if (error) throw error
  return data?.enabled ? { amount: Number(data.amount), currency: data.currency_code === 'JPY' ? 'JPY' : 'IDR', day: Number(data.pay_day) } : null
}

/** Tanggal gajian pada bulan dari `today`; 31 berarti akhir bulan. */
export function paydayIn(day: number, today: string) {
  const last = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate()
  return `${today.slice(0, 8)}${String(Math.min(day, last)).padStart(2, '0')}`
}

/** Gaji untuk hari gajian terdekat yang sudah tercatat, termasuk yang masuk beberapa hari lebih awal. */
export async function salaryRecorded(supabase: AdminClient, account: AccountContext, salary: SalarySetting, today: string): Promise<Income | null> {
  const here = paydayIn(salary.day, today)
  const due = here <= shiftYmd(today, EARLY) ? here : paydayIn(salary.day, shiftYmd(`${today.slice(0, 8)}01`, -1))
  const rows = await loadIncomes(supabase, account, { from: shiftYmd(due, -EARLY) })
  return rows.find((row) => row.name === SALARY && row.currency === salary.currency) || null
}

// ---------------------------------------------------------------- tampilan

/** Selisih yang tidak dirinci tetap diperlihatkan, supaya kotor dikurangi potongan selalu sama dengan bersih. */
export function slipLines(item: { amount: number; gross: number | null; deductions: Deduction[]; currency: CurrencyCode }): Deduction[] {
  if (!item.gross) return []
  const rest = item.gross - item.amount - sum(item.deductions)
  return [...item.deductions, ...(rest > 0 ? [{ name: item.deductions.length ? 'Lainnya' : 'Potongan', amount: rest }] : [])]
}

export function slipText(item: Parameters<typeof slipLines>[0]) {
  const money = (amount: number) => formatMoney(amount, item.currency)
  return [`Kotor ${money(item.gross!)}`, ...slipLines(item).map((line) => `${line.name} −${money(line.amount)}`), `*Bersih ${money(item.amount)}*`].join('\n')
}

/** null bila angkanya masuk akal. */
export function slipProblem(item: { amount: number; gross: number | null; deductions: Deduction[] }): string | null {
  if (!item.gross) return null
  if (item.gross < item.amount) return '❓ Gaji bersihnya lebih besar dari gaji kotornya. Mana yang benar? Tulis misalnya *gaji kotor 260rb yen bersih 200rb*.'
  return sum(item.deductions) > item.gross - item.amount ? '❓ Jumlah potongannya lebih besar dari selisih gaji kotor dan bersih. Coba cek lagi angkanya.' : null
}

const label = (month: string) => new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))

export async function viewIncome(supabase: AdminClient, account: AccountContext, month: string): Promise<{ answer: string; buttons: QuickReply[] }> {
  const from = `${month}-01`
  const to = paydayIn(31, from)
  const [incomes, spent] = await Promise.all([loadIncomes(supabase, account, { from, to }), findTransactions(supabase, account, { from, to }, [])])
  if (!incomes.length) return { answer: `💴 *Belum ada pendapatan di ${label(month)}*\n\nTulis yang masuk rekening, misalnya *gaji 200rb yen*.`, buttons: [{ label: 'Lihat sisa budget', value: 'sisa budget' }] }
  const apart: string[] = []
  const blocks = (['IDR', 'JPY'] as const).flatMap((currency) => {
    const mine = incomes.filter((item) => item.currency === currency)
    const out = sum(spent.filter((row) => row.currency_code === currency).map((row) => ({ amount: Number(row.amount || 0) })))
    if (!mine.length) {
      if (out) apart.push(`Pengeluaran ${currency === 'JPY' ? 'yen' : 'rupiah'} dihitung terpisah: ${formatMoney(out, currency)}`)
      return []
    }
    const total = sum(mine)
    const left = total - out
    const share = out / total
    const full = Math.min(10, Math.round(share * 10))
    return [
      `${left >= 0 ? `*Sisa ${formatMoney(left, currency)}*` : `🚨 *Lebih ${formatMoney(-left, currency)} dari pendapatan*`}\n${'▓'.repeat(full)}${'░'.repeat(10 - full)} ${Math.floor(share * 100)}% terpakai\n\n💴 Pendapatan ${formatMoney(total, currency)}\n🧾 Pengeluaran ${formatMoney(out, currency)}`,
      mine.map((item) => `• ${item.name} · ${formatMoney(item.amount, currency)} · ${dateLabel(item.date)}${item.gross ? `\n   Kotor ${formatMoney(item.gross, currency)}, potongan ${formatMoney(item.gross - item.amount, currency)}` : ''}`).join('\n'),
    ]
  })
  return { answer: `💴 *${label(month)}*\n\n${[...blocks, ...apart].join('\n\n')}`, buttons: [] }
}

/** Pilihan di bawah balasan pengingat hari gajian. */
export const PAYDAY_BUTTONS: QuickReply[] = [
  { label: '✅ Sudah, sama', value: 'sudah gajian', tone: 'primary' }, { label: '✏️ Beda jumlah', value: 'gaji beda jumlah' },
]

// ---------------------------------------------------------------- dari maksud menjadi rencana

type IncomeItem = Extract<PlanItem, { kind: 'income' }>
type IncomeAction = Extract<Action, { do: 'income' | 'income_edit' | 'income_delete' | 'income_cut' | 'income_view' | 'payday' }>
type Ctx = { account: AccountContext; state: PlanState; message: string; messageLogId: string; review?: boolean }
type Out = { items: PlanItem[]; answers: string[]; buttons?: QuickReply[]; salary?: PlanState['salary'] }

const askNet = (out: Out, known: { name: string; currency: CurrencyCode; date?: string; gross?: number }) => {
  out.salary = { at: Date.now(), need: 'net', ...known }
  out.answers.push(known.gross
    ? `❓ *Berapa yang masuk rekening?*\n\nKotor ${formatMoney(known.gross, known.currency)}. Yang dihitung gaji bersihnya, lihat angka paling akhir di slip.\n\nTulis angkanya saja, atau potongannya, misalnya *potongan 60rb*.`
    : `❓ *Berapa yang masuk rekening?* Tulis angkanya saja, misalnya *${known.currency === 'JPY' ? '210rb yen' : '5jt'}*.`)
}

export async function resolveIncome(supabase: AdminClient, ctx: Ctx, action: IncomeAction, index: number, out: Out): Promise<void> {
  const { account, state } = ctx
  const today = todayYmd(account.account.timezone)
  const key = `${ctx.messageLogId}:i${index}`

  if (action.do === 'income_view') {
    const { answer, buttons } = await viewIncome(supabase, account, action.month)
    out.answers.push(answer)
    if (buttons.length) out.buttons = buttons
    return
  }

  if (action.do === 'payday') {
    const salary = await loadSalary(supabase, account)
    if (!salary) return askNet(out, { name: SALARY, currency: account.activeCurrency })
    const old = await salaryRecorded(supabase, account, salary, today)
    if (old) { out.answers.push(`👌 Gaji sudah tercatat: *${formatMoney(old.amount, old.currency)}*, ${dateLabel(old.date)}.\n\nAda lagi yang masuk? Tulis jumlahnya, misalnya *bonus 30rb yen*.`); return }
    action = { do: 'income', name: SALARY, amount: salary.amount, currency: salary.currency }
  }

  if (action.do === 'income') {
    const name = action.name || SALARY
    const deductions = action.deductions || []
    let { amount, gross } = action
    let currency = action.currency
    if (!currency) currency = (name === SALARY && !amount ? (await loadSalary(supabase, account))?.currency : undefined) || account.activeCurrency
    const counted = !amount && Boolean(gross && deductions.length)
    if (counted) amount = gross! - sum(deductions)
    if (!amount) return askNet(out, { name, currency, date: action.date, gross })
    if (!gross && deductions.length) gross = amount + sum(deductions)
    const item: IncomeItem = {
      key, kind: 'income', logId: ctx.messageLogId, index, name, amount, currency, date: action.date || today,
      // Kotor yang sama dengan bersih tidak menambah keterangan apa pun.
      gross: gross && gross !== amount ? gross : null, deductions,
      ...(action.slip ? { slip: true } : {}),
    }
    const problem = amount < 0 ? '❓ Potongannya lebih besar dari gajinya. Coba cek lagi angkanya.' : slipProblem(item)
    if (problem) { out.answers.push(problem); return }
    const month = item.date.slice(0, 7)
    const twins = await loadIncomes(supabase, account, { from: `${month}-01`, to: paydayIn(31, item.date) })
    item.twin = twins.some((row) => row.name === name && row.currency === currency && row.amount === amount) || undefined
    // Yang dihitung sendiri oleh bot, dan yang dibaca dari foto atau suara, diperlihatkan dulu.
    item.direct = !ctx.review && !counted
    out.items.push(item)
    return
  }

  // Mengubah, menghapus, atau merinci yang sudah tersimpan.
  const last = fresh(state.batchAt) && state.incomes?.length ? state.incomes.map((item) => item.id) : null
  const id = 'id' in action ? action.id : undefined
  const month = 'month' in action ? action.month : undefined
  const wanted = 'name' in action && action.name ? normalizeRuleText(action.name) : null
  const just = id ? [id] : !month && !wanted ? last : null
  const rows = (await loadIncomes(supabase, account, just ? { ids: just } : month ? { from: `${month}-01`, to: paydayIn(31, `${month}-01`) } : {}))
    .filter((row) => !wanted || normalizeRuleText(row.name) === wanted)
  const row = action.do === 'income_cut' && !just ? rows.find((item) => item.name === SALARY) : rows[0]
  if (!row) { out.answers.push(`🔎 Tidak ada pendapatan yang cocok${month ? ` di ${label(month)}` : ''}.`); return }
  const same = rows.filter((item) => item.date.slice(0, 7) === row.date.slice(0, 7))
  if (!just && same.length > 1 && action.do !== 'income_cut') {
    out.answers.push(`❓ Ada ${same.length} pendapatan di bulan itu. Yang mana? Sebut namanya.\n\n${same.map((item) => `• ${item.name} · ${formatMoney(item.amount, item.currency)} · ${dateLabel(item.date)}`).join('\n')}`)
    return
  }

  if (action.do === 'income_delete') { out.items.push({ key, kind: 'income_delete', row }); return }
  if (action.do === 'income_cut') {
    if (!action.deductions.length) {
      out.salary = { at: Date.now(), need: 'cut', id: row.id, name: row.name, currency: row.currency }
      out.answers.push(`✂️ *Potongan apa saja?*\n\nTulis dari slipnya, misalnya:\n*pensiun 24rb, asuransi 13rb, pajak 5rb*\n\nGaji bersihmu tetap *${formatMoney(row.amount, row.currency)}*.`)
      return
    }
    const deductions = [...row.deductions, ...action.deductions]
    const gross = Math.max(row.gross || 0, row.amount + sum(deductions))
    out.items.push({ key, kind: 'income_edit', row, set: { gross, deductions }, direct: !ctx.review })
    return
  }
  const set = { ...action.set }
  // Kotor yang tadinya dihitung dari bersih + potongan ikut menyesuaikan, supaya rinciannya tidak hilang.
  if (set.amount && !set.gross && row.deductions.length && row.gross === row.amount + sum(row.deductions)) set.gross = set.amount + sum(row.deductions)
  const next = { ...row, ...set }
  if (set.gross === next.amount) set.gross = next.gross = null
  // Rincian yang tidak lagi cocok dengan angka barunya dibuang, bukan dipaksakan.
  if (!next.gross || sum(next.deductions) > next.gross - next.amount) { next.deductions = []; if (row.deductions.length) set.deductions = [] }
  const problem = slipProblem(next)
  if (problem) { out.answers.push(problem); return }
  if (!Object.keys(set).length) { out.answers.push(`✏️ Apa yang mau diubah dari *${row.name}* ${formatMoney(row.amount, row.currency)}? Tulis misalnya *ubah gaji ${label(row.date.slice(0, 7)).split(' ')[0].toLowerCase()} jadi 210rb yen*.`); return }
  out.items.push({ key, kind: 'income_edit', row, set, direct: Boolean(just) && !ctx.review })
}

// ---------------------------------------------------------------- menulis

export async function saveIncomes(supabase: AdminClient, account: AccountContext, items: IncomeItem[]): Promise<Income[]> {
  const { data, error } = await supabase.from('incomes').upsert(items.map((item) => ({
    account_id: account.account.id, name: item.name, amount: item.amount, currency_code: item.currency, received_on: item.date,
    gross: item.gross, deductions: item.deductions, source_message_log_id: item.logId, source_item_index: item.index,
  })), { onConflict: 'source_message_log_id,source_item_index', ignoreDuplicates: true }).select(COLUMNS)
  if (error) throw error
  return (data || []).map(toIncome)
}

export async function updateIncome(supabase: AdminClient, account: AccountContext, id: string, values: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await supabase.from('incomes').update({ ...values, updated_at: new Date().toISOString() })
    .eq('account_id', account.account.id).eq('id', id).is('deleted_at', null).select('id')
  if (error) throw error
  return Boolean(data?.length)
}
