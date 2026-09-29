'use client'

import { useState } from 'react'

export function SetupForm() {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    const token = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token') || ''

    if (!token) {
      setError('Token setup tidak ditemukan. Minta link baru lewat WhatsApp.')
      return
    }
    if (password.length < 8) {
      setError('Password minimal 8 karakter.')
      return
    }
    if (password !== confirm) {
      setError('Konfirmasi password tidak sama.')
      return
    }

    setLoading(true)

    try {
      const response = await fetch('/api/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      })
      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        setError(data.error || 'Setup dashboard gagal.')
        return
      }

      window.location.replace(data.loginRequired ? '/login' : '/dashboard')
    } catch {
      setError('Tidak dapat menghubungi server dashboard.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <div className="field">
        <label>Password baru</label>
        <input
          className="input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          placeholder="Minimal 8 karakter"
          required
        />
      </div>
      <div className="field">
        <label>Ulangi password</label>
        <input
          className="input"
          type="password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
          required
        />
      </div>
      {error && <div className="error-box">{error}</div>}
      <button className="btn btn-primary btn-block" disabled={loading}>
        {loading ? 'Menyimpan…' : 'Simpan password dashboard'}
      </button>
    </form>
  )
}
