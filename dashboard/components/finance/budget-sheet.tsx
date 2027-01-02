'use client'

import { Ring } from '@/components/loading'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Minus, Plus, RefreshCw } from 'lucide-react'
import { CategoryIcon } from '@/components/finance/category'
import { Sheet } from '@/components/finance/sheet'
import { matches, type Spend } from '@/lib/budget'
import { budgetPresets, budgetStep, stepBudget } from '@/lib/budget-presets'
import { formatMoney } from '@/lib/format'
import { compactMoney } from '@/lib/money'
import { addMonths, monthLabel, MONTHS } from '@/lib/period'
import { createClient } from '@/lib/supabase/client'

export type BudgetTarget = { category: string | null; subcategory: string | null; amount: number | null; repeat?: boolean; planned?: boolean }

async function readError(error: unknown) {
  const response = (error as { context?: unknown })?.context
  const body = response instanceof Response ? await response.json().catch(() => null) as { error?: string } | null : null
  if (body?.error === 'Tipe pesan tidak didukung.') return 'Fungsi server belum diperbarui. Deploy ulang web-chat, lalu simpan lagi.'
  return body?.error || 'Budget belum tersimpan. Periksa koneksi, lalu coba lagi.'
}

export function BudgetSheet({ target, month, currency, rows, onClose }: {
  target: BudgetTarget
  month: string
  currency: string
  rows: Spend[]
  onClose: () => void
}) {
  const router = useRouter()
  const budget = { ...target, amount: 0 }
  const history = [-3, -2, -1].map((delta) => {
    const key = addMonths(month, delta)
    return { key, value: rows.reduce((sum, row) => row.date.startsWith(key) && matches(row, budget) ? sum + row.amount : sum, 0) }
  })
  const step = budgetStep(currency)
  const peak = Math.max(...history.map((item) => item.value))
  const presets = budgetPresets(history.map((item) => item.value), currency, !target.category)
  const [amount, setAmount] = useState(target.amount ?? presets.find((item) => item.label)?.amount ?? step)
  const [repeat, setRepeat] = useState(target.repeat ?? false)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  const name = target.subcategory || target.category || 'Semua pengeluaran'

  async function send(type: 'set_budget' | 'delete_budget') {
    setBusy(true)
    setError('')
    const { data, error: failure } = await createClient().functions.invoke('web-chat', {
      body: { type, category: target.category, subcategory: target.subcategory, month, currency, ...(type === 'set_budget' ? { amount, repeat } : {}) },
    })
    if (failure || data?.error) {
      setError(failure ? await readError(failure) : data.error)
      setBusy(false)
      return
    }
    onClose()
    router.refresh()
  }

  return (
    <Sheet
      title={<>{target.category ? <CategoryIcon name={target.category} /> : null}{name}</>}
      onClose={onClose}
      footer={(
        <>
          {error ? <p className="error-box" role="alert">{error}</p> : null}
          <button type="button" className="fx-primary" disabled={busy || amount <= 0} onClick={() => void send('set_budget')}>{busy ? <><Ring />Menyimpan…</> : `Simpan untuk ${monthLabel(month)}`}</button>
          {target.amount !== null && !target.planned ? (
            <button type="button" className="fx-text-button danger" disabled={busy} onClick={() => confirming ? void send('delete_budget') : setConfirming(true)}>{confirming ? `Ya, hapus budget ${name}` : 'Hapus budget'}</button>
          ) : null}
        </>
      )}
    >
      <label className="fx-amount">
        <span className="fx-sr">Nominal budget</span>
        <span aria-hidden="true">{currency === 'JPY' ? '¥' : 'Rp'}</span>
        <input inputMode="numeric" value={amount ? amount.toLocaleString('id-ID') : ''} placeholder="0" onChange={(event) => setAmount(Number(event.target.value.replace(/\D/g, '').slice(0, 12)))} />
      </label>
      <div className="fx-steps">
        <button type="button" className="fx-option" disabled={amount <= 0} onClick={() => setAmount(stepBudget(amount, step, -1))} aria-label={`Kurangi ${formatMoney(step, currency)}`}><Minus size={16} aria-hidden="true" /> {compactMoney(step, currency)}</button>
        <button type="button" className="fx-option" onClick={() => setAmount(stepBudget(amount, step, 1))} aria-label={`Tambah ${formatMoney(step, currency)}`}><Plus size={16} aria-hidden="true" /> {compactMoney(step, currency)}</button>
      </div>
      <div className="fx-preset" role="group" aria-label="Pilihan nominal cepat">
        {[presets.filter((item) => item.label), presets.filter((item) => !item.label)].map((group, index) => group.length ? (
          <div key={index}>
            {group.map((item) => (
              <button type="button" className="fx-option" key={item.amount} aria-pressed={amount === item.amount} onClick={() => setAmount(item.amount)}>{item.label ? <small>{item.label} </small> : null}{compactMoney(item.amount, currency)}</button>
            ))}
          </div>
        ) : null)}
      </div>
      <button type="button" className="fx-switch" role="switch" aria-checked={repeat} onClick={() => setRepeat(!repeat)}>
        <RefreshCw size={18} aria-hidden="true" /><span>Ulangi tiap bulan</span><i />
      </button>
      <h3>Terpakai 3 bulan terakhir</h3>
      <div className="fx-history small">
        {history.map((item) => <div key={item.key}><b>{compactMoney(item.value, currency)}</b><span style={{ height: `${peak ? (item.value / peak) * 48 : 0}px` }}><i style={{ height: '100%' }} /></span>{MONTHS[Number(item.key.slice(5)) - 1]}</div>)}
      </div>
    </Sheet>
  )
}
