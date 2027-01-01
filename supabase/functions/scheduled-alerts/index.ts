import { runAlerts } from '../_shared/alerts.ts'
import { readableError } from '../_shared/delivery.ts'
import { NOTIFY } from '../_shared/notification-config.ts'
import { pushSender } from '../_shared/push-send.ts'
import { createAdminClient } from '../_shared/supabase.ts'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

async function sendWhatsApp(target: string, message: string) {
  const token = NOTIFY.fonnteToken()
  if (!token) throw new Error('FONNTE_TOKEN belum diatur.')

  const form = new FormData()
  form.set('target', target)
  form.set('message', message)
  form.set('countryCode', '0')

  const response = await fetch(NOTIFY.fonnteSendUrl(), {
    method: 'POST',
    headers: { Authorization: token },
    body: form,
  })

  const raw = await response.text()
  // deno-lint-ignore no-explicit-any
  let payload: any = null
  try { payload = raw ? JSON.parse(raw) : null } catch { payload = { raw } }

  if (!response.ok || payload?.status === false) {
    throw new Error(`Fonnte gagal: ${payload?.reason || payload?.detail || raw || response.status}`)
  }
}

Deno.serve(async (req) => {
  const started = Date.now()
  const requestId = crypto.randomUUID()

  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const expected = NOTIFY.cronSecret()
  const received = req.headers.get('x-cron-secret') || ''
  if (!expected || received !== expected) return json({ error: 'Unauthorized' }, 401)

  try {
    const result = await runAlerts(createAdminClient(), sendWhatsApp, pushSender())
    console.log(JSON.stringify({
      level: 'info', message: 'scheduled-alerts completed', requestId,
      ...result, errors: result.errors.length, durationMs: Date.now() - started,
    }))
    return json({ ok: true, ...result })
  } catch (error) {
    console.error(JSON.stringify({
      level: 'error', message: 'scheduled-alerts failed', requestId,
      error: readableError(error), durationMs: Date.now() - started,
    }))
    return json({ error: readableError(error) }, 500)
  }
})
