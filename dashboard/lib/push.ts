import { createClient } from '@/lib/supabase/client'

const SYNCED = 'wa-expense-push-sync'
const DAY = 86_400_000

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

async function call(body: Record<string, unknown>) {
  const { data, error } = await createClient().functions.invoke('push', { body })
  if (!error) return data
  const detail = await (error.context as Response | undefined)?.json?.().catch(() => null)
  throw new Error(detail?.error || 'Gagal. Periksa internet, lalu coba lagi.')
}

const current = async () => pushSupported() ? (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) || null : null

export async function pushOn() {
  return pushSupported() && Notification.permission === 'granted' && Boolean(await current())
}

/** Harus dipanggil dari ketukan, karena browser meminta izin di sini. */
export async function enablePush() {
  const permission = await Notification.requestPermission()
  if (permission === 'denied') throw new Error('Izinnya ditolak. Buka setelan HP, pilih WA Expense, lalu izinkan notifikasi.')
  if (permission !== 'granted') throw new Error('Izinkan notifikasi dulu supaya bisa dinyalakan.')
  const { key } = await call({ action: 'key' })
  const registration = await navigator.serviceWorker.ready
  const subscribe = () => registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  // Langganan lama dengan kunci lain harus dilepas dulu.
  const subscription = await subscribe().catch(async (error) => {
    const old = await registration.pushManager.getSubscription()
    if (!old) throw error
    await old.unsubscribe()
    return subscribe()
  })
  try {
    await call({ action: 'subscribe', subscription: subscription.toJSON() })
  } catch (error) {
    // Tanpa server, notifikasi tidak akan pernah datang, jadi jangan terlihat menyala.
    await subscription.unsubscribe()
    throw error
  }
}

export async function disablePush() {
  const subscription = await current()
  if (!subscription) return
  // Kalau server tidak terjangkau, melepas di HP saja sudah cukup untuk menghentikannya.
  await Promise.allSettled([call({ action: 'unsubscribe', endpoint: subscription.endpoint }), subscription.unsubscribe()])
}

export async function testPush() {
  const subscription = await current()
  if (!subscription) throw new Error('Nyalakan dulu notifikasi di perangkat ini.')
  await call({ action: 'test', endpoint: subscription.endpoint })
}

/** Browser kadang mengganti alamat perangkat, jadi didaftarkan ulang sekali sehari. */
export async function syncPush(force = false) {
  if (!await pushOn() || (!force && Date.now() - Number(localStorage.getItem(SYNCED) || 0) < DAY)) return
  await call({ action: 'subscribe', subscription: (await current())!.toJSON() })
  localStorage.setItem(SYNCED, String(Date.now()))
}
