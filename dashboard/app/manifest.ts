import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'WA Expense',
    short_name: 'WA Expense',
    description: 'Catat pengeluaran semudah kirim chat.',
    lang: 'id',
    start_url: '/dashboard/chat',
    scope: '/',
    display: 'standalone',
    background_color: '#f5f7f9',
    theme_color: '#f7f9fa',
    icons: [
      { src: '/ikon/ikon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/ikon/ikon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/ikon/ikon-penuh-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
