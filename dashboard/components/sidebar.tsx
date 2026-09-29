'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { BarChart3, MessageCircleMore, Settings, WalletCards } from 'lucide-react'

const items = [
  { href: '/dashboard/chat', label: 'Chat', icon: MessageCircleMore },
  { href: '/dashboard/analytics', label: 'Analitik', icon: BarChart3 },
  { href: '/dashboard/budgets', label: 'Budget', icon: WalletCards },
  { href: '/dashboard/settings', label: 'Pengaturan', icon: Settings },
]

function routeTitle(pathname: string) {
  if (pathname.startsWith('/dashboard/analytics')) return 'Analitik'
  if (pathname.startsWith('/dashboard/budgets')) return 'Budget'
  if (pathname.startsWith('/dashboard/settings')) return 'Pengaturan'
  return 'Expense Chat'
}

export function Sidebar({ username }: { username: string }) {
  const pathname = usePathname()

  return (
    <div className="dashboard-navigation">
      <aside className="sidebar desktop-sidebar">
        <div className="sidebar-brand">
          <div className="brand-mark">Rp</div>
          <div><strong>Expense Chat</strong><span>Catat seperti WhatsApp</span></div>
        </div>
        <nav className="nav" aria-label="Navigasi utama">
          {items.map(({ href, label, icon: Icon }) => {
            const active = pathname.startsWith(href)
            return (
              <Link className={`nav-link ${active ? 'active' : ''}`} href={href} key={href} aria-current={active ? 'page' : undefined}>
                <Icon size={17}/>{label}
              </Link>
            )
          })}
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

      <header className="mobile-appbar">
        <Link href="/dashboard/chat" className="mobile-appbar-brand" aria-label="Buka Expense Chat">
          <span className="mobile-brand-mark">Rp</span>
          <span>
            <strong>{routeTitle(pathname)}</strong>
            <small>{username}</small>
          </span>
        </Link>
        <Link className="mobile-settings-button" href="/dashboard/settings" aria-label="Buka pengaturan">
          <Settings size={19}/>
        </Link>
      </header>

      <nav className="mobile-bottom-nav" aria-label="Navigasi utama mobile">
        {items.map(({ href, label, icon: Icon }) => {
          const active = pathname.startsWith(href)
          return (
            <Link className={`mobile-tab ${active ? 'active' : ''}`} href={href} key={href} aria-current={active ? 'page' : undefined}>
              <Icon size={19}/>
              <span>{label}</span>
            </Link>
          )
        })}
      </nav>
    </div>
  )
}
