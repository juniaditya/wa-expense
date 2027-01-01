import { readableError } from '../_shared/delivery.ts'
import { dropDevices, loadDevices, readSubscription, saveDevice } from '../_shared/devices.ts'
import { NOTIFY } from '../_shared/notification-config.ts'
import { pushSender } from '../_shared/push-send.ts'
import { createAdminClient } from '../_shared/supabase.ts'

const TEST_EVERY_MS = 10_000
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } })

/** Mendaftarkan, menghapus, dan mencoba perangkat milik akun yang sedang masuk. */
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const supabase = createAdminClient()
  try {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer /, '')
    const { data: auth, error: authError } = token ? await supabase.auth.getUser(token) : { data: null, error: true }
    if (authError || !auth?.user) return json({ error: 'Unauthorized' }, 401)
    const { data: account, error } = await supabase.from('accounts').select('id').eq('auth_user_id', auth.user.id).eq('status', 'active').maybeSingle()
    if (error) throw error
    if (!account) return json({ error: 'Account not found' }, 403)

    const body = await req.json().catch(() => null)
    if (body?.action === 'key') {
      return pushSender() ? json({ key: NOTIFY.pushPublicKey() }) : json({ error: 'Notifikasi aplikasi belum aktif.' }, 503)
    }
    if (body?.action === 'subscribe') {
      const device = readSubscription(body.subscription)
      if (!device) return json({ error: 'Browser ini belum didukung.' }, 400)
      await saveDevice(supabase, account.id, device)
      return json({ ok: true })
    }
    const device = (await loadDevices(supabase, account.id)).find((item) => item.endpoint === body?.endpoint)
    if (body?.action === 'unsubscribe') {
      if (device) await dropDevices(supabase, [device.id])
      return json({ ok: true })
    }
    if (body?.action === 'test') {
      const send = pushSender()
      if (!send || !device) return json({ error: 'Notifikasi di perangkat ini belum menyala.' }, 400)
      if (device.tested_at && Date.now() - Date.parse(device.tested_at) < TEST_EVERY_MS) return json({ error: 'Tunggu 10 detik, lalu coba lagi.' }, 429)
      const { error: stampError } = await supabase.from('push_subscriptions').update({ tested_at: new Date().toISOString() }).eq('id', device.id)
      if (stampError) throw stampError
      const result = await send(device, { title: '✅ Notifikasi sudah jalan', body: 'Nanti muncul seperti ini.', url: '/dashboard/settings', tag: 'test', ttl: 60, urgent: true })
      if (result === 'sent') return json({ ok: true })
      await dropDevices(supabase, [device.id])
      return json({ error: 'Izin perangkat ini sudah berakhir. Matikan lalu nyalakan lagi.' }, 410)
    }
    return json({ error: 'Tidak dikenal.' }, 400)
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', message: 'push failed', error: readableError(error) }))
    return json({ error: 'Gagal. Coba lagi sebentar.' }, 500)
  }
})
