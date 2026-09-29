import { createAdminClient } from '../_shared/supabase.ts'
import { findAccountContextByAuthUserId } from '../_shared/account.ts'
import { handleKnownCommands } from '../_shared/commands.ts'
import { processTransactionMessage } from '../_shared/transaction.ts'
import { normalizeRuleText } from '../_shared/normalize.ts'
import { hasAmountLikeToken } from '../_shared/amount.ts'
import { todayYmd } from '../_shared/date.ts'
import { readReceiptImage, transcribeVoice } from '../_shared/media.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function readableError(error: unknown) {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object') {
    const value = error as Record<string, unknown>
    const parts = [value.message, value.details, value.hint, value.code ? `code=${value.code}` : null]
      .filter(Boolean)
      .map(String)
    if (parts.length) return parts.join(' | ')
  }
  return String(error)
}

function structuredDump(message: string) {
  const text = String(message || '').trim()
  const lines = text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  const tableLines = lines.filter((x) => x.startsWith('|') && x.endsWith('|')).length
  return text.includes('```') || tableLines >= 2 || (text.length >= 250 && (text.match(/\|/g) || []).length >= 6)
}

async function insertOutbound(
  supabase: ReturnType<typeof createAdminClient>,
  args: { accountId: string; phoneE164: string; inboundId: string; reply: string },
) {
  const { error } = await supabase.from('message_logs').insert({
    account_id: args.accountId,
    phone_e164: args.phoneE164,
    provider: 'web',
    provider_message_id: null,
    dedupe_key: `web-out:${args.inboundId}:${crypto.randomUUID()}`,
    direction: 'outbound',
    message_type: 'text',
    body: args.reply,
    payload: { channel: 'web', reply_to: args.inboundId },
    status: 'sent',
    processed_at: new Date().toISOString(),
  })
  if (error) throw error
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const supabase = createAdminClient()
  let inboundId = ''
  let accountId = ''
  let phoneE164 = ''

  try {
    const authHeader = req.headers.get('Authorization') || ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : ''
    if (!token) return json({ error: 'Unauthorized' }, 401)

    const { data: authData, error: authError } = await supabase.auth.getUser(token)
    if (authError || !authData.user) return json({ error: 'Unauthorized' }, 401)

    const account = await findAccountContextByAuthUserId(supabase, authData.user.id)
    if (!account || account.account.status !== 'active') return json({ error: 'Account not found' }, 403)
    accountId = account.account.id
    phoneE164 = account.phone.phone_e164

    const body = await req.json()
    const type = String(body?.type || 'text')
    const text = String(body?.text || '').trim()
    const storagePath = String(body?.storagePath || '').trim()
    const mimeType = String(body?.mimeType || '').trim()

    if (!['text', 'image', 'audio'].includes(type)) return json({ error: 'Tipe pesan tidak didukung.' }, 400)
    if (type === 'text' && !text) return json({ error: 'Pesan kosong.' }, 400)
    if (type !== 'text' && !storagePath) return json({ error: 'Media belum diunggah.' }, 400)
    if (storagePath && !storagePath.startsWith(`${authData.user.id}/`)) return json({ error: 'Media path tidak valid.' }, 403)

    const { data: inbound, error: inboundError } = await supabase
      .from('message_logs')
      .insert({
        account_id: accountId,
        phone_e164: phoneE164,
        provider: 'web',
        provider_message_id: null,
        dedupe_key: `web-in:${crypto.randomUUID()}`,
        direction: 'inbound',
        message_type: type,
        body: text || (type === 'image' ? 'Foto struk' : 'Voice note'),
        payload: { channel: 'web', storage_path: storagePath || null, mime_type: mimeType || null },
        status: 'processing',
      })
      .select('id')
      .single()
    if (inboundError) throw inboundError
    inboundId = inbound.id

    let engineText = text
    let extracted: Record<string, unknown> | null = null

    if (type === 'audio') {
      const { data: media, error: mediaError } = await supabase.storage.from('chat-media').download(storagePath)
      if (mediaError || !media) throw mediaError || new Error('Voice note tidak dapat diunduh.')
      engineText = await transcribeVoice(supabase, {
        accountId,
        messageLogId: inboundId,
        blob: media,
        filename: storagePath.split('/').pop() || 'voice.webm',
      })
      await supabase.from('message_logs').update({
        body: engineText,
        payload: { channel: 'web', storage_path: storagePath, mime_type: mimeType, transcription: engineText },
      }).eq('id', inboundId)
    }

    if (type === 'image') {
      const { data: signed, error: signedError } = await supabase.storage.from('chat-media').createSignedUrl(storagePath, 300)
      if (signedError || !signed?.signedUrl) throw signedError || new Error('Foto tidak dapat dibaca.')
      const vision = await readReceiptImage(supabase, {
        accountId,
        messageLogId: inboundId,
        signedUrl: signed.signedUrl,
        activeCurrency: account.activeCurrency,
        today: todayYmd(account.account.timezone),
      })
      engineText = vision.engineText
      extracted = vision.extracted
      await supabase.from('message_logs').update({
        body: text || String((extracted as any)?.merchant || 'Foto struk'),
        payload: { channel: 'web', storage_path: storagePath, mime_type: mimeType, extracted },
      }).eq('id', inboundId)
    }

    const command = await handleKnownCommands(supabase, {
      account,
      message: engineText,
      messageLogId: inboundId,
    })

    let reply = ''
    if (command.handled) {
      reply = command.reply || 'OK'
    } else if (structuredDump(engineText)) {
      reply = 'Pesan terlihat seperti tabel, log, atau potongan kode sehingga tidak saya catat sebagai pengeluaran.'
    } else {
      const normalized = normalizeRuleText(engineText)
      const looksTransactional = hasAmountLikeToken(engineText) || /\b(?:beli|bayar|habis|makan|belanja|transfer)\b/.test(normalized)
      if (!looksTransactional) {
        reply = 'Saya belum membaca itu sebagai pengeluaran. Contoh: "sate 15k", atau kirim foto struk / voice note.'
      } else {
        const result = await processTransactionMessage(supabase, {
          account,
          message: engineText,
          messageLogId: inboundId,
        })
        reply = result.reply
      }
    }

    await insertOutbound(supabase, { accountId, phoneE164, inboundId, reply })
    await supabase.from('message_logs').update({ status: 'processed', processed_at: new Date().toISOString() }).eq('id', inboundId)

    return json({ ok: true, reply, resolvedText: engineText, extracted, inboundMessageId: inboundId })
  } catch (error) {
    const message = readableError(error)
    console.error('web-chat failed:', error)
    if (inboundId) {
      await supabase.from('message_logs').update({ status: 'failed', error_text: message }).eq('id', inboundId)
      if (accountId && phoneE164) {
        try {
          await insertOutbound(supabase, {
            accountId,
            phoneE164,
            inboundId,
            reply: `⚠️ Pesan belum berhasil diproses.\n${message}`,
          })
        } catch (_) {}
      }
    }
    return json({ error: message }, 400)
  }
})
