import type { AdminClient } from './supabase.ts'
import type { AccountContext } from './types.ts'
import { createDashboardSetupToken, createPhoneLinkCode } from './account.ts'
import { APP } from './config.ts'
import { formatGuide } from './response-formatters.ts'
import { normalizeRuleText } from './normalize.ts'

const MENU =
  `📌 *Yang bisa saya bantu*\n\n` +
  `Tulis seperti chat biasa, boleh beberapa hal sekaligus. Pengeluaran langsung tersimpan. Salah? Tulis *jadi 20k* atau *UNDO*.\n\n` +
  `➕ *Catat*\n• kopi 18k, bensin 50k qris\n• ramen 1500 yen kemarin\n• foto struk atau voice note\n\n` +
  `💴 *Pendapatan*\n• gaji 200rb yen\n• gaji kotor 260rb yen bersih 200rb\n• foto slip gaji\n• pendapatan bulan ini\n• hapus gaji april\n\n` +
  `📊 *Tanya*\n• pengeluaran Juli sampai Desember\n• berapa kali beli kopi bulan ini\n• rata-rata makan per hari\n• bandingkan makan Oktober dan November\n• lalu lanjut: yang qris saja\n\n` +
  `🔍 *Analisis*\n• analisis makanan bulan ini\n• barang termahal bulan ini\n• kenapa bulan ini naik\n• cara hemat paling terasa\n• weekend vs hari biasa\n• perkiraan akhir bulan\n\n` +
  `✏️ *Ubah dan hapus*\n• bensin kemarin harusnya 48k\n• semua grab bulan ini jadi Transportasi\n• hapus makan kemarin\n• undo\n\n` +
  `🎯 *Budget*\n• budget makan 1jt tiap bulan\n• naikin budget makan 200rb\n• sisa budget makan\n• kalau beli sepatu 500rb masih aman?\n• hari ini boleh jajan berapa\n\n` +
  `🔔 *Tagihan dan rekap*\n• ingatkan kos 1,5jt tiap tanggal 1\n• daftar tagihan\n• nyalakan rekap mingguan\n• matikan saran\n\n` +
  `⚙️ *Lainnya*\n• insight\n• ganti mata uang yen\n• dashboard · atur password\n• kode tautkan`

/** Perintah tetap yang tidak mengubah catatan keuangan. */
export async function handleStaticCommands(
  supabase: AdminClient,
  account: AccountContext,
  message: string,
): Promise<string | null> {
  const text = normalizeRuleText(message)
  if (/^(?:help|menu|bantuan|cara pakai)$/.test(text)) return MENU + (APP.guideUrl() ? `\n\n📖 Panduan bergambar: ${APP.guideUrl()}` : '')
  if (/^(?:panduan|guide|tutorial|cara (?:kerja|pakainya))$/.test(text)) return formatGuide()

  if (/^(?:dashboard|buka dashboard|website|web dashboard)$/.test(text)) {
    const dashboardUrl = APP.dashboardUrl()

    if (account.account.auth_user_id) {
      return (
          `🌐 *Dashboard WA Expense*\n\n` +
          `${dashboardUrl}\n\n` +
          `Login dengan nomor WhatsApp utama + password.\n` +
          `Lupa password? Ketik *RESET PASSWORD*.`
      )
    }

    const { token } = await createDashboardSetupToken(supabase, account)
    const setupUrl = `${dashboardUrl}/setup#token=${encodeURIComponent(token)}`
    return (
        `🌐 *Dashboard WA Expense*\n\n` +
        `Dashboard web: ${dashboardUrl}\n\n` +
        `Akun web belum aktif. Buat password dulu:\n${setupUrl}\n\n` +
        `Link aktivasi berlaku *15 menit* dan hanya bisa digunakan sekali.`
    )
  }

  if (/^(?:aktifkan dashboard|setup dashboard|atur password|buat password|reset password|lupa password|ganti password)$/.test(text)) {
    const { token } = await createDashboardSetupToken(supabase, account)
    const setupUrl = `${APP.dashboardUrl()}/setup#token=${encodeURIComponent(token)}`
    const alreadyActive = Boolean(account.account.auth_user_id)

    return (
        `🔐 *${alreadyActive ? 'Atur ulang password' : 'Aktifkan dashboard'}*\n\n` +
        `${setupUrl}\n\n` +
        `Link berlaku *15 menit* dan hanya bisa digunakan sekali.\n` +
        `Setelah selesai, buka *${APP.dashboardUrl()}*.`
    )
  }

  if (/^(?:currency|mata uang|kurensi)$/.test(text)) {
    return (
        `💱 *Mata uang aktif*\n\n` +
        `Sekarang menggunakan *${account.activeCurrency}*.\n\n` +
        `Ubah dengan:\n` +
        `• ganti mata uang yen\n` +
        `• ganti mata uang rupiah`
    )
  }

  if (/^(?:kode tautkan|kode hubungkan|hubungkan nomor|tautkan nomor)$/.test(text)) {
    const { code } = await createPhoneLinkCode(supabase, account)
    return (
        `🔗 *Kode tautkan nomor*\n\n` +
        `*${code}*\n\n` +
        `Dari nomor WhatsApp baru, kirim:\n` +
        `*TAUTKAN ${code}*\n\n` +
        `Berlaku 10 menit.`
    )
  }

  return null
}
