import type { AdminClient } from './supabase.ts'
import type { FonntePayload } from './types.ts'
import { findAccountContextByPhone, registerAccount, consumePhoneLinkCode } from './account.ts'
import { normalizeRuleText } from './normalize.ts'
import { attachMessageToAccount, replyAndLog, updateMessageStatus } from './messages.ts'
import { handleKnownCommands } from './commands.ts'
import { processTransactionMessage } from './transaction.ts'
import { hasAmountLikeToken } from './amount.ts'

function readableError(error: unknown): string {
  if (error instanceof Error) return error.message

  if (error && typeof error === 'object') {
    const value = error as Record<string, unknown>
    const parts = [
      value.message,
      value.details,
      value.hint,
      value.code ? `code=${value.code}` : null,
    ]
      .filter(Boolean)
      .map(String)

    if (parts.length) return parts.join(' | ')

    try {
      return JSON.stringify(error)
    } catch {
      return 'Unknown object error'
    }
  }

  return String(error)
}

function registrationUsername(message: string): string | null {
  const match = message.trim().match(/^daftar(?:\s+(.+))?$/i)
  return match ? String(match[1] || '').trim() || null : null
}

function looksLikeStructuredDump(message: string): boolean {
  const text = String(message || '').trim()
  if (!text) return false

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  const markdownTableLines = lines.filter(
    (line) => line.startsWith('|') && line.endsWith('|'),
  ).length

  const pipeCount = (text.match(/\|/g) || []).length

  return (
    text.includes('```') ||
    markdownTableLines >= 2 ||
    (text.length >= 250 && pipeCount >= 6)
  )
}

function linkCodeFromMessage(message: string): string | null {
  const match = message.trim().match(/^(?:tautkan|hubungkan)\s+([A-Z0-9]{6,12})$/i)
  return match ? match[1].toUpperCase() : null
}

export async function processInboundMessage(
  supabase: AdminClient,
  args: {
    messageLogId: string
    payload: FonntePayload
    phoneE164: string
    message: string
  },
): Promise<void> {
  const inboxId = args.payload.inboxid ?? null

  try {
    await updateMessageStatus(supabase, args.messageLogId, 'processing')

    let account = await findAccountContextByPhone(supabase, args.phoneE164)

    if (!account) {
      const linkCode = linkCodeFromMessage(args.message)
      if (linkCode) {
        const linked = await consumePhoneLinkCode(supabase, {
          code: linkCode,
          newPhoneE164: args.phoneE164,
        })
        account = await findAccountContextByPhone(supabase, args.phoneE164)
        if (account) await attachMessageToAccount(supabase, args.messageLogId, account.account.id)

        await replyAndLog(supabase, {
          accountId: account?.account.id || null,
          phoneE164: args.phoneE164,
          inboundMessageLogId: args.messageLogId,
          inboxId,
          message: `✅ Nomor berhasil ditautkan ke akun ${linked.username}.\n\nMulai sekarang transaksi dari nomor ini masuk ke akun yang sama.`,
        })
        await updateMessageStatus(supabase, args.messageLogId, 'processed')
        return
      }

      const username = registrationUsername(args.message)
      if (username) {
        account = await registerAccount(supabase, {
          username,
          phoneE164: args.phoneE164,
        })
        await attachMessageToAccount(supabase, args.messageLogId, account.account.id)

        await replyAndLog(supabase, {
          accountId: account.account.id,
          phoneE164: args.phoneE164,
          inboundMessageLogId: args.messageLogId,
          inboxId,
          message:
            `✅ Akun berhasil dibuat\n\n` +
            `👤 Username: ${account.account.username}\n` +
            `📱 Nomor: ${args.phoneE164}\n` +
            `💱 Mata uang aktif: IDR\n\n` +
            `Coba kirim:\n"sate 15k"`,
        })
        await updateMessageStatus(supabase, args.messageLogId, 'processed')
        return
      }

      await replyAndLog(supabase, {
        accountId: null,
        phoneE164: args.phoneE164,
        inboundMessageLogId: args.messageLogId,
        inboxId,
        message:
          `Halo 👋 Nomor ini belum terdaftar.\n\n` +
          `Untuk membuat akun, kirim:\nDAFTAR username\n\n` +
          `Contoh:\nDAFTAR Juni\n\n` +
          `Jika ini nomor kedua milik akun yang sudah ada, buat kode tautkan dari nomor lama lalu kirim:\nTAUTKAN KODE`,
      })
      await updateMessageStatus(supabase, args.messageLogId, 'processed')
      return
    }

    await attachMessageToAccount(supabase, args.messageLogId, account.account.id)

    if (account.account.status !== 'active') {
      await replyAndLog(supabase, {
        accountId: account.account.id,
        phoneE164: args.phoneE164,
        inboundMessageLogId: args.messageLogId,
        inboxId,
        message: 'Akun ini sedang tidak aktif.',
      })
      await updateMessageStatus(supabase, args.messageLogId, 'processed')
      return
    }

    if (/^daftar\b/i.test(args.message.trim())) {
      await replyAndLog(supabase, {
        accountId: account.account.id,
        phoneE164: args.phoneE164,
        inboundMessageLogId: args.messageLogId,
        inboxId,
        message: `Nomor ini sudah terdaftar sebagai ${account.account.username}.`,
      })
      await updateMessageStatus(supabase, args.messageLogId, 'processed')
      return
    }

    const command = await handleKnownCommands(supabase, {
      account,
      message: args.message,
      messageLogId: args.messageLogId,
    })

    if (command.handled) {
      await replyAndLog(supabase, {
        accountId: account.account.id,
        phoneE164: args.phoneE164,
        inboundMessageLogId: args.messageLogId,
        inboxId,
        message: command.reply || 'OK',
      })
      await updateMessageStatus(supabase, args.messageLogId, 'processed')
      return
    }

    if (!args.message.trim() && args.payload.url) {
      await replyAndLog(supabase, {
        accountId: account.account.id,
        phoneE164: args.phoneE164,
        inboundMessageLogId: args.messageLogId,
        inboxId,
        message: '📎 Media sudah diterima, tetapi pembacaan otomatis struk/voice belum diaktifkan pada tahap ini.',
      })
      await updateMessageStatus(supabase, args.messageLogId, 'processed')
      return
    }

    if (looksLikeStructuredDump(args.message)) {
      await replyAndLog(supabase, {
        accountId: account.account.id,
        phoneE164: args.phoneE164,
        inboundMessageLogId: args.messageLogId,
        inboxId,
        message:
          'Pesan terlihat seperti tabel, log, atau potongan kode sehingga tidak saya catat sebagai pengeluaran. Kirim transaksi dalam format singkat, misalnya: "sate 15k".',
      })
      await updateMessageStatus(supabase, args.messageLogId, 'processed')
      return
    }

    const normalized = normalizeRuleText(args.message)
    const looksTransactional = hasAmountLikeToken(args.message) || /\b(?:beli|bayar|habis|makan|belanja|transfer)\b/.test(normalized)

    if (!looksTransactional) {
      await replyAndLog(supabase, {
        accountId: account.account.id,
        phoneE164: args.phoneE164,
        inboundMessageLogId: args.messageLogId,
        inboxId,
        message: 'Saya belum membaca itu sebagai pengeluaran. Contoh pencatatan: "sate 15k". Ketik MENU untuk contoh lainnya.',
      })
      await updateMessageStatus(supabase, args.messageLogId, 'processed')
      return
    }

    const result = await processTransactionMessage(supabase, {
      account,
      message: args.message,
      messageLogId: args.messageLogId,
    })

    await replyAndLog(supabase, {
      accountId: account.account.id,
      phoneE164: args.phoneE164,
      inboundMessageLogId: args.messageLogId,
      inboxId,
      message: result.reply,
    })

    await updateMessageStatus(supabase, args.messageLogId, 'processed')
  } catch (error) {
    console.error('processInboundMessage failed:', error)
    const message = readableError(error)
    await updateMessageStatus(supabase, args.messageLogId, 'failed', { error_text: message })

    try {
      await replyAndLog(supabase, {
        accountId: null,
        phoneE164: args.phoneE164,
        inboundMessageLogId: args.messageLogId,
        inboxId,
        message: `⚠️ Pesan belum berhasil diproses.\n${message}`,
      })
    } catch (replyError) {
      console.error('Failed sending error reply:', replyError)
    }
  }
}
