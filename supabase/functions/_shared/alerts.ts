import type { AdminClient } from './supabase.ts'
import type { AccountContext, CategoryRecord, CurrencyCode } from './types.ts'
import { check, loadLimits, monthOf, reservesOf, toSpend } from './advice.ts'
import { billStatus, loadBills } from './bills.ts'
import { loadBudgets } from './budgets.ts'
import { loadAvailableCategories } from './categories.ts'
import { shiftYmd } from './date.ts'
import { NOTIFY } from './notification-config.ts'
import { dateLabel, formatMoney } from './response-formatters.ts'
import { findTransactions, type TransactionRow } from './transactions-find.ts'

/** Pesan otomatis hanya pukul 08.00–20.59 waktu akun, kecuali ringkasan harian yang jamnya dipilih pengguna. */
const QUIET_FROM = 21
const QUIET_TO = 8
const BILL_HOUR = 9
const WEEKLY_HOUR = 19
const MAX_TRIES = 3

type Send = (phone: string, message: string) => Promise<unknown>
type Prefs = { enabled: boolean; budget_alerts: boolean; daily_summary: boolean; daily_summary_hour: number; weekly_summary: boolean }
/** retryOnly: hanya melanjutkan pengiriman yang gagal, tidak memulai yang baru. */
type Piece = { type: string; key: string; text: string; payload: Record<string, unknown>; retryOnly?: boolean }

export function readableError(error: unknown) {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object') {
    const value = error as Record<string, unknown>
    return [value.message, value.details, value.hint, value.code].filter(Boolean).map(String).join(' | ')
  }
  return String(error)
}

function localNow(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date())
  const get = (type: string) => parts.find((p) => p.type === type)?.value || ''
  return { today: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) }
}

/** Satu kejadian dikirim satu kali. Yang gagal boleh dicoba lagi, paling banyak tiga kali. */
async function claim(supabase: AdminClient, accountId: string, piece: Piece): Promise<string | null> {
  if (!piece.retryOnly) {
    const { data, error } = await supabase.from('notification_delivery_log').insert({
      account_id: accountId, event_type: piece.type, event_key: piece.key, channel: 'whatsapp', status: 'processing', payload: { ...piece.payload, tries: 1 },
    }).select('id').single()
    if (!error) return String(data.id)
    if (error.code !== '23505') throw error
  }
  const { data: old, error } = await supabase.from('notification_delivery_log').select('id,status,payload')
    .eq('account_id', accountId).eq('event_key', piece.key).maybeSingle()
  if (error) throw error
  const tries = Number(old?.payload?.tries || 1)
  if (old?.status !== 'failed' || tries >= MAX_TRIES) return null
  const { data, error: updateError } = await supabase.from('notification_delivery_log')
    .update({ status: 'processing', payload: { ...piece.payload, tries: tries + 1 } })
    .eq('id', old.id).eq('status', 'failed').select('id')
  if (updateError) throw updateError
  return data?.length ? String(old.id) : null
}

async function mark(supabase: AdminClient, ids: string[], error?: string) {
  const { error: failed } = await supabase.from('notification_delivery_log')
    .update({ status: error ? 'failed' : 'sent', sent_at: error ? null : new Date().toISOString(), error_text: error || null })
    .in('id', ids)
  if (failed) throw failed
}

const totals = (rows: TransactionRow[]) => {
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

async function budgetPieces(supabase: AdminClient, account: AccountContext, rows: TransactionRow[], today: string, categories: CategoryRecord[]): Promise<Piece[]> {
  const name = (id: string | null) => categories.find((c) => c.id === id)?.name
  const budgets = await loadBudgets(supabase, account, monthOf(today), null, { category: null, subcategory: null })
  return budgets.flatMap((budget): Piece[] => {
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

type BillPiece = Piece & { line: string; soon: boolean }

async function billPieces(supabase: AdminClient, account: AccountContext, rows: TransactionRow[], today: string): Promise<BillPiece[]> {
  const bills = await loadBills(supabase, account)
  return bills.flatMap((bill): BillPiece[] => {
    const { due, paid, active } = billStatus(bill, bills, rows, today)
    // Diingatkan sehari sebelumnya; hari-H hanya bila yang kemarin tidak pernah terkirim.
    if (paid || !active || bill.since >= today || (due !== today && due !== shiftYmd(today, 1))) return []
    const line = `${bill.name} · *${formatMoney(bill.amount, bill.currency)}*`
    return [{ type: 'bill_reminder', key: `bill:${bill.id}:${due}`, text: line, line, soon: due !== today, payload: { bill_id: bill.id, due } }]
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

async function alertAccount(supabase: AdminClient, account: AccountContext, prefs: Prefs, phone: string, send: Send) {
  const { today, hour } = localNow(account.account.timezone)
  const awake = hour >= QUIET_TO && hour < QUIET_FROM
  const late = hour - prefs.daily_summary_hour
  const daily = prefs.daily_summary && (late === 0 || (late > 0 && late < MAX_TRIES))
  const weekly = prefs.weekly_summary && awake && hour >= WEEKLY_HOUR && new Date(`${today}T00:00:00Z`).getUTCDay() === 0
  const bills = awake && hour >= BILL_HOUR
  if (!daily && !weekly && !bills && !(awake && prefs.budget_alerts)) return 0

  const categories = await loadAvailableCategories(supabase, account.account.id)
  const rows = await findTransactions(supabase, account, { from: [monthOf(today, -1).start, shiftYmd(today, -50)].sort()[0], to: shiftYmd(today, 31) }, categories)

  const candidates: Array<Piece | BillPiece | null> = []
  if (bills) candidates.push(...await billPieces(supabase, account, rows, today))
  if (awake && prefs.budget_alerts) candidates.push(...await budgetPieces(supabase, account, rows, today, categories))
  if (weekly) candidates.push(await weeklyPiece(supabase, account, rows, today, categories))
  if (daily) candidates.push(dailyPiece(rows, today, late > 0))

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

export async function runAlerts(supabase: AdminClient, send: Send) {
  const { data, error } = await supabase.from('accounts').select('id,username,timezone,status,auth_user_id').eq('status', 'active')
  if (error) throw error
  const errors: Array<{ accountId: string; error: string }> = []
  let sent = 0
  for (const row of data || []) {
    try {
      const { data: pref, error: prefError } = await supabase.from('notification_preferences')
        .select('enabled,budget_alerts,daily_summary,daily_summary_hour,weekly_summary').eq('account_id', row.id).maybeSingle()
      if (prefError) throw prefError
      const prefs: Prefs = {
        enabled: pref?.enabled ?? true, budget_alerts: pref?.budget_alerts ?? true, daily_summary: pref?.daily_summary ?? false,
        daily_summary_hour: Number(pref?.daily_summary_hour ?? 20), weekly_summary: pref?.weekly_summary ?? false,
      }
      if (!prefs.enabled) continue
      const { data: phone, error: phoneError } = await supabase.from('account_phones').select('id,phone_e164')
        .eq('account_id', row.id).eq('is_primary', true).eq('is_verified', true).maybeSingle()
      if (phoneError) throw phoneError
      if (!phone?.phone_e164) continue
      const account = { account: { ...row, timezone: row.timezone || 'Asia/Jakarta' }, phone, activeCurrency: 'IDR' } as unknown as AccountContext
      sent += await alertAccount(supabase, account, prefs, String(phone.phone_e164), send)
    } catch (error) {
      errors.push({ accountId: row.id, error: readableError(error) })
    }
  }
  return { accountsChecked: (data || []).length, sent, errors }
}
