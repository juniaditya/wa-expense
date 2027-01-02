import type { AdminClient } from './supabase.ts'
import type { AccountContext, CurrencyCode } from './types.ts'
import type { Ask, QuickReply } from './plan-types.ts'
import { type BillPiece, type BudgetPiece, type Events, QUIET_FROM, totals } from './alerts.ts'
import { monthOf } from './advice.ts'
import { findInsight, ICONS, optionKey, shortName } from './analysis.ts'
import { shiftYmd } from './date.ts'
import { claim, mark, type Piece, readableError } from './delivery.ts'
import { type Device, type Push, pushAll } from './devices.ts'
import { PAYDAY_BUTTONS } from './income.ts'
import { dateLabel, formatMoney } from './response-formatters.ts'

const PER_DAY = 2
/** Bersamaan dengan pengingat tagihan, supaya keduanya menjadi satu dan jatah untuk ringkasan malam tidak habis. */
const BUDGET_HOUR = 9
/** Rabu dan Sabtu siang. */
const INSIGHT_DAYS = [3, 6]
const INSIGHT_HOURS = [12, 13, 14]
/** Setelah sekian pengingat berturut-turut diabaikan, cukup seminggu sekali. */
const IGNORED = 5

export type AppPrefs = {
  push_reminder: boolean; push_budget: boolean; push_bills: boolean; push_insights: boolean; push_weekly: boolean; push_daily: boolean
  push_amounts: boolean; reminder_hour: number; daily_summary_hour: number
}
/** Yang ditampilkan di chat setelah notifikasi diketuk. Tidak pernah mencatat apa pun. */
export type Open = { ask: Ask } | { text: string; quick?: QuickReply[] }
type Item = Pick<Piece, 'type' | 'key' | 'payload' | 'retryOnly'> & { open?: Open }
type Block = { title: string; body: string; items: Item[] }
type Log = { event_type: string; event_key: string; status: string; payload: Record<string, unknown> | null }

const BODY: Record<Ask['kind'], string> = {
  category: 'Lihat ke mana saja uangmu.', expensive: 'Lihat belanja terbesarmu.', why: 'Ketuk untuk lihat penyebabnya.', often: 'Ketuk untuk lihat.', save: 'Ketuk untuk lihat.',
  enough: 'Ketuk untuk lihat.', weekend: 'Mana yang lebih boros?', forecast: 'Kira-kira habis berapa?', small: 'Kecil-kecil, tapi berapa totalnya?', nospend: 'Ada berapa hari?', tips: 'Pilih satu yang paling mudah.',
}
const moneyOf = (map: Map<CurrencyCode, number>) => [...map].map(([currency, amount]) => formatMoney(amount, currency)).join(' + ')

function billBlock(pieces: BillPiece[], amounts: boolean): Block | null {
  if (!pieces.length) return null
  const names = (list: BillPiece[]) => list.map((piece) => `${piece.name}${amounts ? ` ${piece.money}` : ''}`).join(', ')
  const when = pieces.every((piece) => piece.soon) ? ' besok' : pieces.every((piece) => !piece.soon) ? ' hari ini' : ''
  return {
    title: pieces.length === 1 ? `🔔 ${pieces[0].name} jatuh tempo${when}` : `🔔 ${pieces.length} tagihan jatuh tempo${when}`,
    body: pieces.length === 1 ? `${amounts ? `${pieces[0].money}. ` : ''}Ketuk kalau sudah dibayar.` : names(pieces),
    items: pieces.map((piece) => ({
      ...piece, open: {
        text: `🔔 *${piece.name}* · *${piece.money}*\nJatuh tempo ${dateLabel(piece.due)}`,
        quick: [{ label: pieces.length === 1 ? '✅ Sudah dibayar' : `✅ ${piece.name} sudah dibayar`, value: `sudah ${piece.name.toLowerCase()}` }],
      },
    })),
  }
}

function budgetBlock(pieces: BudgetPiece[], today: string, amounts: boolean): Block | null {
  if (!pieces.length) return null
  const { start, end } = monthOf(today)
  const label = (piece: BudgetPiece) => piece.name ? shortName(piece.name) : 'bulan ini'
  const [first] = pieces
  const days = Number(end.slice(8)) - Number(today.slice(8))
  const left = days ? `masih ${days} hari lagi` : 'hari ini terakhir'
  const money = amounts ? first.left >= 0 ? `, sisa ${formatMoney(first.left, first.currency)}` : `, lebih ${formatMoney(-first.left, first.currency)}` : ''
  return {
    title: pieces.length > 1 ? `🎯 ${pieces.length} budget perlu dicek` : `${first.percent >= 100 ? '🚨' : '🎯'} Budget ${label(first)} ${first.left < 0 ? 'lewat' : first.percent >= 100 ? 'habis' : 'hampir habis'}`,
    body: pieces.length > 1 ? pieces.map((piece) => `${label(piece)} ${Math.floor(piece.percent)}%`).join(', ') : `Sudah ${Math.floor(first.percent)}%${money}, ${left}.`,
    items: pieces.map((piece) => ({
      ...piece, open: { ask: { kind: 'enough', from: start, to: end, currency: piece.currency, ...(piece.category ? { category: piece.category } : {}), ...(piece.sub ? { sub: piece.sub } : {}) } },
    })),
  }
}

/** Notifikasi di HP: paling banyak dua per hari, dan yang waktunya bersamaan menjadi satu. */
export async function alertApp(supabase: AdminClient, account: AccountContext, prefs: AppPrefs, events: Events, devices: Device[], push: Push) {
  const { today, hour, awake, rows, categories } = events
  const { data, error } = await supabase.from('notification_delivery_log').select('event_type,event_key,status,payload')
    .eq('account_id', account.account.id).eq('channel', 'app').gte('created_at', new Date(Date.now() - 60 * 86_400_000).toISOString())
    .order('created_at', { ascending: false }).limit(300)
  if (error) throw error
  const log = (data || []) as Log[]
  const sentToday = new Set(log.filter((item) => item.status === 'sent' && item.payload?.local_date === today).map((item) => item.payload?.group)).size
  if (sentToday >= PER_DAY) return 0
  const open = (key: string) => { const old = log.find((item) => item.event_key === `app:${key}`); return !old || old.status === 'failed' }
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay()

  const blocks: Block[] = []
  const add = (block: Block | null) => { if (block) blocks.push(block) }
  if (events.salary && open(events.salary.key)) add({ title: '💴 Gaji sudah masuk?', body: 'Ketuk untuk mencatat.', items: [{ ...events.salary, open: { text: events.salary.text, quick: PAYDAY_BUTTONS } }] })
  if (prefs.push_bills) add(billBlock(events.bills.filter((piece) => open(piece.key)), prefs.push_amounts))
  if (prefs.push_weekly && events.weekly && open(events.weekly.key)) {
    const week = rows.filter((row) => row.occurred_on >= shiftYmd(today, -6) && row.occurred_on <= today)
    const by = new Map<string, number>()
    for (const row of week) by.set(row.category_id, (by.get(row.category_id) || 0) + 1)
    const top = categories.find((category) => category.id === [...by].sort((a, b) => b[1] - a[1])[0]?.[0])?.name
    add({
      title: '📊 Rekap minggu ini', body: `${prefs.push_amounts ? `${moneyOf(totals(week))} · ` : ''}${week.length} catatan${top ? `, paling sering ${shortName(top)}` : ''}.`,
      items: [{ ...events.weekly, open: { text: events.weekly.text.replace(/\n\nBerhenti\?[^]*$/, '') } }],
    })
  }
  if (prefs.push_daily && events.daily && open(events.daily.key)) {
    const mine = rows.filter((row) => row.occurred_on === today)
    add({ title: '🌙 Ringkasan hari ini', body: prefs.push_amounts ? `${moneyOf(totals(mine))} · ${mine.length} catatan.` : `${mine.length} catatan. Ketuk untuk lihat totalnya.`, items: [{ ...events.daily, open: { text: events.daily.text } }] })
  }
  // Jatah terakhir disimpan untuk rekap yang sudah dijadwalkan; budget ikut di pesan itu.
  const later = (prefs.push_daily && hour < prefs.daily_summary_hour) || (prefs.push_weekly && weekday === 0 && hour < 19)
  if (prefs.push_budget && hour >= BUDGET_HOUR && (blocks.length || sentToday + (later ? 1 : 0) < PER_DAY)) {
    add(budgetBlock(events.budgets.filter((piece) => open(piece.key)), today, prefs.push_amounts))
  }

  if (!blocks.length && awake && prefs.push_reminder && (hour === prefs.reminder_hour || hour === prefs.reminder_hour + 1) && open(`reminder:${today}`)) {
    const local = new Intl.DateTimeFormat('en-CA', { timeZone: account.account.timezone })
    const wrote = rows.reduce((last, row) => { const date = local.format(new Date(row.created_at)); return date > last ? date : last }, '')
    const before = log.filter((item) => item.event_type === 'reminder' && item.status === 'sent').map((item) => String(item.payload?.local_date)).sort().reverse()
    const tired = before.length >= IGNORED && before.slice(0, IGNORED).every((date) => date > wrote)
    if (wrote !== today && !rows.some((row) => row.occurred_on === today) && !(tired && before[0] > shiftYmd(today, -7))) {
      add({ title: '✍️ Hari ini belum ada catatan', body: 'Ada yang dibeli? Tulis saja, misalnya kopi 18k.', items: [{ type: 'reminder', key: `reminder:${today}`, payload: {} }] })
    }
  }

  if (!blocks.length && !sentToday && awake && prefs.push_insights && INSIGHT_DAYS.includes(weekday) && INSIGHT_HOURS.includes(hour) && open(`insight:${today}`)) {
    const { data: currency } = await supabase.from('account_currencies').select('currency_code').eq('account_id', account.account.id).eq('is_active', true).maybeSingle()
    const reader = { ...account, activeCurrency: (currency?.currency_code === 'JPY' ? 'JPY' : 'IDR') as CurrencyCode }
    const seen = log.filter((item) => item.event_type === 'insight').map((item) => String(item.payload?.option))
    const found = await findInsight(supabase, reader, categories, [...new Set(seen)])
    if (found) add({ title: `${ICONS[found.ask.kind]} ${found.label}`, body: BODY[found.ask.kind], items: [{ type: 'insight', key: `insight:${today}`, payload: { option: optionKey(found.ask) }, open: { ask: found.ask } }] })
  }

  const group = crypto.randomUUID()
  const ids: string[] = []
  const ready: Block[] = []
  let first = ''
  for (const block of blocks) {
    let claimed = false
    for (const { type, key, payload, retryOnly, open: answer } of block.items) {
      const id = await claim(supabase, account.account.id, { type, key: `app:${key}`, retryOnly, payload: { ...payload, local_date: today, group, ...(answer ? { open: answer } : {}) } }, 'app')
      if (!id) continue
      claimed = true
      ids.push(id)
      if (answer) first ||= id
    }
    if (claimed) ready.push(block)
  }
  if (!ids.length) return 0
  const [main, ...others] = ready
  try {
    await pushAll(supabase, devices, {
      title: main.title, body: others.length ? `${main.body}\nJuga: ${others.map((block) => block.title).join(', ')}` : main.body,
      url: first ? `/dashboard/chat?buka=${first}` : '/dashboard/chat', tag: main.items[0].type,
      // HP yang baru dinyalakan tengah malam tidak ikut berbunyi.
      ttl: Math.max(1, QUIET_FROM - hour) * 3600, urgent: main.items[0].type !== 'insight',
    }, push)
  } catch (problem) {
    await mark(supabase, ids, readableError(problem))
    throw problem
  }
  await mark(supabase, ids)
  return ids.length
}
