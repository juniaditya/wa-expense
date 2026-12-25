import type { AdminClient } from './supabase.ts'
import type { FonntePayload } from './types.ts'
import { sha256Hex } from './hash.ts'
import { sendFonnteMessage } from './fonnte.ts'

function sanitizedPayload(payload: FonntePayload) {
  const copy = { ...payload }
  delete copy.secret
  delete copy.secret_key
  delete copy.secretKey
  delete copy.key

  // Fonnte media URLs can be temporary/signed. Persist only the fact that an
  // attachment existed; processor.ts stores our private Storage path instead.
  copy.has_attachment = Boolean(payload.url)
  delete copy.url
  return copy
}

function attachmentExtension(payload: FonntePayload): string {
  const explicit = String(payload.extension || '').trim().toLowerCase().replace(/^\./, '')
  if (explicit) return explicit

  const filename = String(payload.filename || '').trim()
  return filename.match(/\.([a-z0-9]{2,8})$/i)?.[1]?.toLowerCase() || ''
}

export async function createInboundMessageLog(
  supabase: AdminClient,
  args: {
    payload: FonntePayload
    phoneE164: string
    message: string
  },
): Promise<{ id: string; duplicate: boolean } | null> {
  const providerMessageId = String(
    args.payload.inboxid ||
      args.payload.id ||
      args.payload.message_id ||
      args.payload.messageId ||
      '',
  ).trim()

  const dedupeSource = [
    String(args.payload.device || ''),
    args.phoneE164,
    providerMessageId,
    String(args.payload.timestamp || ''),
    args.message,
    String(args.payload.url || ''),
  ].join('|')

  const dedupeKey = `fonnte:${await sha256Hex(dedupeSource)}`
  const extension = attachmentExtension(args.payload)

  const { data, error } = await supabase
    .from('message_logs')
    .insert({
      account_id: null,
      phone_e164: args.phoneE164,
      provider: 'fonnte',
      provider_message_id: providerMessageId || null,
      dedupe_key: dedupeKey,
      direction: 'inbound',
      message_type: args.payload.url
        ? /^(?:mp3|m4a|wav|ogg|opus|webm|flac|mpeg|mpga)$/i.test(extension)
          ? 'audio'
          : /^(?:jpg|jpeg|png|webp)$/i.test(extension)
            ? 'image'
            : 'document'
        : 'text',
      body: args.message || null,
      payload: sanitizedPayload(args.payload),
      status: 'received',
    })
    .select('id')
    .single()

  if (error) {
    if (error.code === '23505') return { id: '', duplicate: true }
    throw error
  }

  return { id: data.id, duplicate: false }
}

export async function updateMessageStatus(
  supabase: AdminClient,
  messageLogId: string,
  status: string,
  extra: Record<string, unknown> = {},
) {
  const payload: Record<string, unknown> = { status, ...extra }
  if (status === 'processed') payload.processed_at = new Date().toISOString()
  await supabase.from('message_logs').update(payload).eq('id', messageLogId)
}

export async function attachMessageToAccount(
  supabase: AdminClient,
  messageLogId: string,
  accountId: string,
) {
  await supabase.from('message_logs').update({ account_id: accountId }).eq('id', messageLogId)
}

export async function replyAndLog(
  supabase: AdminClient,
  args: {
    accountId?: string | null
    phoneE164: string
    message: string
    inboundMessageLogId: string
    inboxId?: string | number | null
  },
) {
  const result = await sendFonnteMessage({
    phoneE164: args.phoneE164,
    message: args.message,
    inboxId: args.inboxId,
  })

  const dedupeKey = `outbound:${args.inboundMessageLogId}:${await sha256Hex(args.message)}`
  const { error } = await supabase.from('message_logs').insert({
    account_id: args.accountId || null,
    phone_e164: args.phoneE164,
    provider: 'fonnte',
    provider_message_id: null,
    dedupe_key: dedupeKey,
    direction: 'outbound',
    message_type: 'text',
    body: args.message,
    payload: { fonnte_response: result, reply_to: args.inboundMessageLogId },
    status: 'sent',
    processed_at: new Date().toISOString(),
  })

  if (error && error.code !== '23505') console.error('outbound message log failed:', error)
}
