'use client'

import { Fragment, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { BellRing } from 'lucide-react'
import { APP_VERSION_KEY, appRelease, isOlder } from '@/lib/app-release'
import { isOn, KINDS, type NotificationPrefs, toggle } from '@/lib/notification-prefs'
import { disablePush, enablePush, pushOn, pushSupported, syncPush, testPush } from '@/lib/push'
import { createClient } from '@/lib/supabase/client'

/** Versi pertama yang bisa menampilkan notifikasi atas nama aplikasi sendiri. */
const FIRST_VERSION = '1.1.0'
const noSubscription = () => () => undefined
const clock = (hour: number) => `${String(hour).padStart(2, '0')}.00`

function Switch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled?: boolean; onChange: () => void }) {
  return <label className="notif-switch">
    <input className="settings-toggle-input" type="checkbox" role="switch" checked={on} disabled={disabled} onChange={onChange} aria-label={label}/>
    <span className="settings-toggle-ui" aria-hidden="true"><span/></span>
  </label>
}

function Hour({ id, label, text, value, from, to, onChange }: { id: string; label: string; text?: string; value: number; from: number; to: number; onChange: (hour: number) => void }) {
  return <div className="notif-row">
    <label htmlFor={id}><strong>{label}</strong>{text ? <small>{text}</small> : null}</label>
    <select id={id} className="select" value={value} onChange={(event) => onChange(Number(event.target.value))}>
      {Array.from({ length: to - from + 1 }, (_, i) => <option key={i} value={from + i}>{clock(from + i)}</option>)}
    </select>
  </div>
}

export function NotificationSettings({ accountId, initial }: { accountId: string; initial: NotificationPrefs }) {
  const supabase = useMemo(() => createClient(), [])
  const [prefs, setPrefs] = useState(initial)
  const [device, setDevice] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; ok?: boolean } | null>(null)
  const supported = useSyncExternalStore(noSubscription, pushSupported, () => true)
  const installed = useSyncExternalStore(noSubscription, () => sessionStorage.getItem(APP_VERSION_KEY), () => null)
  const outdated = Boolean(installed && isOlder(installed, FIRST_VERSION))

  useEffect(() => {
    void pushOn().then((on) => { setDevice(on); return syncPush(true) }).catch(() => undefined)
  }, [])

  async function save(patch: Partial<NotificationPrefs>) {
    const before = Object.fromEntries(Object.keys(patch).map((key) => [key, prefs[key as keyof NotificationPrefs]]))
    setMessage(null)
    setPrefs((old) => ({ ...old, ...patch }))
    const { error } = await supabase.from('notification_preferences').upsert({ account_id: accountId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
    if (!error) return true
    setPrefs((old) => ({ ...old, ...before }))
    setMessage({ text: 'Belum tersimpan. Periksa internet, lalu coba lagi.' })
    return false
  }

  async function run(work: () => Promise<void>, done?: string) {
    setBusy(true)
    setMessage(null)
    try {
      await work()
      if (done) setMessage({ text: done, ok: true })
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : 'Gagal. Coba lagi.' })
    } finally {
      setDevice(await pushOn().catch(() => false))
      setBusy(false)
    }
  }

  const active = device && prefs.push_enabled
  function switchDevice() {
    if (active) return run(disablePush)
    return run(async () => {
      if (!device) await enablePush()
      if (!prefs.push_enabled) await save({ push_enabled: true })
    }, 'Notifikasi menyala di perangkat ini.')
  }

  return <section className="card panel settings-notification-panel" aria-labelledby="notifikasi">
    <div className="settings-notification-head"><span className="settings-notification-icon"><BellRing size={18}/></span><div><h2 className="section-title" id="notifikasi">Notifikasi</h2><p className="muted">Pilih yang mau diterima, dan lewat mana.</p></div></div>

    <div className="notif-row notif-device">
      <span><strong>Notifikasi di perangkat ini</strong><small>{!supported ? 'Browser ini belum mendukung.' : outdated ? `Perlu aplikasi versi ${FIRST_VERSION}.` : active ? 'Menyala' : 'Mati'}</small></span>
      {outdated
        ? <a className="btn btn-primary" href={appRelease.file} download>Perbarui</a>
        : supported ? <Switch on={active} label="Notifikasi di perangkat ini" disabled={busy} onChange={() => void switchDevice()}/> : null}
    </div>
    <div role="status">{message ? <p className={`notif-message${message.ok ? ' ok' : ''}`}>{message.text}</p> : null}</div>

    <div className="notif-grid">
      <span className="notif-head">Jenis</span><span className="notif-head">Aplikasi</span><span className="notif-head">WhatsApp</span>
      {KINDS.map(({ icon, name, text, app, whatsapp }) => <Fragment key={app}>
        <div className="notif-name"><span aria-hidden="true">{icon}</span><span><strong>{name}</strong><small>{text}</small></span></div>
        <div className={`notif-cell${active ? '' : ' notif-off'}`}><Switch on={active && prefs[app]} disabled={!active} label={`${name} lewat aplikasi`} onChange={() => void save(toggle(prefs, app, 'app'))}/></div>
        <div className="notif-cell">{whatsapp ? <Switch on={isOn(prefs, whatsapp, 'whatsapp')} label={`${name} lewat WhatsApp`} onChange={() => void save(toggle(prefs, whatsapp, 'whatsapp'))}/> : <span aria-label="Tidak ada lewat WhatsApp">–</span>}</div>
      </Fragment>)}
    </div>

    {active && prefs.push_reminder ? <Hour id="jam-pengingat" label="Jam pengingat" value={prefs.reminder_hour} from={8} to={20} onChange={(reminder_hour) => void save({ reminder_hour })}/> : null}
    {(active && prefs.push_daily) || isOn(prefs, 'daily_summary', 'whatsapp') ? <Hour id="jam-ringkasan" label="Jam ringkasan harian" value={prefs.daily_summary_hour} from={0} to={23} onChange={(daily_summary_hour) => void save({ daily_summary_hour })}/> : null}
    {active ? <>
      <div className="notif-row"><span><strong>Tampilkan nominal</strong><small>{prefs.push_amounts ? 'Angka terlihat di layar kunci' : 'Angka tidak terlihat di layar kunci'}</small></span><Switch on={prefs.push_amounts} label="Tampilkan nominal" onChange={() => void save({ push_amounts: !prefs.push_amounts })}/></div>
      <div className="notif-row"><strong>Coba kirim notifikasi</strong><button className="btn btn-secondary" type="button" disabled={busy} onClick={() => void run(testPush, 'Terkirim. Kalau belum muncul, periksa izin notifikasi di setelan HP.')}>Kirim</button></div>
    </> : null}
    <p className="notif-foot">🌙 Tidak ada notifikasi pukul 21.00–08.00, kecuali ringkasan harian di jam yang kamu pilih.</p>
  </section>
}
