import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { balance, slipLines, type Income } from '@/lib/income'
import { formatMoney } from '@/lib/format'
import { periodLabel, shortDate, type Period } from '@/lib/period'

const monthName = (date: string) => new Intl.DateTimeFormat('id-ID', { month: 'long', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))

/** Pendapatan dikurangi semua pengeluaran periode itu. Filter kategori tidak mengubahnya. */
export function IncomeCards({ incomes, spent, currency, period, today, invite }: {
  incomes: Income[]
  spent: number
  currency: string
  period: Period
  today: string
  invite: boolean
}) {
  const current = period.from.slice(0, 7) === today.slice(0, 7)
  if (!incomes.length) {
    return current && invite ? (
      <Link className="fx-card fx-income-empty" href="/dashboard/chat?prefill=gaji%20">
        <span aria-hidden="true">💴</span><span><strong>Gaji bulan ini belum dicatat</strong><small>Sisa uangmu muncul setelah dicatat</small></span><ChevronRight size={18} aria-hidden="true" />
      </Link>
    ) : null
  }

  const { total, left, percent } = balance(incomes, spent)
  const over = left < 0
  const money = (value: number) => formatMoney(value, currency)
  return (
    <>
      <section className="fx-card" aria-label="Sisa pendapatan">
        <p className="fx-income-label">{over ? 'Lebih dari pendapatan' : current ? 'Sisa bulan ini' : `Sisa ${periodLabel(period)}`}</p>
        <strong className={`fx-total${over ? ' fx-over' : ''}`}>{money(Math.abs(left))}</strong>
        <div className={`fx-income-bar${over ? ' over' : ''}`} role="img" aria-label={`${percent}% pendapatan sudah terpakai`}><i style={{ width: `${Math.min(100, percent)}%` }} /></div>
        <p className="fx-income-label">{percent}% pendapatan sudah terpakai</p>
        <dl className="fx-income-rows">
          <div><dt><span aria-hidden="true">💴</span>Pendapatan</dt><dd className="in">{money(total)}</dd></div>
          <div><dt><span aria-hidden="true">🧾</span>Pengeluaran</dt><dd>{money(spent)}</dd></div>
        </dl>
      </section>
      <section className="fx-card" aria-label="Rincian pendapatan">
        {incomes.map((income) => {
          const lines = slipLines(income)
          const head = <><span><strong>{income.name} {monthName(income.date)}</strong><small>{shortDate(income.date)} · masuk rekening</small></span><b>{money(income.amount)}</b></>
          return lines.length ? (
            <details className="fx-income-item" key={income.id} open={incomes.length === 1}>
              <summary>{head}</summary>
              <dl className="fx-income-rows slip">
                <div><dt>Kotor</dt><dd>{money(income.gross!)}</dd></div>
                {lines.map((line, index) => <div key={index}><dt>{line.name}</dt><dd>−{money(line.amount)}</dd></div>)}
              </dl>
            </details>
          ) : <div className="fx-income-item" key={income.id}><div>{head}</div></div>
        })}
      </section>
    </>
  )
}
