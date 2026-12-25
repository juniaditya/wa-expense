import type { AdminClient } from './supabase.ts'
import type { AccountContext, CurrencyCode } from './types.ts'
import { parseAmount } from './amount.ts'
import { parseNaturalDateSpan } from './date.ts'
import { normalizeRuleText } from './normalize.ts'
import { APP } from './config.ts'
import {
  formatDeleteChoices,
  formatDeleteConfirmation,
  formatDeleteDetails,
  formatDeleteSingleConfirmation,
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
  intent: 'delete_transactions_confirmation' | 'delete_transaction_select' = 'delete_transactions_confirmation',
) {
  const expiresAt = new Date(Date.now() + Math.max(APP.contextMinutes(), 15) * 60_000).toISOString()
  const { error } = await supabase.from('conversation_state').upsert(
    {
      account_id: account.account.id,
      phone_id: account.phone.id,
      pending_intent: intent,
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

function parseChoiceIndex(message: string): number | null {
  const text = normalizeRuleText(message)
  const numeric = text.match(/^(?:pilih\s+|nomor\s+|no\s+|yang\s+)?(\d{1,2})(?:\b|$)/)?.[1]
  if (numeric) return Number(numeric) - 1

  const words: Record<string, number> = {
    pertama: 0,
    satu: 0,
    kedua: 1,
    dua: 1,
    ketiga: 2,
    tiga: 2,
    keempat: 3,
    empat: 3,
    kelima: 4,
    lima: 4,
    keenam: 5,
    enam: 5,
    ketujuh: 6,
    tujuh: 6,
    kedelapan: 7,
    delapan: 7,
  }
  const word = text.match(/\b(?:yang\s+|pilih\s+|nomor\s+)?(pertama|kedua|ketiga|keempat|kelima|keenam|ketujuh|kedelapan|satu|dua|tiga|empat|lima|enam|tujuh|delapan)\b/)?.[1]
  return word && word in words ? words[word] : null
}

function wantsLastTransaction(message: string): boolean {
  const text = normalizeRuleText(message)
  return /\b(?:yang\s+)?(?:tadi|terakhir|barusan|baru saja)\b/.test(text)
}

function explicitlyAll(message: string): boolean {
  const text = normalizeRuleText(message)
  return /\b(?:semua|seluruh|semuanya|kosongkan)\b/.test(text) || /\b(?:hapus|bersihkan|buang)\s+semua\b/.test(text)
}

function searchTokens(message: string): string[] {
  const text = normalizeRuleText(message)
    .replace(/\b(?:hapus|delete|buang|hilangkan|bersihkan|singkirkan|batalkan|catatan|transaksi|pengeluaran|riwayat|record|data|yang|di|pada|tanggal|hari|ini|kemarin|bulan|minggu|tahun|dan|semua|seluruh|semuanya|saya|aku|tolong|mohon|please|plis|tadi|terakhir|barusan|baru|saja|aja|dong|deh|nih|itu|tersebut|gimana|bagaimana|kenapa|apa|ga|gak|nggak|tidak|perlu)\b/g, ' ')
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
  const wantsLast = wantsLastTransaction(message)
  const wantsAll = explicitlyAll(message)

  if (!span.matchedText && !amount && !tokens.length && !wantsLast) {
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
    .limit(wantsLast && !span.matchedText && !amount && !tokens.length ? 1 : 100)

  if (span.start && span.end) {
    query = query.gte('occurred_on', span.start).lte('occurred_on', span.end)
  }

  const { data, error } = await query
  if (error) throw error

  let rows = data || []
  if (amount) rows = rows.filter((row: any) => Number(row.amount) === amount.amount && row.currency_code === amount.currencyCode)
  if (tokens.length) {
    rows = rows.filter((row: any) => {
      const hay = normalizeRuleText(`${row.merchant || ''} ${row.item_description || ''}`)
      return tokens.every((token) => hay.includes(token)) || tokens.some((token) => hay.includes(token))
    })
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

  // If the user named a target (for example "hapus makan kemarin") and
  // several rows match, do not assume they meant every matching transaction.
  // Ask them to choose one, or explicitly say SEMUA.
  if (preview.length > 1 && !wantsAll && (tokens.length > 0 || Boolean(amount))) {
    await savePending(supabase, account, pending, 'delete_transaction_select')
    return formatDeleteChoices(preview)
  }

  await savePending(supabase, account, pending)

  if (preview.length === 1) {
    return formatDeleteSingleConfirmation(preview[0])
  }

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
  if (!state || !['delete_transactions_confirmation', 'delete_transaction_select'].includes(String(state.pending_intent || ''))) return null

  if (state.context_expires_at && new Date(state.context_expires_at).getTime() < Date.now()) {
    await clearPending(supabase, account)
    return `⌛ Konfirmasi hapus sudah kedaluwarsa. Kirim perintah hapus lagi jika masih diperlukan.`
  }

  const data = (state.pending_data || {}) as PendingDelete
  const text = normalizeRuleText(message)

  // A clearly different command releases the pending delete state instead of
  // trapping the conversation.
  if (/^(?:menu|help|bantuan|dashboard|currency|mata uang|kode tautkan|hubungkan nomor|edit|ubah|koreksi|betulkan|laporan|total|berapa|budget|insight)\b/.test(text)) {
    await clearPending(supabase, account)
    return null
  }

  if (state.pending_intent === 'delete_transaction_select') {
    if (/^(?:batal|batalkan|jangan|tidak|nggak|ga|gak|cancel)$/.test(text)) {
      await clearPending(supabase, account)
      return `✅ Penghapusan dibatalkan. Tidak ada transaksi yang diubah.`
    }

    if (/^(?:semua|seluruh|semuanya|hapus semua)$/.test(text)) {
      await savePending(supabase, account, data)
      return formatDeleteConfirmation({
        count: data.preview?.length || 0,
        totals: totals(data.preview || []),
        periodLabel: data.period_label,
        preview: data.preview || [],
      })
    }

    const index = parseChoiceIndex(message)
    const selected = index === null ? null : data.preview?.[index]
    if (!selected) {
      return `Balas nomor transaksi yang ingin dihapus, *SEMUA*, atau *BATAL*.`
    }

    const selectedPending: PendingDelete = {
      transaction_ids: [selected.id],
      preview: [selected],
      period_label: `pada ${selected.occurredOn}`,
    }
    await savePending(supabase, account, selectedPending)
    return formatDeleteSingleConfirmation(selected)
  }

  const single = (data.preview || []).length === 1
  const cancelPattern = single
    ? /^(?:2|batal|batalkan|jangan|tidak|nggak|ga|gak|cancel)$/
    : /^(?:3|batal|batalkan|jangan|tidak|nggak|ga|gak|cancel)$/

  if (cancelPattern.test(text)) {
    await clearPending(supabase, account)
    return `✅ Penghapusan dibatalkan. Tidak ada transaksi yang diubah.`
  }

  if (!single && /^(?:2|rincian|detail|lihat rincian|lihat detail|tampilkan)$/.test(text)) {
    return formatDeleteDetails(data.preview || [])
  }

  if (!/^(?:1|ya|iya|yes|hapus|hapus semua|konfirmasi|lanjut|lanjutkan|oke|ok)$/.test(text)) {
    return single
      ? `🗑️ *Menunggu konfirmasi*\n\nBalas *1* untuk hapus atau *2* untuk batal.`
      : (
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
