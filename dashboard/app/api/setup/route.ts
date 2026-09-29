import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { internalEmailForAccount } from '@/lib/internal-auth'

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const token = String(body?.token || '').trim()
    const password = String(body?.password || '')

    if (!token || token.length < 20) {
      return NextResponse.json({ error: 'Token setup tidak valid.' }, { status: 400 })
    }
    if (password.length < 8 || password.length > 128) {
      return NextResponse.json({ error: 'Password harus 8–128 karakter.' }, { status: 400 })
    }

    const admin = createAdminClient()
    const tokenHash = sha256(token)

    const { data: session, error: sessionError } = await admin
      .from('verification_sessions')
      .select('id, account_id, expires_at, used_at')
      .eq('purpose', 'password_setup')
      .eq('token_hash', tokenHash)
      .maybeSingle()

    if (sessionError) throw sessionError
    if (!session || session.used_at) {
      return NextResponse.json({ error: 'Link setup tidak valid atau sudah digunakan.' }, { status: 400 })
    }
    if (new Date(session.expires_at).getTime() < Date.now()) {
      return NextResponse.json(
        { error: 'Link setup sudah kedaluwarsa. Kirim DASHBOARD lagi ke bot.' },
        { status: 400 },
      )
    }

    const { data: account, error: accountError } = await admin
      .from('accounts')
      .select('id, username, status, auth_user_id')
      .eq('id', session.account_id)
      .single()

    if (accountError) throw accountError
    if (account.status !== 'active') {
      return NextResponse.json({ error: 'Akun ini sedang tidak aktif.' }, { status: 403 })
    }

    const { data: primaryPhone, error: phoneError } = await admin
      .from('account_phones')
      .select('phone_e164')
      .eq('account_id', account.id)
      .eq('is_primary', true)
      .eq('is_verified', true)
      .single()

    if (phoneError || !primaryPhone) {
      throw phoneError || new Error('Nomor WhatsApp utama tidak ditemukan.')
    }

    // Claim token lebih dulu supaya satu link tidak dapat dipakai paralel/replay.
    const { data: claimed, error: claimError } = await admin
      .from('verification_sessions')
      .update({ used_at: new Date().toISOString() })
      .eq('id', session.id)
      .is('used_at', null)
      .select('id')
      .maybeSingle()

    if (claimError) throw claimError
    if (!claimed) {
      return NextResponse.json({ error: 'Link setup sudah digunakan.' }, { status: 400 })
    }

    const email = internalEmailForAccount(account.id)
    let authUserId = account.auth_user_id as string | null

    if (authUserId) {
      // Migrasi/reset: user Auth lama (termasuk yang sebelumnya berbasis phone)
      // diubah agar memiliki email internal dan password baru.
      const { error: updateError } = await admin.auth.admin.updateUserById(authUserId, {
        email,
        email_confirm: true,
        password,
        user_metadata: {
          username: account.username,
        },
      })

      if (updateError) throw updateError
    } else {
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          username: account.username,
        },
      })

      if (createError || !created.user) {
        throw createError || new Error('Gagal membuat Auth user.')
      }

      authUserId = created.user.id

      const { data: linked, error: linkError } = await admin
        .from('accounts')
        .update({ auth_user_id: authUserId })
        .eq('id', account.id)
        .is('auth_user_id', null)
        .select('id')
        .maybeSingle()

      if (linkError || !linked) {
        await admin.auth.admin.deleteUser(authUserId)
        throw linkError || new Error('Gagal menghubungkan Auth user ke akun.')
      }
    }

    const supabase = await createClient()
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    })

    if (signInError) {
      console.warn('Dashboard setup succeeded but auto-login failed:', signInError.message)
      return NextResponse.json({ ok: true, loginRequired: true })
    }

    return NextResponse.json({ ok: true, loginRequired: false })
  } catch (error) {
    console.error('Dashboard setup error:', error)
    const message = error instanceof Error ? error.message : 'Setup dashboard gagal.'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
