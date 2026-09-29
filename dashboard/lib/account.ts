import 'server-only'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

export async function getCurrentAccount() {
  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  if (!claimsData?.claims?.sub) redirect('/login')

  const { data: account, error } = await supabase
    .from('accounts')
    .select('id, username, timezone, status, auth_user_id')
    .single()

  if (error || !account) {
    throw new Error('Account dashboard tidak ditemukan untuk user ini.')
  }

  return { supabase, account, claims: claimsData.claims }
}
