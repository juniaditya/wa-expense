import { getCurrentAccount } from '@/lib/account'
import { BudgetsClient } from '@/components/budgets-client'

export default async function BudgetsPage() {
  await getCurrentAccount()
  return (
    <>
      <header className="page-header">
        <div><h1>Budget</h1><p>Pantau batas pengeluaran; buat dan ubah budget lewat Chat.</p></div>
      </header>
      <BudgetsClient />
    </>
  )
}
