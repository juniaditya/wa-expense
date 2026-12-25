import type { CurrencyCode } from './types.ts'

export type ReplyTransaction = {
  amount: number
  currency_code: CurrencyCode
  category_name: string
  subcategory_name?: string | null
  merchant?: string | null
  item_description?: string | null
  payment_method?: string | null
  occurred_on?: string | null
}

export function formatMoney(amount: number, currency: CurrencyCode): string {
  const value = Math.round(Number(amount) || 0).toLocaleString('id-ID')
  return currency === 'JPY' ? `¥${value}` : `Rp${value}`
}

function dateParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)

  const get = (type: string) => parts.find((part) => part.type === type)?.value || ''
  return {
    ymd: `${get('year')}-${get('month')}-${get('day')}`,
    clock: `${get('hour')}.${get('minute')}`,
  }
}

function dateLabel(ymd: string): string {
  const [year, month, day] = ymd.split('-').map(Number)
  if (!year || !month || !day) return ymd
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)))
}

function previousYmd(ymd: string): string {
  const [year, month, day] = ymd.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

export function formatTransactionMeta(args: {
  occurredOn?: string | null
  paymentMethod?: string | null
  timeZone: string
  createdAt?: Date
}): string {
  const now = args.createdAt || new Date()
  const current = dateParts(now, args.timeZone)
  const occurred = args.occurredOn || current.ymd
  let when = dateLabel(occurred)

  if (occurred === current.ymd) when = `Hari ini, ${current.clock}`
  else if (occurred === previousYmd(current.ymd)) when = `Kemarin · dicatat ${current.clock}`
  else when = `${dateLabel(occurred)} · dicatat ${current.clock}`

  return [args.paymentMethod || null, when].filter(Boolean).join(' · ')
}

function transactionLabel(tx: Pick<ReplyTransaction, 'merchant' | 'item_description'>): string {
  if (tx.merchant && tx.item_description) return `${tx.merchant} · ${tx.item_description}`
  return tx.merchant || tx.item_description || 'Pengeluaran'
}

function categoryLabel(tx: Pick<ReplyTransaction, 'category_name' | 'subcategory_name'>): string {
  return `${tx.category_name}${tx.subcategory_name ? ` › ${tx.subcategory_name}` : ''}`
}

export function formatSingleTransactionSuccess(tx: ReplyTransaction, timeZone: string): string {
  return [
    '✅ *Tercatat*',
    '',
    `*${formatMoney(tx.amount, tx.currency_code)}* · ${categoryLabel(tx)}`,
    transactionLabel(tx),
    '',
    formatTransactionMeta({
      occurredOn: tx.occurred_on,
      paymentMethod: tx.payment_method,
      timeZone,
    }),
  ].filter((line, index, all) => line !== '' || (index > 0 && all[index - 1] !== '')).join('\n').trim()
}

export function formatMultipleTransactionSuccess(
  transactions: ReplyTransaction[],
): string {
  const byCurrency = new Map<CurrencyCode, ReplyTransaction[]>()
  for (const tx of transactions) {
    if (!byCurrency.has(tx.currency_code)) byCurrency.set(tx.currency_code, [])
    byCurrency.get(tx.currency_code)!.push(tx)
  }

  const mixed = byCurrency.size > 1
  let globalIndex = 1
  const blocks = [...byCurrency.entries()].map(([currency, rows]) => {
    const lines = rows.map((tx) => {
      const out =
        `${globalIndex}. *${formatMoney(tx.amount, tx.currency_code)}* · ${categoryLabel(tx)}\n` +
        `   ${transactionLabel(tx)}${tx.payment_method ? ` · ${tx.payment_method}` : ''}`
      globalIndex += 1
      return out
    })

    const total = rows.reduce((sum, tx) => sum + Number(tx.amount || 0), 0)
    const flag = currency === 'JPY' ? '🇯🇵' : '🇮🇩'
    const heading = mixed ? `${flag} *${currency}*\n` : ''
    return `${heading}${lines.join('\n\n')}\n\n*Total ${formatMoney(total, currency)}*`
  })

  return `✅ *${transactions.length} transaksi tercatat*\n\n${blocks.join('\n\n')}`
}

export function formatDuplicateTransactions(
  transactions: Array<Pick<ReplyTransaction, 'amount' | 'currency_code' | 'merchant' | 'item_description'>>,
): string {
  const lines = transactions.map(
    (tx, index) => `${index + 1}. *${formatMoney(tx.amount, tx.currency_code)}* · ${transactionLabel(tx)}`,
  )
  return `✅ *Sudah tercatat sebelumnya*\n\n${lines.join('\n')}\n\nTidak dibuat transaksi baru.`
}

export function formatUndoTransaction(args: {
  amount: number
  currency: CurrencyCode
  label: string
  occurredOn?: string | null
}): string {
  return [
    '↩️ *Dibatalkan*',
    '',
    `*${formatMoney(args.amount, args.currency)}*`,
    args.label,
    args.occurredOn ? dateLabel(args.occurredOn) : null,
  ].filter(Boolean).join('\n')
}

export function formatCorrectionResult(label: string, changes: string[]): string {
  return `✏️ *Diperbarui*\n\n${label}\n\n${changes.map((change) => `• ${change}`).join('\n')}`
}

export function formatNominalMissing(): string {
  return (
    `⚠️ *Nominal belum terbaca*\n\n` +
    `Coba kirim seperti:\n` +
    `• makan ayam 25k\n` +
    `• grab 18rb qris\n` +
    `• kopi 450 yen\n\n` +
    `Ketik *MENU* untuk melihat contoh lainnya.`
  )
}

export function formatUnknownInput(): string {
  return (
    `💬 *Belum terbaca sebagai pengeluaran*\n\n` +
    `Contoh:\n` +
    `• makan ayam 25k\n` +
    `• grab 18rb qris\n` +
    `• kopi 450 yen\n\n` +
    `Ketik *MENU* untuk contoh lainnya.`
  )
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

export function formatDeleteConfirmation(args: {
  count: number
  totals: Array<{ currency: CurrencyCode; amount: number }>
  periodLabel: string
  preview: Array<{ label: string; amount: number; currency: CurrencyCode; occurredOn: string }>
}): string {
  const totalText = args.totals.map((item) => `• ${formatMoney(item.amount, item.currency)}`).join('\n')
  const previewText = args.preview.slice(0, 5).map((item, index) =>
    `${index + 1}. ${dateLabel(item.occurredOn)} · ${item.label} · ${formatMoney(item.amount, item.currency)}`,
  ).join('\n')
  const visibleCount = Math.min(args.preview.length, 5)
  const more = args.count > visibleCount ? `\n…dan ${args.count - visibleCount} transaksi lain.` : ''

  return (
    `🗑️ *Konfirmasi hapus*\n\n` +
    `Saya menemukan *${args.count} transaksi* ${args.periodLabel}.\n\n` +
    `${previewText}${more}\n\n` +
    `Total yang akan dihapus:\n${totalText}\n\n` +
    `Balas:\n` +
    `*1* · Hapus semua\n` +
    `*2* · Lihat rincian\n` +
    `*3* · Batal`
  )
}

export function formatDeleteChoices(rows: Array<{
  label: string
  amount: number
  currency: CurrencyCode
  occurredOn: string
}>): string {
  const lines = rows.slice(0, 8).map((row, index) =>
    `*${index + 1}* · ${dateLabel(row.occurredOn)} · ${row.label}\n   ${formatMoney(row.amount, row.currency)}`,
  )
  const more = rows.length > 8 ? `\n\n…dan ${rows.length - 8} transaksi lain.` : ''

  return (
    `🗑️ *Pilih transaksi yang mau dihapus*\n\n` +
    `${lines.join('\n\n')}${more}\n\n` +
    `Balas nomor pilihan, *SEMUA*, atau *BATAL*.`
  )
}

export function formatDeleteSingleConfirmation(row: {
  label: string
  amount: number
  currency: CurrencyCode
  occurredOn: string
}): string {
  return (
    `🗑️ *Hapus transaksi ini?*\n\n` +
    `${dateLabel(row.occurredOn)} · ${row.label}\n` +
    `*${formatMoney(row.amount, row.currency)}*\n\n` +
    `Balas:\n` +
    `*1* · Hapus\n` +
    `*2* · Batal`
  )
}

export function formatDeleteDetails(rows: Array<{
  label: string
  amount: number
  currency: CurrencyCode
  occurredOn: string
}>): string {
  const lines = rows.slice(0, 15).map((row, index) =>
    `${index + 1}. ${dateLabel(row.occurredOn)} · ${row.label}\n   *${formatMoney(row.amount, row.currency)}*`,
  )
  const more = rows.length > 15 ? `\n\n…dan ${rows.length - 15} transaksi lain.` : ''
  return (
    `🧾 *Rincian yang akan dihapus*\n\n${lines.join('\n\n')}${more}\n\n` +
    `Balas *1* untuk hapus semua atau *3* untuk batal.`
  )
}

export function formatDeleteSuccess(count: number): string {
  return `🗑️ *${count} transaksi dihapus*\n\nData dihapus secara soft-delete dan tidak lagi masuk laporan.`
}

export function formatCorrectionReady(args: {
  amount: number
  currency: CurrencyCode
  label: string
  occurredOn: string
  category?: string | null
}): string {
  return (
    `✏️ *Siap dikoreksi*\n\n` +
    `*${formatMoney(args.amount, args.currency)}*${args.category ? ` · ${args.category}` : ''}\n` +
    `${args.label}\n` +
    `${dateLabel(args.occurredOn)}\n\n` +
    `Tulis perubahannya, misalnya:\n` +
    `• *jadi 48k*\n` +
    `• *ubah jadi 48k qris*\n` +
    `• *kategori jadi Transportasi*`
  )
}

export function formatCorrectionChoices(rows: Array<{
  label: string
  amount: number
  currency: CurrencyCode
  occurredOn: string
}>): string {
  const lines = rows.slice(0, 5).map((row, index) =>
    `*${index + 1}* · ${dateLabel(row.occurredOn)} · ${row.label} · ${formatMoney(row.amount, row.currency)}`,
  )
  return (
    `✏️ *Pilih transaksi yang mau dikoreksi*\n\n` +
    `${lines.join('\n')}\n\n` +
    `Balas nomor pilihan, atau *BATAL*.`
  )
}

export function formatIntentClarification(): string {
  return (
    `🤔 *Maksudmu yang mana?*\n\n` +
    `Saya belum cukup yakin membaca perintahmu.\n\n` +
    `*1* · Lihat laporan / riwayat\n` +
    `*2* · Koreksi transaksi\n` +
    `*3* · Hapus transaksi\n` +
    `*4* · Batal`
  )
}

export function formatCategoryClarification(args: {
  label: string
  amount: number
  currency: CurrencyCode
  categories: string[]
}): string {
  const options = args.categories.slice(0, 8).map((name, index) => `${index + 1}. ${name}`).join('\n')
  return (
    `❓ *Kategori perlu dipastikan*\n\n` +
    `*${formatMoney(args.amount, args.currency)}* · ${args.label}\n\n` +
    `Saya belum cukup yakin untuk menyimpannya tanpa kategori.\n` +
    `Kirim ulang dengan kategori, misalnya *"${args.label} ${formatMoney(args.amount, args.currency)} kategori Transportasi"*.\n\n` +
    `Kategori yang tersedia:\n${options}`
  )
}
