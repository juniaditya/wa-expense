import type { Metadata, Viewport } from 'next'
import { AppRuntime } from '@/components/app-runtime'
import './globals.css'

export const metadata: Metadata = {
  title: 'WA Expense',
  applicationName: 'WA Expense',
  icons: { icon: '/ikon/ikon-192.png', apple: '/ikon/ikon-apple-180.png' },
  appleWebApp: { capable: true, title: 'WA Expense', statusBarStyle: 'default' },
  description: 'Dashboard pengeluaran WhatsApp',
  robots: { index: false, follow: false, nocache: true },
}

export const viewport: Viewport = { themeColor: '#f7f9fa' }

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id">
      <body>{children}<AppRuntime/></body>
    </html>
  )
}
