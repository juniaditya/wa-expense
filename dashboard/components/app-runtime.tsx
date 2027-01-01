'use client'

import { useEffect } from 'react'
import { APP_VERSION_KEY } from '@/lib/app-release'
import { syncPush } from '@/lib/push'

/** Memasang halaman offline, dan mengingat versi aplikasi Android yang membuka halaman ini. */
export function AppRuntime() {
  useEffect(() => {
    const version = new URLSearchParams(window.location.search).get('app')
    if (version && /^\d+\.\d+\.\d+$/.test(version)) sessionStorage.setItem(APP_VERSION_KEY, version)
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.register('/sw.js').then(() => window.location.pathname.startsWith('/dashboard') ? syncPush() : undefined).catch(() => undefined)
    }
  }, [])
  return null
}
