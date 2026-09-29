import type { AdminClient } from './supabase.ts'
import type { AccountContext, CurrencyCode } from './types.ts'
import { createPhoneLinkCode, createDashboardSetupToken, setActiveCurrency } from './account.ts'
import { normalizeRuleText } from './normalize.ts'
import {
  undoLastTransaction,
  looksLikeCorrection,
  handleCorrection,
  handlePendingCorrectionResponse,
} from './corrections.ts'
import {
  looksLikeDeleteRequest,
  handleDeleteRequest,
  handlePendingDeleteResponse,
} from './deletions.ts'
import { generateReport, looksLikeReport } from './reports.ts'
import { handleBudgetCommand, looksLikeBudgetCommand } from './budgets.ts'
import { generateInsights, looksLikeInsightRequest } from './insights.ts'
import { APP, AI } from './config.ts'
import { hasAmountLikeToken } from './amount.ts'
import { parseAssistantActionWithAi } from './ai.ts'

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

  // Pending interactive states ALWAYS win over generic report parsing.
  // This makes answers such as "1", "ya", "jadi 48k", or "batal"
  // continue the active action instead of being misread as a new report.
  const pendingDelete = await handlePendingDeleteResponse(supabase, args.account, args.message)
  if (pendingDelete) return { handled: true, reply: pendingDelete }

  const pendingCorrection = await handlePendingCorrectionResponse(supabase, args.account, args.message)
  if (pendingCorrection) return { handled: true, reply: pendingCorrection }

  if (/^(?:help|menu|bantuan|cara pakai)$/.test(text)) {
    return {
      handled: true,
      reply:
        `📌 *WA Expense*\n\n` +
        `*Catat*\n` +
        `• sate 15k\n` +
        `• hokben 45k bca\n` +
        `• ramen 1500 yen\n` +
        `• makan 25k, kopi 18k, bensin 50k\n\n` +
        `*Koreksi & hapus*\n` +
        `• edit bensin 50k 29 September jadi 48k\n` +
        `• hapus catatan kemarin\n` +
        `• hapus catatan kemarin dan hari ini\n` +
        `• undo\n\n` +
        `*Laporan*\n` +
        `• pengeluaran hari ini\n` +
        `• bulan ini habis berapa\n` +
        `• yang paling mahal\n` +
        `• yang makanan saja\n` +
        `• insight bulan ini\n\n` +
        `*Pengaturan*\n` +
        `• budget makan 1 juta\n` +
        `• currency\n` +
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
        `📊 *Dashboard WA Expense*\n\n` +
        `${alreadyActive ? 'Atur ulang password' : 'Aktifkan dashboard'}:\n${setupUrl}\n\n` +
        `Link berlaku *15 menit* dan hanya bisa digunakan sekali.\n` +
        `Login menggunakan nomor WhatsApp utama + password.`,
    }
  }

  if (/^(?:currency|mata uang|kurensi)$/.test(text)) {
    return {
      handled: true,
      reply:
        `💱 *Mata uang aktif*\n\n` +
        `Sekarang menggunakan *${args.account.activeCurrency}*.\n\n` +
        `Ubah dengan:\n` +
        `• ganti mata uang yen\n` +
        `• ganti mata uang rupiah`,
    }
  }

  if (/^(?:ganti|ubah|pindah|set)\s+(?:mata uang|currency|kurensi)/.test(text) || /^(?:currency|kurensi)\s+(?:idr|jpy|yen|rupiah)/.test(text)) {
    const currency = currencyFromMessage(args.message)
    if (!currency) return { handled: true, reply: 'Mata uang yang didukung saat ini: IDR dan JPY.' }
    await setActiveCurrency(supabase, args.account.account.id, currency)
    return {
      handled: true,
      reply: `💱 *Mata uang aktif diubah*\n\nSekarang menggunakan *${currency}*.\nTransaksi tanpa penanda mata uang akan dianggap ${currency}.`,
    }
  }

  if (/^(?:kode tautkan|kode hubungkan|hubungkan nomor|tautkan nomor)$/.test(text)) {
    const { code } = await createPhoneLinkCode(supabase, args.account)
    return {
      handled: true,
      reply:
        `🔗 *Kode tautkan nomor*\n\n` +
        `*${code}*\n\n` +
        `Dari nomor WhatsApp baru, kirim:\n` +
        `*TAUTKAN ${code}*\n\n` +
        `Berlaku 10 menit.`,
    }
  }

  if (/^(?:undo|hapus terakhir|batalkan terakhir|batal terakhir)$/.test(text)) {
    return { handled: true, reply: await undoLastTransaction(supabase, args.account) }
  }

  // Destructive intent precedes report intent. "hapus ... kemarin" must NEVER
  // become a "total kemarin" report just because it contains a date word.
  if (looksLikeDeleteRequest(args.message)) {
    return { handled: true, reply: await handleDeleteRequest(supabase, args.account, args.message) }
  }

  // Corrections also precede report intent.
  if (looksLikeCorrection(args.message)) {
    const correction = await handleCorrection(supabase, args.account, args.message)
    if (correction) return { handled: true, reply: correction }
  }

  // Budget precedes report because "budget makan saya berapa" contains report-like words.
  if (looksLikeBudgetCommand(args.message) || /^(?:konfirmasi hapus budget|ya hapus budget|hapus budget ya)$/i.test(text)) {
    const budgetReply = await handleBudgetCommand(supabase, args.account, args.message)
    if (budgetReply) return { handled: true, reply: budgetReply }
  }

  if (looksLikeInsightRequest(args.message)) {
    return { handled: true, reply: await generateInsights(supabase, args.account) }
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

  // AI intent router is only a fallback for natural-language actions.
  // It does not execute destructive actions directly; delete still goes through confirmation.
  const transactionish = hasAmountLikeToken(args.message) && /\b(?:beli|bayar|makan|belanja|transfer|jajan|kopi|bensin)\b/.test(text)
  const actionish = /\b(?:catatan|transaksi|pengeluaran|riwayat|hapus|buang|bersihkan|koreksi|betulkan|perbaiki|ubah|edit|kemarin|hari ini|bulan)\b/.test(text)
  if (AI.enabled() && actionish && !transactionish && args.message.length <= 500) {
    const ai = await parseAssistantActionWithAi(supabase, {
      accountId: args.account.account.id,
      messageLogId: args.messageLogId,
      message: args.message,
    })
    if (Number(ai?.confidence || 0) >= 0.82) {
      if (ai?.action === 'delete') {
        return { handled: true, reply: await handleDeleteRequest(supabase, args.account, args.message) }
      }
      if (ai?.action === 'edit') {
        const correction = await handleCorrection(supabase, args.account, args.message)
        return {
          handled: true,
          reply: correction || '✏️ Sebutkan transaksi dan perubahannya. Contoh: *edit bensin 50k 29 September jadi 48k*.',
        }
      }
      if (ai?.action === 'report') {
        return {
          handled: true,
          reply: await generateReport(supabase, {
            account: args.account,
            message: args.message,
            messageLogId: args.messageLogId,
          }),
        }
      }
    }
  }

  return { handled: false }
}
