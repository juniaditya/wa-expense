'use client'

import { useSyncExternalStore } from 'react'
import { Download, Smartphone } from 'lucide-react'
import { APP_VERSION_KEY, appRelease, isOlder } from '@/lib/app-release'

const noSubscription = () => () => undefined

export function AppCard() {
  const installed = useSyncExternalStore(noSubscription, () => sessionStorage.getItem(APP_VERSION_KEY), () => null)
  const outdated = installed ? isOlder(installed, appRelease.version) : false
  const size = (appRelease.bytes / 1024 / 1024).toLocaleString('id-ID', { maximumFractionDigits: 1 })

  return <section className="card panel settings-app">
    <div className="settings-notification-head">
      <span className="settings-notification-icon"><Smartphone size={18}/></span>
      <div>
        <h2 className="section-title">Aplikasi Android</h2>
        <p className="muted">{installed
          ? outdated ? `Versi ${appRelease.version} sudah ada. Terpasang: ${installed}.` : `Versi ${installed}, sudah terbaru.`
          : `Versi ${appRelease.version} · ${size} MB`}</p>
      </div>
    </div>
    {(!installed || outdated) && <a className="btn btn-primary settings-app-download" href={appRelease.file} download>
      <Download size={17}/>{outdated ? 'Perbarui' : 'Unduh aplikasi'}
    </a>}
  </section>
}
