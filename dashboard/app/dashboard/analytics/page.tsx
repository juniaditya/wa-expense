import { AnalyticsClient } from '@/components/analytics-client'
import { getCurrentAccount } from '@/lib/account'

type Tx = {
  id: string
  amount: number
  currency_code: string
  category_name: string | null
  subcategory_name: string | null
  merchant: string | null
  item_description: string | null
  payment_method: string | null
  occurred_on: string
  created_at: string
}

function monthBounds(month: string) {
  const [year, rawMonth] = month.split('-').map(Number)
  const monthIndex = rawMonth - 1
  const days = new Date(year, monthIndex + 1, 0).getDate()
  return {
    start: `${year}-${String(rawMonth).padStart(2, '0')}-01`,
    end: `${year}-${String(rawMonth).padStart(2, '0')}-${String(days).padStart(2, '0')}`,
    days,
  }
}

function previousMonth(month: string) {
  const [year, rawMonth] = month.split('-').map(Number)
  const date = new Date(year, rawMonth - 2, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function localToday(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

function monthLabel(month: string) {
  return new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(new Date(`${month}-01T00:00:00`))
}

function monthOptions(currentMonth: string, count = 18) {
  const [year, rawMonth] = currentMonth.split('-').map(Number)
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(year, rawMonth - 1 - index, 1)
    const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
    return { value, label: monthLabel(value) }
  })
}

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ currency?: string; month?: string; category?: string; day?: string }> }) {
  const params = await searchParams
  const { supabase, account } = await getCurrentAccount()
  const timezone = account.timezone || 'Asia/Jakarta'
  const today = localToday(timezone)
  const currentMonth = today.slice(0, 7)
  const requestedMonth = /^20\d{2}-(0[1-9]|1[0-2])$/.test(String(params.month || '')) ? String(params.month) : currentMonth

  const { data: accountCurrencies, error: currencyError } = await supabase
    .from('account_currencies')
    .select('currency_code,is_active')
    .eq('account_id', account.id)

  if (currencyError) throw currencyError

  const currencies = (accountCurrencies || []).map((row: { currency_code: string; is_active: boolean }) => row.currency_code)
  const activeCurrency = (accountCurrencies || []).find((row: { currency_code: string; is_active: boolean }) => row.is_active)?.currency_code || currencies[0] || 'IDR'
  const requestedCurrency = String(params.currency || '').toUpperCase()
  const currency = currencies.includes(requestedCurrency) ? requestedCurrency : activeCurrency

  const bounds = monthBounds(requestedMonth)
  const prevMonth = previousMonth(requestedMonth)
  const prevBounds = monthBounds(prevMonth)
  const isCurrentMonth = requestedMonth === currentMonth
  const elapsedDays = isCurrentMonth ? Math.min(Number(today.slice(8, 10)), bounds.days) : bounds.days
  const previousCompareEnd = isCurrentMonth
    ? `${prevMonth}-${String(Math.min(elapsedDays, prevBounds.days)).padStart(2, '0')}`
    : prevBounds.end

  const columns = 'id,amount,currency_code,category_name,subcategory_name,merchant,item_description,payment_method,occurred_on,created_at'
  const [currentResult, previousResult] = await Promise.all([
    supabase
      .from('v_transactions_active')
      .select(columns)
      .eq('currency_code', currency)
      .gte('occurred_on', bounds.start)
      .lte('occurred_on', isCurrentMonth ? today : bounds.end)
      .order('occurred_on', { ascending: false })
      .limit(1000),
    supabase
      .from('v_transactions_active')
      .select(columns)
      .eq('currency_code', currency)
      .gte('occurred_on', prevBounds.start)
      .lte('occurred_on', previousCompareEnd)
      .order('occurred_on', { ascending: false })
      .limit(1000),
  ])

  if (currentResult.error) throw currentResult.error
  if (previousResult.error) throw previousResult.error

  return (
    <AnalyticsClient
      key={`${requestedMonth}:${currency}:${String(params.category || '')}:${String(params.day || '')}`}
      rows={(currentResult.data || []) as Tx[]}
      previousRows={(previousResult.data || []) as Tx[]}
      currency={currency}
      currencies={currencies.length ? currencies : ['IDR']}
      month={requestedMonth}
      monthLabel={monthLabel(requestedMonth)}
      monthOptions={monthOptions(currentMonth)}
      daysInMonth={bounds.days}
      elapsedDays={elapsedDays}
      compareLabel={isCurrentMonth ? `vs ${elapsedDays} hari bulan lalu` : 'vs bulan sebelumnya'}
      initialCategory={String(params.category || '').trim() || null}
      initialDay={/^20\d{2}-\d{2}-\d{2}$/.test(String(params.day || '')) && String(params.day).startsWith(`${requestedMonth}-`) ? String(params.day) : null}
      today={today}
    />
  )
}
