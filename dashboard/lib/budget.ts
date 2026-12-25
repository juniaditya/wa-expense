export type Budget = { category: string | null; subcategory: string | null; amount: number }
/** planned = belum tersimpan, akan dibuat otomatis dari budget yang diulang. */
export type MonthBudget = Budget & { month: string; repeat: boolean; planned?: boolean }
export type Spend = { category: string | null; subcategory: string | null; amount: number; date: string }
export type BudgetStatus = 'over' | 'fast' | 'near' | 'ok'
export type Scope = { limit: number | null; all: boolean; parts: Budget[] }

const FORECAST_FROM_DAY = 5
const daysIn = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()

export function matches(row: Spend, budget: Budget) {
  if (!budget.category) return true
  if (row.category !== budget.category) return false
  return !budget.subcategory || row.subcategory === budget.subcategory
}

export function spentFor(budget: Budget, rows: Spend[]) {
  return rows.reduce((sum, row) => matches(row, budget) ? sum + row.amount : sum, 0)
}

/** Budget total berdiri sendiri. Tanpa itu, kategori dijumlahkan dan subkategori ikut induknya. */
export function budgetScope(budgets: Budget[]): Scope {
  const total = budgets.find((item) => !item.category)
  if (total) return { limit: total.amount, all: true, parts: [total] }
  const parents = new Set(budgets.filter((item) => !item.subcategory).map((item) => item.category))
  const parts = budgets.filter((item) => !item.subcategory || !parents.has(item.category))
  return { limit: parts.length ? parts.reduce((sum, item) => sum + item.amount, 0) : null, all: false, parts }
}

export function inScope(row: Spend, scope: Scope) {
  return scope.all || scope.parts.some((part) => matches(row, part))
}

export function budgetStatus(spent: number, limit: number, month: string, today: string): BudgetStatus {
  if (spent > limit) return 'over'
  if (month !== today.slice(0, 7)) return 'ok'
  const day = Number(today.slice(8))
  if (day >= FORECAST_FROM_DAY && spent / limit > day / daysIn(month)) return 'fast'
  return spent / limit >= 0.8 ? 'near' : 'ok'
}

export function perDay(left: number, month: string, today: string) {
  if (month !== today.slice(0, 7)) return null
  return Math.max(0, left) / (daysIn(month) - Number(today.slice(8)) + 1)
}

export function forecast(spent: number, month: string, today: string) {
  const day = Number(today.slice(8))
  if (month !== today.slice(0, 7) || day < FORECAST_FROM_DAY) return null
  return (spent / day) * daysIn(month)
}

export function suggestions(rows: Spend[], budgets: Budget[], month: string) {
  const start = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 4, 1)).toISOString().slice(0, 10)
  const taken = new Set(budgets.map((item) => item.category))
  const totals = new Map<string, number>()
  for (const row of rows) {
    if (!row.category || taken.has(row.category) || row.date < start || row.date >= `${month}-01`) continue
    totals.set(row.category, (totals.get(row.category) || 0) + row.amount)
  }
  return [...totals].map(([category, sum]) => ({ category, average: sum / 3 })).sort((a, b) => b.average - a.average)
}

/** Menambahkan budget berulang yang belum dibuat untuk bulan ini atau bulan depan. */
export function withRepeats(budgets: MonthBudget[], month: string, today: string): MonthBudget[] {
  if (month < today.slice(0, 7)) return budgets
  const latest = new Map<string, MonthBudget>()
  for (const item of budgets) {
    const key = JSON.stringify([item.category, item.subcategory])
    const known = latest.get(key)
    if (!known || item.month > known.month) latest.set(key, item)
  }
  const planned = [...latest.values()].filter((item) => item.repeat && item.month < month)
  return [...budgets, ...planned.map((item) => ({ ...item, month, planned: true }))]
}
