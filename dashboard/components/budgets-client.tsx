'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Check, ChevronLeft, ChevronRight, Gauge, Pencil, Plus, RefreshCw, TrendingUp, TriangleAlert, Wallet, type LucideIcon } from 'lucide-react'
import { BudgetSheet, type BudgetTarget } from '@/components/finance/budget-sheet'
import { CategoryIcon, MAIN_CATEGORIES, shortCategory } from '@/components/finance/category'
import { Sheet } from '@/components/finance/sheet'
import { budgetScope, budgetStatus, forecast, inScope, perDay, spentFor, suggestions, type BudgetStatus, type MonthBudget, type Spend } from '@/lib/budget'
import { formatMoney } from '@/lib/format'
import { compactMoney } from '@/lib/money'
import { addMonths, monthDays, monthLabel, MONTHS } from '@/lib/period'

const STATUS: Record<BudgetStatus, { label: string; icon: LucideIcon }> = {
  over: { label: 'Lewat', icon: TriangleAlert },
  fast: { label: 'Terlalu cepat', icon: TrendingUp },
  near: { label: 'Hampir habis', icon: Gauge },
  ok: { label: 'Aman', icon: Check },
}
const RING = 2 * Math.PI * 38
const ARC = Math.PI * 100

function Ring({ share, elapsed, status, name }: { share: number; elapsed: number | null; status?: BudgetStatus; name: string }) {
  const angle = (elapsed ?? 0) * 2 * Math.PI - Math.PI / 2
  const point = (radius: number) => [44 + radius * Math.cos(angle), 44 + radius * Math.sin(angle)].map((value) => value.toFixed(2))
  const [x1, y1] = point(32)
  const [x2, y2] = point(44)
  return (
    <span className="fx-ring">
      <svg viewBox="0 0 88 88" aria-hidden="true">
        <circle cx="44" cy="44" r="38" className="track" />
        {share > 0 ? <circle cx="44" cy="44" r="38" className={`fill ${status}`} strokeDasharray={`${(Math.min(1, share) * RING).toFixed(2)} ${RING.toFixed(2)}`} transform="rotate(-90 44 44)" /> : null}
        {elapsed === null ? null : <line x1={x1} y1={y1} x2={x2} y2={y2} />}
      </svg>
      <CategoryIcon name={name} size={24} />
    </span>
  )
}

function Pace({ daily, limit, end, length, currency }: { daily: number[]; limit: number; end: number | null; length: number; currency: string }) {
  const last = daily.length
  const spent = daily[last - 1] || 0
  const top = Math.max(limit, end || 0, spent, 1) * 1.15
  const x = (day: number) => 8 + ((day - 1) / (length - 1)) * 304
  const y = (value: number) => 132 - (value / top) * 122
  const path = daily.map((value, index) => `${x(index + 1).toFixed(1)} ${y(value).toFixed(1)}`).join('L')
  return (
    <svg className="fx-pace" viewBox="0 0 320 152" role="img" aria-label={`Terpakai ${formatMoney(spent, currency)} dari budget ${formatMoney(limit, currency)}${end ? `, perkiraan akhir bulan ${formatMoney(end, currency)}` : ''}`}>
      <line className="base" x1="8" x2="312" y1="132" y2="132" />
      <path className="area" d={`M${path}L${x(last)} 132L8 132Z`} />
      <line className="limit" x1="8" x2="312" y1={y(limit)} y2={y(limit)} />
      <text x="8" y={y(limit) - 5}>Budget {compactMoney(limit, currency)}</text>
      <path className="line" d={`M${path}`} />
      {end ? <path className="line guess" d={`M${x(last)} ${y(spent)}L${x(length)} ${y(end)}`} /> : null}
      <circle cx={x(last)} cy={y(spent)} r="5" />
      <text x="8" y="149">1</text>
      {last > 3 && last < length - 2 ? <text x={x(last)} y="149" textAnchor="middle">{last}</text> : null}
      <text x="312" y="149" textAnchor="end">{length}</text>
    </svg>
  )
}

export function BudgetsClient({ month, latest, today, currency, currencies, budgets, rows }: {
  month: string
  latest: string
  today: string
  currency: string
  currencies: string[]
  budgets: MonthBudget[]
  rows: Spend[]
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [editing, setEditing] = useState<BudgetTarget | null>(null)
  const [choosing, setChoosing] = useState(false)

  const current = month === today.slice(0, 7)
  const length = monthDays(month)
  const elapsed = current ? Number(today.slice(8)) / length : null

  const view = useMemo(() => {
    const mine = budgets.filter((item) => item.month === month)
    const thisMonth = rows.filter((row) => row.date.startsWith(month))
    const scope = budgetScope(mine)
    const counted = thisMonth.filter((row) => inScope(row, scope))
    const spent = counted.reduce((sum, row) => sum + row.amount, 0)
    const shown = current ? Number(today.slice(8)) : length
    const daily: number[] = []
    for (let day = 1; day <= shown; day++) {
      const date = `${month}-${String(day).padStart(2, '0')}`
      daily.push((daily[day - 2] || 0) + counted.reduce((sum, row) => row.date === date ? sum + row.amount : sum, 0))
    }
    const items = mine
      .filter((item) => item.category)
      .map((item) => {
        const used = spentFor(item, thisMonth)
        return { ...item, used, share: used / item.amount, status: budgetStatus(used, item.amount, month, today) }
      })
      .sort((a, b) => b.share - a.share)
    const history = Array.from({ length: 6 }, (_, index) => {
      const key = addMonths(month, index - 5)
      const past = budgetScope(budgets.filter((item) => item.month === key))
      const used = rows.reduce((sum, row) => row.date.startsWith(key) && inScope(row, past) ? sum + row.amount : sum, 0)
      return { key, limit: past.limit, used }
    })
    return { mine, scope, spent, daily, items, history, ideas: month >= today.slice(0, 7) ? suggestions(rows, mine, month).slice(0, 4) : [] }
  }, [budgets, rows, month, today, current, length])

  const { scope, spent, items, history, ideas } = view
  const limit = scope.limit
  const left = limit === null ? 0 : limit - spent
  const daily = perDay(left, month, today)
  const guess = forecast(view.daily.at(-1) || 0, month, today)
  const totalBudget = view.mine.find((item) => !item.category)
  const peak = Math.max(1, ...history.map((item) => Math.max(item.limit || 0, item.limit === null ? 0 : item.used)))
  const free = MAIN_CATEGORIES.filter((name) => !items.some((item) => item.category === name && !item.subcategory))
  const editable = month >= today.slice(0, 7)

  function open(next: { month?: string; currency?: string }) {
    const search = new URLSearchParams({ month: next.month || month, currency: next.currency || currency })
    startTransition(() => router.push(`/dashboard/budgets?${search}`, { scroll: false }))
  }

  const editTotal = () => setEditing(totalBudget ?? { category: null, subcategory: null, amount: null })

  return (
    <div className="fx">
      <h1 className="fx-sr">Budget</h1>
      <div className="fx-bar">
        <div className="fx-bar-row">
          <button type="button" className="fx-pill" aria-label="Bulan sebelumnya" onClick={() => open({ month: addMonths(month, -1) })}><ChevronLeft size={20} /></button>
          <strong className="fx-pill fx-pill-wide fx-pill-center" aria-live="polite">{monthLabel(month)}</strong>
          <button type="button" className="fx-pill" aria-label="Bulan berikutnya" disabled={month >= latest} onClick={() => open({ month: addMonths(month, 1) })}><ChevronRight size={20} /></button>
          {currencies.length > 1 ? (
            <select className="fx-pill" aria-label="Mata uang" value={currency} onChange={(event) => open({ currency: event.target.value })}>
              {currencies.map((code) => <option key={code}>{code}</option>)}
            </select>
          ) : null}
        </div>
      </div>

      <div className="fx-grid" aria-busy={pending}>
        {limit === null ? (
          <section className="fx-card fx-wide fx-empty">
            <Wallet size={32} aria-hidden="true" />
            <p>Belum ada budget untuk {monthLabel(month)}.</p>
            {editable ? <button type="button" className="fx-primary" onClick={editTotal}>Atur budget total</button> : null}
          </section>
        ) : (
          <>
            <section className="fx-card">
              <div className="fx-gauge">
                <svg viewBox="0 0 230 124" aria-hidden="true">
                  <path d="M15 115A100 100 0 0 1 215 115" className="track" />
                  {spent > 0 ? <path d="M15 115A100 100 0 0 1 215 115" className={`fill ${left < 0 ? 'over' : 'ok'}`} strokeDasharray={`${(Math.min(1, spent / limit) * ARC).toFixed(2)} ${ARC.toFixed(2)}`} /> : null}
                </svg>
                <div><small>{left < 0 ? 'Lewat' : 'Sisa'}</small><strong>{formatMoney(Math.abs(left), currency)}</strong><small>dari {compactMoney(limit, currency)}{totalBudget?.repeat ? <RefreshCw size={13} role="img" aria-label=", diulang tiap bulan" /> : null}</small></div>
              </div>
              {daily !== null ? (
                <p className={`fx-daily ${left < 0 ? 'over' : ''}`}>
                  {left < 0 ? <><TriangleAlert size={18} aria-hidden="true" /> Budget sudah lewat</> : <><Wallet size={18} aria-hidden="true" /> {formatMoney(Math.floor(daily), currency)} / hari · {length - Number(today.slice(8)) + 1} hari</>}
                </p>
              ) : null}
              {editable ? <button type="button" className="fx-text-button" onClick={editTotal}>{totalBudget ? <><Pencil size={16} aria-hidden="true" /> Ubah total</> : <><Plus size={16} aria-hidden="true" /> Budget total</>}</button> : null}
            </section>
            {month <= today.slice(0, 7) ? (
              <section className="fx-card">
                <div className="fx-card-head"><h2>Laju</h2>{guess ? <span className={guess > limit ? 'fx-warn' : ''}>Perkiraan akhir {compactMoney(guess, currency)}</span> : null}</div>
                <Pace daily={view.daily} limit={limit} end={guess} length={length} currency={currency} />
              </section>
            ) : null}
          </>
        )}

        <div className="fx-tiles fx-wide">
          {items.map((item) => {
            const { label, icon: Icon } = STATUS[item.status]
            const name = item.subcategory || shortCategory(item.category!)
            const rest = item.amount - item.used
            return (
              <button
                type="button"
                className="fx-tile"
                key={`${item.category}:${item.subcategory}`}
                disabled={!editable}
                title={`${item.category}${item.subcategory ? ` › ${item.subcategory}` : ''}: ${formatMoney(item.used, currency)} dari ${formatMoney(item.amount, currency)}`}
                aria-label={`${name}, ${rest < 0 ? 'lewat' : 'sisa'} ${formatMoney(Math.abs(rest), currency)} dari ${formatMoney(item.amount, currency)}, ${label}${item.repeat ? ', diulang tiap bulan' : ''}`}
                onClick={() => setEditing(item)}
              >
                <Ring share={item.share} elapsed={elapsed} status={item.status} name={item.category!} />
                <span>{name}{item.repeat ? <RefreshCw size={13} aria-hidden="true" /> : null}</span>
                <strong>{compactMoney(rest, currency)}</strong>
                <small>dari {compactMoney(item.amount, currency)}</small>
                <em className={item.status}><Icon size={14} aria-hidden="true" />{label}</em>
              </button>
            )
          })}
          {ideas.map((idea) => (
            <button type="button" className="fx-tile idea" key={idea.category} onClick={() => setEditing({ category: idea.category, subcategory: null, amount: null })}>
              <Ring share={0} elapsed={null} name={idea.category} />
              <span>{shortCategory(idea.category)}</span>
              <strong>+ Budget</strong>
              <small>biasanya {compactMoney(idea.average, currency)}</small>
            </button>
          ))}
          {editable && free.length ? (
            <button type="button" className="fx-tile idea" onClick={() => setChoosing(true)} aria-haspopup="dialog"><Plus size={28} aria-hidden="true" /><strong>Kategori lain</strong></button>
          ) : null}
        </div>

        {history.some((item) => item.limit !== null) ? (
          <section className="fx-card fx-wide">
            <div className="fx-card-head"><h2>6 bulan</h2><span className="fx-legend"><i className="ok" />Terpakai<i className="over" />Lewat<i />Budget</span></div>
            <div className="fx-history">
              {history.map((item) => item.limit === null ? (
                <div key={item.key}><b aria-label="Tanpa budget">–</b><span className="none" />{MONTHS[Number(item.key.slice(5)) - 1]}</div>
              ) : (
                <div key={item.key} title={`${formatMoney(item.used, currency)} dari ${formatMoney(item.limit, currency)}`}>
                  <b>{Math.round((item.used / item.limit) * 100)}%</b>
                  <span style={{ height: `${(Math.max(item.limit, item.used) / peak) * 84}px` }}><i className={item.used > item.limit ? 'over' : ''} style={{ height: `${(item.used / Math.max(item.limit, item.used)) * 100}%` }} /></span>
                  {MONTHS[Number(item.key.slice(5)) - 1]}
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>

      {choosing ? (
        <Sheet title="Pilih kategori" onClose={() => setChoosing(false)}>
          <div className="fx-cat-grid">
            {free.map((name) => <button type="button" className="fx-cat" key={name} title={name} onClick={() => { setChoosing(false); setEditing({ category: name, subcategory: null, amount: null }) }}><span><CategoryIcon name={name} /></span>{shortCategory(name)}</button>)}
          </div>
        </Sheet>
      ) : null}
      {editing ? <BudgetSheet target={editing} month={month} currency={currency} rows={rows} onClose={() => setEditing(null)} /> : null}
    </div>
  )
}
