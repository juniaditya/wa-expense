import { APP } from './config.ts'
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

const guide = (label: string) => APP.guideUrl() ? `\n\n📖 ${label}:\n${APP.guideUrl()}` : ''

export function formatAccountCreated(username: string): string {
  return (
    `✅ *Akun siap, ${username}!*\n\n` +
    `Coba sekarang, tulis:\n` +
    `*kopi 18k*\n\n` +
    `📌 Ketik *MENU* untuk melihat semua pilihannya: catat, tanya pengeluaran, budget, tagihan rutin, dan lainnya.` +
    guide('Panduan bergambar') +
    `\n\n📈 Mau lihat grafiknya? Balas *DASHBOARD*`
  )
}

export function formatUsernameTaken(username: string): string {
  return `🙏 *Nama ${username} sudah dipakai*\n\nCoba tambah angka atau nama lain:\n*DAFTAR ${username}2*`
}

/** Sapaan untuk nomor yang belum punya akun. */
export function formatUnregistered(): string {
  return (
    `👋 *Halo! Saya bantu catat pengeluaranmu lewat chat.*\n\n` +
    `Tulis "kopi 18k", saya yang rapikan dan hitung.\n\n` +
    `Mulai dengan balas:\n` +
    `*DAFTAR namamu*\n` +
    `Contoh: DAFTAR Rina` +
    guide('Lihat dulu cara pakainya') +
    `\n\nSudah punya akun di nomor lain? Ketik *KODE TAUTKAN* di nomor lama, lalu kirim *TAUTKAN* dan kodenya di sini.`
  )
}

export function formatGuide(): string {
  const url = APP.guideUrl()
  return `📖 *Panduan WA Expense*\n\n${url ? `Cara pakai dengan contoh gambar:\n${url}\n\n` : ''}Ketik *MENU* untuk daftar singkatnya di sini.`
}

/** Hanya setelah catatan pertama tersimpan. */
export function formatFirstRecord(web: boolean): string {
  return (
    `🎉 *Catatan pertamamu tersimpan!*\n\nBerikutnya bisa coba:\n` +
    `• *pengeluaran hari ini*\n` +
    `• *budget makan 1jt tiap bulan*\n` +
    (web ? '' : `• *DASHBOARD* untuk lihat grafiknya\n`) +
    `• *MENU* untuk pilihan lainnya`
  )
}
