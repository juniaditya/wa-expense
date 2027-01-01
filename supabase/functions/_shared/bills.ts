import type { AdminClient } from './supabase.ts'
import type { AccountContext, CategoryRecord, CurrencyCode } from './types.ts'
import { shiftYmd, todayYmd } from './date.ts'
import { normalizeRuleText } from './normalize.ts'
import { dateLabel, formatMoney } from './response-formatters.ts'
import { findTransactions, type TransactionRow } from './transactions-find.ts'

export type Bill = {
  id: string
  name: string
  amount: number
  currency: CurrencyCode
  category: string | null
  sub: string | null
  day: number
  /** Tanggal dibuat menurut zona waktu akun. */
  since: string
}
export type BillStatus = { bill: Bill; due: string; paid: string | null; active: boolean }

/** Transaksi mulai 14 hari sebelum jatuh tempo dihitung untuk tagihan itu. */
const EARLY = 14

export const words = (value: string) => normalizeRuleText(value).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean)
export const billKey = (name: string) => words(name).join(' ')

export async function loadBills(supabase: AdminClient, account: AccountContext): Promise<Bill[]> {
  const { data, error } = await supabase
    .from('recurring_bills')
    .select('id,name,amount,currency_code,category_id,subcategory_id,due_day,created_at')
    .eq('account_id', account.account.id)
    .order('due_day', { ascending: true })
  if (error) throw error
  const local = new Intl.DateTimeFormat('en-CA', { timeZone: account.account.timezone })
  return (data || []).map((row) => ({
    id: row.id, name: row.name, amount: Number(row.amount), currency: row.currency_code === 'JPY' ? 'JPY' : 'IDR',
    category: row.category_id, sub: row.subcategory_id, day: Number(row.due_day), since: local.format(new Date(row.created_at)),
  }))
}

/** Cocok per kata utuh, supaya "kos" tidak dianggap sama dengan "kosmetik". */
export function isBillRow(bill: Pick<Bill, 'name' | 'currency'>, row: TransactionRow) {
  const text = new Set(words(`${row.merchant || ''} ${row.item_description || ''}`))
  return row.currency_code === bill.currency && words(bill.name).every((word) => text.has(word))
}

/** "Kos Adik" milik tagihan Kos Adik, bukan Kos: yang namanya paling lengkap menang. */
function ownRow(bill: Bill, bills: Bill[], row: TransactionRow) {
  return isBillRow(bill, row) && !bills.some((other) => words(other.name).length > words(bill.name).length && isBillRow(other, row))
}

/** strict: nama yang disebut harus bagian dari nama tagihan, tidak boleh lebih luas. */
export function matchBill(bills: Bill[], name: string, strict = false): Bill | null {
  const wanted = words(name)
  if (!wanted.length) return null
  const exact = bills.find((bill) => billKey(bill.name) === wanted.join(' '))
  const loose = bills.filter((bill) => {
    const own = words(bill.name)
    return wanted.every((word) => own.includes(word)) || (!strict && own.every((word) => wanted.includes(word)))
  })
  return exact || (loose.length === 1 ? loose[0] : null)
}

function dueIn(day: number, today: string, delta: number) {
  const [year, month] = today.split('-').map(Number)
  const last = new Date(Date.UTC(year, month + delta, 0)).getUTCDate()
  return new Date(Date.UTC(year, month - 1 + delta, Math.min(day, last))).toISOString().slice(0, 10)
}

/** Jatuh tempo yang sedang berjalan untuk hari ini, dan apakah pembayarannya sudah tercatat. */
export function billStatus(bill: Bill, bills: Bill[], rows: TransactionRow[], today: string): BillStatus {
  const dues = [-1, 0, 1, 2].map((delta) => dueIn(bill.day, today, delta))
  const at = dues.findLastIndex((due) => shiftYmd(due, -EARLY) <= today)
  const from = shiftYmd(dues[at], -EARLY)
  const to = shiftYmd(dues[at + 1], -EARLY - 1)
  const mine = rows.filter((row) => row.occurred_on >= from && row.occurred_on <= to && ownRow(bill, bills, row))
  // Setengah nominal cukup: tagihan listrik berubah-ubah, tapi token 20rb bukan pelunasan.
  const paid = mine.reduce((sum, row) => sum + Number(row.amount || 0), 0) >= bill.amount / 2
  return {
    bill, due: dues[at],
    paid: paid ? mine.map((row) => String(row.occurred_on)).sort().at(-1)! : null,
    // Tagihan yang baru didaftarkan setelah lewat tanggalnya mulai berlaku bulan berikutnya.
    active: bill.since <= dues[at],
  }
}

export async function billStatuses(supabase: AdminClient, account: AccountContext, categories: CategoryRecord[]): Promise<BillStatus[]> {
  const bills = await loadBills(supabase, account)
  if (!bills.length) return []
  const today = todayYmd(account.account.timezone)
  const rows = await findTransactions(supabase, account, { from: shiftYmd(today, -50), to: shiftYmd(today, 31) }, categories)
  return bills.map((bill) => billStatus(bill, bills, rows, today))
}

export type Suggestion = { name: string; amount: number; currency: CurrencyCode; day: number }

/** Pengeluaran yang muncul sekali sebulan dengan nominal dan tanggal mirip. Hanya ditawarkan, tidak pernah dibuat sendiri. */
export function suggestBills(rows: TransactionRow[], bills: Bill[]): Suggestion[] {
  const groups = new Map<string, TransactionRow[]>()
  for (const row of rows) {
    const key = `${row.currency_code}|${billKey(row.merchant || row.item_description || '')}`
    if (!key.endsWith('|')) groups.set(key, [...(groups.get(key) || []), row])
  }
  return [...groups.values()].flatMap((list): Suggestion[] => {
    const months = new Set(list.map((row) => String(row.occurred_on).slice(0, 7)))
    if (months.size < 3 || list.length !== months.size || bills.some((bill) => isBillRow(bill, list[0]))) return []
    const latest = [...list].sort((a, b) => String(b.occurred_on).localeCompare(String(a.occurred_on)))[0]
    const amount = Number(latest.amount)
    const day = Number(String(latest.occurred_on).slice(8))
    const near = list.every((row) => {
      const gap = Math.abs(Number(String(row.occurred_on).slice(8)) - day)
      return Math.min(gap, 30 - gap) <= 4 && Math.abs(Number(row.amount) - amount) <= amount * 0.2
    })
    return near ? [{ name: latest.merchant || latest.item_description, amount, currency: latest.currency_code === 'JPY' ? 'JPY' : 'IDR', day }] : []
  }).sort((a, b) => b.amount - a.amount).slice(0, 3)
}

export const suggestionText = (item: Suggestion) =>
  `ingatkan ${billKey(item.name)} ${item.amount}${item.currency === 'JPY' ? ' yen' : ''} tiap tanggal ${item.day}`

export const dayText = (day: number) => `tiap tanggal ${day}${day > 28 ? ' (atau akhir bulan)' : ''}`

export async function viewBills(supabase: AdminClient, account: AccountContext, categories: CategoryRecord[]) {
  const today = todayYmd(account.account.timezone)
  const [bills, rows] = await Promise.all([
    loadBills(supabase, account),
    findTransactions(supabase, account, { from: shiftYmd(today, -120), to: shiftYmd(today, 31) }, categories),
  ])
  const suggestions = suggestBills(rows.filter((row) => row.occurred_on <= today), bills)
  const lines = bills.map((bill) => {
    const { due, paid, active } = billStatus(bill, bills, rows, today)
    const state = paid ? `✅ tercatat ${dateLabel(paid)}` : !active ? 'mulai bulan depan' : due < today ? `⚠️ belum tercatat sejak ${dateLabel(due)}` : `⏳ ${due === today ? 'hari ini' : dateLabel(due)}`
    return `*${bill.name}* · *${formatMoney(bill.amount, bill.currency)}*\n   ${dayText(bill.day)} · ${state}`
  })
  const total = (['IDR', 'JPY'] as const).flatMap((currency) => {
    const sum = bills.filter((bill) => bill.currency === currency).reduce((all, bill) => all + bill.amount, 0)
    return sum ? [formatMoney(sum, currency)] : []
  }).join(' + ')
  const answer = [
    bills.length ? `🔔 *Tagihan rutin* · ${total} per bulan\n\n${lines.join('\n')}` : '🔔 *Belum ada tagihan rutin*\n\nTulis misalnya *ingatkan kos 1,5jt tiap tanggal 1*.',
    suggestions.length ? `💡 Sepertinya ini juga rutin. Balas untuk menambahkan:\n${suggestions.map((item) => `• *${suggestionText(item)}*`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n')
  return { answer, suggestions }
}
