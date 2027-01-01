import type { AdminClient } from './supabase.ts'

export const MAX_TRIES = 3

export type Channel = 'whatsapp' | 'app'
/** retryOnly: hanya melanjutkan pengiriman yang gagal, tidak memulai yang baru. */
export type Piece = { type: string; key: string; text: string; payload: Record<string, unknown>; retryOnly?: boolean }

export function readableError(error: unknown) {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object') {
    const value = error as Record<string, unknown>
    return [value.message, value.details, value.hint, value.code].filter(Boolean).map(String).join(' | ')
  }
  return String(error)
}

/** Satu kejadian dikirim satu kali per saluran. Yang gagal boleh dicoba lagi, paling banyak tiga kali. */
export async function claim(supabase: AdminClient, accountId: string, piece: Omit<Piece, 'text'>, channel: Channel = 'whatsapp'): Promise<string | null> {
  if (!piece.retryOnly) {
    const { data, error } = await supabase.from('notification_delivery_log').insert({
      account_id: accountId, event_type: piece.type, event_key: piece.key, channel, status: 'processing', payload: { ...piece.payload, tries: 1 },
    }).select('id').single()
    if (!error) return String(data.id)
    if (error.code !== '23505') throw error
  }
  const { data: old, error } = await supabase.from('notification_delivery_log').select('id,status,payload')
    .eq('account_id', accountId).eq('event_key', piece.key).maybeSingle()
  if (error) throw error
  const tries = Number(old?.payload?.tries || 1)
  if (old?.status !== 'failed' || tries >= MAX_TRIES) return null
  const { data, error: updateError } = await supabase.from('notification_delivery_log')
    .update({ status: 'processing', payload: { ...piece.payload, tries: tries + 1 } })
    .eq('id', old.id).eq('status', 'failed').select('id')
  if (updateError) throw updateError
  return data?.length ? String(old.id) : null
}

export async function mark(supabase: AdminClient, ids: string[], error?: string) {
  const { error: failed } = await supabase.from('notification_delivery_log')
    .update({ status: error ? 'failed' : 'sent', sent_at: error ? null : new Date().toISOString(), error_text: error || null })
    .in('id', ids)
  if (failed) throw failed
}
