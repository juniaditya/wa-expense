import { SetupForm } from '@/components/setup-form'

export default function SetupPage() {
  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="brand-mark">✓</div>
        <h1>Buat password dashboard</h1>
        <p className="muted">Link ini berlaku 15 menit dan hanya dapat digunakan sekali.</p>
        <SetupForm />
      </section>
    </main>
  )
}
