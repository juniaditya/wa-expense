import { buildPushPayload } from 'npm:@block65/webcrypto-web-push@2.0.0'
import { type Device, isPushEndpoint, type Push, type PushMessage } from './devices.ts'
import { NOTIFY } from './notification-config.ts'

/** null bila kunci pengirim belum dipasang; notifikasi aplikasi dilewati dan WhatsApp tetap jalan. */
export function pushSender(): Push | null {
  const vapid = { subject: NOTIFY.dashboardUrl(), publicKey: NOTIFY.pushPublicKey(), privateKey: NOTIFY.pushPrivateKey() }
  if (!vapid.subject || !vapid.publicKey || !vapid.privateKey) return null
  return async (device: Device, message: PushMessage) => {
    if (!isPushEndpoint(device.endpoint)) return 'gone'
    const { ttl, urgent, ...data } = message
    const { headers, body, method } = await buildPushPayload(
      { data, options: { ttl, urgency: urgent ? 'high' : 'normal' } },
      { endpoint: device.endpoint, expirationTime: null, keys: { p256dh: device.p256dh, auth: device.auth } },
      vapid,
    )
    const { 'content-length': _length, ...rest } = headers
    const response = await fetch(device.endpoint, { method: method.toUpperCase(), headers: rest, body, redirect: 'manual', signal: AbortSignal.timeout(10_000) })
    const detail = await response.text()
    if (response.ok) return 'sent'
    if (response.status === 404 || response.status === 410) return 'gone'
    throw new Error(`Push ${response.status}: ${detail.slice(0, 200)}`)
  }
}
