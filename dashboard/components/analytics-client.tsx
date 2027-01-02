'use client'

import Link from 'next/link'
import { useMemo, useRef, useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowDownRight, ArrowUpRight, CalendarDays, ChevronDown, ChevronLeft, Ellipsis, LayoutGrid, MessageCircleMore, SlidersHorizontal, X } from 'lucide-react'
import { CategoryIcon, NO_CATEGORY, shortCategory } from '@/components/finance/category'
import { IncomeCards } from '@/components/finance/income-cards'
import { PeriodSheet } from '@/components/finance/period-sheet'
import { Sheet } from '@/components/finance/sheet'
import { formatMoney } from '@/lib/format'
import type { Income } from '@/lib/income'
import { compactMoney } from '@/lib/money'
import { buckets, monthDays, monthLabel, monthList, monthStart, monthEnd, MONTHS, periodLabel, periodQuery, shortDate, type Bucket, type DateRange, type Period } from '@/lib/period'
import { treemap } from '@/lib/treemap'

export type Tx = {
  id: string
  amount: number
  category: string
  subcategory: string | null
  merchant: string | null
  item: string | null
  payment: string
  date: string
  createdAt: string
}
export type PreviousTx = Pick<Tx, 'amount' | 'category' | 'payment'>

const REST = 'Kategori lain'
const LIST_STEP = 10
const MINIMUMS: Record<string, number[]> = {
  IDR: [50_000, 100_000, 250_000, 500_000, 1_000_000],
  JPY: [1_000, 3_000, 5_000, 10_000, 30_000],
}

const sum = (rows: { amount: number }[]) => rows.reduce((total, row) => total + row.amount, 0)
const toggle = (list: string[], value: string) => list.includes(value) ? list.filter((item) => item !== value) : [...list, value]
const title = (row: Tx) => row.item || row.merchant || 'Pengeluaran'

function groupSum<T extends { amount: number }>(rows: T[], key: (row: T) => string) {
  const map = new Map<string, number>()
  rows.forEach((row) => map.set(key(row), (map.get(key(row)) || 0) + row.amount))
  return [...map].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
}

function fullDate(date: string) {
  return new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))
}

export function AnalyticsClient({ rows, previousRows, incomes, inviteIncome, period, previous, parent, currency, currencies, activeCurrency, today, timeZone }: {
  rows: Tx[]
  previousRows: PreviousTx[]
  incomes: Income[]
  inviteIncome: boolean
  period: Period
  previous: DateRange
  parent: Period | null
  currency: string
  currencies: string[]
  activeCurrency: string
  today: string
  timeZone: string
}) {
  const router = useRouter()
  const params = useSearchParams()
  const [pending, startTransition] = useTransition()
  const [sheet, setSheet] = useState<'period' | 'filter' | null>(null)
  const [detail, setDetail] = useState<Tx | null>(null)
  const [month, setMonth] = useState(() => (period.to > today ? today : period.to).slice(0, 7))
  const [day, setDay] = useState<string | null>(null)
  const [hint, setHint] = useState<Bucket | null>(null)
  const [limit, setLimit] = useState(LIST_STEP)
  const listRef = useRef<HTMLElement>(null)

  const query = params.toString()
  const filter = useMemo(() => {
    const search = new URLSearchParams(query)
    return { cats: search.getAll('cat'), pays: search.getAll('pay'), min: Math.max(0, Number(search.get('min')) || 0) }
  }, [query])

  function setFilter(next: Partial<typeof filter>) {
    const merged = { ...filter, ...next }
    const search = new URLSearchParams(query)
    for (const key of ['cat', 'pay', 'min']) search.delete(key)
    merged.cats.forEach((value) => search.append('cat', value))
    merged.pays.forEach((value) => search.append('pay', value))
    if (merged.min) search.set('min', String(merged.min))
    window.history.pushState(null, '', `?${search}`)
    setDay(null)
    setLimit(LIST_STEP)
  }

  function go(next: Period, options: { parent?: Period; currency?: string } = {}) {
    const search = new URLSearchParams(query)
    const [from, to] = periodQuery(next)
    search.set('from', from)
    search.set('to', to)
    if (options.parent) search.set('up', periodQuery(options.parent).join('~'))
    else search.delete('up')
    if (options.currency) {
      search.set('currency', options.currency)
      search.delete('min')
    }
    setSheet(null)
    startTransition(() => router.push(`/dashboard/analytics?${search}`, { scroll: false }))
  }

  const passes = useMemo(() => ({ category, payment, amount }: PreviousTx, skip?: 'category' | 'payment') =>
    (skip === 'category' || !filter.cats.length || filter.cats.includes(category))
    && (skip === 'payment' || !filter.pays.length || filter.pays.includes(payment))
    && amount >= filter.min, [filter])

  const filtered = useMemo(() => rows.filter((row) => passes(row)), [rows, passes])
  const total = sum(filtered)
  const previousTotal = useMemo(() => sum(previousRows.filter((row) => passes(row))), [previousRows, passes])
  const change = previousTotal ? ((total - previousTotal) / previousTotal) * 100 : null

  const bars = useMemo(() => buckets(period).map((bucket) => ({
    ...bucket,
    value: sum(filtered.filter((row) => row.date >= bucket.from && row.date <= bucket.to)),
  })), [period, filtered])
  const maxBar = Math.max(1, ...bars.map((bar) => bar.value))
  const showValues = bars.length <= 8
  const labelStep = Math.ceil(bars.length / 8)

  const categories = useMemo(() => groupSum(rows.filter((row) => passes(row, 'category')), (row) => row.category), [rows, passes])
  const categoryTotal = categories.reduce((all, item) => all + item.value, 0)
  const tiles = useMemo(() => {
    const big = categories.filter((item, index) => index < 7 && item.value / categoryTotal >= 0.04)
    const rest = categories.slice(big.length).reduce((all, item) => all + item.value, 0)
    return treemap(rest ? [...big, { name: REST, value: rest }] : big)
  }, [categories, categoryTotal])

  const strip = useMemo(() => {
    const counts = new Map<string, number>()
    rows.forEach((row) => counts.set(row.category, (counts.get(row.category) || 0) + 1))
    filter.cats.forEach((name) => { if (!counts.has(name)) counts.set(name, 0) })
    return [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => name)
  }, [rows, filter.cats])

  const payments = useMemo(() => {
    const counts = new Map<string, number>(rows.map((row) => [row.payment, 0]))
    filter.pays.forEach((name) => counts.set(name, 0))
    rows.forEach((row) => { if (passes(row, 'payment')) counts.set(row.payment, (counts.get(row.payment) || 0) + 1) })
    return [...counts].sort((a, b) => b[1] - a[1])
  }, [rows, passes, filter.pays])

  const places = useMemo(() => groupSum(filtered, (row) => row.merchant || row.item || 'Tanpa nama').slice(0, 5), [filtered])

  const months = monthList(period.from, period.to)
  const days = useMemo(() => {
    const totals = new Map(groupSum(filtered.filter((row) => row.date.startsWith(month)), (row) => row.date).map((item) => [item.name, item.value]))
    return Array.from({ length: monthDays(month) }, (_, index) => {
      const date = `${month}-${String(index + 1).padStart(2, '0')}`
      return { date, value: totals.get(date) || 0 }
    })
  }, [filtered, month])
  const maxDay = Math.max(1, ...days.map((item) => item.value))
  const offset = (new Date(`${month}-01T00:00:00Z`).getUTCDay() + 6) % 7

  const listed = day ? filtered.filter((row) => row.date === day) : filtered
  const groups = new Map<string, Tx[]>()
  listed.slice(0, limit).forEach((row) => groups.set(row.date, [...(groups.get(row.date) || []), row]))

  const activeFilters = filter.cats.length + filter.pays.length + (filter.min ? 1 : 0)
  const extraFilters = filter.pays.length + (filter.min ? 1 : 0) + (currency !== activeCurrency ? 1 : 0)
  const anyFilter = activeFilters > 0

  function openBar(bar: Bucket) {
    if (bar.kind === 'day') {
      setMonth(bar.from.slice(0, 7))
      setDay(day === bar.from ? null : bar.from)
      return
    }
    const key = bar.from.slice(0, 7)
    const whole = bar.from === monthStart(key) && bar.to === monthEnd(key)
    const next: Period = whole
      ? { from: bar.from, to: bar.to, mode: 'month' }
      : { from: bar.from, to: bar.to > today ? today : bar.to, mode: 'day' }
    go(next, { parent: parent || period })
  }

  return (
    <div className="fx">
      <h1 className="fx-sr">Analitik</h1>
      <div className="fx-bar">
        <div className="fx-bar-row">
          {parent ? <button type="button" className="fx-pill" onClick={() => go(parent)} aria-label={`Kembali ke ${periodLabel(parent)}`}><ChevronLeft size={20} /></button> : null}
          <button type="button" className="fx-pill fx-pill-wide" onClick={() => setSheet('period')} aria-haspopup="dialog">
            <CalendarDays size={20} aria-hidden="true" /><span>{periodLabel(period)}</span><ChevronDown size={18} aria-hidden="true" />
          </button>
          <button type="button" className="fx-pill" onClick={() => setSheet('filter')} aria-haspopup="dialog" aria-label={`Filter${activeFilters ? `, ${activeFilters} aktif` : ''}`}>
            <SlidersHorizontal size={20} aria-hidden="true" />{activeFilters ? <span className="fx-badge">{activeFilters}</span> : null}
          </button>
        </div>
      </div>
      <div className="fx-quick">
        <div className="fx-strip" role="group" aria-label="Filter kategori">
          <button type="button" className="fx-cat" aria-pressed={!filter.cats.length} onClick={() => setFilter({ cats: [] })}><span><LayoutGrid size={20} aria-hidden="true" /></span>Semua</button>
          {strip.map((name) => (
            <button type="button" className="fx-cat" key={name} title={name} aria-pressed={filter.cats.includes(name)} onClick={() => setFilter({ cats: toggle(filter.cats, name) })}>
              <span><CategoryIcon name={name} /></span>{shortCategory(name)}
            </button>
          ))}
        </div>
        {extraFilters ? (
          <div className="fx-chips">
            {currency !== activeCurrency ? <button type="button" onClick={() => go(period, { currency: activeCurrency })} aria-label={`Hapus filter ${currency}`}>{currency}<X size={14} /></button> : null}
            {filter.pays.map((name) => <button type="button" key={name} onClick={() => setFilter({ pays: toggle(filter.pays, name) })} aria-label={`Hapus filter ${name}`}>{name}<X size={14} /></button>)}
            {filter.min ? <button type="button" onClick={() => setFilter({ min: 0 })} aria-label="Hapus filter nominal">≥ {compactMoney(filter.min, currency)}<X size={14} /></button> : null}
          </div>
        ) : null}
      </div>

      <div className="fx-grid" aria-busy={pending}>
        {period.mode === 'month' ? <IncomeCards incomes={incomes} spent={sum(rows)} currency={currency} period={period} today={today} invite={inviteIncome} /> : null}
        <section className="fx-card" aria-label="Total pengeluaran">
          <strong className="fx-total">{formatMoney(total, currency)}</strong>
          <p className="fx-change">
            {change === null ? 'Belum ada pembanding' : (
              <>
                <b className={change > 0 ? 'up' : 'down'}>{change > 0 ? <ArrowUpRight size={16} aria-hidden="true" /> : <ArrowDownRight size={16} aria-hidden="true" />}<span className="fx-sr">{change > 0 ? 'Naik' : 'Turun'} </span>{Math.abs(change).toFixed(0)}%</b>
                vs {periodLabel(previous)}
              </>
            )}
          </p>
          <div className="fx-columns" onMouseLeave={() => setHint(null)}>
            <output className="fx-hint">{hint ? `${hint.kind === 'month' ? hint.label : periodLabel({ from: hint.from, to: hint.to })} · ${formatMoney(bars.find((bar) => bar.from === hint.from)?.value || 0, currency)}` : ''}</output>
            {bars.map((bar, index) => (
              <button
                type="button"
                key={bar.from}
                aria-label={`${bar.kind === 'month' ? monthLabel(bar.from) : periodLabel({ from: bar.from, to: bar.to })}, ${formatMoney(bar.value, currency)}`}
                aria-pressed={bar.kind === 'day' ? day === bar.from : undefined}
                disabled={!bar.value}
                onMouseEnter={() => setHint(showValues ? null : bar)}
                onFocus={() => setHint(showValues ? null : bar)}
                onBlur={() => setHint(null)}
                onClick={() => openBar(bar)}
              >
                {showValues && bar.value ? <em>{compactMoney(bar.value, currency)}</em> : null}
                <i style={{ height: `${(bar.value / maxBar) * 72}%` }} />
                <span>{index % labelStep === 0 ? bar.label : ''}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="fx-card">
          <h2>Kategori</h2>
          {tiles.length ? (
            <div className="fx-tree">
              {tiles.map((tile) => {
                const share = Math.round((tile.value / categoryTotal) * 100)
                const active = filter.cats.includes(tile.name)
                const rest = tile.name === REST
                const flat = tile.h < 38 && tile.w > 32
                return (
                  <button
                    type="button"
                    key={tile.name}
                    className={`${flat ? 'flat' : ''} ${filter.cats.length && !active ? 'dim' : ''}`}
                    style={{ left: `${tile.x}%`, top: `${tile.y}%`, width: `calc(${tile.w}% - 3px)`, height: `calc(${tile.h}% - 3px)`, '--level': `${20 + (tile.value / tiles[0].value) * 80}%` } as React.CSSProperties}
                    title={`${tile.name} · ${formatMoney(tile.value, currency)}`}
                    aria-label={`${tile.name}, ${formatMoney(tile.value, currency)}, ${share}%`}
                    aria-pressed={rest ? undefined : active}
                    onClick={() => rest ? setSheet('filter') : setFilter({ cats: toggle(filter.cats, tile.name) })}
                  >
                    {rest ? <Ellipsis size={18} aria-hidden="true" /> : <CategoryIcon name={tile.name} size={18} />}
                    <span><b>{share}%</b>{tile.w * 3.1 > shortCategory(tile.name).length * 7 + 18 && tile.h > 22 ? <small>{shortCategory(tile.name)}</small> : null}</span>
                  </button>
                )
              })}
            </div>
          ) : <p className="fx-empty">Belum ada pengeluaran di periode ini.</p>}
        </section>

        <section className="fx-card">
          <h2>Harian</h2>
          {months.length > 1 ? (
            <div className="fx-tabs" role="group" aria-label="Bulan di kalender" ref={(node) => { if (node && !node.dataset.ready) { node.dataset.ready = '1'; node.scrollLeft = node.scrollWidth } }}>
              {months.map((item) => <button type="button" key={item} aria-pressed={item === month} aria-label={monthLabel(item)} onClick={() => { setMonth(item); setDay(null) }}>{MONTHS[Number(item.slice(5)) - 1]}</button>)}
            </div>
          ) : null}
          <div className="fx-calendar">
            {['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map((name) => <small key={name} aria-hidden="true">{name}</small>)}
            {days.map((item, index) => (
              <button
                type="button"
                key={item.date}
                className={`${item.value ? 'has' : ''} ${item.date === today ? 'today' : ''}`}
                style={{ ...(index === 0 ? { gridColumnStart: offset + 1 } : {}), '--level': `${15 + (item.value / maxDay) * 85}%` } as React.CSSProperties}
                disabled={!item.value}
                aria-pressed={day === item.date}
                aria-label={`${shortDate(item.date)}, ${formatMoney(item.value, currency)}`}
                onClick={() => setDay(day === item.date ? null : item.date)}
              >{index + 1}{item.value ? <b>{compactMoney(item.value, currency)}</b> : null}</button>
            ))}
          </div>
        </section>

        <section className="fx-card fx-list" ref={listRef} aria-live="polite">
          <div className="fx-card-head">
            <h2>{day ? periodLabel({ from: day, to: day }) : `${listed.length} transaksi`}</h2>
            {day ? <button type="button" className="fx-text-button" onClick={() => setDay(null)}>Semua hari</button> : null}
          </div>
          {[...groups].map(([date, items]) => (
            <div key={date}>
              {day ? null : <h3>{shortDate(date)} {date.slice(0, 4)}</h3>}
              {items.map((row) => (
                <button type="button" className="fx-tx" key={row.id} onClick={() => setDetail(row)} aria-haspopup="dialog">
                  <span className="fx-tx-icon"><CategoryIcon name={row.category} size={18} /></span>
                  <span className="fx-tx-copy"><strong>{title(row)}</strong><small>{[row.merchant !== title(row) ? row.merchant : null, row.payment].filter(Boolean).join(' · ')}</small></span>
                  <b>{formatMoney(row.amount, currency)}</b>
                </button>
              ))}
            </div>
          ))}
          {listed.length > limit ? <button type="button" className="fx-secondary" onClick={() => setLimit(limit + LIST_STEP)}>Tampilkan {Math.min(LIST_STEP, listed.length - limit)} lagi</button> : null}
          {!listed.length ? (
            <div className="fx-empty">
              <p>{anyFilter ? 'Tidak ada transaksi yang cocok.' : 'Belum ada transaksi di periode ini.'}</p>
              {anyFilter ? <button type="button" className="fx-secondary" onClick={() => setFilter({ cats: [], pays: [], min: 0 })}>Hapus filter</button> : <Link className="fx-secondary" href="/dashboard/chat">Catat lewat Chat</Link>}
            </div>
          ) : null}
        </section>

        {places.length ? (
          <section className="fx-card fx-wide">
            <h2>Tempat teratas</h2>
            <ul className="fx-places">
              {places.map((place) => <li key={place.name}><span title={place.name}>{place.name}</span><i style={{ width: `${(place.value / places[0].value) * 100}%` }} /><b title={formatMoney(place.value, currency)}>{compactMoney(place.value, currency)}</b></li>)}
            </ul>
          </section>
        ) : null}
      </div>

      {sheet === 'period' ? <PeriodSheet period={period} today={today} onApply={(next) => go(next)} onClose={() => setSheet(null)} /> : null}

      {sheet === 'filter' ? (
        <Sheet
          title="Filter"
          onClose={() => setSheet(null)}
          action={anyFilter ? <button type="button" className="fx-text-button" onClick={() => setFilter({ cats: [], pays: [], min: 0 })}>Reset</button> : null}
          footer={<button type="button" className="fx-primary" onClick={() => { setSheet(null); window.setTimeout(() => listRef.current?.scrollIntoView({ block: 'start' }), 0) }}>Lihat {filtered.length} transaksi</button>}
        >
          <h3>Kategori</h3>
          <div className="fx-cat-grid">
            {strip.map((name) => (
              <button type="button" className="fx-cat" key={name} title={name} aria-pressed={filter.cats.includes(name)} onClick={() => setFilter({ cats: toggle(filter.cats, name) })}>
                <span><CategoryIcon name={name} /></span>{shortCategory(name)}<small>{compactMoney(categories.find((item) => item.name === name)?.value || 0, currency)}</small>
              </button>
            ))}
          </div>
          <h3>Pembayaran</h3>
          <div className="fx-options">
            {payments.map(([name, count]) => <button type="button" className="fx-option" key={name} aria-pressed={filter.pays.includes(name)} onClick={() => setFilter({ pays: toggle(filter.pays, name) })}>{name} · {count}</button>)}
          </div>
          <h3>Nominal minimal</h3>
          <div className="fx-options">
            {[0, ...(MINIMUMS[currency] || MINIMUMS.IDR)].map((value) => <button type="button" className="fx-option" key={value} aria-pressed={filter.min === value} onClick={() => setFilter({ min: value })}>{value ? compactMoney(value, currency) : 'Semua'}</button>)}
          </div>
          {currencies.length > 1 ? (
            <>
              <h3>Mata uang</h3>
              <div className="fx-options">
                {currencies.map((code) => <button type="button" className="fx-option" key={code} aria-pressed={code === currency} onClick={() => { if (code !== currency) go(period, { currency: code }) }}>{code}</button>)}
              </div>
            </>
          ) : null}
        </Sheet>
      ) : null}

      {detail ? (
        <Sheet
          title={formatMoney(detail.amount, currency)}
          onClose={() => setDetail(null)}
          footer={<Link className="fx-primary" href={`/dashboard/chat?edit=${encodeURIComponent(detail.id)}`}><MessageCircleMore size={18} aria-hidden="true" /> Koreksi lewat Chat</Link>}
        >
          <div className="fx-detail-title"><span className="fx-tx-icon"><CategoryIcon name={detail.category} /></span><strong>{title(detail)}</strong></div>
          <dl className="fx-detail">
            <div><dt>Tanggal</dt><dd>{fullDate(detail.date)}</dd></div>
            <div><dt>Kategori</dt><dd>{detail.category === NO_CATEGORY ? 'Belum ada' : detail.category}{detail.subcategory ? ` › ${detail.subcategory}` : ''}</dd></div>
            <div><dt>Tempat</dt><dd>{detail.merchant || '—'}</dd></div>
            <div><dt>Pembayaran</dt><dd>{detail.payment}</dd></div>
            <div><dt>Dicatat</dt><dd>{new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(detail.createdAt))}</dd></div>
          </dl>
        </Sheet>
      ) : null}
    </div>
  )
}
