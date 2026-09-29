import type { AdminClient } from './supabase.ts'
import type { AccountContext, CurrencyCode } from './types.ts'
import { parseAmount } from './amount.ts'
import { parseNaturalDateSpan } from './date.ts'
import { normalizeRuleText } from './normalize.ts'
import { APP } from './config.ts'
import {
  formatDeleteConfirmation,
  formatDeleteDetails,
  formatDeleteSuccess,
} from './response-formatters.ts'

type DeletePreview = {
  id: string
  label: string
  amount: number
  currency: CurrencyCode
  occurredOn: string
}

type PendingDelete = {
  transaction_ids: string[]
  preview: DeletePreview[]
  period_label: string
}

const DELETE_VERBS = /\b(?:hapus|delete|buang|hilangkan|bersihkan|singkirkan|batalkan)\b/i
const DELETE_NOUNS = /\b(?:catatan|transaksi|pengeluaran|riwayat|record|data)\b/i

export function looksLikeDeleteRequest(message: string): boolean {
  const text = normalizeRuleText(message)
  if (!text || /\b(?:budget|filter)\b/.test(text)) return false
  if (/^(?:undo|hapus terakhir|batalkan terakhir|batal terakhir)$/.test(text)) return false
  return DELETE_VERBS.test(text) && (DELETE_NOUNS.test(text) || /^(?:hapus|delete|buang|hilangkan|bersihkan)\b/.test(text))
}

async function clearPending(supabase: AdminClient, account: AccountContext) {
  const { error } = await supabase.from('conversation_state').upsert(
    {
      account_id: account.account.id,
      phone_id: account.phone.id,
      pending_intent: null,
      pending_data: {},
      context_expires_at: null,
      last_message_at: new Date().toISOString(),
    },
    { onConflict: 'phone_id' },
  )
  if (error) throw error
}

async function savePending(
  supabase: AdminClient,
  account: AccountContext,
  data: PendingDelete,
) {
  const expiresAt = new Date(Date.now() + Math.max(APP.contextMinutes(), 15) * 60_000).toISOString()
  const { error } = await supabase.from('conversation_state').upsert(
    {
      account_id: account.account.id,
      phone_id: account.phone.id,
      pending_intent: 'delete_transactions_confirmation',
      pending_data: data,
      context_expires_at: expiresAt,
      last_message_at: new Date().toISOString(),
    },
    { onConflict: 'phone_id' },
  )
  if (error) throw error
}

function totals(rows: DeletePreview[]) {
  const map = new Map<CurrencyCode, number>()
  for (const row of rows) map.set(row.currency, (map.get(row.currency) || 0) + row.amount)
  return [...map.entries()].map(([currency, amount]) => ({ currency, amount }))
}

function periodLabel(start: string, end: string) {
  if (!start || !end) return 'yang cocok dengan pencarianmu'
  if (start === end) return `pada ${start}`
  return `dari ${start} sampai ${end}`
}

function searchTokens(message: string): string[] {
  const text = normalizeRuleText(message)
    .replace(/\b(?:hapus|delete|buang|hilangkan|bersihkan|singkirkan|batalkan|catatan|transaksi|pengeluaran|riwayat|record|data|yang|di|pada|tanggal|hari|ini|kemarin|bulan|minggu|tahun|dan|semua|saya|aku|tolong)\b/g, ' ')
    .replace(/\b(?:januari|jan|februari|feb|maret|mar|april|apr|mei|juni|jun|juli|jul|agustus|agu|agt|september|sept|sep|oktober|okt|november|nov|desember|des)\b/g, ' ')
    .replace(/\b\d+[\d.,]*(?:k|rb|ribu|jt|juta|yen|jpy|idr|rp)?\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  return text.split(' ').filter((token) => token.length >= 3)
}

export async function handleDeleteRequest(
  supabase: AdminClient,
  account: AccountContext,
  message: string,
): Promise<string> {
  const span = parseNaturalDateSpan(message, account.account.timezone)
  const amount = parseAmount(message, account.activeCurrency)
  const tokens = searchTokens(message)

  if (!span.matchedText && !amount && !tokens.length) {
    return (
      `🗑️ *Catatan mana yang mau dihapus?*\n\n` +
      `Contoh:\n` +
      `• hapus catatan kemarin\n` +
      `• hapus bensin 50k 29 September\n` +
      `• hapus pengeluaran kemarin dan hari ini`
    )
  }

  let query = supabase
    .from('transactions')
    .select('id,amount,currency_code,merchant,item_description,occurred_on,created_at')
    .eq('account_id', account.account.id)
    .is('deleted_at', null)
    .order('occurred_on', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(100)

  if (span.start && span.end) {
    query = query.gte('occurred_on', span.start).lte('occurred_on', span.end)
  }

  const { data, error } = await query
  if (error) throw error

  let rows = data || []
  if (amount) rows = rows.filter((row: any) => Number(row.amount) === amount.amount && row.currency_code === amount.currencyCode)
  if (tokens.length) {
    const matched = rows.filter((row: any) => {
      const hay = normalizeRuleText(`${row.merchant || ''} ${row.item_description || ''}`)
      return tokens.every((token) => hay.includes(token)) || tokens.some((token) => hay.includes(token))
    })
    if (matched.length) rows = matched
  }

  if (!rows.length) {
    return `🗑️ *Tidak ada transaksi yang cocok*\n\nTidak ada data yang dihapus.`
  }

  const preview: DeletePreview[] = rows.map((row: any) => ({
    id: row.id,
    label: row.merchant || row.item_description || 'Pengeluaran',
    amount: Number(row.amount || 0),
    currency: row.currency_code === 'JPY' ? 'JPY' : 'IDR',
    occurredOn: row.occurred_on,
  }))

  const pending: PendingDelete = {
    transaction_ids: preview.map((row) => row.id),
    preview,
    period_label: periodLabel(span.start, span.end),
  }
  await savePending(supabase, account, pending)

  return formatDeleteConfirmation({
    count: preview.length,
    totals: totals(preview),
    periodLabel: pending.period_label,
    preview,
  })
}

export async function handlePendingDeleteResponse(
  supabase: AdminClient,
  account: AccountContext,
  message: string,
): Promise<string | null> {
  const { data: state, error } = await supabase
    .from('conversation_state')
    .select('pending_intent,pending_data,context_expires_at')
    .eq('phone_id', account.phone.id)
    .maybeSingle()
  if (error) throw error
  if (!state || state.pending_intent !== 'delete_transactions_confirmation') return null

  if (state.context_expires_at && new Date(state.context_expires_at).getTime() < Date.now()) {
    await clearPending(supabase, account)
    return `⌛ Konfirmasi hapus sudah kedaluwarsa. Kirim perintah hapus lagi jika masih diperlukan.`
  }

  const data = (state.pending_data || {}) as PendingDelete
  const text = normalizeRuleText(message)

  if (/^(?:3|batal|batalkan|jangan|tidak|nggak|ga|gak|cancel)$/.test(text)) {
    await clearPending(supabase, account)
    return `✅ Penghapusan dibatalkan. Tidak ada transaksi yang diubah.`
  }

  if (/^(?:2|rincian|detail|lihat rincian|lihat detail|tampilkan)$/.test(text)) {
    return formatDeleteDetails(data.preview || [])
  }

  if (!/^(?:1|ya|iya|yes|hapus|hapus semua|konfirmasi|lanjut|lanjutkan|oke|ok)$/.test(text)) {
    return (
      `🗑️ *Menunggu konfirmasi*\n\n` +
      `Balas *1* untuk hapus semua, *2* untuk lihat rincian, atau *3* untuk batal.`
    )
  }

  const ids = Array.isArray(data.transaction_ids) ? data.transaction_ids.filter(Boolean) : []
  if (!ids.length) {
    await clearPending(supabase, account)
    return `Tidak ada transaksi yang menunggu untuk dihapus.`
  }

  const { error: updateError } = await supabase
    .from('transactions')
    .update({
      deleted_at: new Date().toISOString(),
      deletion_reason: 'confirmed natural-language delete',
    })
    .eq('account_id', account.account.id)
    .in('id', ids)
    .is('deleted_at', null)
  if (updateError) throw updateError

  await clearPending(supabase, account)
  return formatDeleteSuccess(ids.length)
}
