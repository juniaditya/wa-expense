import type { AdminClient } from './supabase.ts'
import type { AccountContext, CategoryRecord, CurrencyCode } from './types.ts'
import { check, loadLimits, monthOf, reservesOf, toSpend } from './advice.ts'
import { billStatus, loadBills } from './bills.ts'
import { loadBudgets } from './budgets.ts'
import { loadAvailableCategories } from './categories.ts'
import { alertApp, type AppPrefs } from './app-alerts.ts'
import { shiftYmd } from './date.ts'
import { claim, mark, MAX_TRIES, type Piece, readableError } from './delivery.ts'
import { type Device, loadDevices, type Push } from './devices.ts'
import { NOTIFY } from './notification-config.ts'
import { loadSalary, paydayIn, salaryRecorded } from './income.ts'
import { dateLabel, formatMoney } from './response-formatters.ts'
import { findTransactions, type TransactionRow } from './transactions-find.ts'

/** Pesan otomatis hanya pukul 08.00–20.59 waktu akun, kecuali ringkasan harian yang jamnya dipilih pengguna. */
export const QUIET_FROM = 21
const QUIET_TO = 8
const BILL_HOUR = 9
const WEEKLY_HOUR = 19

type Send = (phone: string, message: string) => Promise<unknown>
type Prefs = AppPrefs & { enabled: boolean; budget_alerts: boolean; bill_alerts: boolean; daily_summary: boolean; daily_summary_hour: number; weekly_summary: boolean }

function localNow(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date())
  const get = (type: string) => parts.find((p) => p.type === type)?.value || ''
  return { today: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) }
}

export const totals = (rows: TransactionRow[]) => {
  const out = new Map<CurrencyCode, number>()
  for (const row of rows) {
    const currency = row.currency_code === 'JPY' ? 'JPY' : 'IDR'
    out.set(currency, (out.get(currency) || 0) + Number(row.amount || 0))
  }
  return out
}

function dailyPiece(rows: TransactionRow[], today: string, retryOnly: boolean): Piece | null {
  const mine = rows.filter((row) => row.occurred_on === today)
  if (!mine.length) return null
  const lines = [...totals(mine)].map(([currency, amount]) =>
    `• ${currency}: ${formatMoney(amount, currency)} · ${mine.filter((row) => row.currency_code === currency).length} transaksi`)
  return { type: 'daily_summary', key: `daily-summary:${today}`, text: `📊 *Ringkasan hari ini*\n\n${lines.join('\n')}`, payload: { local_date: today }, retryOnly }
}

export type BudgetPiece = Piece & { name: string | null; category?: string; sub?: string; currency: CurrencyCode; percent: number; left: number }

async function budgetPieces(supabase: AdminClient, account: AccountContext, rows: TransactionRow[], today: string, categories: CategoryRecord[]): Promise<BudgetPiece[]> {
  const name = (id: string | null) => categories.find((c) => c.id === id)?.name
  const budgets = await loadBudgets(supabase, account, monthOf(today), null, { category: null, subcategory: null })
  return budgets.flatMap((budget): BudgetPiece[] => {
    const limit = Number(budget.amount || 0)
    const spent = rows.filter((row) => row.occurred_on >= monthOf(today).start && row.occurred_on <= monthOf(today).end
      && row.currency_code === budget.currency_code
      && (!budget.category_id || row.category_id === budget.category_id)
      && (!budget.subcategory_id || row.subcategory_id === budget.subcategory_id)).reduce((sum, row) => sum + Number(row.amount || 0), 0)
    const percent = limit > 0 ? (spent / limit) * 100 : 0
    const threshold = percent >= 100 ? 100 : percent >= 80 ? 80 : 0
    if (!threshold) return []
    const left = limit - spent
    const money = (value: number) => formatMoney(value, budget.currency_code)
    const headline = left < 0 ? '🚨 *Budget terlewati*' : threshold === 100 ? '🚨 *Budget habis*' : '⚠️ *Budget sudah 80%*'
    return [{
      type: 'budget_threshold', key: `budget:${budget.id}:threshold:${threshold}`,
      text: `${headline}\n\n*${name(budget.subcategory_id) || name(budget.category_id) || 'Semua pengeluaran'}*\n${money(spent)} / ${money(limit)} · ${Math.round(percent)}%\n${left >= 0 ? `Sisa ${money(left)}` : `Melebihi ${money(-left)}`}`,
      payload: { budget_id: budget.id, threshold, percent, spent, limit },
      name: name(budget.subcategory_id) || name(budget.category_id) || null, category: name(budget.category_id), sub: name(budget.subcategory_id),
      currency: budget.currency_code === 'JPY' ? 'JPY' : 'IDR', percent, left,
    }]
  })
}

async function weeklyPiece(supabase: AdminClient, account: AccountContext, rows: TransactionRow[], today: string, categories: CategoryRecord[]): Promise<Piece | null> {
  const week = rows.filter((row) => row.occurred_on >= shiftYmd(today, -6) && row.occurred_on <= today)
  const before = totals(rows.filter((row) => row.occurred_on >= shiftYmd(today, -13) && row.occurred_on <= shiftYmd(today, -7)))
  if (!week.length) return null
  const blocks: string[] = []
  const bills = await loadBills(supabase, account)
  const first = rows.reduce<string | null>((min, row) => min === null || row.occurred_on < min ? row.occurred_on : min, null)
  for (const [currency, amount] of totals(week)) {
    const past = before.get(currency) || 0
    const change = past ? Math.round(((amount - past) / past) * 100) : null
    const trend = change === null ? '' : change === 0 ? '\nSama dengan minggu lalu' : `\n${change > 0 ? '↑' : '↓'} ${Math.abs(change)}% dari minggu lalu (${formatMoney(past, currency)})`
    const byCategory = new Map<string, number>()
    for (const row of week.filter((item) => item.currency_code === currency)) {
      const label = categories.find((c) => c.id === row.category_id)?.name || 'Tanpa kategori'
      byCategory.set(label, (byCategory.get(label) || 0) + Number(row.amount || 0))
    }
    const [label, top] = [...byCategory].sort((a, b) => b[1] - a[1])[0]
    blocks.push(`*${formatMoney(amount, currency)}*${trend}\nTerbesar: ${label} ${formatMoney(top, currency)}`)

    const limit = (await loadLimits(supabase, account, currency, today, [{ category: null, sub: null }], false, categories))[0]
    if (limit) {
      const { left, days, reserved } = check(limit, toSpend(rows.filter((row) => row.currency_code === currency), bills), [], today, first, reservesOf(bills, rows, currency, today))
      const held = reserved.reduce((sum, item) => sum + item.amount, 0)
      blocks.push(left < 0 ? held && left + held >= 0 ? `🎯 Sisa budget kurang ${formatMoney(-left, currency)} untuk tagihan` : `🎯 Budget lewat ${formatMoney(-left - held, currency)}`
        : `🎯 Sisa budget ${formatMoney(left, currency)}${days > 1 ? ` · ${formatMoney(Math.floor(left / (days - 1)), currency)} per hari` : ''}${held ? `\n   sudah disisihkan ${formatMoney(held, currency)} untuk tagihan` : ''}`)
    }
  }
  const soon = bills.map((bill) => billStatus(bill, bills, rows, today))
    .filter((item) => item.active && !item.paid && item.due > today && item.due <= shiftYmd(today, 7))
  if (soon.length) blocks.push(`🔔 7 hari ke depan\n${soon.map(({ bill, due }) => `• ${bill.name} ${formatMoney(bill.amount, bill.currency)} · ${dateLabel(due)}`).join('\n')}`)
  return {
    type: 'weekly_summary', key: `weekly-summary:${today}`, payload: { local_date: today },
    text: `📊 *Rekap minggu ini*\n${dateLabel(shiftYmd(today, -6))} – ${dateLabel(today)}\n\n${blocks.join('\n\n')}\n\nBerhenti? Balas *MATIKAN REKAP MINGGUAN*.`,
  }
}

export type BillPiece = Piece & { line: string; soon: boolean; name: string; due: string; money: string }

async function billPieces(supabase: AdminClient, account: AccountContext, rows: TransactionRow[], today: string): Promise<BillPiece[]> {
  const bills = await loadBills(supabase, account)
  return bills.flatMap((bill): BillPiece[] => {
    const { due, paid, active } = billStatus(bill, bills, rows, today)
    // Diingatkan sehari sebelumnya; hari-H hanya bila yang kemarin tidak pernah terkirim.
    if (paid || !active || bill.since >= today || (due !== today && due !== shiftYmd(today, 1))) return []
    const line = `${bill.name} · *${formatMoney(bill.amount, bill.currency)}*`
    return [{ type: 'bill_reminder', key: `bill:${bill.id}:${due}`, text: line, line, soon: due !== today, name: bill.name, due, money: formatMoney(bill.amount, bill.currency), payload: { bill_id: bill.id, due } }]
  })
}

function billText(pieces: BillPiece[]) {
  const block = (title: string, list: BillPiece[]) => list.length ? `🔔 *${title}*\n${list.map((piece) => `• ${piece.line}`).join('\n')}` : ''
  const reply = pieces.length > 1 ? 'Sudah dibayar? Balas *SUDAH* untuk semua, atau *SUDAH* dan namanya.' : 'Balas *SUDAH* kalau sudah dibayar.'
  return `${[block('Jatuh tempo hari ini', pieces.filter((p) => !p.soon)), block('Jatuh tempo besok', pieces.filter((p) => p.soon))].filter(Boolean).join('\n\n')}\n\n${reply}`
}

/** Akun tanpa login diarahkan ke perintah yang mengirim link pribadi, bukan ke halaman masuk yang belum bisa dipakai. */
function dashboardLine(account: AccountContext) {
  if (!account.account.auth_user_id) return '📈 Mau lihat grafiknya? Balas *DASHBOARD*'
  const url = NOTIFY.dashboardUrl()
  return url && `📈 Lihat grafiknya: ${url}`
}

/** Hanya pada hari gajian, dan hanya bila gajinya belum dicatat. Tidak pernah mencatat sendiri. */
async function salaryPiece(supabase: AdminClient, account: AccountContext, today: string): Promise<Piece | null> {
  const salary = await loadSalary(supabase, account)
  if (!salary || paydayIn(salary.day, today) !== today || await salaryRecorded(supabase, account, salary, today)) return null
  return { type: 'payday', key: `payday:${today}`, payload: { local_date: today }, text: `💴 *Gaji sudah masuk?*\n\n*${formatMoney(salary.amount, salary.currency)}*` }
}

/** Yang sedang terjadi pada satu akun. Dihitung sekali, lalu dipakai WhatsApp dan aplikasi. */
export type Events = {
  today: string; hour: number; awake: boolean; rows: TransactionRow[]; categories: CategoryRecord[]
  bills: BillPiece[]; budgets: BudgetPiece[]; weekly: Piece | null; daily: Piece | null; salary: Piece | null
}

async function collect(supabase: AdminClient, account: AccountContext, prefs: Prefs, whatsapp: boolean, app: boolean): Promise<Events | null> {
  const { today, hour } = localNow(account.account.timezone)
  const awake = hour >= QUIET_TO && hour < QUIET_FROM
  const wants = (own: boolean, mobile: boolean) => (whatsapp && own) || (app && mobile)
  const late = hour - prefs.daily_summary_hour
  const daily = wants(prefs.daily_summary, prefs.push_daily) && (late === 0 || (late > 0 && late < MAX_TRIES))
  const weekly = wants(prefs.weekly_summary, prefs.push_weekly) && awake && hour >= WEEKLY_HOUR && new Date(`${today}T00:00:00Z`).getUTCDay() === 0
  const bills = wants(prefs.bill_alerts, prefs.push_bills) && awake && hour >= BILL_HOUR
  const budgets = wants(prefs.budget_alerts, prefs.push_budget) && awake
  const salary = awake && hour >= BILL_HOUR ? await salaryPiece(supabase, account, today) : null
  if (!daily && !weekly && !bills && !budgets && !salary && !(app && awake)) return null

  const categories = await loadAvailableCategories(supabase, account.account.id)
  const rows = await findTransactions(supabase, account, { from: [monthOf(today, -1).start, shiftYmd(today, -50)].sort()[0], to: shiftYmd(today, 31) }, categories)
  return {
    today, hour, awake, rows, categories, salary,
    bills: bills ? await billPieces(supabase, account, rows, today) : [],
    budgets: budgets ? await budgetPieces(supabase, account, rows, today, categories) : [],
    weekly: weekly ? await weeklyPiece(supabase, account, rows, today, categories) : null,
    daily: daily ? dailyPiece(rows, today, late > 0) : null,
  }
}

async function alertWhatsApp(supabase: AdminClient, account: AccountContext, prefs: Prefs, events: Events, phone: string, send: Send, app: boolean) {
  const candidates: Array<Piece | BillPiece | null> = [
    // Cukup sekali: lewat aplikasi kalau ada, kalau tidak lewat WhatsApp.
    !app && events.salary ? { ...events.salary, text: `${events.salary.text}\n\nBalas *SUDAH GAJIAN* untuk mencatat. Jumlahnya beda? Tulis misalnya *gaji 210rb yen*.` } : null,
    ...(prefs.bill_alerts ? events.bills : []),
    ...(prefs.budget_alerts ? events.budgets : []),
    prefs.weekly_summary ? events.weekly : null,
    prefs.daily_summary ? events.daily : null,
  ]
  const ids: string[] = []
  const due: BillPiece[] = []
  const texts: string[] = []
  let link = ''
  for (const piece of candidates) {
    if (!piece) continue
    // Pengingat hari-H dan H-1 memakai kunci yang sama, jadi yang sudah terkirim tidak diulang.
    const id = await claim(supabase, account.account.id, piece)
    if (!id) continue
    ids.push(id)
    if ('line' in piece) due.push(piece)
    else texts.push(piece.text)
    if (piece.type === 'daily_summary' || piece.type === 'weekly_summary') link = dashboardLine(account)
  }
  if (!ids.length) return 0
  // Yang waktunya bersamaan menjadi satu pesan.
  const message = [...(due.length ? [billText(due)] : []), ...texts].join('\n\n———\n\n') + (link && `\n\n${link}`)
  try {
    await send(phone, message)
  } catch (error) {
    await mark(supabase, ids, readableError(error))
    throw error
  }
  await mark(supabase, ids)
  return ids.length
}

export async function runAlerts(supabase: AdminClient, send: Send, push: Push | null = null) {
  const { data, error } = await supabase.from('accounts').select('id,username,timezone,status,auth_user_id').eq('status', 'active')
  if (error) throw error
  const errors: Array<{ accountId: string; error: string }> = []
  let sent = 0
  for (const row of data || []) {
    // Satu saluran yang gagal tidak menghentikan saluran lain.
    const attempt = async (work: () => Promise<number>) => {
      try { sent += await work() } catch (error) { errors.push({ accountId: row.id, error: readableError(error) }) }
    }
    await attempt(async () => {
      const { data: pref, error: prefError } = await supabase.from('notification_preferences')
        .select('enabled,budget_alerts,bill_alerts,daily_summary,daily_summary_hour,weekly_summary,push_enabled,push_reminder,push_budget,push_bills,push_insights,push_weekly,push_daily,push_amounts,reminder_hour')
        .eq('account_id', row.id).maybeSingle()
      if (prefError) throw prefError
      const prefs: Prefs = {
        enabled: pref?.enabled ?? true, budget_alerts: pref?.budget_alerts ?? true, bill_alerts: pref?.bill_alerts ?? true, daily_summary: pref?.daily_summary ?? false,
        daily_summary_hour: Number(pref?.daily_summary_hour ?? 20), weekly_summary: pref?.weekly_summary ?? false,
        push_reminder: pref?.push_reminder ?? true, push_budget: pref?.push_budget ?? true, push_bills: pref?.push_bills ?? true, push_insights: pref?.push_insights ?? true,
        push_weekly: pref?.push_weekly ?? true, push_daily: pref?.push_daily ?? false, push_amounts: pref?.push_amounts ?? false, reminder_hour: Number(pref?.reminder_hour ?? 20),
      }
      const devices: Device[] = push && (pref?.push_enabled ?? true) ? await loadDevices(supabase, row.id) : []
      const { data: phone, error: phoneError } = await supabase.from('account_phones').select('id,phone_e164')
        .eq('account_id', row.id).eq('is_primary', true).eq('is_verified', true).maybeSingle()
      if (phoneError) throw phoneError
      const whatsapp = prefs.enabled && Boolean(phone?.phone_e164)
      if (!whatsapp && !devices.length) return 0
      const account = { account: { ...row, timezone: row.timezone || 'Asia/Jakarta' }, phone, activeCurrency: 'IDR' } as unknown as AccountContext
      const events = await collect(supabase, account, prefs, whatsapp, devices.length > 0)
      if (!events) return 0
      if (devices.length) await attempt(() => alertApp(supabase, account, prefs, events, devices, push!))
      return whatsapp ? alertWhatsApp(supabase, account, prefs, events, String(phone!.phone_e164), send, devices.length > 0) : 0
    })
  }
  return { accountsChecked: (data || []).length, sent, errors }
}
