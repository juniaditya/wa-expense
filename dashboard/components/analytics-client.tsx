'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState, type ChangeEvent, type MouseEvent } from 'react'
import { useRouter } from 'next/navigation'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  MessageCircleMore,
  ReceiptText,
  Store,
  WalletCards,
  X,
} from 'lucide-react'
import { formatMoney } from '@/lib/format'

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

type MonthOption = { value: string; label: string }

type AreaChartClickState = {
  activePayload?: Array<{ payload?: { date?: string } }>
}

type Props = {
  rows: Tx[]
  previousRows: Tx[]
  currency: string
  currencies: string[]
  month: string
  monthLabel: string
  monthOptions: MonthOption[]
  daysInMonth: number
  elapsedDays: number
  compareLabel: string
  initialCategory: string | null
  initialDay: string | null
  today: string
}

function total(rows: Tx[]) {
  return rows.reduce((sum, row) => sum + Number(row.amount || 0), 0)
}

function pctChange(current: number, previous: number) {
  if (previous === 0) return current === 0 ? 0 : null
  return ((current - previous) / previous) * 100
}

function dateLabel(date: string, withYear = false) {
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(withYear ? { year: 'numeric' } : {}),
  }).format(new Date(`${date}T00:00:00`))
}

function shortDate(date: string) {
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' }).format(new Date(`${date}T00:00:00`))
}

function recordedTime(value: string) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' }).format(new Date(value)).replace(':', '.')
}

function recordedDateTime(value: string) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value)).replace(':', '.')
}

function cleanLabel(value: string | null | undefined, fallback: string) {
  const text = String(value || '').trim()
  return text || fallback
}

function buildQuery(month: string, currency: string) {
  const params = new URLSearchParams()
  params.set('month', month)
  params.set('currency', currency)
  return `/dashboard/analytics?${params.toString()}`
}

function compactNumber(value: number) {
  const abs = Math.abs(value)
  const fmt = (number: number) => number.toLocaleString('id-ID', { maximumFractionDigits: number >= 10 ? 0 : 1 })
  if (abs >= 1_000_000_000) return `${fmt(value / 1_000_000_000)}M`
  if (abs >= 1_000_000) return `${fmt(value / 1_000_000)}jt`
  if (abs >= 1_000) return `${fmt(value / 1_000)}rb`
  return fmt(value)
}

function compactMoney(value: number, currency: string) {
  if (!value) return '—'
  if (currency === 'IDR') return compactNumber(value)
  if (currency === 'JPY') return `¥${compactNumber(value)}`
  return `${currency} ${compactNumber(value)}`
}

export function AnalyticsClient({
  rows,
  previousRows,
  currency,
  currencies,
  month,
  monthLabel,
  monthOptions,
  daysInMonth,
  elapsedDays,
  compareLabel,
  initialCategory,
  initialDay,
  today,
}: Props) {
  const router = useRouter()
  const [selectedCategory, setSelectedCategory] = useState<string | null>(initialCategory)
  const [selectedDay, setSelectedDay] = useState<string | null>(initialDay)
  const [detail, setDetail] = useState<Tx | null>(null)
  const [expandedDays, setExpandedDays] = useState<Set<string>>(() => {
    const first = rows[0]?.occurred_on
    return new Set(first ? [first] : [])
  })

  useEffect(() => {
    function restoreFilters() {
      const params = new URLSearchParams(window.location.search)
      setSelectedCategory(params.get('category'))
      const day = params.get('day')
      setSelectedDay(day && day.startsWith(`${month}-`) ? day : null)
    }
    window.addEventListener('popstate', restoreFilters)
    return () => window.removeEventListener('popstate', restoreFilters)
  }, [month])

  useEffect(() => {
    if (!detail) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setDetail(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [detail])

  function syncDrilldown(category: string | null, day: string | null) {
    const url = new URL(window.location.href)
    if (category) url.searchParams.set('category', category)
    else url.searchParams.delete('category')
    if (day) url.searchParams.set('day', day)
    else url.searchParams.delete('day')
    window.history.pushState({}, '', `${url.pathname}?${url.searchParams.toString()}`)
  }

  const categories = useMemo(() => {
    const map = new Map<string, number>()
    rows.forEach((row) => {
      const name = cleanLabel(row.category_name, 'Perlu kategori')
      map.set(name, (map.get(name) || 0) + Number(row.amount || 0))
    })
    return [...map.entries()]
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
  }, [rows])

  const filteredRows = useMemo(
    () => selectedCategory ? rows.filter((row) => cleanLabel(row.category_name, 'Perlu kategori') === selectedCategory) : rows,
    [rows, selectedCategory],
  )
  const filteredPrevious = useMemo(
    () => selectedCategory ? previousRows.filter((row) => cleanLabel(row.category_name, 'Perlu kategori') === selectedCategory) : previousRows,
    [previousRows, selectedCategory],
  )

  const baseTotal = total(rows)
  const currentTotal = total(filteredRows)
  const previousTotal = total(filteredPrevious)
  const change = pctChange(currentTotal, previousTotal)
  const dailyAverage = currentTotal / Math.max(1, elapsedDays)

  const daily = useMemo(() => {
    const map = new Map<string, { total: number; count: number }>()
    filteredRows.forEach((row) => {
      const current = map.get(row.occurred_on) || { total: 0, count: 0 }
      current.total += Number(row.amount || 0)
      current.count += 1
      map.set(row.occurred_on, current)
    })
    return Array.from({ length: daysInMonth }, (_, index) => {
      const day = String(index + 1).padStart(2, '0')
      const date = `${month}-${day}`
      const current = map.get(date) || { total: 0, count: 0 }
      return { date, label: String(index + 1), total: current.total, count: current.count }
    })
  }, [filteredRows, daysInMonth, month])

  const highestDay = useMemo(
    () => daily.reduce((best, day) => day.total > best.total ? day : best, { date: '', label: '', total: 0, count: 0 }),
    [daily],
  )

  const merchants = useMemo(() => {
    const map = new Map<string, { total: number; count: number }>()
    filteredRows.forEach((row) => {
      const name = cleanLabel(row.merchant, cleanLabel(row.item_description, 'Tanpa merchant'))
      const current = map.get(name) || { total: 0, count: 0 }
      current.total += Number(row.amount || 0)
      current.count += 1
      map.set(name, current)
    })
    return [...map.entries()]
      .map(([name, value]) => ({ name, ...value }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 6)
  }, [filteredRows])

  const payments = useMemo(() => {
    const map = new Map<string, { total: number; count: number }>()
    filteredRows.forEach((row) => {
      const name = cleanLabel(row.payment_method, 'Tidak diketahui')
      const current = map.get(name) || { total: 0, count: 0 }
      current.total += Number(row.amount || 0)
      current.count += 1
      map.set(name, current)
    })
    return [...map.entries()]
      .map(([name, value]) => ({ name, ...value }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 6)
  }, [filteredRows])

  const history = useMemo(() => {
    const source = selectedDay ? filteredRows.filter((row) => row.occurred_on === selectedDay) : filteredRows
    const map = new Map<string, Tx[]>()
    source.forEach((row) => {
      const group = map.get(row.occurred_on) || []
      group.push(row)
      map.set(row.occurred_on, group)
    })
    return [...map.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date, entries]) => ({
        date,
        rows: entries.sort((a, b) => Number(b.amount) - Number(a.amount)),
        total: total(entries),
      }))
  }, [filteredRows, selectedDay])

  const maxCategory = Math.max(1, ...categories.map((item) => item.value))
  const maxMerchant = Math.max(1, ...merchants.map((item) => item.total))
  const maxDaily = Math.max(1, ...daily.map((item) => item.total))

  const calendarCells = useMemo(() => {
    const first = new Date(`${month}-01T00:00:00`).getDay()
    const mondayOffset = (first + 6) % 7
    return [
      ...Array.from({ length: mondayOffset }, (_, i) => ({ empty: true, key: `empty-${i}` } as const)),
      ...daily.map((day) => ({ empty: false, key: day.date, ...day } as const)),
    ]
  }, [daily, month])

  const topCategory = selectedCategory ? { name: selectedCategory, value: currentTotal } : (categories[0] || null)
  const topMerchant = merchants[0] || null
  const topPayment = payments[0] || null

  function go(nextMonth = month, nextCurrency = currency) {
    router.replace(buildQuery(nextMonth, nextCurrency), { scroll: false })
  }

  function pickCategory(name: string) {
    const next = selectedCategory === name ? null : name
    setSelectedCategory(next)
    setSelectedDay(null)
    syncDrilldown(next, null)
  }

  function pickDay(date: string) {
    const next = selectedDay === date ? null : date
    setSelectedDay(next)
    syncDrilldown(selectedCategory, next)
    if (next) setExpandedDays(new Set([next]))
    window.setTimeout(() => document.getElementById('analytics-history')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
  }

  function toggleDay(date: string) {
    setExpandedDays((old) => {
      const next = new Set(old)
      if (next.has(date)) next.delete(date)
      else next.add(date)
      return next
    })
  }

  return (
    <div className="analytics-page analytics-v16">
      <header className="analytics-app-header">
        <div>
          <p className="eyebrow">Keuangan pribadi</p>
          <h1>Analitik</h1>
          <p>Ringkas, visual, dan bisa ditelusuri sampai transaksi harian.</p>
        </div>
        <div className="analytics-controls ios-filter-row" aria-label="Filter analitik">
          <label>
            <span>Periode</span>
            <select value={month} onChange={(event: ChangeEvent<HTMLSelectElement>) => go(event.target.value, currency)}>
              {monthOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label>
            <span>Mata uang</span>
            <select value={currency} onChange={(event: ChangeEvent<HTMLSelectElement>) => go(month, event.target.value)}>
              {currencies.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
        </div>
      </header>

      {selectedCategory ? (
        <div className="analytics-active-filter" role="status">
          <span>Kategori aktif: <strong>{selectedCategory}</strong></span>
          <button type="button" onClick={() => { setSelectedCategory(null); syncDrilldown(null, selectedDay) }} aria-label="Hapus filter kategori"><X size={15}/></button>
        </div>
      ) : null}

      <section className="ios-card analytics-hero" aria-label="Ringkasan periode">
        <div className="analytics-hero-top">
          <div>
            <span className="ios-kicker">{selectedCategory ? selectedCategory : monthLabel}</span>
            <h2>Total Pengeluaran</h2>
          </div>
          <span className="currency-chip">{currency}</span>
        </div>
        <strong className="hero-amount">{formatMoney(currentTotal, currency)}</strong>
        <div className="hero-change-row">
          <span className={`hero-change ${change === null ? '' : change > 0 ? 'trend-up' : change < 0 ? 'trend-down' : ''}`}>
            {change === null ? 'Periode baru' : (
              <>
                {change > 0 ? <ArrowUpRight size={16}/> : change < 0 ? <ArrowDownRight size={16}/> : null}
                {Math.abs(change).toFixed(1)}%
              </>
            )}
          </span>
          <span>{compareLabel}</span>
        </div>
        <div className="hero-metrics">
          <div><span>Rata-rata / hari</span><strong>{formatMoney(dailyAverage, currency)}</strong></div>
          <div><span>Transaksi</span><strong>{filteredRows.length}</strong></div>
          <div><span>Periode pembanding</span><strong>{formatMoney(previousTotal, currency)}</strong></div>
        </div>
      </section>

      <section className="ios-card analytics-trend-card">
        <div className="ios-card-heading">
          <div><span className="ios-kicker">Trend</span><h2>Pengeluaran harian</h2><p>Tap titik untuk membuka histori hari tersebut.</p></div>
          <CalendarDays size={20} aria-hidden="true"/>
        </div>
        <div className="analytics-chart-large">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={daily} margin={{ top: 12, right: 10, left: -8, bottom: 0 }} onClick={(state) => {
              const chartState = state as AreaChartClickState | undefined
              const date = chartState?.activePayload?.[0]?.payload?.date
              if (date) pickDay(String(date))
            }}>
              <defs>
                <linearGradient id="analyticsAreaV16" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.24}/>
                  <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.015}/>
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--analytics-grid)" strokeDasharray="3 6"/>
              <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--muted)' }} interval="preserveStartEnd"/>
              <YAxis width={62} axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--muted)' }} tickFormatter={(value: number) => compactNumber(value)}/>
              <Tooltip cursor={{ stroke: 'var(--line-strong)', strokeDasharray: '4 4' }} content={({ active, payload }) => {
                const point = payload?.[0]?.payload as { date?: string; total?: number; count?: number } | undefined
                if (!active || !point?.date) return null
                return <div className="analytics-tooltip"><strong>{dateLabel(point.date)}</strong><span>{formatMoney(point.total || 0, currency)}</span><small>{point.count || 0} transaksi</small></div>
              }}/>
              <Area type="monotone" dataKey="total" stroke="var(--accent)" strokeWidth={2.6} fill="url(#analyticsAreaV16)" activeDot={{ r: 5, strokeWidth: 2 }} dot={false}/>
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="quick-insights" aria-label="Sorotan periode">
        <article className="insight-card insight-mint">
          <span className="insight-icon"><CalendarDays size={18}/></span>
          <span>Hari terboros</span>
          <strong>{highestDay.total ? shortDate(highestDay.date) : '—'}</strong>
          <small>{highestDay.total ? formatMoney(highestDay.total, currency) : 'Belum ada data'}</small>
        </article>
        <article className="insight-card insight-blue">
          <span className="insight-icon"><CircleDollarSign size={18}/></span>
          <span>Kategori terbesar</span>
          <strong>{topCategory?.name || '—'}</strong>
          <small>{topCategory ? formatMoney(topCategory.value, currency) : 'Belum ada data'}</small>
        </article>
        <article className="insight-card insight-sky">
          <span className="insight-icon"><Store size={18}/></span>
          <span>Top merchant</span>
          <strong>{topMerchant?.name || '—'}</strong>
          <small>{topMerchant ? `${topMerchant.count} transaksi · ${formatMoney(topMerchant.total, currency)}` : 'Belum ada data'}</small>
        </article>
        <article className="insight-card insight-amber">
          <span className="insight-icon"><WalletCards size={18}/></span>
          <span>Pembayaran utama</span>
          <strong>{topPayment?.name || '—'}</strong>
          <small>{topPayment ? `${topPayment.count} transaksi · ${formatMoney(topPayment.total, currency)}` : 'Belum ada data'}</small>
        </article>
      </section>

      <div className="analytics-module-grid">
        <section className="ios-card analytics-module-card">
          <div className="ios-card-heading">
            <div><span className="ios-kicker">Breakdown</span><h2>Kategori</h2><p>Tap kategori untuk memfilter seluruh halaman.</p></div>
            <CircleDollarSign size={20} aria-hidden="true"/>
          </div>
          {categories.length ? (
            <div className="rank-list">
              {categories.slice(0, 7).map((item) => {
                const share = baseTotal ? (item.value / baseTotal) * 100 : 0
                const active = selectedCategory === item.name
                return (
                  <button type="button" className={`rank-row ${active ? 'active' : ''}`} key={item.name} onClick={() => pickCategory(item.name)}>
                    <span className="rank-copy"><strong>{item.name}</strong><small>{share.toFixed(0)}% dari periode</small></span>
                    <span className="rank-visual"><i style={{ width: `${Math.max(3, (item.value / maxCategory) * 100)}%` }}/></span>
                    <span className="rank-value">{formatMoney(item.value, currency)}</span>
                  </button>
                )
              })}
            </div>
          ) : <div className="analytics-empty">Belum ada kategori pada periode ini.</div>}
        </section>

        <section className="ios-card analytics-module-card">
          <div className="ios-card-heading">
            <div><span className="ios-kicker">Tempat</span><h2>Top merchant</h2><p>Merchant dengan akumulasi pengeluaran terbesar.</p></div>
            <Store size={20} aria-hidden="true"/>
          </div>
          {merchants.length ? (
            <div className="rank-list compact">
              {merchants.map((item) => (
                <div className="rank-row static" key={item.name}>
                  <span className="rank-copy"><strong>{item.name}</strong><small>{item.count} transaksi</small></span>
                  <span className="rank-visual"><i style={{ width: `${Math.max(3, (item.total / maxMerchant) * 100)}%` }}/></span>
                  <span className="rank-value">{formatMoney(item.total, currency)}</span>
                </div>
              ))}
            </div>
          ) : <div className="analytics-empty">Belum ada merchant pada periode ini.</div>}
        </section>
      </div>

      <div className="analytics-pattern-grid-v16">
        <section className="ios-card analytics-calendar-card">
          <div className="ios-card-heading">
            <div><span className="ios-kicker">Pola harian</span><h2>{monthLabel}</h2><p>Nominal terlihat langsung; warna menunjukkan intensitas relatif.</p></div>
            <CalendarDays size={20} aria-hidden="true"/>
          </div>
          <div className="calendar-weekdays" aria-hidden="true">{['Sen','Sel','Rab','Kam','Jum','Sab','Min'].map((day) => <span key={day}>{day}</span>)}</div>
          <div className="spending-calendar">
            {calendarCells.map((cell) => {
              if (cell.empty) return <span className="calendar-cell empty" key={cell.key}/>
              const level = cell.total === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((cell.total / maxDaily) * 4)))
              const isToday = cell.date === today
              const isPeak = highestDay.total > 0 && cell.date === highestDay.date
              return (
                <button
                  type="button"
                  key={cell.key}
                  className={`calendar-cell heat-${level} ${selectedDay === cell.date ? 'selected' : ''} ${isToday ? 'today' : ''} ${isPeak ? 'peak' : ''}`}
                  onClick={() => pickDay(cell.date)}
                  title={`${dateLabel(cell.date)} · ${formatMoney(cell.total, currency)} · ${cell.count} transaksi`}
                  aria-label={`${dateLabel(cell.date)}, ${formatMoney(cell.total, currency)}, ${cell.count} transaksi`}
                >
                  <span className="calendar-date">{Number(cell.label)}{isToday ? <i className="calendar-today-dot"/> : null}</span>
                  <strong className="calendar-amount">{compactMoney(cell.total, currency)}</strong>
                  <small className="calendar-count">{cell.count ? `${cell.count} trx` : '—'}</small>
                </button>
              )
            })}
          </div>
          <div className="heat-legend"><span>Lebih rendah</span><i className="heat-1"/><i className="heat-2"/><i className="heat-3"/><i className="heat-4"/><span>Lebih tinggi</span></div>
        </section>

        <section className="ios-card analytics-module-card payment-section">
          <div className="ios-card-heading">
            <div><span className="ios-kicker">Pembayaran</span><h2>Metode pembayaran</h2><p>Distribusi cara kamu membayar.</p></div>
            <WalletCards size={20} aria-hidden="true"/>
          </div>
          {payments.length ? <div className="payment-list">{payments.map((item) => {
            const share = currentTotal ? (item.total / currentTotal) * 100 : 0
            return <div className="payment-row" key={item.name}><div><strong>{item.name}</strong><span>{item.count} transaksi</span></div><div className="payment-amount"><strong>{formatMoney(item.total, currency)}</strong><span>{share.toFixed(0)}%</span></div></div>
          })}</div> : <div className="analytics-empty">Belum ada data metode pembayaran.</div>}
        </section>
      </div>

      <section className="ios-card analytics-history-card" id="analytics-history">
        <div className="ios-card-heading history-heading">
          <div>
            <span className="ios-kicker">Detail harian</span>
            <h2>Riwayat pengeluaran</h2>
            <p>{selectedDay ? `Menampilkan ${dateLabel(selectedDay, true)}.` : 'Dikelompokkan per hari agar mudah ditelusuri.'}</p>
          </div>
          <div className="history-actions">
            {selectedDay ? <button type="button" className="history-clear" onClick={() => { setSelectedDay(null); syncDrilldown(selectedCategory, null) }}><X size={14}/> Semua hari</button> : null}
            <ReceiptText size={20} aria-hidden="true"/>
          </div>
        </div>

        {history.length ? <div className="history-days">{history.map((group, index) => {
          const open = selectedDay === group.date || expandedDays.has(group.date) || index === 0
          return (
            <article className="history-day" key={group.date}>
              <button type="button" className="history-day-toggle" onClick={() => toggleDay(group.date)} aria-expanded={open}>
                <span className="history-chevron">{open ? <ChevronDown size={17}/> : <ChevronRight size={17}/>}</span>
                <span className="history-day-copy"><strong>{dateLabel(group.date)}</strong><small>{group.rows.length} transaksi</small></span>
                <span className="history-day-total">{formatMoney(group.total, currency)}</span>
              </button>
              {open ? <div className="history-transactions">{group.rows.map((row) => (
                <button type="button" className="history-transaction" key={row.id} onClick={() => setDetail(row)}>
                  <span className="transaction-icon"><ReceiptText size={16}/></span>
                  <span className="transaction-copy">
                    <strong>{cleanLabel(row.item_description, cleanLabel(row.merchant, 'Pengeluaran'))}</strong>
                    <small>{cleanLabel(row.category_name, 'Perlu kategori')}{row.subcategory_name ? ` · ${row.subcategory_name}` : ''}{row.payment_method ? ` · ${row.payment_method}` : ''} · Dicatat {recordedTime(row.created_at)}</small>
                  </span>
                  <span className="transaction-amount">{formatMoney(row.amount, currency)}</span>
                  <ChevronRight className="transaction-open" size={16}/>
                </button>
              ))}</div> : null}
            </article>
          )
        })}</div> : <div className="analytics-empty large">Tidak ada transaksi pada filter ini.</div>}
      </section>

      {detail ? (
        <div className="analytics-drawer-backdrop" onMouseDown={(event: MouseEvent<HTMLDivElement>) => { if (event.target === event.currentTarget) setDetail(null) }}>
          <aside className="analytics-drawer" role="dialog" aria-modal="true" aria-label="Detail transaksi">
            <div className="drawer-head"><div><span>Detail transaksi</span><strong>{formatMoney(detail.amount, currency)}</strong></div><button type="button" onClick={() => setDetail(null)} aria-label="Tutup detail"><X size={18}/></button></div>
            <div className="drawer-body">
              <div className="drawer-title"><span className="transaction-icon large"><ReceiptText size={20}/></span><div><h3>{cleanLabel(detail.item_description, cleanLabel(detail.merchant, 'Pengeluaran'))}</h3><p>{dateLabel(detail.occurred_on, true)}</p></div></div>
              <dl className="transaction-details">
                <div><dt>Kategori</dt><dd>{cleanLabel(detail.category_name, 'Perlu kategori')}{detail.subcategory_name ? ` / ${detail.subcategory_name}` : ''}</dd></div>
                <div><dt>Merchant</dt><dd>{cleanLabel(detail.merchant, '—')}</dd></div>
                <div><dt>Pembayaran</dt><dd>{cleanLabel(detail.payment_method, '—')}</dd></div>
                <div><dt>Dicatat</dt><dd>{recordedDateTime(detail.created_at)}</dd></div>
                <div><dt>ID</dt><dd className="mono">{detail.id}</dd></div>
              </dl>
            </div>
            <div className="drawer-footer"><Link className="drawer-chat-link" href={`/dashboard/chat?edit=${encodeURIComponent(detail.id)}`}><MessageCircleMore size={17}/> Koreksi lewat Chat</Link></div>
          </aside>
        </div>
      ) : null}
    </div>
  )
}
