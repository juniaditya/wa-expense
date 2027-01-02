export type Deduction = { name: string; amount: number }
export type Income = { id: string; name: string; amount: number; date: string; gross: number | null; deductions: Deduction[] }
export type Salary = { enabled: boolean; amount: number; currency: string; day: number }

const sum = (items: { amount: number }[]) => items.reduce((total, item) => total + item.amount, 0)

/** Potongan di slip. Selisih yang tidak dirinci tetap tampil, supaya kotor dikurangi potongan selalu sama dengan bersih. */
export function slipLines(income: Pick<Income, 'amount' | 'gross' | 'deductions'>): Deduction[] {
  if (!income.gross) return []
  const rest = income.gross - income.amount - sum(income.deductions)
  return [...income.deductions, ...(rest > 0 ? [{ name: income.deductions.length ? 'Lainnya' : 'Potongan', amount: rest }] : [])]
}

/** Hanya gaji bersih yang dihitung. percent dibulatkan ke bawah supaya 99,9% tidak terbaca habis. */
export function balance(incomes: { amount: number }[], spent: number) {
  const total = sum(incomes)
  return { total, left: total - spent, percent: total ? Math.floor((spent / total) * 100) : 0 }
}

type Row = { id: string; name: string; amount: number | string; received_on: string; gross: number | string | null; deductions: unknown }

export const INCOME_COLUMNS = 'id,name,amount,received_on,gross,deductions'

export const readIncome = (row: Row): Income => ({
  id: row.id, name: row.name, amount: Number(row.amount), date: row.received_on, gross: row.gross === null ? null : Number(row.gross),
  deductions: Array.isArray(row.deductions) ? row.deductions.map((item) => ({ name: String(item?.name || 'Potongan'), amount: Number(item?.amount) || 0 })) : [],
})

export function readSalary(row: { enabled: boolean; amount: number | string; currency_code: string; pay_day: number } | null, currency: string): Salary {
  return row ? { enabled: row.enabled, amount: Number(row.amount), currency: row.currency_code, day: row.pay_day } : { enabled: false, amount: 0, currency, day: 25 }
}
