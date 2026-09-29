'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { MessageCircle, WalletCards } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { formatMoney } from '@/lib/format'

type BudgetRow = {
  budget_id: string
  currency_code: string
  category_name: string | null
  subcategory_name: string | null
  period_start: string
  period_end: string
  budget_amount: number
  spent_amount: number
  remaining_amount: number
  percentage_used: number
}

export function BudgetsClient() {
  const supabase = useMemo(() => createClient(), [])
  const [rows, setRows] = useState<BudgetRow[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      const { data, error } = await supabase
        .from('v_budget_progress')
        .select('*')
        .order('period_start', { ascending: false })
      if (!active) return
      if (error) setError(error.message)
      else setRows((data || []) as BudgetRow[])
      setLoading(false)
    }
    void load()
    return () => { active = false }
  }, [supabase])

  return (
    <>
      <section className="budget-chat-hero">
        <div className="budget-chat-icon"><WalletCards size={22} /></div>
        <div className="budget-chat-copy">
          <strong>Budget sekarang diatur lewat Chat</strong>
          <span>Cukup tulis seperti “buat budget makan 1jt bulan ini” atau “sisa budget makan”.</span>
        </div>
        <Link className="btn btn-primary" href="/dashboard/chat?prefill=buat%20budget%20makan%201jt%20bulan%20ini">
          <MessageCircle size={16} /> Atur lewat Chat
        </Link>
      </section>

      {error ? <div className="error-box" style={{ marginBottom: 14 }}>{error}</div> : null}

      <section className="budget-readonly-section">
        <div className="budget-section-heading">
          <div><h2>Budget aktif</h2><p>Progress dihitung otomatis dari transaksi yang tersimpan.</p></div>
          <Link href="/dashboard/chat?prefill=lihat%20budget%20bulan%20ini">Tanya lewat Chat →</Link>
        </div>

        {loading ? <div className="empty">Memuat budget…</div> : null}
        {!loading && !rows.length ? (
          <div className="budget-empty-state">
            <WalletCards size={24} />
            <strong>Belum ada budget</strong>
            <span>Buat budget pertamamu lewat percakapan, tanpa form manual.</span>
            <Link className="btn btn-secondary" href="/dashboard/chat?prefill=buat%20budget%20makan%201jt%20bulan%20ini">Buka Chat</Link>
          </div>
        ) : null}

        <div className="budget-list-v18">
          {rows.map((r) => {
            const rawPct = Number(r.percentage_used || 0)
            const barPct = Math.max(0, Math.min(100, rawPct))
            const label = `${r.category_name || 'Semua Pengeluaran'}${r.subcategory_name ? ` › ${r.subcategory_name}` : ''}`
            const state = rawPct >= 100 ? 'over' : rawPct >= 80 ? 'warning' : 'ok'
            return (
              <article className={`budget-readonly-item ${state}`} key={r.budget_id}>
                <div className="budget-readonly-top">
                  <div>
                    <strong>{label}</strong>
                    <span>{r.period_start} — {r.period_end}</span>
                  </div>
                  <b>{rawPct.toFixed(0)}%</b>
                </div>
                <div className="budget-progress-track"><span style={{ width: `${barPct}%` }} /></div>
                <div className="budget-readonly-meta">
                  <span>{formatMoney(r.spent_amount, r.currency_code)} terpakai</span>
                  <span>{r.remaining_amount >= 0 ? `${formatMoney(r.remaining_amount, r.currency_code)} tersisa` : `${formatMoney(Math.abs(r.remaining_amount), r.currency_code)} melebihi`}</span>
                </div>
                <div className="budget-readonly-total">dari {formatMoney(r.budget_amount, r.currency_code)}</div>
              </article>
            )
          })}
        </div>
      </section>
    </>
  )
}
