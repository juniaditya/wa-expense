import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

export async function GET() {
  const started = Date.now()
  try {
    const supabase = createAdminClient()
    const { error } = await supabase.from('accounts').select('id').limit(1)
    if (error) throw error
    return NextResponse.json({ ok: true, database: 'ok', ms: Date.now() - started }, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    })
  } catch {
    return NextResponse.json({ ok: false, database: 'unavailable' }, {
      status: 503,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    })
  }
}
