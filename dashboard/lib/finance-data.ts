import 'server-only'
import type { getCurrentAccount } from '@/lib/account'
import { fetchAll } from '@/lib/fetch-all'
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

export async function loadCurrency({ supabase, account }: Session, requested?: string) {
  const { data, error } = await supabase.from('account_currencies').select('currency_code,is_active').eq('account_id', account.id).order('currency_code')
  if (error) throw error
  const rows = (data || []) as { currency_code: string; is_active: boolean }[]
  const currencies = rows.length ? rows.map((row) => row.currency_code) : ['IDR']
  const active = rows.find((row) => row.is_active)?.currency_code || currencies[0]
  const wanted = String(requested || '').toUpperCase()
  return { currencies, active, currency: currencies.includes(wanted) ? wanted : active }
}
