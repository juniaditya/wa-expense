import { AnalyticsClient } from '@/components/analytics-client'
import { NO_CATEGORY } from '@/components/finance/category'
import { getCurrentAccount } from '@/lib/account'
import { loadCurrency, loadIncomes, loadTransactions, incomeMissing } from '@/lib/finance-data'
import { parsePeriod, previousPeriod, todayIn } from '@/lib/period'

type Search = Record<string, string | string[] | undefined>
const one = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value
const label = (value: string | null, fallback: string) => value?.trim() || fallback

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams
  const session = await getCurrentAccount()
  const timeZone = session.account.timezone || 'Asia/Jakarta'
  const today = todayIn(timeZone)
  const period = parsePeriod({ from: one(params.from) ?? one(params.month), to: one(params.to) }, today)
  const previous = previousPeriod(period, today)
  const { currency, currencies, active } = await loadCurrency(session, one(params.currency))
  const [upFrom, upTo] = String(one(params.up) || '').split('~')

  const [current, before, incomes, invite] = await Promise.all([
    loadTransactions(session, currency, { from: period.from, to: period.to > today ? today : period.to }),
    loadTransactions(session, currency, previous),
    period.mode === 'month' ? loadIncomes(session, currency, period) : [],
    incomeMissing(session, today),
  ])

  return (
    <AnalyticsClient
      key={`${period.from}:${period.to}:${period.mode}:${currency}`}
      rows={current.map((row) => ({
        id: row.id,
        amount: Number(row.amount || 0),
        category: label(row.category_name, NO_CATEGORY),
        subcategory: row.subcategory_name,
        merchant: row.merchant?.trim() || null,
        item: row.item_description?.trim() || null,
        payment: label(row.payment_method, 'Tidak diketahui'),
        date: row.occurred_on,
        createdAt: row.created_at,
      }))}
      previousRows={before.map((row) => ({
        amount: Number(row.amount || 0),
        category: label(row.category_name, NO_CATEGORY),
        payment: label(row.payment_method, 'Tidak diketahui'),
      }))}
      incomes={incomes}
      inviteIncome={invite}
      period={period}
      previous={previous}
      parent={upFrom ? parsePeriod({ from: upFrom, to: upTo }, today) : null}
      currency={currency}
      currencies={currencies}
      activeCurrency={active}
      today={today}
      timeZone={timeZone}
    />
  )
}
