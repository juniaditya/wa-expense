import './finance.css'
import { Sidebar } from '@/components/sidebar'
import { getCurrentAccount } from '@/lib/account'

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { account } = await getCurrentAccount()
  return (
    <div className="shell">
      <Sidebar username={account.username} />
      <main className="content">{children}</main>
    </div>
  )
}
