import type { AdminClient } from './supabase.ts'
import type { AccountContext, FonntePayload } from './types.ts'
import { findAccountContextByPhone, registerAccount, consumePhoneLinkCode } from './account.ts'
import { normalizeRuleText } from './normalize.ts'
import { attachMessageToAccount, replyAndLog, updateMessageStatus } from './messages.ts'
import { handleKnownCommands } from './commands.ts'
import { processTransactionMessage } from './transaction.ts'
import { hasAmountLikeToken } from './amount.ts'
import { todayYmd } from './date.ts'
import {
  formatAccountCreated,
  formatNominalMissing,
  formatPhoneLinked,
  formatProcessingFailure,
  formatStructuredInputRejected,
  formatUnknownInput,
  formatUnregistered,
} from './response-formatters.ts'
import { downloadRemoteMedia, readReceiptImage, transcribeVoice } from './media.ts'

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

// WA Expense v1.14: WhatsApp media intelligence
const WHATSAPP_MEDIA_MAX_BYTES = 10 * 1024 * 1024
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp'])
const AUDIO_EXTENSIONS = new Set([
  'mp3', 'm4a', 'wav', 'ogg', 'opus', 'webm', 'flac', 'mpeg', 'mpga',
])

function attachmentExtension(payload: FonntePayload): string {
  const explicit = String(payload.extension || '').trim().toLowerCase().replace(/^\./, '')
  if (explicit) return explicit

  const filename = String(payload.filename || '').trim()
  return filename.match(/\.([a-z0-9]{2,8})$/i)?.[1]?.toLowerCase() || ''
}

function attachmentKind(payload: FonntePayload): 'image' | 'audio' | 'unknown' | null {
  if (!String(payload.url || '').trim()) return null
  const extension = attachmentExtension(payload)
  if (IMAGE_EXTENSIONS.has(extension)) return 'image'
  if (AUDIO_EXTENSIONS.has(extension)) return 'audio'
  return 'unknown'
}

function storageOwner(account: AccountContext): string {
  return account.account.auth_user_id || account.account.id
}

async function mergeInboundPayload(
  supabase: AdminClient,
  messageLogId: string,
  patch: Record<string, unknown>,
  body?: string | null,
) {
  const { data, error } = await supabase
    .from('message_logs')
    .select('payload')
    .eq('id', messageLogId)
    .maybeSingle()
  if (error) throw error

  const current = data?.payload && typeof data.payload === 'object'
    ? data.payload as Record<string, unknown>
    : {}

  const update: Record<string, unknown> = {
    payload: { ...current, ...patch },
  }
  if (body !== undefined) update.body = body

  const { error: updateError } = await supabase
    .from('message_logs')
    .update(update)
    .eq('id', messageLogId)
  if (updateError) throw updateError
}

async function processResolvedText(
  supabase: AdminClient,
  account: AccountContext,
  messageLogId: string,
  message: string,
): Promise<string> {
  const command = await handleKnownCommands(supabase, {
    account,
    message,
    messageLogId,
  })
  if (command.handled) return command.reply || 'OK'

  if (looksLikeStructuredDump(message)) return formatStructuredInputRejected()

  const normalized = normalizeRuleText(message)
  const looksTransactional =
    hasAmountLikeToken(message) ||
    /\b(?:beli|bayar|habis|makan|belanja|transfer|jajan|kopi|bensin)\b/.test(normalized)

  if (!looksTransactional) return formatUnknownInput()

  const result = await processTransactionMessage(supabase, {
    account,
    message,
    messageLogId,
  })
  return result.reply
}

async function persistWhatsappMedia(
  supabase: AdminClient,
  account: AccountContext,
  blob: Blob,
  extension: string,
  contentType: string,
): Promise<string | null> {
  const safeExtension = extension.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin'
  const path =
    `${storageOwner(account)}/whatsapp/` +
    `${Date.now()}-${crypto.randomUUID()}.${safeExtension}`

  const { error } = await supabase.storage
    .from('chat-media')
    .upload(path, blob, {
      contentType: contentType || 'application/octet-stream',
      upsert: false,
    })

  if (error) {
    console.warn('WhatsApp media persistence failed:', {
      extension: safeExtension,
      error: error.message,
    })
    return null
  }

  return path
}

function safeMediaFailure(error: unknown, kind: 'image' | 'audio'): string {
  const message = error instanceof Error ? error.message : String(error)

  if (/terlalu besar/i.test(message)) {
    return `📎 *File terlalu besar*\n\nMaksimal *10 MB* untuk media WhatsApp yang diproses otomatis.`
  }

  if (kind === 'image') {
    if (/belum terbaca|belum cukup jelas|total pembayaran/i.test(message)) {
      return (
        `📷 *Foto belum bisa dicatat*\n\n` +
        `Pastikan bukti pembayaran terlihat jelas dan *total akhir* dapat dibaca.\n` +
        `Tidak ada transaksi yang dibuat.`
      )
    }
    return (
      `📷 *Foto belum berhasil diproses*\n\n` +
      `Coba kirim ulang foto struk/bukti pembayaran yang lebih jelas.\n` +
      `Tidak ada transaksi yang dibuat.`
    )
  }

  if (/tidak menghasilkan transkripsi/i.test(message)) {
    return (
      `🎤 *Voice note belum terbaca*\n\n` +
      `Coba kirim ulang dengan suara yang lebih jelas.\n` +
      `Tidak ada transaksi yang dibuat.`
    )
  }

  return (
    `🎤 *Voice note belum berhasil diproses*\n\n` +
    `Coba kirim ulang sebentar lagi.\n` +
    `Tidak ada transaksi yang dibuat.`
  )
}

async function processWhatsappMedia(
  supabase: AdminClient,
  args: {
    account: AccountContext
    messageLogId: string
    payload: FonntePayload
    message: string
  },
): Promise<string | null> {
  const kind = attachmentKind(args.payload)
  if (!kind) return null

  const extension = attachmentExtension(args.payload)
  const filename = String(args.payload.filename || '').trim() ||
    `whatsapp-${Date.now()}.${extension || 'bin'}`

  let effectiveKind: 'image' | 'audio' | 'unknown' = kind

  try {
    const remoteUrl = String(args.payload.url || '').trim()
    const downloaded = await downloadRemoteMedia({
      url: remoteUrl,
      maxBytes: WHATSAPP_MEDIA_MAX_BYTES,
      timeoutMs: 20_000,
    })

    const resolvedKind: 'image' | 'audio' | 'unsupported' = kind === 'unknown'
      ? downloaded.contentType.startsWith('image/')
        ? 'image'
        : downloaded.contentType.startsWith('audio/')
          ? 'audio'
          : 'unsupported'
      : kind

    if (resolvedKind === 'unsupported') {
      return (
        `📎 *Format media belum didukung*\n\n` +
        `Untuk pencatatan otomatis kirim foto JPG/JPEG/PNG/WebP atau voice/audio.`
      )
    }

    effectiveKind = resolvedKind

    const { error: typeUpdateError } = await supabase.from('message_logs')
      .update({ message_type: resolvedKind })
      .eq('id', args.messageLogId)
    if (typeUpdateError) console.warn('message_type update failed:', typeUpdateError.message)

    const storagePath = await persistWhatsappMedia(
      supabase,
      args.account,
      downloaded.blob,
      extension || (resolvedKind === 'image' ? 'jpg' : 'mp3'),
      downloaded.contentType,
    )

    await mergeInboundPayload(supabase, args.messageLogId, {
      media_type: resolvedKind,
      filename,
      extension,
      content_type: downloaded.contentType,
      media_size: downloaded.size,
      storage_path: storagePath,
      media_processed_at: new Date().toISOString(),
    })

    if (resolvedKind === 'audio') {
      const transcript = await transcribeVoice(supabase, {
        accountId: args.account.account.id,
        messageLogId: args.messageLogId,
        blob: downloaded.blob,
        filename,
      })

      await mergeInboundPayload(
        supabase,
        args.messageLogId,
        {
          transcription: transcript,
          transcription_language: 'id',
        },
        transcript,
      )

      return await processResolvedText(
        supabase,
        args.account,
        args.messageLogId,
        transcript,
      )
    }

    let imageUrl = remoteUrl
    if (storagePath) {
      const { data: signed, error: signedError } = await supabase.storage
        .from('chat-media')
        .createSignedUrl(storagePath, 300)
      if (!signedError && signed?.signedUrl) imageUrl = signed.signedUrl
    }

    const today = todayYmd(args.account.account.timezone)

    const vision = await readReceiptImage(supabase, {
      accountId: args.account.account.id,
      messageLogId: args.messageLogId,
      signedUrl: imageUrl,
      activeCurrency: args.account.activeCurrency,
      today,
      contextText: args.message || null,
    })

    await mergeInboundPayload(
      supabase,
      args.messageLogId,
      { receipt_extracted: vision.extracted },
      args.message.trim() || String(vision.extracted?.merchant || 'Foto struk'),
    )

    const result = await processTransactionMessage(supabase, {
      account: args.account,
      message: vision.engineText,
      messageLogId: args.messageLogId,
    })
    return result.reply
  } catch (error) {
    console.error('WhatsApp media processing failed:', {
      messageLogId: args.messageLogId,
      kind,
      extension,
      error: error instanceof Error ? error.message : String(error),
    })
    if (effectiveKind === 'unknown') {
      return `📎 *Media belum berhasil diproses*\n\nCoba kirim ulang foto atau voice note sebentar lagi.`
    }
    return safeMediaFailure(error, effectiveKind)
  }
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
          message: formatPhoneLinked(linked.username),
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
          message: formatAccountCreated(
            account.account.username,
            account.account.timezone || 'Asia/Jakarta',
          ),
        })
        await updateMessageStatus(supabase, args.messageLogId, 'processed')
        return
      }

      await replyAndLog(supabase, {
        accountId: null,
        phoneE164: args.phoneE164,
        inboundMessageLogId: args.messageLogId,
        inboxId,
        message: formatUnregistered(),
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

    // Media is routed before ordinary text handling because Fonnte may include
    // a non-empty caption/message alongside the attachment.
    const mediaReply = await processWhatsappMedia(supabase, {
      account,
      messageLogId: args.messageLogId,
      payload: args.payload,
      message: args.message,
    })

    if (mediaReply) {
      await replyAndLog(supabase, {
        accountId: account.account.id,
        phoneE164: args.phoneE164,
        inboundMessageLogId: args.messageLogId,
        inboxId,
        message: mediaReply,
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

    if (looksLikeStructuredDump(args.message)) {
      await replyAndLog(supabase, {
        accountId: account.account.id,
        phoneE164: args.phoneE164,
        inboundMessageLogId: args.messageLogId,
        inboxId,
        message: formatStructuredInputRejected(),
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
        message: formatUnknownInput(),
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

    const userReply = /Nominal transaksi tidak dapat dibaca/i.test(message)
      ? formatNominalMissing()
      : formatProcessingFailure()

    try {
      await replyAndLog(supabase, {
        accountId: null,
        phoneE164: args.phoneE164,
        inboundMessageLogId: args.messageLogId,
        inboxId,
        message: userReply,
      })
    } catch (replyError) {
      console.error('Failed sending error reply:', replyError)
    }
  }
}
