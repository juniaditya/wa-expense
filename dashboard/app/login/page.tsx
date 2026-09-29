import { Suspense } from 'react'
import { LoginForm } from '@/components/login-form'

export default function LoginPage() {
  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="brand-mark">Rp</div>
        <h1>Masuk ke dashboard</h1>
        <p className="muted">Gunakan nomor WhatsApp utama dan password akunmu.</p>
        <Suspense fallback={<p className="muted">Memuat…</p>}>
          <LoginForm />
        </Suspense>
        <p className="muted" style={{ fontSize: 12, marginTop: 18, marginBottom: 0 }}>
          Belum punya password? Kirim <strong>DASHBOARD</strong> ke bot WhatsApp.
        </p>
      </section>
    </main>
  )
}
