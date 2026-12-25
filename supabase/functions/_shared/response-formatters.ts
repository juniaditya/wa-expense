import type { CurrencyCode } from './types.ts'

export function formatMoney(amount: number, currency: CurrencyCode): string {
  const value = Math.round(Number(amount) || 0).toLocaleString('id-ID')
  return currency === 'JPY' ? `¥${value}` : `Rp${value}`
}

export function dateLabel(ymd: string): string {
  const [year, month, day] = ymd.split('-').map(Number)
  if (!year || !month || !day) return ymd
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)))
}

export function formatStructuredInputRejected(): string {
  return (
    `📄 *Pesan tidak dicatat*\n\n` +
    `Pesan terlihat seperti tabel, log, atau potongan kode.\n\n` +
    `Kirim transaksi dalam format singkat, misalnya:\n` +
    `*sate 15k*`
  )
}

export function formatProcessingFailure(): string {
  return (
    `⚠️ *Belum berhasil disimpan*\n\n` +
    `Pesanmu belum tersimpan.\n` +
    `Coba kirim ulang sebentar lagi.`
  )
}

export function formatPhoneLinked(username: string): string {
  return (
    `🔗 *Nomor berhasil ditautkan*\n\n` +
    `Terhubung ke akun *${username}*.\n` +
    `Transaksi dari nomor ini sekarang masuk ke akun yang sama.`
  )
}

export function formatAccountCreated(username: string, timeZone: string): string {
  return (
    `✅ *Akun siap*\n\n` +
    `*${username}*\n` +
    `IDR · ${timeZone}\n\n` +
    `Mulai dengan contoh:\n` +
    `*makan siang 25k qris*\n\n` +
    `Ketik *MENU* kapan saja untuk melihat semua perintah dan contoh.\n` +
    `Ketik *DASHBOARD* untuk mendapatkan link website WA Expense, tempat kamu bisa melihat riwayat dan analitik.`
  )
}

export function formatUnregistered(): string {
  return (
    `👋 *Nomor belum terdaftar*\n\n` +
    `Buat akun:\n` +
    `*DAFTAR username*\n\n` +
    `Contoh:\n` +
    `*DAFTAR Juni*\n\n` +
    `Setelah terdaftar, ketik *MENU* untuk melihat semua perintah.\n` +
    `Ketik *DASHBOARD* untuk akses dashboard web setelah akun dibuat.\n\n` +
    `Punya akun dari nomor lain? Buat kode tautkan dari nomor lama, lalu kirim:\n` +
    `*TAUTKAN KODE*`
  )
}

