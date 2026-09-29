import { APP } from '../_shared/config.ts'
import { createAdminClient } from '../_shared/supabase.ts'
import type { FonntePayload } from '../_shared/types.ts'
import { isLikelyGroup, normalizePhone } from '../_shared/phone.ts'
import { createInboundMessageLog } from '../_shared/messages.ts'
import { processInboundMessage } from '../_shared/processor.ts'

declare const EdgeRuntime: {
  waitUntil(promise: Promise<unknown>): void
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

async function parsePayload(req: Request): Promise<FonntePayload> {
  const contentType = req.headers.get('content-type') || ''

  if (contentType.includes('application/json')) {
    return (await req.json()) as FonntePayload
  }

  if (contentType.includes('multipart/form-data') || contentType.includes('application/x-www-form-urlencoded')) {
    const form = await req.formData()
    const out: FonntePayload = {}
    for (const [key, value] of form.entries()) {
      if (typeof value === 'string') out[key] = value
    }
    return out
  }

  const raw = await req.text()
  if (!raw) return {}
  try {
    return JSON.parse(raw) as FonntePayload
  } catch {
    const params = new URLSearchParams(raw)
    return Object.fromEntries(params.entries()) as FonntePayload
  }
}

function webhookSecret(req: Request, payload: FonntePayload): string {
  const url = new URL(req.url)

  return String(
    payload.secret ??
    payload.secret_key ??
    payload.secretKey ??
    payload.key ??
    url.searchParams.get('key') ??
    ''
  ).trim()
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let result = 0
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return result === 0
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ ok: false, error: 'POST only' }, 405)

  let payload: FonntePayload
  try {
    payload = await parsePayload(req)
  } catch (error) {
    console.error('Invalid webhook body:', error)
    return json({ ok: false, error: 'Invalid payload' }, 400)
  }

  const expectedSecret = APP.fonnteWebhookSecret()
  const receivedSecret = webhookSecret(req, payload)
  if (!receivedSecret || !constantTimeEqual(receivedSecret, expectedSecret)) {
    return json({ ok: false, error: 'Invalid webhook secret' }, 401)
  }

  const expectedDevice = APP.fonnteDeviceNumber()
  if (expectedDevice && String(payload.device || '').replace(/\D/g, '') !== expectedDevice.replace(/\D/g, '')) {
    return json({ ok: false, error: 'Unexpected Fonnte device' }, 401)
  }

  if (isLikelyGroup(payload)) {
    return json({ ok: true, ignored: 'group_message' }, 200)
  }

  const sender = normalizePhone(payload.sender ?? payload.from ?? payload.phone ?? '')
  const message = String(payload.message ?? payload.text ?? payload.body ?? payload.caption ?? '').trim()

  if (!sender) return json({ ok: true, ignored: 'no_sender' }, 200)
  if (message.length > APP.maxMessageLength()) {
    return json({ ok: true, ignored: 'message_too_long' }, 200)
  }

  const supabase = createAdminClient()

  let log
  try {
    log = await createInboundMessageLog(supabase, {
      payload,
      phoneE164: sender,
      message,
    })
  } catch (error) {
    // Database durability step failed, so return non-200 and let Fonnte retry.
    console.error('Failed creating inbound message log:', error)
    return json({ ok: false, error: 'temporary_database_error' }, 503)
  }

  if (log?.duplicate) return json({ ok: true, duplicate: true }, 200)
  if (!log?.id) return json({ ok: false, error: 'message_log_failed' }, 503)

  EdgeRuntime.waitUntil(
    processInboundMessage(supabase, {
      messageLogId: log.id,
      payload,
      phoneE164: sender,
      message,
    }),
  )

  // Important: Fonnte receives 200 immediately. The durable message log already exists.
  return json({ ok: true, accepted: true }, 200)
})
