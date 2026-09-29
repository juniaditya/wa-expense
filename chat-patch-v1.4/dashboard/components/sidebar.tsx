import Link from 'next/link'
import { BarChart3, MessageCircleMore, Settings, WalletCards } from 'lucide-react'

export function Sidebar({ username }: { username: string }) {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <div className="brand-mark">Rp</div>
        <div><strong>Expense Chat</strong><span>Catat seperti WhatsApp</span></div>
      </div>
      <nav className="nav">
        <Link className="nav-link" href="/dashboard/chat"><MessageCircleMore size={17}/>Chat</Link>
        <Link className="nav-link" href="/dashboard/analytics"><BarChart3 size={17}/>Analytics</Link>
        <Link className="nav-link" href="/dashboard/budgets"><WalletCards size={17}/>Budget</Link>
        <Link className="nav-link" href="/dashboard/settings"><Settings size={17}/>Pengaturan</Link>
      </nav>
      <div className="sidebar-spacer" />
      <div className="sidebar-user">
        <strong>{username}</strong>
        <p>Akun pribadi</p>
        <form action="/auth/signout" method="post">
          <button className="btn btn-secondary btn-block" type="submit">Keluar</button>
        </form>
      </div>
    </aside>
  )
}
