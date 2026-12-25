import { BudgetsClient } from '@/components/budgets-client'
import { getCurrentAccount } from '@/lib/account'
import { loadCurrency, loadTransactions } from '@/lib/finance-data'
import { withRepeats } from '@/lib/budget'
import { addMonths, isMonth, monthEnd, monthStart, todayIn } from '@/lib/period'

const HISTORY = 6

type BudgetRow = {
  category_name: string | null
  subcategory_name: string | null
  period_start: string
  budget_amount: number
  repeat_monthly: boolean
}

export default async function BudgetsPage({ searchParams }: { searchParams: Promise<{ month?: string; currency?: string }> }) {
  const params = await searchParams
  const session = await getCurrentAccount()
  const today = todayIn(session.account.timezone || 'Asia/Jakarta')
  const latest = addMonths(today.slice(0, 7), 1)
  const month = isMonth(params.month) && params.month <= latest ? params.month : today.slice(0, 7)
  const first = addMonths(month, 1 - HISTORY)
  const { currency, currencies } = await loadCurrency(session, params.currency)

  const [budgets, transactions] = await Promise.all([
    session.supabase
      .from('v_budget_progress')
      .select('category_name,subcategory_name,period_start,budget_amount,repeat_monthly')
      .eq('currency_code', currency)
      .gte('period_start', monthStart(first))
      .lte('period_start', monthStart(month)),
    loadTransactions(session, currency, { from: monthStart(first), to: monthEnd(month) }),
  ])
  if (budgets.error) throw budgets.error

  return (
    <BudgetsClient
      key={`${month}:${currency}`}
      month={month}
      latest={latest}
      today={today}
      currency={currency}
      currencies={currencies}
      budgets={withRepeats(((budgets.data || []) as BudgetRow[]).map((row) => ({
        month: row.period_start.slice(0, 7),
        category: row.category_name,
        subcategory: row.subcategory_name,
        amount: Number(row.budget_amount || 0),
        repeat: row.repeat_monthly,
      })), month, today)}
      rows={transactions.map((row) => ({
        category: row.category_name,
        subcategory: row.subcategory_name,
        amount: Number(row.amount || 0),
        date: row.occurred_on,
      }))}
    />
  )
}
