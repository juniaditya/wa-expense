import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { internalEmailForAccount } from '@/lib/internal-auth'
import {
  checkLoginRateLimit,
  clearLoginFailures,
  createLoginFingerprint,
  recordLoginFailure,
} from '@/lib/login-rate-limit'
import { normalizeLoginPhone } from '@/lib/phone'

const INVALID_LOGIN = 'Nomor atau password tidak benar.'
const RATE_LIMITED = 'Terlalu banyak percobaan login. Coba lagi dalam beberapa menit.'
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, max-age=0' }

export const runtime = 'nodejs'

function invalidLoginResponse() {
  return NextResponse.json(
    { error: INVALID_LOGIN },
    { status: 401, headers: NO_STORE_HEADERS },
  )
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    const phone = normalizeLoginPhone(String(body?.phone || ''))
    const password = String(body?.password || '')

    const admin = createAdminClient()
    const fingerprint = createLoginFingerprint(request, phone)
    const limit = await checkLoginRateLimit(admin, fingerprint)

    if (limit.rateLimited) {
      console.warn('Dashboard login rate limited', { scope: limit.scope })
      return NextResponse.json(
        { error: RATE_LIMITED },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            'Retry-After': String(limit.retryAfterSeconds),
          },
        },
      )
    }

    if (!/^\+[1-9]\d{7,14}$/.test(phone) || !password || password.length > 256) {
      await recordLoginFailure(admin, fingerprint)
      return invalidLoginResponse()
    }

    const { data: phoneRow, error: phoneError } = await admin
      .from('account_phones')
      .select('account_id')
      .eq('phone_e164', phone)
      .eq('is_primary', true)
      .eq('is_verified', true)
      .maybeSingle()

    if (phoneError) throw phoneError
    if (!phoneRow) {
      await recordLoginFailure(admin, fingerprint)
      return invalidLoginResponse()
    }

    const { data: account, error: accountError } = await admin
      .from('accounts')
      .select('id, auth_user_id, status')
      .eq('id', phoneRow.account_id)
      .maybeSingle()

    if (accountError) throw accountError
    if (!account || account.status !== 'active' || !account.auth_user_id) {
      await recordLoginFailure(admin, fingerprint)
      return invalidLoginResponse()
    }

    const email = internalEmailForAccount(account.id)
    const supabase = await createClient()
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    })

    if (signInError) {
      await recordLoginFailure(admin, fingerprint)
      console.warn('Dashboard login rejected:', signInError.code || signInError.message)
      return invalidLoginResponse()
    }

    // Successful login should not fail just because telemetry cleanup is unavailable.
    try {
      await clearLoginFailures(admin, fingerprint)
    } catch (cleanupError) {
      console.warn('Dashboard login cleanup failed', cleanupError)
    }

    return NextResponse.json(
      { ok: true },
      { headers: NO_STORE_HEADERS },
    )
  } catch (error) {
    console.error('Dashboard login error:', error)
    return NextResponse.json(
      { error: 'Login dashboard sedang bermasalah. Coba lagi.' },
      { status: 500, headers: NO_STORE_HEADERS },
    )
  }
}
