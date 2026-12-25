import { getCurrentAccount } from '@/lib/account'
import { SettingsClient } from '@/components/settings-client'

export default async function SettingsPage(){
  const {supabase,account}=await getCurrentAccount()
  const [{data:phones},{data:currencies},{data:notificationRow}]=await Promise.all([
    supabase.from('account_phones').select('id,phone_e164,label,is_primary,is_verified').eq('account_id',account.id).order('is_primary',{ascending:false}),
    supabase.from('account_currencies').select('currency_code,is_active').eq('account_id',account.id).order('currency_code'),
    supabase.from('notification_preferences').select('enabled,budget_alerts,daily_summary,daily_summary_hour,weekly_summary').eq('account_id',account.id).maybeSingle(),
  ])
  const initialNotifications={
    enabled:notificationRow?.enabled??true,
    budget_alerts:notificationRow?.budget_alerts??true,
    daily_summary:notificationRow?.daily_summary??false,
    daily_summary_hour:Number(notificationRow?.daily_summary_hour??20),
    weekly_summary:notificationRow?.weekly_summary??false,
  }
  return <><header className="page-header"><div><h1>Pengaturan</h1><p>Profil, WhatsApp, mata uang, notifikasi, dan keamanan akun.</p></div></header><SettingsClient accountId={account.id} initialUsername={account.username} initialTimezone={account.timezone} phones={phones||[]} currencies={currencies||[]} initialNotifications={initialNotifications}/></>
}
