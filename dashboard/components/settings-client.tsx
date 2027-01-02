'use client'
import { useMemo, useState } from 'react'
import { AppCard } from '@/components/app-card'
import { NotificationSettings } from '@/components/notification-settings'
import { SalarySettings } from '@/components/salary-settings'
import { Ring } from '@/components/loading'
import { SignOutForm } from '@/components/sign-out-form'
import { createClient } from '@/lib/supabase/client'
import { maskPhone } from '@/lib/format'
import type { Salary } from '@/lib/income'
import type { NotificationPrefs } from '@/lib/notification-prefs'

type Phone={id:string;phone_e164:string;label:string|null;is_primary:boolean;is_verified:boolean}
type Currency={currency_code:string;is_active:boolean}

export function SettingsClient({accountId,initialUsername,initialTimezone,phones,currencies,initialSalary,initialNotifications}:{accountId:string;initialUsername:string;initialTimezone:string;phones:Phone[];currencies:Currency[];initialSalary:Salary;initialNotifications:NotificationPrefs}){
  const supabase=useMemo(()=>createClient(),[])
  const [username,setUsername]=useState(initialUsername)
  const [timezone,setTimezone]=useState(initialTimezone)
  const [password,setPassword]=useState('')
  const [status,setStatus]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState('')
  const [currencyState,setCurrencyState]=useState(currencies)

  /** Tombol berputar selama simpan, dan tidak bisa ditekan dua kali. */
  async function run(name:string,work:()=>Promise<void>){if(busy)return;setBusy(name);try{await work()}catch{setError('Tidak tersambung. Coba lagi.')}finally{setBusy('')}}
  async function saveProfile(){setError('');setStatus('');const {error}=await supabase.from('accounts').update({username:username.trim(),timezone}).eq('id',accountId);if(error)setError(error.message);else setStatus('Profil diperbarui.')}
  async function setCurrency(code:string){setError('');const {error}=await supabase.rpc('set_active_currency',{p_account_id:accountId,p_currency_code:code});if(error)setError(error.message);else setCurrencyState(currencyState.map(c=>({...c,is_active:c.currency_code===code})))}
  async function changePassword(){setError('');setStatus('');if(password.length<8){setError('Password minimal 8 karakter.');return}const {error}=await supabase.auth.updateUser({password});if(error)setError(error.message);else{setPassword('');setStatus('Password berhasil diubah.')}}
  return <>{(error||status)&&<div className={error?'error-box':'success-box'} style={{marginBottom:16}}>{error||status}</div>}<div className="settings-grid">
    <section className="card panel"><h2 className="section-title">Profil</h2><p className="muted">Identitas dashboard dan zona waktu laporan.</p><form onSubmit={e=>{e.preventDefault();void run('profile',saveProfile)}}><div className="field"><label>Username</label><input className="input" value={username} onChange={e=>setUsername(e.target.value)} required/></div><div className="field"><label>Timezone</label><select className="select" value={timezone} onChange={e=>setTimezone(e.target.value)}><option>Asia/Jakarta</option><option>Asia/Makassar</option><option>Asia/Jayapura</option><option>Asia/Tokyo</option></select></div><button className="btn btn-primary" disabled={Boolean(busy)}>{busy==='profile'&&<Ring/>}Simpan profil</button></form></section>
    <section className="card panel"><h2 className="section-title">Password</h2><p className="muted">Ganti password login dashboard.</p><form onSubmit={e=>{e.preventDefault();void run('password',changePassword)}}><div className="field"><label>Password baru</label><input className="input" type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Minimal 8 karakter"/></div><button className="btn btn-primary" disabled={Boolean(busy)}>{busy==='password'&&<Ring/>}Ubah password</button></form></section>
    <section className="card panel"><h2 className="section-title">Nomor WhatsApp</h2><p className="muted">Penambahan nomor tetap dilakukan lewat perintah KODE TAUTKAN di WhatsApp.</p>{phones.map(p=><div className="phone-row" key={p.id}><div><strong>{maskPhone(p.phone_e164)}</strong><div className="muted" style={{fontSize:12}}>{p.label||'Nomor'} · {p.is_verified?'Terverifikasi':'Belum terverifikasi'}</div></div>{p.is_primary&&<span className="badge">Utama</span>}</div>)}</section>
    <section className="card panel"><h2 className="section-title">Mata uang aktif</h2><p className="muted">Transaksi tanpa simbol/suffix memakai currency aktif.</p>{currencyState.map(c=><div className="currency-row" key={c.currency_code}><strong>{c.currency_code}</strong>{c.is_active?<span className="badge">Aktif</span>:<button className="btn btn-secondary" disabled={Boolean(busy)} onClick={()=>void run(c.currency_code,()=>setCurrency(c.currency_code))}>{busy===c.currency_code&&<Ring/>}Jadikan aktif</button>}</div>)}</section>

    <SalarySettings accountId={accountId} initial={initialSalary}/>

    <NotificationSettings accountId={accountId} initial={initialNotifications}/>

    <AppCard/>

    <section className="card panel settings-signout">
      <div><h2 className="section-title">Keluar</h2><p className="muted">Akhiri sesi di perangkat ini.</p></div>
      <SignOutForm/>
    </section>
  </div></>
}
