import 'server-only'

import { createHmac } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

const WINDOW_MINUTES = 15
const COMBO_FAILURE_LIMIT = 5
const IP_FAILURE_LIMIT = 25

export type LoginFingerprint = {
  ipHash: string
  phoneHash: string
}

export type LoginRateLimitResult = {
  rateLimited: boolean
  scope: 'none' | 'phone_ip' | 'ip'
  retryAfterSeconds: number
}

function rateLimitSecret() {
  const secret = process.env.LOGIN_RATE_LIMIT_SECRET
  if (!secret || secret.length < 32) {
    throw new Error('LOGIN_RATE_LIMIT_SECRET must be configured with at least 32 characters.')
  }
  return secret
}

function hmac(value: string) {
  return createHmac('sha256', rateLimitSecret()).update(value).digest('hex')
}

export function getClientIp(request: Request) {
  // Vercel overwrites x-forwarded-for at the edge, so it is the preferred source in production.
  // The fallbacks keep local/self-hosted development usable.
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  if (forwarded) return forwarded

  const realIp = request.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp

  return 'local-development'
}

export function createLoginFingerprint(request: Request, normalizedPhone: string): LoginFingerprint {
  const ip = getClientIp(request)
  const phoneKey = normalizedPhone || 'invalid-phone'

  return {
    ipHash: hmac(`ip:${ip}`),
    phoneHash: hmac(`phone:${phoneKey}`),
  }
}

export async function checkLoginRateLimit(
  admin: SupabaseClient,
  fingerprint: LoginFingerprint,
): Promise<LoginRateLimitResult> {
  const cutoff = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString()

  const [combo, ip] = await Promise.all([
    admin
      .from('login_rate_limit_events')
      .select('id', { count: 'exact', head: true })
      .eq('ip_hash', fingerprint.ipHash)
      .eq('phone_hash', fingerprint.phoneHash)
      .gte('created_at', cutoff),
    admin
      .from('login_rate_limit_events')
      .select('id', { count: 'exact', head: true })
      .eq('ip_hash', fingerprint.ipHash)
      .gte('created_at', cutoff),
  ])

  if (combo.error) throw combo.error
  if (ip.error) throw ip.error

  if ((combo.count ?? 0) >= COMBO_FAILURE_LIMIT) {
    return {
      rateLimited: true,
      scope: 'phone_ip',
      retryAfterSeconds: WINDOW_MINUTES * 60,
    }
  }

  if ((ip.count ?? 0) >= IP_FAILURE_LIMIT) {
    return {
      rateLimited: true,
      scope: 'ip',
      retryAfterSeconds: WINDOW_MINUTES * 60,
    }
  }

  return { rateLimited: false, scope: 'none', retryAfterSeconds: 0 }
}

export async function recordLoginFailure(
  admin: SupabaseClient,
  fingerprint: LoginFingerprint,
) {
  const { error } = await admin.from('login_rate_limit_events').insert({
    ip_hash: fingerprint.ipHash,
    phone_hash: fingerprint.phoneHash,
  })

  if (error) throw error
}

export async function clearLoginFailures(
  admin: SupabaseClient,
  fingerprint: LoginFingerprint,
) {
  const { error } = await admin
    .from('login_rate_limit_events')
    .delete()
    .eq('ip_hash', fingerprint.ipHash)
    .eq('phone_hash', fingerprint.phoneHash)

  if (error) throw error
}
