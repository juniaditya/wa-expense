'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Sheet } from '@/components/finance/sheet'
import { addMonths, monthEnd, monthsBetween, monthStart, MAX_MONTHS, MONTHS, parsePeriod, periodLabel, type Period } from '@/lib/period'

export function PeriodSheet({ period, today, onApply, onClose }: {
  period: Period
  today: string
  onApply: (period: Period) => void
  onClose: () => void
}) {
  const thisMonth = today.slice(0, 7)
  const [start, setStart] = useState(period.from.slice(0, 7))
  const [end, setEnd] = useState<string | null>(period.to.slice(0, 7))
  const [year, setYear] = useState(Number(period.to.slice(0, 4)))
  const [exact, setExact] = useState(period.mode === 'day')
  const [from, setFrom] = useState(period.from)
  const [to, setTo] = useState(period.to > today ? today : period.to)

  const last = end ?? start
  const presets = [
    ['Bulan ini', thisMonth],
    ['3 bulan', addMonths(thisMonth, -2)],
    ['6 bulan', addMonths(thisMonth, -5)],
    ['Tahun ini', `${thisMonth.slice(0, 4)}-01`],
  ]

  function pickMonth(month: string) {
    if (end !== null) { setStart(month); setEnd(null) }
    else if (month < start) { setEnd(start); setStart(month) }
    else setEnd(month)
  }

  const picked: Period = exact
    ? { from, to, mode: 'day' }
    : { from: monthStart(start), to: monthEnd(last), mode: 'month' }
  const valid = Boolean(from && to) && from <= to && to <= today
  const tooLong = monthsBetween(picked.from, picked.to) > MAX_MONTHS
  const error = exact && !valid ? 'Tanggal awal harus sebelum tanggal akhir.' : tooLong ? `Maksimal ${MAX_MONTHS} bulan.` : ''

  return (
    <Sheet
      title="Periode"
      onClose={onClose}
      footer={(
        <button type="button" className="fx-primary" disabled={Boolean(error)} onClick={() => onApply(exact ? parsePeriod({ from, to }, today) : picked)}>
          {error || (!exact && end === null ? `Ketuk bulan akhir, atau pakai ${periodLabel(picked)}` : `Tampilkan ${periodLabel(picked)}`)}
        </button>
      )}
    >
      {exact ? (
        <div className="fx-dates">
          <label>Dari<input type="date" value={from} max={today} onChange={(event) => setFrom(event.target.value)} /></label>
          <label>Sampai<input type="date" value={to} min={from} max={today} onChange={(event) => setTo(event.target.value)} /></label>
        </div>
      ) : (
        <>
          <div className="fx-presets">
            {presets.map(([label, month]) => {
              const active = start === month && last === thisMonth && end !== null
              return <button type="button" key={label} className="fx-option" aria-pressed={active} onClick={() => { setStart(month); setEnd(thisMonth); setYear(Number(thisMonth.slice(0, 4))) }}>{label}</button>
            })}
          </div>
          <div className="fx-year">
            <button type="button" className="fx-icon-button" aria-label="Tahun sebelumnya" disabled={year <= 2000} onClick={() => setYear(year - 1)}><ChevronLeft size={20} /></button>
            <strong aria-live="polite">{year}</strong>
            <button type="button" className="fx-icon-button" aria-label="Tahun berikutnya" disabled={year >= Number(thisMonth.slice(0, 4))} onClick={() => setYear(year + 1)}><ChevronRight size={20} /></button>
          </div>
          <div className="fx-months">
            {MONTHS.map((label, index) => {
              const month = `${year}-${String(index + 1).padStart(2, '0')}`
              const inside = month >= start && month <= last
              return (
                <button
                  type="button"
                  key={month}
                  className={[inside ? 'in' : '', month === start ? 'start' : '', month === last ? 'end' : ''].join(' ')}
                  aria-pressed={inside}
                  aria-label={`${label} ${year}`}
                  disabled={month > thisMonth}
                  onClick={() => pickMonth(month)}
                >{label}</button>
              )
            })}
          </div>
        </>
      )}
      <button type="button" className="fx-text-button" onClick={() => setExact(!exact)}>{exact ? 'Pilih per bulan' : 'Pilih tanggal persis'}</button>
    </Sheet>
  )
}
