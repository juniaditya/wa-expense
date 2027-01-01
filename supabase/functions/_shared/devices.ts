import type { AdminClient } from './supabase.ts'

export type Device = { id: string; endpoint: string; p256dh: string; auth: string; tested_at?: string | null }
/** ttl dalam detik: lewat dari itu, HP yang mati tidak lagi menerimanya. */
export type PushMessage = { title: string; body: string; url: string; tag: string; ttl: number; urgent?: boolean }
export type Push = (device: Device, message: PushMessage) => Promise<'sent' | 'gone'>

const MAX_DEVICES = 10
/** Server hanya boleh mengirim ke layanan resmi browser, bukan ke alamat yang ditulis orang. */
const SERVICES = ['fcm.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com']

export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2000 || !URL.canParse(value)) return false
  const url = new URL(value)
  return url.protocol === 'https:' && !url.port && !url.username && !url.password
    && SERVICES.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))
}

// deno-lint-ignore no-explicit-any
export function readSubscription(raw: any): Omit<Device, 'id' | 'tested_at'> | null {
  const { p256dh, auth } = raw?.keys || {}
  const key = (value: unknown, length: number) => typeof value === 'string' && /^[\w-]+=*$/.test(value) && value.replace(/=+$/, '').length === length
  return isPushEndpoint(raw?.endpoint) && key(p256dh, 87) && key(auth, 22) ? { endpoint: raw.endpoint, p256dh, auth } : null
}

export async function loadDevices(supabase: AdminClient, accountId: string): Promise<Device[]> {
  const { data, error } = await supabase.from('push_subscriptions').select('id,endpoint,p256dh,auth,tested_at')
    .eq('account_id', accountId).order('updated_at', { ascending: false }).limit(50)
  if (error) throw error
  return data || []
}

export async function saveDevice(supabase: AdminClient, accountId: string, device: Omit<Device, 'id' | 'tested_at'>) {
  const { error } = await supabase.from('push_subscriptions')
    .upsert({ ...device, account_id: accountId, updated_at: new Date().toISOString() }, { onConflict: 'endpoint' })
  if (error) throw error
  const extra = (await loadDevices(supabase, accountId)).slice(MAX_DEVICES)
  if (extra.length) await dropDevices(supabase, extra.map((item) => item.id))
}

export async function dropDevices(supabase: AdminClient, ids: string[]) {
  const { error } = await supabase.from('push_subscriptions').delete().in('id', ids)
  if (error) throw error
}

/** Berhasil bila paling sedikit satu perangkat menerima. Perangkat yang sudah tidak ada dihapus. */
export async function pushAll(supabase: AdminClient, devices: Device[], message: PushMessage, push: Push) {
  const results = await Promise.allSettled(devices.map((device) => push(device, message)))
  const gone = devices.filter((_, i) => { const result = results[i]; return result.status === 'fulfilled' && result.value === 'gone' })
  if (gone.length) await dropDevices(supabase, gone.map((device) => device.id))
  if (results.some((result) => result.status === 'fulfilled' && result.value === 'sent')) return
  const failed = results.find((result) => result.status === 'rejected')
  throw failed ? failed.reason : new Error('Tidak ada perangkat yang aktif.')
}
