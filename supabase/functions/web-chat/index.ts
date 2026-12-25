import { createAdminClient } from '../_shared/supabase.ts'
import { findAccountContextByAuthUserId } from '../_shared/account.ts'
import { handleKnownCommands } from '../_shared/commands.ts'
import { processTransactionMessage } from '../_shared/transaction.ts'
import { normalizeRuleText } from '../_shared/normalize.ts'
import { hasAmountLikeToken } from '../_shared/amount.ts'
import { todayYmd } from '../_shared/date.ts'
import { readReceiptImage, transcribeVoice } from '../_shared/media.ts'
import { APP } from '../_shared/config.ts'
import { prepareCorrectionFromDashboard } from '../_shared/corrections.ts'
import { formatNominalMissing, formatProcessingFailure } from '../_shared/response-formatters.ts'
import { deleteBudgetFromDashboard, setBudgetFromDashboard } from '../_shared/budgets.ts'


// WA Expense v1.12: contextual quick replies.
// The bot still sends plain-text numbered options to WhatsApp. Web Chat receives
// the same reply plus structured quick-reply metadata so the UI can render buttons.
type QuickReply = {
  label: string
  value: string
  tone?: 'default' | 'danger'
}

function quickRepliesFromReply(reply: string): QuickReply[] {
  const result: QuickReply[] = []
  const seen = new Set<string>()

  const add = (label: string, value: string, tone: QuickReply['tone'] = 'default') => {
    const cleanValue = String(value || '').trim()
    const cleanLabel = String(label || '').replace(/\*/g, '').trim()
    if (!cleanValue || !cleanLabel || seen.has(cleanValue.toLowerCase())) return
    seen.add(cleanValue.toLowerCase())
    result.push({
      label: cleanLabel.slice(0, 72),
      value: cleanValue,
      tone,
    })
  }

  for (const rawLine of String(reply || '').split(/\r?\n/)) {
    const line = rawLine.replace(/\*/g, '').trim()
    const numbered = line.match(/^(\d{1,2})\s*(?:·|\.|\)|-)\s*(.+)$/)
    if (!numbered) continue
    const label = numbered[2].trim()
    add(label, numbered[1], /\bhapus\b|\bdelete\b/i.test(label) ? 'danger' : 'default')
  }

  if (/\*?SEMUA\*?/i.test(reply)) add('Semua', 'SEMUA', 'danger')
  if (/\*?BATAL\*?/i.test(reply)) add('Batal', 'BATAL')

  if (!result.length && /^✅\s+\*(?:Tercatat|\d+\s+transaksi\s+tercatat)\*/im.test(reply)) {
    add('Batalkan terakhir', 'undo')
    add('Koreksi terakhir', 'edit terakhir')
    add('Lihat hari ini', 'pengeluaran hari ini')
  }

  return result.slice(0, 8)
}

const WEB_RATE_LIMIT_PER_MINUTE = 30
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_AUDIO_BYTES = 20 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

async function checkWebRateLimit(
  supabase: ReturnType<typeof createAdminClient>,
  accountId: string,
) {
  const since = new Date(Date.now() - 60_000).toISOString()
  const { count, error } = await supabase
    .from('message_logs')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .eq('provider', 'web')
    .eq('direction', 'inbound')
    .gte('created_at', since)
  if (error) throw error
  return Number(count || 0) < WEB_RATE_LIMIT_PER_MINUTE
}

async function mediaObjectSize(
  supabase: ReturnType<typeof createAdminClient>,
  storagePath: string,
) {
  const slash = storagePath.lastIndexOf('/')
  if (slash < 1) return null
  const folder = storagePath.slice(0, slash)
  const filename = storagePath.slice(slash + 1)
  const { data, error } = await supabase.storage.from('chat-media').list(folder, {
    limit: 10,
    search: filename,
  })
  if (error) throw error
  const row = (data || []).find((item: any) => item.name === filename) as any
  const size = Number(row?.metadata?.size ?? row?.metadata?.contentLength ?? NaN)
  return Number.isFinite(size) ? size : null
}

const DASHBOARD_ACTIONS: Record<string, string | undefined> = {
  select_transaction: 'Koreksi transaksi dari Analitik',
  set_budget: 'Atur budget dari halaman Budget',
  delete_budget: 'Hapus budget dari halaman Budget',
}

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
  args: {
    accountId: string
    phoneE164: string
    inboundId: string
    reply: string
    quickReplies?: QuickReply[]
  },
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
    payload: {
      channel: 'web',
      reply_to: args.inboundId,
      quick_replies: args.quickReplies || [],
    },
    status: 'sent',
    processed_at: new Date().toISOString(),
  })
  if (error) throw error
}

Deno.serve(async (req) => {
  const started = Date.now()
  const requestId = crypto.randomUUID()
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

    if (!(await checkWebRateLimit(supabase, accountId))) {
      console.warn(JSON.stringify({ level: 'warn', message: 'web-chat rate limited', requestId, accountId }))
      return json({ error: 'Terlalu banyak pesan dalam waktu singkat. Coba lagi sebentar.' }, 429)
    }

    const body = await req.json()
    const type = String(body?.type || 'text')
    const text = String(body?.text || '').trim()
    const storagePath = String(body?.storagePath || '').trim()
    const mimeType = String(body?.mimeType || '').trim()
    const transactionId = String(body?.transactionId || '').trim()

    if (!['text', 'image', 'audio', 'select_transaction', 'set_budget', 'delete_budget'].includes(type)) return json({ error: 'Tipe pesan tidak didukung.' }, 400)
    if (type === 'text' && !text) return json({ error: 'Pesan kosong.' }, 400)
    if (type === 'select_transaction' && !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(transactionId)) return json({ error: 'Transaction ID tidak valid.' }, 400)
    if (text.length > APP.maxMessageLength()) return json({ error: `Pesan terlalu panjang. Maksimal ${APP.maxMessageLength()} karakter.` }, 400)
    if (['image', 'audio'].includes(type) && !storagePath) return json({ error: 'Media belum diunggah.' }, 400)
    if (storagePath && !storagePath.startsWith(`${authData.user.id}/`)) return json({ error: 'Media path tidak valid.' }, 403)
    if (type === 'image' && !ALLOWED_IMAGE_TYPES.has(mimeType)) return json({ error: 'Format foto harus JPG, PNG, atau WebP.' }, 400)
    if (type === 'audio' && mimeType && !mimeType.startsWith('audio/')) return json({ error: 'Format voice note tidak valid.' }, 400)
    if (['image', 'audio'].includes(type)) {
      const objectSize = await mediaObjectSize(supabase, storagePath)
      const maxBytes = type === 'image' ? MAX_IMAGE_BYTES : MAX_AUDIO_BYTES
      if (objectSize !== null && objectSize > maxBytes) {
        return json({ error: `Media terlalu besar. Maksimal ${Math.round(maxBytes / 1024 / 1024)} MB.` }, 413)
      }
    }

    const dashboardAction = DASHBOARD_ACTIONS[type]
    const { data: inbound, error: inboundError } = await supabase
      .from('message_logs')
      .insert({
        account_id: accountId,
        phone_e164: phoneE164,
        provider: 'web',
        provider_message_id: null,
        dedupe_key: `web-in:${crypto.randomUUID()}`,
        direction: 'inbound',
        message_type: dashboardAction ? 'text' : type,
        body: dashboardAction || (text || (type === 'image' ? 'Foto struk' : 'Voice note')),
        payload: { channel: 'web', storage_path: storagePath || null, mime_type: mimeType || null, transaction_id: transactionId || null },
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

    let reply = ''
    if (type === 'select_transaction') {
      reply = await prepareCorrectionFromDashboard(supabase, account, transactionId)
    } else if (type === 'set_budget') {
      reply = await setBudgetFromDashboard(supabase, account, body)
    } else if (type === 'delete_budget') {
      reply = await deleteBudgetFromDashboard(supabase, account, body)
    } else {
      const command = await handleKnownCommands(supabase, {
        account,
        message: engineText,
        messageLogId: inboundId,
      })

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
    }

    const quickReplies = quickRepliesFromReply(reply)
    await insertOutbound(supabase, { accountId, phoneE164, inboundId, reply, quickReplies })
    await supabase.from('message_logs').update({ status: 'processed', processed_at: new Date().toISOString() }).eq('id', inboundId)

    console.log(JSON.stringify({
      level: 'info', message: 'web-chat completed', requestId, accountId, type,
      quickReplyCount: quickReplies.length,
      durationMs: Date.now() - started,
    }))
    return json({
      ok: true,
      reply,
      quickReplies,
      resolvedText: engineText,
      extracted,
      inboundMessageId: inboundId,
    })
  } catch (error) {
    const message = readableError(error)
    const userReply = /Nominal transaksi tidak dapat dibaca/i.test(message)
      ? formatNominalMissing()
      : formatProcessingFailure()

    console.error(JSON.stringify({ level: 'error', message: 'web-chat failed', requestId, accountId: accountId || null, error: message, durationMs: Date.now() - started }))
    if (inboundId) {
      await supabase.from('message_logs').update({ status: 'failed', error_text: message }).eq('id', inboundId)
      if (accountId && phoneE164) {
        try {
          await insertOutbound(supabase, {
            accountId,
            phoneE164,
            inboundId,
            reply: userReply,
          })
        } catch (_) {}
      }
    }
    return json({ error: userReply }, 400)
  }
})
