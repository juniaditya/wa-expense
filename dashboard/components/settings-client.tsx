'use client'
import { useMemo, useState } from 'react'
import { Bell, BellRing, MessageCircleMore } from 'lucide-react'
import { AppCard } from '@/components/app-card'
import { createClient } from '@/lib/supabase/client'
import { maskPhone } from '@/lib/format'

type Phone={id:string;phone_e164:string;label:string|null;is_primary:boolean;is_verified:boolean}
type Currency={currency_code:string;is_active:boolean}
type NotificationPrefs={enabled:boolean;budget_alerts:boolean;daily_summary:boolean;daily_summary_hour:number;weekly_summary:boolean}

function Toggle({checked,onChange,label,description}:{checked:boolean;onChange:(value:boolean)=>void;label:string;description:string}){
  return <label className="settings-toggle-row">
    <span className="settings-toggle-copy"><strong>{label}</strong><small>{description}</small></span>
    <input className="settings-toggle-input" type="checkbox" checked={checked} onChange={e=>onChange(e.target.checked)} aria-label={label}/>
    <span className="settings-toggle-ui" aria-hidden="true"><span/></span>
  </label>
}

export function SettingsClient({accountId,initialUsername,initialTimezone,phones,currencies,initialNotifications}:{accountId:string;initialUsername:string;initialTimezone:string;phones:Phone[];currencies:Currency[];initialNotifications:NotificationPrefs}){
  const supabase=useMemo(()=>createClient(),[])
  const [username,setUsername]=useState(initialUsername)
  const [timezone,setTimezone]=useState(initialTimezone)
  const [password,setPassword]=useState('')
  const [status,setStatus]=useState('')
  const [error,setError]=useState('')
  const [currencyState,setCurrencyState]=useState(currencies)
  const [notifications,setNotifications]=useState(initialNotifications)
  const [savingNotifications,setSavingNotifications]=useState(false)

  async function saveProfile(e:React.FormEvent){e.preventDefault();setError('');setStatus('');const {error}=await supabase.from('accounts').update({username:username.trim(),timezone}).eq('id',accountId);if(error)setError(error.message);else setStatus('Profil diperbarui.')}
  async function setCurrency(code:string){setError('');const {error}=await supabase.rpc('set_active_currency',{p_account_id:accountId,p_currency_code:code});if(error)setError(error.message);else setCurrencyState(currencyState.map(c=>({...c,is_active:c.currency_code===code})))}
  async function changePassword(e:React.FormEvent){e.preventDefault();setError('');setStatus('');if(password.length<8){setError('Password minimal 8 karakter.');return}const {error}=await supabase.auth.updateUser({password});if(error)setError(error.message);else{setPassword('');setStatus('Password berhasil diubah.')}}
  async function saveNotifications(){
    setError('');setStatus('');setSavingNotifications(true)
    const {error}=await supabase.from('notification_preferences').upsert({
      account_id:accountId,
      enabled:notifications.enabled,
      budget_alerts:notifications.budget_alerts,
      daily_summary:notifications.daily_summary,
      daily_summary_hour:notifications.daily_summary_hour,
      weekly_summary:notifications.weekly_summary,
      updated_at:new Date().toISOString(),
    },{onConflict:'account_id'})
    setSavingNotifications(false)
    if(error)setError(error.message);else setStatus('Pengaturan notifikasi disimpan.')
  }

  return <>{(error||status)&&<div className={error?'error-box':'success-box'} style={{marginBottom:16}}>{error||status}</div>}<div className="settings-grid">
    <section className="card panel"><h2 className="section-title">Profil</h2><p className="muted">Identitas dashboard dan zona waktu laporan.</p><form onSubmit={saveProfile}><div className="field"><label>Username</label><input className="input" value={username} onChange={e=>setUsername(e.target.value)} required/></div><div className="field"><label>Timezone</label><select className="select" value={timezone} onChange={e=>setTimezone(e.target.value)}><option>Asia/Jakarta</option><option>Asia/Makassar</option><option>Asia/Jayapura</option><option>Asia/Tokyo</option></select></div><button className="btn btn-primary">Simpan profil</button></form></section>
    <section className="card panel"><h2 className="section-title">Password</h2><p className="muted">Ganti password login dashboard.</p><form onSubmit={changePassword}><div className="field"><label>Password baru</label><input className="input" type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Minimal 8 karakter"/></div><button className="btn btn-primary">Ubah password</button></form></section>
    <section className="card panel"><h2 className="section-title">Nomor WhatsApp</h2><p className="muted">Penambahan nomor tetap dilakukan lewat perintah KODE TAUTKAN di WhatsApp.</p>{phones.map(p=><div className="phone-row" key={p.id}><div><strong>{maskPhone(p.phone_e164)}</strong><div className="muted" style={{fontSize:12}}>{p.label||'Nomor'} · {p.is_verified?'Terverifikasi':'Belum terverifikasi'}</div></div>{p.is_primary&&<span className="badge">Utama</span>}</div>)}</section>
    <section className="card panel"><h2 className="section-title">Mata uang aktif</h2><p className="muted">Transaksi tanpa simbol/suffix memakai currency aktif.</p>{currencyState.map(c=><div className="currency-row" key={c.currency_code}><strong>{c.currency_code}</strong>{c.is_active?<span className="badge">Aktif</span>:<button className="btn btn-secondary" onClick={()=>void setCurrency(c.currency_code)}>Jadikan aktif</button>}</div>)}</section>

    <section className="card panel settings-notification-panel">
      <div className="settings-notification-head"><span className="settings-notification-icon"><BellRing size={18}/></span><div><h2 className="section-title">Notifikasi WhatsApp</h2><p className="muted">Peringatan dikirim ke nomor WhatsApp utama yang terverifikasi.</p></div></div>
      <Toggle checked={notifications.enabled} onChange={value=>setNotifications(v=>({...v,enabled:value}))} label="Aktifkan notifikasi" description="Master switch untuk semua notifikasi otomatis."/>
      <div className={!notifications.enabled?'settings-disabled-group':''}>
        <Toggle checked={notifications.budget_alerts} onChange={value=>setNotifications(v=>({...v,budget_alerts:value}))} label="Peringatan budget" description="Kirim saat budget mencapai 80% dan saat terlampaui."/>
        <Toggle checked={notifications.daily_summary} onChange={value=>setNotifications(v=>({...v,daily_summary:value}))} label="Ringkasan harian" description="Kirim total pengeluaran hari itu satu kali per hari."/>
        {notifications.daily_summary?<div className="settings-summary-time"><label htmlFor="summary-hour">Jam ringkasan</label><select id="summary-hour" className="select" value={notifications.daily_summary_hour} onChange={e=>setNotifications(v=>({...v,daily_summary_hour:Number(e.target.value)}))}>{Array.from({length:24},(_,hour)=><option key={hour} value={hour}>{String(hour).padStart(2,'0')}:00</option>)}</select><small>Mengikuti timezone akun.</small></div>:null}
        <Toggle checked={notifications.weekly_summary} onChange={value=>setNotifications(v=>({...v,weekly_summary:value}))} label="Rekap mingguan" description="Total seminggu, kategori terbesar, dan sisa budget. Tiap Minggu sekitar pukul 19.00."/>
      </div>
      <button className="btn btn-primary settings-notification-save" type="button" disabled={savingNotifications} onClick={()=>void saveNotifications()}>{savingNotifications?'Menyimpan…':'Simpan notifikasi'}</button>
    </section>

    <section className="card panel settings-production-note">
      <div className="settings-notification-head"><span className="settings-notification-icon"><MessageCircleMore size={18}/></span><div><h2 className="section-title">Cara kerja alert</h2><p className="muted">Tiap hal dikirim satu kali. Tidak ada pesan pukul 21.00–08.00, kecuali ringkasan harian di jam yang kamu pilih. Tambah tagihan rutin lewat chat, misalnya “ingatkan kos 1,5jt tiap tanggal 1”.</p></div></div>
      <div className="settings-status-list"><span><Bell size={15}/> Budget 80%</span><span><Bell size={15}/> Budget 100%+</span><span><Bell size={15}/> Tagihan rutin, sehari sebelumnya</span><span><Bell size={15}/> Ringkasan harian dan mingguan opsional</span></div>
    </section>

    <AppCard/>

    <section className="card panel settings-signout">
      <div><h2 className="section-title">Keluar</h2><p className="muted">Akhiri sesi di perangkat ini.</p></div>
      <form action="/auth/signout" method="post"><button className="btn btn-secondary" type="submit">Keluar</button></form>
    </section>
  </div></>
}
