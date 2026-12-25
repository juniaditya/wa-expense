export type Period = { from: string; to: string; mode: 'month' | 'day' }
export type DateRange = { from: string; to: string }
export type Bucket = DateRange & { kind: 'day' | 'week' | 'month'; label: string }

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
export const MAX_MONTHS = 24

const DAY = 86_400_000
const pad = (n: number) => String(n).padStart(2, '0')

export function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
}

export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1
}

export function addMonths(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`
}

export function monthDays(month: string) {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export const monthStart = (month: string) => `${month}-01`
export const monthEnd = (month: string) => `${month}-${pad(monthDays(month))}`

export function monthsBetween(from: string, to: string) {
  const [fy, fm] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  return (ty - fy) * 12 + tm - fm + 1
}

export function monthList(from: string, to: string) {
  return Array.from({ length: monthsBetween(from, to) }, (_, i) => addMonths(from.slice(0, 7), i))
}

export function isMonth(value: unknown): value is string {
  return typeof value === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value)
}

export function isDate(value: unknown): value is string {
  return typeof value === 'string'
    && /^20\d{2}-\d{2}-\d{2}$/.test(value)
    && isMonth(value.slice(0, 7))
    && Number(value.slice(8)) >= 1
    && Number(value.slice(8)) <= monthDays(value.slice(0, 7))
}

export function todayIn(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const get = (type: string) => parts.find((part) => part.type === type)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function parsePeriod(input: { from?: string; to?: string }, today: string): Period {
  const thisMonth = today.slice(0, 7)
  const fallback: Period = { from: monthStart(thisMonth), to: monthEnd(thisMonth), mode: 'month' }

  if (isDate(input.from) && isDate(input.to)) {
    let [from, to] = [input.from, input.to].sort()
    if (from > today) return fallback
    if (to > today) to = today
    const earliest = monthStart(addMonths(to.slice(0, 7), 1 - MAX_MONTHS))
    if (from < earliest) from = earliest
    return { from, to, mode: 'day' }
  }

  if (isMonth(input.from) && (input.to === undefined || isMonth(input.to))) {
    let [from, to] = [input.from, input.to ?? input.from].sort()
    if (from > thisMonth) return fallback
    if (to > thisMonth) to = thisMonth
    const earliest = addMonths(to, 1 - MAX_MONTHS)
    if (from < earliest) from = earliest
    return { from: monthStart(from), to: monthEnd(to), mode: 'month' }
  }

  return fallback
}

/** Rentang sama panjang tepat sebelum periode; dipotong bila periode masih berjalan. */
export function previousPeriod(period: Period, today: string): DateRange {
  if (period.mode === 'day') {
    const length = daysBetween(period.from, period.to)
    return { from: addDays(period.from, -length), to: addDays(period.from, -1) }
  }

  const length = monthsBetween(period.from, period.to)
  const from = monthStart(addMonths(period.from.slice(0, 7), -length))
  const lastMonth = addMonths(period.to.slice(0, 7), -length)
  if (today >= period.to) return { from, to: monthEnd(lastMonth) }
  const day = Math.min(Number(today.slice(8)), monthDays(lastMonth))
  return { from, to: `${lastMonth}-${pad(day)}` }
}

export function buckets(period: Period): Bucket[] {
  const days = daysBetween(period.from, period.to)

  if (days <= 31) {
    return Array.from({ length: days }, (_, i) => {
      const date = addDays(period.from, i)
      return { kind: 'day', from: date, to: date, label: String(Number(date.slice(8))) }
    })
  }

  if (period.mode === 'day' && days <= 92) {
    return Array.from({ length: Math.ceil(days / 7) }, (_, i) => {
      const from = addDays(period.from, i * 7)
      const end = addDays(from, 6)
      return { kind: 'week', from, to: end > period.to ? period.to : end, label: shortDate(from) }
    })
  }

  return monthList(period.from, period.to).map((month) => ({
    kind: 'month',
    from: monthStart(month) < period.from ? period.from : monthStart(month),
    to: monthEnd(month) > period.to ? period.to : monthEnd(month),
    label: MONTHS[Number(month.slice(5, 7)) - 1],
  }))
}

export function shortDate(date: string) {
  return `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`
}

export function monthLabel(month: string) {
  return `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`
}

export function periodLabel(range: DateRange & { mode?: Period['mode'] }) {
  const { from, to } = range
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  const sameMonth = from.slice(0, 7) === to.slice(0, 7)

  if (range.mode === 'month') {
    if (sameMonth) return monthLabel(from)
    return `${sameYear ? MONTHS[Number(from.slice(5, 7)) - 1] : monthLabel(from)} – ${monthLabel(to)}`
  }
  const end = `${shortDate(to)} ${to.slice(0, 4)}`
  if (from === to) return end
  if (sameMonth) return `${Number(from.slice(8))} – ${end}`
  return `${shortDate(from)}${sameYear ? '' : ` ${from.slice(0, 4)}`} – ${end}`
}

export function periodQuery(period: Period): [string, string] {
  return period.mode === 'month'
    ? [period.from.slice(0, 7), period.to.slice(0, 7)]
    : [period.from, period.to]
}
