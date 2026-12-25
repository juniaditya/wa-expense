import type { AdminClient } from './supabase.ts'
import type { AccountContext } from './types.ts'
import type { PlanState } from './plan-types.ts'

const INTENT = 'plan'
export const PLAN_TTL = 24 * 60 * 60_000
export const SHORT_TTL = 15 * 60_000

export const fresh = (at: number | undefined, ttl = SHORT_TTL) => at !== undefined && Date.now() - at < ttl

export async function loadState(supabase: AdminClient, account: AccountContext): Promise<{ state: PlanState; exists: boolean }> {
  const { data, error } = await supabase
    .from('conversation_state')
    .select('pending_intent,pending_data')
    .eq('phone_id', account.phone.id)
    .maybeSingle()
  if (error) throw error
  const raw = data?.pending_data && typeof data.pending_data === 'object' ? data.pending_data as PlanState : {}
  // Baris dari versi lama tidak punya rencana, tapi penanda rev-nya tetap dipakai agar penulisan aman.
  return { state: data?.pending_intent === INTENT ? raw : { rev: raw.rev }, exists: Boolean(data) }
}

/**
 * Ubah state tanpa menimpa pesan lain yang masuk bersamaan.
 * `change` bisa dipanggil ulang dengan state terbaru; kembalikan null untuk membatalkan.
 */
export async function changeState(
  supabase: AdminClient,
  account: AccountContext,
  change: (state: PlanState) => PlanState | null,
  extra: Record<string, unknown> = {},
): Promise<PlanState | null> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const { state, exists } = await loadState(supabase, account)
    const next = change(structuredClone(state))
    if (!next) return null
    const saved = { ...next, rev: crypto.randomUUID() }
    const row = {
      pending_intent: INTENT,
      pending_data: saved,
      context_expires_at: new Date(Date.now() + PLAN_TTL).toISOString(),
      last_message_at: new Date().toISOString(),
      ...extra,
    }
    if (!exists) {
      const { error } = await supabase.from('conversation_state')
        .insert({ account_id: account.account.id, phone_id: account.phone.id, ...row })
      if (!error) return saved
      if (error.code !== '23505') throw error
      continue
    }
    const query = supabase.from('conversation_state').update(row).eq('phone_id', account.phone.id)
    const { data, error } = await (state.rev
      ? query.eq('pending_data->>rev', state.rev)
      : query.is('pending_data->>rev', null)).select('id')
    if (error) throw error
    if (data?.length) return saved
  }
  throw new Error('Percakapan sedang sibuk. Coba lagi.')
}
