import 'server-only'
import type { getCurrentAccount } from '@/lib/account'
import { fetchAll } from '@/lib/fetch-all'
import { INCOME_COLUMNS, readIncome, type Income } from '@/lib/income'
import type { DateRange } from '@/lib/period'

type Session = Awaited<ReturnType<typeof getCurrentAccount>>

export type TransactionRow = {
  id: string
  amount: number
  category_name: string | null
  subcategory_name: string | null
  merchant: string | null
  item_description: string | null
  payment_method: string | null
  occurred_on: string
  created_at: string
}

export function loadTransactions({ supabase }: Session, currency: string, range: DateRange) {
  return fetchAll<TransactionRow>((from, to) => supabase
    .from('v_transactions_active')
    .select('id,amount,category_name,subcategory_name,merchant,item_description,payment_method,occurred_on,created_at', { count: 'exact' })
    .eq('currency_code', currency)
    .gte('occurred_on', range.from)
    .lte('occurred_on', range.to)
    .order('occurred_on', { ascending: false })
    .order('id')
    .range(from, to))
}

export async function loadIncomes({ supabase, account }: Session, currency: string, range: DateRange): Promise<Income[]> {
  const { data, error } = await supabase.from('incomes').select(INCOME_COLUMNS).eq('account_id', account.id).eq('currency_code', currency).is('deleted_at', null)
    .gte('received_on', range.from).lte('received_on', range.to).order('received_on', { ascending: false }).limit(500)
  if (error) throw error
  return (data || []).map(readIncome)
}

/** Ajakan mencatat gaji: hanya untuk yang memakai fitur ini, dan bulan ini belum ada pendapatan dalam mata uang apa pun. */
export async function incomeMissing({ supabase, account }: Session, today: string) {
  const [incomes, salary] = await Promise.all([
    supabase.from('incomes').select('received_on').eq('account_id', account.id).is('deleted_at', null).order('received_on', { ascending: false }).limit(1),
    supabase.from('salary_settings').select('enabled').eq('account_id', account.id).maybeSingle(),
  ])
  const last = incomes.data?.[0]?.received_on as string | undefined
  return last ? last.slice(0, 7) < today.slice(0, 7) : Boolean(salary.data?.enabled)
}

const CURRENCIES = ['IDR', 'JPY']

/** Mata uang yang pernah dipakai mencatat, walau tidak pernah dijadikan mata uang aktif. */
async function usedCurrencies({ supabase, account }: Session, known: string[]) {
  const found = await Promise.all(CURRENCIES.filter((code) => !known.includes(code)).map(async (code) => {
    const [spent, incomes] = await Promise.all([
      supabase.from('v_transactions_active').select('id').eq('currency_code', code).limit(1),
      supabase.from('incomes').select('id').eq('account_id', account.id).eq('currency_code', code).is('deleted_at', null).limit(1),
    ])
    return spent.data?.length || incomes.data?.length ? [code] : []
  }))
  return found.flat()
}

export async function loadCurrency(session: Session, requested?: string) {
  const { supabase, account } = session
  const { data, error } = await supabase.from('account_currencies').select('currency_code,is_active').eq('account_id', account.id).order('currency_code')
  if (error) throw error
  const rows = (data || []) as { currency_code: string; is_active: boolean }[]
  const own = rows.length ? rows.map((row) => row.currency_code) : ['IDR']
  const active = rows.find((row) => row.is_active)?.currency_code || own[0]
  const currencies = [...own, ...await usedCurrencies(session, own)].sort()
  const wanted = String(requested || '').toUpperCase()
  return { currencies, active, currency: currencies.includes(wanted) ? wanted : active }
}
