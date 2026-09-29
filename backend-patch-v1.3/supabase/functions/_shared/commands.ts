import type { AdminClient } from './supabase.ts'
import type { AccountContext, CurrencyCode } from './types.ts'
import { createPhoneLinkCode, createDashboardSetupToken, setActiveCurrency } from './account.ts'
import { normalizeRuleText } from './normalize.ts'
import { undoLastTransaction, looksLikeCorrection, handleCorrection } from './corrections.ts'
import { generateReport, looksLikeReport } from './reports.ts'
import { APP } from './config.ts'

export type CommandResult = {
  handled: boolean
  reply?: string
}

function currencyFromMessage(message: string): CurrencyCode | null {
  const text = normalizeRuleText(message)
  if (/\b(?:jpy|yen|mata uang yen|currency yen|currency jpy)\b|円|¥/.test(text)) return 'JPY'
  if (/\b(?:idr|rupiah|mata uang rupiah|currency idr|currency rupiah)\b/.test(text)) return 'IDR'
  return null
}

export async function handleKnownCommands(
  supabase: AdminClient,
  args: {
    account: AccountContext
    message: string
    messageLogId: string
  },
): Promise<CommandResult> {
  const text = normalizeRuleText(args.message)

  if (/^(?:help|menu|bantuan|cara pakai)$/.test(text)) {
    return {
      handled: true,
      reply:
        `📌 Contoh penggunaan\n\n` +
        `• sate 15k\n` +
        `• hokben 45k bca\n` +
        `• ramen 1500\n` +
        `• makan 25k, kopi 18k qris, bensin 50k\n` +
        `• kemarin beli bakso 25rb\n\n` +
        `Perintah:\n` +
        `• undo / hapus terakhir\n` +
        `• ganti makan 20k jadi 16k\n` +
        `• tadi pakai BCA\n` +
        `• currency\n` +
        `• ganti mata uang yen\n` +
        `• bulan ini habis berapa?\n` +
        `• pengeluaran hari ini apa saja?\n` +
        `• yang makanan saja\n` +
        `• yang QRIS saja\n` +
        `• yang paling mahal\n` +
        `• totalnya berapa\n` +
        `• 5 transaksi terakhir\n` +
        `• kode tautkan\n` +
        `• dashboard`,
    }
  }

  if (/^(?:dashboard|aktifkan dashboard|setup dashboard|atur password|buat password|reset password|lupa password|ganti password)$/.test(text)) {
    const { token } = await createDashboardSetupToken(supabase, args.account)
    const setupUrl = `${APP.dashboardUrl()}/setup#token=${encodeURIComponent(token)}`
    const alreadyActive = Boolean(args.account.account.auth_user_id)

    return {
      handled: true,
      reply:
        `${alreadyActive ? '🔐 Atur Ulang Password Dashboard' : '🔐 Aktifkan Dashboard'}\n\n` +
        `Buka link berikut untuk ${alreadyActive ? 'membuat password baru' : 'membuat password'}:\n${setupUrl}\n\n` +
        `Link berlaku 15 menit dan hanya dapat digunakan sekali.\n` +
        `Login tetap menggunakan nomor WhatsApp utama + password.`,
    }
  }

  if (/^(?:currency|mata uang|kurensi)$/.test(text)) {
    return {
      handled: true,
      reply: `💱 Mata uang aktif: ${args.account.activeCurrency}\n\nGunakan "ganti mata uang yen" atau "ganti mata uang rupiah".`,
    }
  }

  if (/^(?:ganti|ubah|pindah|set)\s+(?:mata uang|currency|kurensi)/.test(text) || /^(?:currency|kurensi)\s+(?:idr|jpy|yen|rupiah)/.test(text)) {
    const currency = currencyFromMessage(args.message)
    if (!currency) {
      return { handled: true, reply: 'Mata uang yang didukung saat ini: IDR dan JPY.' }
    }
    await setActiveCurrency(supabase, args.account.account.id, currency)
    return {
      handled: true,
      reply: `✅ Mata uang aktif diubah ke ${currency}.\n\nTransaksi tanpa penanda mata uang akan dianggap ${currency}.`,
    }
  }

  if (/^(?:kode tautkan|kode hubungkan|hubungkan nomor|tautkan nomor)$/.test(text)) {
    const { code } = await createPhoneLinkCode(supabase, args.account)
    return {
      handled: true,
      reply:
        `🔗 Kode tautkan nomor\n\n${code}\n\n` +
        `Dari nomor WhatsApp baru, kirim:\nTAUTKAN ${code}\n\nKode berlaku 10 menit.`,
    }
  }

  if (/^(?:undo|hapus terakhir|batalkan terakhir|batal terakhir)$/.test(text)) {
    return { handled: true, reply: await undoLastTransaction(supabase, args.account) }
  }

  if (looksLikeCorrection(args.message)) {
    const correction = await handleCorrection(supabase, args.account, args.message)
    if (correction) return { handled: true, reply: correction }
  }

  if (looksLikeReport(args.message)) {
    return {
      handled: true,
      reply: await generateReport(supabase, {
        account: args.account,
        message: args.message,
        messageLogId: args.messageLogId,
      }),
    }
  }

  return { handled: false }
}
