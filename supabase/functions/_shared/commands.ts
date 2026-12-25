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
import { formatIntentClarification } from './response-formatters.ts'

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

// WA Expense v1.11: ambiguity resolver.
// AI may route natural language, but destructive actions are still executed only
// through deterministic handlers and their confirmation flows.
// WA Expense v1.12: contextual quick replies are presentation metadata only;
// the deterministic command/state machine remains the source of truth.
async function setIntentClarification(
  supabase: AdminClient,
  account: AccountContext,
  originalMessage: string,
) {
  const expiresAt = new Date(Date.now() + Math.max(APP.contextMinutes(), 15) * 60_000).toISOString()
  const { error } = await supabase.from('conversation_state').upsert(
    {
      account_id: account.account.id,
      phone_id: account.phone.id,
      pending_intent: 'intent_clarification',
      pending_data: { original_message: originalMessage },
      context_expires_at: expiresAt,
      last_message_at: new Date().toISOString(),
    },
    { onConflict: 'phone_id' },
  )
  if (error) throw error
}

async function clearIntentClarification(
  supabase: AdminClient,
  account: AccountContext,
) {
  const { error } = await supabase.from('conversation_state').upsert(
    {
      account_id: account.account.id,
      phone_id: account.phone.id,
      pending_intent: null,
      pending_data: {},
      context_expires_at: null,
      last_message_at: new Date().toISOString(),
    },
    { onConflict: 'phone_id' },
  )
  if (error) throw error
}

async function handlePendingIntentClarification(
  supabase: AdminClient,
  args: {
    account: AccountContext
    message: string
    messageLogId: string
  },
): Promise<string | null> {
  const { data: state, error } = await supabase
    .from('conversation_state')
    .select('pending_intent,pending_data,context_expires_at')
    .eq('phone_id', args.account.phone.id)
    .maybeSingle()
  if (error) throw error
  if (!state || state.pending_intent !== 'intent_clarification') return null

  if (state.context_expires_at && new Date(state.context_expires_at).getTime() < Date.now()) {
    await clearIntentClarification(supabase, args.account)
    return null
  }

  const text = normalizeRuleText(args.message)
  if (/^(?:menu|help|bantuan|dashboard|currency|mata uang|kode tautkan|hubungkan nomor|undo)\b/.test(text)) {
    await clearIntentClarification(supabase, args.account)
    return null
  }

  if (/^(?:4|batal|batalkan|jangan|cancel)$/.test(text)) {
    await clearIntentClarification(supabase, args.account)
    return '✅ Dibatalkan. Tidak ada data yang diubah.'
  }

  const originalMessage = String((state.pending_data as any)?.original_message || '').trim()
  if (!originalMessage) {
    await clearIntentClarification(supabase, args.account)
    return null
  }

  if (/^(?:1|laporan|riwayat|lihat|lihat laporan|lihat riwayat)$/.test(text)) {
    await clearIntentClarification(supabase, args.account)
    return await generateReport(supabase, {
      account: args.account,
      message: originalMessage,
      messageLogId: args.messageLogId,
    })
  }

  if (/^(?:2|edit|ubah|koreksi|betulkan|perbaiki)$/.test(text)) {
    await clearIntentClarification(supabase, args.account)
    const correction = await handleCorrection(supabase, args.account, originalMessage)
    return correction || '✏️ Sebutkan transaksi dan perubahannya. Contoh: *edit bensin 50k 29 September jadi 48k*.'
  }

  if (/^(?:3|hapus|delete|buang|bersihkan)$/.test(text)) {
    await clearIntentClarification(supabase, args.account)
    return await handleDeleteRequest(supabase, args.account, originalMessage)
  }

  return formatIntentClarification()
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
  const pendingIntent = await handlePendingIntentClarification(supabase, args)
  if (pendingIntent) return { handled: true, reply: pendingIntent }

  const pendingDelete = await handlePendingDeleteResponse(supabase, args.account, args.message)
  if (pendingDelete) return { handled: true, reply: pendingDelete }

  const pendingCorrection = await handlePendingCorrectionResponse(supabase, args.account, args.message)
  if (pendingCorrection) return { handled: true, reply: pendingCorrection }

  if (/^(?:help|menu|bantuan|cara pakai)$/.test(text)) {
    return {
      handled: true,
      reply:
        `📌 *WA Expense — Menu Lengkap*\n\n` +
        `Tulis seperti chat biasa. Tidak perlu hafal format khusus.\n\n` +
        `🧾 *CATAT PENGELUARAN*\n` +
        `• makan ayam 25k\n` +
        `• bensin 50k kemarin qris\n` +
        `• ramen 1500 yen\n` +
        `• makan 25k, kopi 18k, parkir 5k\n` +
        `Bisa sertakan tanggal, merchant, metode bayar, dan mata uang.\n\n` +
        `📊 *HITUNG & LAPORAN*\n` +
        `• pengeluaran hari ini\n` +
        `• pengeluaran kemarin\n` +
        `• pengeluaran bulan ini\n` +
        `• pengeluaran bulan kemarin\n` +
        `• pengeluaran September\n` +
        `• pengeluaran September 2026\n` +
        `• catatan September apa aja\n` +
        `• berapa transaksi September\n` +
        `• yang paling mahal September\n` +
        `• kategori terbesar September\n` +
        `• merchant terbesar September\n` +
        `• banding bulan ini vs bulan lalu\n\n` +
        `🔎 *FILTER & LANJUTAN*\n` +
        `• yang makanan saja\n` +
        `• yang qris saja\n` +
        `• di Indomaret bulan ini berapa\n` +
        `• yang paling mahal\n\n` +
        `✏️ *KOREKSI*\n` +
        `• edit bensin 50k 29 September jadi 48k\n` +
        `• yang bensin kemarin salah\n` +
        `• bensin tadi harusnya 48k\n` +
        `• edit terakhir\n\n` +
        `🗑️ *HAPUS / BATALKAN*\n` +
        `• undo\n` +
        `• hapus terakhir\n` +
        `• hapus makan kemarin\n` +
        `• hapus catatan kemarin dan hari ini\n` +
        `Penghapusan hasil pencarian selalu meminta konfirmasi.\n\n` +
        `🎯 *BUDGET*\n` +
        `• budget makan 1 juta\n` +
        `• sisa budget makan\n` +
        `• lihat budget bulan ini\n` +
        `• hapus budget makan\n\n` +
        `💱 *MATA UANG*\n` +
        `• currency\n` +
        `• ganti mata uang yen\n` +
        `• ganti mata uang rupiah\n` +
        `IDR dan JPY dihitung terpisah.\n\n` +
        `🌐 *DASHBOARD WEB*\n` +
        `• dashboard\n` +
        `Ketik *DASHBOARD* untuk mendapatkan link website WA Expense.\n` +
        `Di website: riwayat, analitik, dan koreksi transaksi.\n` +
        `Password: *atur password* / *reset password*.\n\n` +
        `🔗 *NOMOR TAMBAHAN*\n` +
        `• kode tautkan\n` +
        `• hubungkan nomor\n\n` +
        `📷 *FOTO & 🎤 VOICE NOTE*\n` +
        `Tersedia jika paket/gateway WhatsApp mengaktifkan attachment.\n\n` +
        `Ketik *MENU* kapan saja untuk melihat panduan ini lagi.`,
    }
  }

  if (/^(?:dashboard|buka dashboard|website|web dashboard)$/.test(text)) {
    const dashboardUrl = APP.dashboardUrl()

    if (args.account.account.auth_user_id) {
      return {
        handled: true,
        reply:
          `🌐 *Dashboard WA Expense*\n\n` +
          `${dashboardUrl}\n\n` +
          `Login dengan nomor WhatsApp utama + password.\n` +
          `Lupa password? Ketik *RESET PASSWORD*.`,
      }
    }

    const { token } = await createDashboardSetupToken(supabase, args.account)
    const setupUrl = `${dashboardUrl}/setup#token=${encodeURIComponent(token)}`
    return {
      handled: true,
      reply:
        `🌐 *Dashboard WA Expense*\n\n` +
        `Dashboard web: ${dashboardUrl}\n\n` +
        `Akun web belum aktif. Buat password dulu:\n${setupUrl}\n\n` +
        `Link aktivasi berlaku *15 menit* dan hanya bisa digunakan sekali.`,
    }
  }

  if (/^(?:aktifkan dashboard|setup dashboard|atur password|buat password|reset password|lupa password|ganti password)$/.test(text)) {
    const { token } = await createDashboardSetupToken(supabase, args.account)
    const setupUrl = `${APP.dashboardUrl()}/setup#token=${encodeURIComponent(token)}`
    const alreadyActive = Boolean(args.account.account.auth_user_id)

    return {
      handled: true,
      reply:
        `🔐 *${alreadyActive ? 'Atur ulang password' : 'Aktifkan dashboard'}*\n\n` +
        `${setupUrl}\n\n` +
        `Link berlaku *15 menit* dan hanya bisa digunakan sekali.\n` +
        `Setelah selesai, buka *${APP.dashboardUrl()}*.`,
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
  const actionish = /\b(?:catatan|transaksi|pengeluaran|riwayat|hapus|delete|buang|hilangkan|bersihkan|koreksi|betulkan|perbaiki|ubah|edit|salah|keliru|harusnya|mestinya|seharusnya|kemarin|hari ini|bulan|nggak perlu|gak perlu|ga perlu|tidak perlu)\b/.test(text)
  if (AI.enabled() && actionish && !transactionish && args.message.length <= 500) {
    const ai = await parseAssistantActionWithAi(supabase, {
      accountId: args.account.account.id,
      messageLogId: args.messageLogId,
      message: args.message,
    })
    const confidence = Number(ai?.confidence || 0)
    if (confidence >= 0.82) {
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

    // Medium-confidence intent is not guessed silently. Ask the user to resolve it.
    if (
      confidence >= 0.5 &&
      (ai?.action === 'delete' || ai?.action === 'edit' || ai?.action === 'report')
    ) {
      await setIntentClarification(supabase, args.account, args.message)
      return { handled: true, reply: formatIntentClarification() }
    }
  }

  return { handled: false }
}
