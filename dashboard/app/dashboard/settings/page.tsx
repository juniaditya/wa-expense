import { getCurrentAccount } from '@/lib/account'
import { NOTIFICATION_COLUMNS, readNotificationPrefs } from '@/lib/notification-prefs'
import { readSalary } from '@/lib/income'
import { SettingsClient } from '@/components/settings-client'

export default async function SettingsPage(){
  const {supabase,account}=await getCurrentAccount()
  const [{data:phones},{data:currencies},{data:notificationRow},{data:salaryRow}]=await Promise.all([
    supabase.from('account_phones').select('id,phone_e164,label,is_primary,is_verified').eq('account_id',account.id).order('is_primary',{ascending:false}),
    supabase.from('account_currencies').select('currency_code,is_active').eq('account_id',account.id).order('currency_code'),
    supabase.from('notification_preferences').select(NOTIFICATION_COLUMNS).eq('account_id',account.id).maybeSingle(),
    supabase.from('salary_settings').select('enabled,amount,currency_code,pay_day').eq('account_id',account.id).maybeSingle(),
  ])
  return <><header className="page-header"><div><h1>Pengaturan</h1><p>Profil, WhatsApp, mata uang, notifikasi, dan keamanan akun.</p></div></header><SettingsClient accountId={account.id} initialUsername={account.username} initialTimezone={account.timezone} phones={phones||[]} currencies={currencies||[]} initialSalary={readSalary(salaryRow,(currencies||[]).find(c=>c.is_active)?.currency_code||'IDR')} initialNotifications={readNotificationPrefs(notificationRow)}/></>
}
