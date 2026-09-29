'use client'

import { useEffect } from 'react'

export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('Dashboard error', { message: error.message, digest: error.digest })
  }, [error])

  return (
    <section className="card panel" style={{maxWidth:640,margin:'40px auto'}}>
      <h1 className="section-title">Dashboard belum berhasil dimuat</h1>
      <p className="muted">Coba muat ulang bagian ini. Jika berulang, cek runtime log dan endpoint /api/health.</p>
      <button className="btn btn-primary" type="button" onClick={reset}>Coba lagi</button>
    </section>
  )
}
