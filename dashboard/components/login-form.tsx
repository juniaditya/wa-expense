'use client'

import { useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Ring } from '@/components/loading'
import { normalizeLoginPhone } from '@/lib/phone'

export function LoginForm() {
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [opening, startOpening] = useTransition()
  const router = useRouter()
  const searchParams = useSearchParams()

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)

    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: normalizeLoginPhone(phone),
          password,
        }),
      })

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        setError(data.error || 'Nomor atau password tidak benar.')
        return
      }

      const next = searchParams.get('next') || '/dashboard'
      // Tombol tetap berputar sampai halaman berikutnya tampil.
      startOpening(() => {
        router.replace(next)
        router.refresh()
      })
    } catch {
      setError('Tidak dapat menghubungi server dashboard.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <div className="field">
        <label>Nomor WhatsApp utama</label>
        <input
          className="input"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="+62812..."
          autoComplete="tel"
          required
        />
      </div>
      <div className="field">
        <label>Password</label>
        <input
          className="input"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          type="password"
          autoComplete="current-password"
          required
        />
      </div>
      {error && <div className="error-box">{error}</div>}
      <button className="btn btn-primary btn-block" disabled={loading || opening}>
        {loading || opening ? <><Ring/>Masuk…</> : 'Masuk'}
      </button>
    </form>
  )
}
