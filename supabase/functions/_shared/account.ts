import type { AdminClient } from './supabase.ts'
import type { AccountContext, CurrencyCode } from './types.ts'
import { randomLinkCode, randomUrlToken, sha256Hex } from './hash.ts'

export async function findAccountContextByPhone(
  supabase: AdminClient,
  phoneE164: string,
): Promise<AccountContext | null> {
  const { data: phone, error: phoneError } = await supabase
    .from('account_phones')
    .select('id, account_id, phone_e164, is_primary, is_verified')
    .eq('phone_e164', phoneE164)
    .maybeSingle()

  if (phoneError) throw phoneError
  if (!phone) return null

  const { data: account, error: accountError } = await supabase
    .from('accounts')
    .select('id, username, status, timezone, auth_user_id')
    .eq('id', phone.account_id)
    .single()

  if (accountError) throw accountError
  if (!account || account.status === 'disabled') return null

  const { data: activeCurrency, error: currencyError } = await supabase
    .from('account_currencies')
    .select('currency_code')
    .eq('account_id', account.id)
    .eq('is_active', true)
    .maybeSingle()

  if (currencyError) throw currencyError

  return {
    account,
    phone,
    activeCurrency: (activeCurrency?.currency_code || 'IDR') as CurrencyCode,
  }
}

export class UsernameTakenError extends Error {}

export async function registerAccount(
  supabase: AdminClient,
  args: { username: string; phoneE164: string; timezone?: string },
): Promise<AccountContext> {
  const username = args.username.trim()
  if (username.length < 2) throw new Error('Username minimal 2 karakter.')

  const { data: account, error: accountError } = await supabase
    .from('accounts')
    .insert({
      username,
      status: 'active',
      timezone: args.timezone || 'Asia/Jakarta',
    })
    .select('id, username, status, timezone, auth_user_id')
    .single()

  if (accountError) {
    if (accountError.code === '23505') {
      throw new UsernameTakenError('Username tersebut sudah dipakai. Pilih username lain.')
    }
    throw accountError
  }

  const { data: phone, error: phoneError } = await supabase
    .from('account_phones')
    .insert({
      account_id: account.id,
      phone_e164: args.phoneE164,
      label: 'Nomor utama',
      is_primary: true,
      is_verified: true,
      verified_at: new Date().toISOString(),
    })
    .select('id, account_id, phone_e164, is_primary, is_verified')
    .single()

  if (phoneError) {
    await supabase.from('accounts').delete().eq('id', account.id)
    throw phoneError
  }

  return {
    account,
    phone,
    activeCurrency: 'IDR',
  }
}

export async function createPhoneLinkCode(
  supabase: AdminClient,
  account: AccountContext,
): Promise<{ code: string; expiresAt: string }> {
  const code = randomLinkCode(8)
  const tokenHash = await sha256Hex(code)
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString()

  const { error } = await supabase.from('verification_sessions').insert({
    purpose: 'link_phone',
    account_id: account.account.id,
    phone_e164: account.phone.phone_e164,
    token_hash: tokenHash,
    expires_at: expiresAt,
    metadata: { created_from_phone_id: account.phone.id },
  })

  if (error) throw error
  return { code, expiresAt }
}

export async function createDashboardSetupToken(
  supabase: AdminClient,
  account: AccountContext,
): Promise<{ token: string; expiresAt: string }> {
  const token = randomUrlToken(32)
  const tokenHash = await sha256Hex(token)
  const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString()

  // Invalidate setup tokens lama agar hanya link terbaru yang berlaku.
  await supabase
    .from('verification_sessions')
    .update({ used_at: new Date().toISOString() })
    .eq('purpose', 'password_setup')
    .eq('account_id', account.account.id)
    .is('used_at', null)

  const { error } = await supabase.from('verification_sessions').insert({
    purpose: 'password_setup',
    account_id: account.account.id,
    phone_e164: account.phone.phone_e164,
    token_hash: tokenHash,
    expires_at: expiresAt,
    metadata: {
      created_from_phone_id: account.phone.id,
      channel: 'whatsapp',
    },
  })

  if (error) throw error
  return { token, expiresAt }
}

export async function consumePhoneLinkCode(
  supabase: AdminClient,
  args: { code: string; newPhoneE164: string },
): Promise<{ username: string }> {
  const tokenHash = await sha256Hex(args.code.trim().toUpperCase())

  const { data: session, error } = await supabase
    .from('verification_sessions')
    .select('id, account_id, expires_at, used_at')
    .eq('purpose', 'link_phone')
    .eq('token_hash', tokenHash)
    .maybeSingle()

  if (error) throw error
  if (!session) throw new Error('Kode tautkan tidak valid.')
  if (session.used_at) throw new Error('Kode tautkan sudah digunakan.')
  if (new Date(session.expires_at).getTime() < Date.now()) {
    throw new Error('Kode tautkan sudah kedaluwarsa.')
  }

  const { error: insertError } = await supabase.from('account_phones').insert({
    account_id: session.account_id,
    phone_e164: args.newPhoneE164,
    label: 'Nomor tambahan',
    is_primary: false,
    is_verified: true,
    verified_at: new Date().toISOString(),
  })

  if (insertError) {
    if (insertError.code === '23505') throw new Error('Nomor ini sudah terhubung dengan sebuah akun.')
    throw insertError
  }

  await supabase
    .from('verification_sessions')
    .update({ used_at: new Date().toISOString() })
    .eq('id', session.id)
    .is('used_at', null)

  const { data: account } = await supabase
    .from('accounts')
    .select('username')
    .eq('id', session.account_id)
    .single()

  return { username: account?.username || 'akun' }
}

export async function setActiveCurrency(
  supabase: AdminClient,
  accountId: string,
  currencyCode: CurrencyCode,
): Promise<void> {
  const { error } = await supabase.rpc('set_active_currency', {
    p_account_id: accountId,
    p_currency_code: currencyCode,
  })
  if (error) throw error
}

export async function findAccountContextByAuthUserId(
  supabase: AdminClient,
  authUserId: string,
): Promise<AccountContext | null> {
  const { data: account, error: accountError } = await supabase
    .from('accounts')
    .select('id, username, status, timezone, auth_user_id')
    .eq('auth_user_id', authUserId)
    .maybeSingle()

  if (accountError) throw accountError
  if (!account || account.status === 'disabled') return null

  const { data: phone, error: phoneError } = await supabase
    .from('account_phones')
    .select('id, account_id, phone_e164, is_primary, is_verified')
    .eq('account_id', account.id)
    .eq('is_primary', true)
    .eq('is_verified', true)
    .maybeSingle()

  if (phoneError) throw phoneError
  if (!phone) throw new Error('Nomor WhatsApp utama terverifikasi tidak ditemukan.')

  const { data: activeCurrency, error: currencyError } = await supabase
    .from('account_currencies')
    .select('currency_code')
    .eq('account_id', account.id)
    .eq('is_active', true)
    .maybeSingle()

  if (currencyError) throw currencyError

  return {
    account,
    phone,
    activeCurrency: (activeCurrency?.currency_code || 'IDR') as CurrencyCode,
  }
}
