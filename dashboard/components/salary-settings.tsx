'use client'

import { useMemo, useState } from 'react'
import { Wallet } from 'lucide-react'
import type { Salary } from '@/lib/income'
import { createClient } from '@/lib/supabase/client'

const SYMBOL: Record<string, string> = { IDR: 'Rp', JPY: '¥' }

/** Hanya untuk mengingatkan. Gajinya tetap dicatat lewat chat, setelah benar-benar masuk. */
export function SalarySettings({ accountId, initial }: { accountId: string; initial: Salary }) {
  const supabase = useMemo(() => createClient(), [])
  const [salary, setSalary] = useState(initial)
  const [stored, setStored] = useState(initial)
  const [message, setMessage] = useState<{ text: string; ok?: boolean } | null>(null)

  async function save(patch: Partial<Salary>) {
    const next = { ...salary, ...patch }
    setSalary(next)
    setMessage(null)
    if (!next.amount) {
      // Tanpa jumlah tidak ada yang bisa diingatkan, tapi yang sudah menyala tetap harus bisa dimatikan.
      if (next.enabled) return setMessage({ text: 'Isi gaji bersihnya dulu.' })
      if (!stored.amount) return
      next.amount = stored.amount
      setSalary(next)
    }
    if (JSON.stringify(next) === JSON.stringify(stored)) return
    let failed = false
    try {
      const { error } = await supabase.from('salary_settings').upsert({
        account_id: accountId, enabled: next.enabled, amount: next.amount, currency_code: next.currency, pay_day: next.day, updated_at: new Date().toISOString(),
      }, { onConflict: 'account_id' })
      failed = Boolean(error)
    } catch { failed = true }
    if (failed) { setSalary(stored); return setMessage({ text: 'Belum tersimpan. Periksa internet, lalu coba lagi.' }) }
    setStored(next)
    setMessage({ text: next.enabled ? `Tersimpan. Kamu diingatkan tiap tanggal ${next.day}${next.day > 28 ? ' atau akhir bulan' : ''}.` : 'Pengingat gaji mati.', ok: true })
  }

  return <section className="card panel settings-notification-panel" aria-labelledby="gaji-tetap">
    <div className="salary-head">
      <span className="settings-notification-icon"><Wallet size={18}/></span>
      <div><h2 className="section-title" id="gaji-tetap">Gaji tetap</h2><p className="muted">Diingatkan saat gajian. Tidak dicatat otomatis.</p></div>
      <label className="notif-switch">
        <input className="settings-toggle-input" type="checkbox" role="switch" checked={salary.enabled} onChange={() => void save({ enabled: !salary.enabled })} aria-labelledby="gaji-tetap"/>
        <span className="settings-toggle-ui" aria-hidden="true"><span/></span>
      </label>
    </div>
    {salary.enabled ? <>
      <div className="notif-row">
        <label htmlFor="gaji-bersih"><strong>Gaji bersih</strong><small>Yang masuk rekening</small></label>
        <span className="salary-amount"><span aria-hidden="true">{SYMBOL[salary.currency]}</span><input
          id="gaji-bersih" className="input" inputMode="numeric" autoComplete="off" placeholder="0"
          value={salary.amount ? salary.amount.toLocaleString('id-ID') : ''}
          onChange={(event) => setSalary({ ...salary, amount: Number(event.target.value.replace(/\D/g, '').slice(0, 12)) })}
          onBlur={() => void save({})} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}/></span>
      </div>
      <div className="notif-row">
        <label htmlFor="tanggal-gajian"><strong>Tanggal gajian</strong></label>
        <select id="tanggal-gajian" className="select" value={salary.day} onChange={(event) => void save({ day: Number(event.target.value) })}>
          {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
        </select>
      </div>
      <div className="notif-row">
        <label htmlFor="mata-uang-gaji"><strong>Mata uang</strong></label>
        <select id="mata-uang-gaji" className="select" value={salary.currency} onChange={(event) => void save({ currency: event.target.value })}><option>IDR</option><option>JPY</option></select>
      </div>
    </> : null}
    <div role="status">{message ? <p className={`notif-message${message.ok ? ' ok' : ''}`}>{message.text}</p> : null}</div>
  </section>
}
