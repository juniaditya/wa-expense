import type { AdminClient } from './supabase.ts'
import type { AccountContext, CurrencyCode } from './types.ts'
import { parseAmount } from './amount.ts'
import { knownPaymentFromText } from './payment.ts'
import { loadAvailableCategories, matchCategoryByText, categoryMaps } from './categories.ts'
import { learnKeywordRule, learnMerchantRule } from './classifier.ts'
import { normalizeRuleText } from './normalize.ts'
import { parseNaturalDate } from './date.ts'
import { APP } from './config.ts'
import {
  formatCorrectionChoices,
  formatCorrectionReady,
  formatCorrectionResult,
  formatMoney,
  formatUndoTransaction,
} from './response-formatters.ts'

type TransactionRow = Record<string, any>

type PendingCorrectionSelect = {
  transaction_ids: string[]
  original_message: string
}

async function getConversationState(supabase: AdminClient, account: AccountContext) {
  const { data, error } = await supabase
    .from('conversation_state')
    .select('last_transaction_id,pending_intent,pending_data,context_expires_at')
    .eq('phone_id', account.phone.id)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  if (data.context_expires_at && new Date(data.context_expires_at).getTime() < Date.now()) return null
  return data
}

async function setPending(
  supabase: AdminClient,
  account: AccountContext,
  intent: string | null,
  data: Record<string, unknown> = {},
) {
  const expiresAt = intent
    ? new Date(Date.now() + Math.max(APP.contextMinutes(), 15) * 60_000).toISOString()
    : null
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

async function getTransactionById(
  supabase: AdminClient,
  account: AccountContext,
  transactionId: string,
) {
  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('id', transactionId)
    .eq('account_id', account.account.id)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) throw error
  return data
}

async function getLastTransaction(supabase: AdminClient, account: AccountContext) {
  const state = await getConversationState(supabase, account)
  if (state?.last_transaction_id) {
    const data = await getTransactionById(supabase, account, state.last_transaction_id)
    if (data) return data
  }

  const { data, error } = await supabase
    .from('transactions')
    .select('*')
    .eq('account_id', account.account.id)
    .is('deleted_at', null)
    .order('occurred_on', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data
}

export async function undoLastTransaction(
  supabase: AdminClient,
  account: AccountContext,
): Promise<string> {
  const tx = await getLastTransaction(supabase, account)
  if (!tx) return 'Tidak ada transaksi terakhir yang bisa dihapus.'

  const { error } = await supabase
    .from('transactions')
    .update({
      deleted_at: new Date().toISOString(),
      deletion_reason: 'undo via WhatsApp',
    })
    .eq('id', tx.id)
    .eq('account_id', account.account.id)
  if (error) throw error

  return formatUndoTransaction({
    amount: Number(tx.amount || 0),
    currency: tx.currency_code,
    label: tx.merchant || tx.item_description || 'Pengeluaran',
    occurredOn: tx.occurred_on,
  })
}

function targetTokens(beforeText: string, matchedDate: string | null): string[] {
  let value = normalizeRuleText(beforeText)
  if (matchedDate) value = value.replace(normalizeRuleText(matchedDate), ' ')
  value = value
    .replace(/\b(?:ganti|ubah|edit|koreksi|betulkan|perbaiki|yang|tadi|terakhir|barusan|dari|jadi|salah|keliru|harusnya|mestinya|seharusnya|semestinya|transaksi|catatan|pengeluaran|tanggal|pada|di|nominal|nominalnya|harga|itu|ini|dong|deh|nih)\b/g, ' ')
    .replace(/\b(?:januari|jan|februari|feb|maret|mar|april|apr|mei|juni|jun|juli|jul|agustus|agu|agt|september|sept|sep|oktober|okt|november|nov|desember|des)\b/g, ' ')
    .replace(/\b\d+[\d.,]*(?:k|rb|ribu|jt|juta|yen|jpy|idr|rp)?\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return value.split(' ').filter((x) => x.length >= 3)
}

async function findCorrectionCandidates(
  supabase: AdminClient,
  account: AccountContext,
  beforeText: string,
): Promise<TransactionRow[]> {
  const explicitId = beforeText.match(/\b(?:id|trx|transaksi)\s*[:#]?\s*([0-9a-f]{8}-[0-9a-f-]{27,})\b/i)?.[1]
  if (explicitId) {
    const row = await getTransactionById(supabase, account, explicitId)
    return row ? [row] : []
  }

  const date = parseNaturalDate(beforeText, account.account.timezone)
  const oldAmount = parseAmount(beforeText, account.activeCurrency)
  const tokens = targetTokens(beforeText, date.matchedText)

  let query = supabase
    .from('transactions')
    .select('*')
    .eq('account_id', account.account.id)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(date.matchedText ? 100 : 80)

  if (date.matchedText) query = query.eq('occurred_on', date.occurredOn)
  const { data, error } = await query
  if (error) throw error
  const rows = data || []
  if (!rows.length) return []

  const scored = rows.map((row: any) => {
    let score = 0
    if (date.matchedText && row.occurred_on === date.occurredOn) score += 8
    if (oldAmount && Number(row.amount) === oldAmount.amount && row.currency_code === oldAmount.currencyCode) score += 8
    const hay = normalizeRuleText(`${row.merchant || ''} ${row.item_description || ''}`)
    const tokenHits = tokens.filter((token) => hay.includes(token)).length
    score += tokenHits * 4
    if (tokens.length && tokenHits === tokens.length) score += 4
    return { row, score }
  })

  const hasSelector = Boolean(date.matchedText || oldAmount || tokens.length)
  if (!hasSelector) {
    const last = await getLastTransaction(supabase, account)
    return last ? [last] : []
  }

  scored.sort((a, b) => b.score - a.score)
  const top = scored[0]?.score || 0
  if (top <= 0) return []
  return scored.filter((item) => item.score === top).slice(0, 5).map((item) => item.row)
}

function splitCorrection(message: string) {
  const parts = message.split(/\bjadi\b/i)
  return {
    before: parts[0] || message,
    after: parts.length > 1 ? parts.slice(1).join(' jadi ') : message,
    hasArrow: parts.length > 1,
  }
}

async function applyCorrection(
  supabase: AdminClient,
  account: AccountContext,
  tx: TransactionRow,
  message: string,
): Promise<string | null> {
  const normalized = normalizeRuleText(message)
  const { after, hasArrow } = splitCorrection(message)
  const updates: Record<string, unknown> = {}
  const changes: string[] = []

  const newAmount = parseAmount(after, tx.currency_code as CurrencyCode)
  if (newAmount && (hasArrow || /\b(?:salah|keliru|nominal|nominalnya|harga|ubah|edit|koreksi|betulkan|perbaiki|harusnya|mestinya|seharusnya|semestinya)\b/.test(normalized) || /^\s*\d/.test(message))) {
    if (Number(tx.amount) !== newAmount.amount || tx.currency_code !== newAmount.currencyCode) {
      updates.amount = newAmount.amount
      updates.currency_code = newAmount.currencyCode
      changes.push(`Nominal: ${formatMoney(Number(tx.amount), tx.currency_code)} → ${formatMoney(newAmount.amount, newAmount.currencyCode)}`)
    }
  }

  const payment = knownPaymentFromText(after)
  if (payment && (/pakai|pake|bukan|jadi|ubah|ganti|edit|koreksi/.test(normalized) || !tx.payment_method)) {
    if (tx.payment_method !== payment) {
      updates.payment_method = payment
      changes.push(`Metode: ${tx.payment_method || '—'} → ${payment}`)
    }
  }

  const date = parseNaturalDate(after, account.account.timezone)
  if (date.matchedText && /\b(?:tanggal|jadi|ubah|ganti|edit|koreksi|kemarin|hari ini)\b/.test(normalized)) {
    if (tx.occurred_on !== date.occurredOn) {
      updates.occurred_on = date.occurredOn
      changes.push(`Tanggal: ${tx.occurred_on} → ${date.occurredOn}`)
    }
  }

  const categories = await loadAvailableCategories(supabase, account.account.id)
  const categoryMatch = matchCategoryByText(categories, after)
  if (categoryMatch && /(?:kategori|jadi|masuk|ganti|ubah|edit|koreksi)/.test(normalized)) {
    if (tx.category_id !== categoryMatch.category.id || tx.subcategory_id !== (categoryMatch.subcategory?.id || null)) {
      updates.category_id = categoryMatch.category.id
      updates.subcategory_id = categoryMatch.subcategory?.id || null
      changes.push(
        `Kategori: → ${categoryMatch.category.name}${categoryMatch.subcategory ? ` › ${categoryMatch.subcategory.name}` : ''}`,
      )
    }
  }

  if (!Object.keys(updates).length) return null

  const { error } = await supabase
    .from('transactions')
    .update(updates)
    .eq('id', tx.id)
    .eq('account_id', account.account.id)
  if (error) throw error

  if (categoryMatch) {
    if (tx.merchant) {
      await learnMerchantRule(supabase, {
        accountId: account.account.id,
        merchant: tx.merchant,
        categoryId: categoryMatch.category.id,
        subcategoryId: categoryMatch.subcategory?.id || null,
        source: 'correction',
      })
    } else if (tx.item_description) {
      const shortItem = normalizeRuleText(tx.item_description).split(' ').slice(0, 4).join(' ')
      if (shortItem) {
        await learnKeywordRule(supabase, {
          accountId: account.account.id,
          term: shortItem,
          categoryId: categoryMatch.category.id,
          subcategoryId: categoryMatch.subcategory?.id || null,
        })
      }
    }
  }

  await setPending(supabase, account, null)
  return formatCorrectionResult(tx.merchant || tx.item_description || 'Pengeluaran', changes)
}

export function looksLikeCorrection(message: string): boolean {
  const text = normalizeRuleText(message)
  if (/^(?:ganti|ubah|edit|koreksi|betulkan|perbaiki|salah\b|yang tadi|tadi bukan|tadi pakai|pakai )/.test(text)) return true
  if (/\bjadi\b/.test(text)) return true

  // Natural correction language such as:
  // "yang bensin kemarin salah" / "bensin tadi harusnya 48k".
  return /\b(?:salah|keliru|harusnya|mestinya|seharusnya|semestinya)\b/.test(text) &&
    /\b(?:tadi|kemarin|hari ini|transaksi|catatan|pengeluaran|bensin|makan|belanja|kopi|grab|gojek|qris|tunai|cash|bca|bri|mandiri)\b/.test(text)
}

export async function handleCorrection(
  supabase: AdminClient,
  account: AccountContext,
  message: string,
): Promise<string | null> {
  const state = await getConversationState(supabase, account)
  if (state?.pending_intent === 'correction_target') {
    const transactionId = String((state.pending_data as any)?.transaction_id || '')
    const tx = transactionId ? await getTransactionById(supabase, account, transactionId) : null
    if (!tx) {
      await setPending(supabase, account, null)
      return 'Transaksi yang dipilih sudah tidak tersedia.'
    }
    const result = await applyCorrection(supabase, account, tx, message)
    if (result) return result
    return formatCorrectionReady({
      amount: Number(tx.amount),
      currency: tx.currency_code,
      label: tx.merchant || tx.item_description || 'Pengeluaran',
      occurredOn: tx.occurred_on,
    })
  }

  const { before } = splitCorrection(message)
  const candidates = await findCorrectionCandidates(supabase, account, before)
  if (!candidates.length) return 'Saya tidak menemukan transaksi yang cocok untuk dikoreksi.'

  if (candidates.length > 1) {
    const pending: PendingCorrectionSelect = {
      transaction_ids: candidates.map((row) => row.id),
      original_message: message,
    }
    await setPending(supabase, account, 'correction_select', pending)
    return formatCorrectionChoices(candidates.map((row) => ({
      label: row.merchant || row.item_description || 'Pengeluaran',
      amount: Number(row.amount),
      currency: row.currency_code === 'JPY' ? 'JPY' : 'IDR',
      occurredOn: row.occurred_on,
    })))
  }

  const result = await applyCorrection(supabase, account, candidates[0], message)
  if (result) return result
  return formatCorrectionReady({
    amount: Number(candidates[0].amount),
    currency: candidates[0].currency_code,
    label: candidates[0].merchant || candidates[0].item_description || 'Pengeluaran',
    occurredOn: candidates[0].occurred_on,
  })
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
  }
  const word = text.match(/\b(?:yang\s+|pilih\s+|nomor\s+)?(pertama|kedua|ketiga|keempat|kelima|satu|dua|tiga|empat|lima)\b/)?.[1]
  return word && word in words ? words[word] : null
}

export async function handlePendingCorrectionResponse(
  supabase: AdminClient,
  account: AccountContext,
  message: string,
): Promise<string | null> {
  const state = await getConversationState(supabase, account)
  if (!state || !['correction_select', 'correction_target'].includes(String(state.pending_intent || ''))) return null

  const text = normalizeRuleText(message)
  if (/^(?:batal|batalkan|jangan|cancel)$/.test(text)) {
    await setPending(supabase, account, null)
    return '✅ Koreksi dibatalkan. Tidak ada transaksi yang diubah.'
  }

  if (state.pending_intent === 'correction_target') {
    // Do not trap the conversation in correction mode. If the user starts a clearly
    // different command, release the selected transaction and let the main router
    // handle the new intent.
    if (/^(?:menu|help|bantuan|dashboard|currency|mata uang|kode tautkan|hubungkan nomor|hapus|delete|buang|bersihkan|laporan|total|berapa|budget|insight)\b/.test(text)) {
      await setPending(supabase, account, null)
      return null
    }

    const transactionId = String((state.pending_data as any)?.transaction_id || '')
    const tx = transactionId ? await getTransactionById(supabase, account, transactionId) : null
    if (!tx) {
      await setPending(supabase, account, null)
      return 'Transaksi yang dipilih sudah tidak tersedia.'
    }
    const result = await applyCorrection(supabase, account, tx, message)
    return result || formatCorrectionReady({
      amount: Number(tx.amount),
      currency: tx.currency_code,
      label: tx.merchant || tx.item_description || 'Pengeluaran',
      occurredOn: tx.occurred_on,
    })
  }

  // Release selection mode if the user clearly starts another command.
  if (/^(?:menu|help|bantuan|dashboard|currency|mata uang|kode tautkan|hubungkan nomor|hapus|delete|buang|bersihkan|laporan|total|berapa|budget|insight)\b/.test(text)) {
    await setPending(supabase, account, null)
    return null
  }

  const pending = (state.pending_data || {}) as PendingCorrectionSelect
  const index = parseChoiceIndex(message)
  if (index === null) return 'Balas nomor transaksi yang ingin dikoreksi, atau *BATAL*.'
  const transactionId = pending.transaction_ids?.[index]
  if (!transactionId) return 'Nomor pilihan tidak tersedia. Pilih nomor yang ada di daftar.'

  const tx = await getTransactionById(supabase, account, transactionId)
  if (!tx) {
    await setPending(supabase, account, null)
    return 'Transaksi yang dipilih sudah tidak tersedia.'
  }

  // "yang kedua jadi 48k" can select and correct in one reply.
  // A plain selection such as "2" still applies the original correction request.
  const selectionOnly = /^(?:pilih\s+|nomor\s+|no\s+|yang\s+)?(?:\d{1,2}|pertama|kedua|ketiga|keempat|kelima|satu|dua|tiga|empat|lima)$/.test(text)
  const correctionMessage = selectionOnly ? pending.original_message : message
  const result = await applyCorrection(supabase, account, tx, correctionMessage)
  return result || formatCorrectionReady({
    amount: Number(tx.amount),
    currency: tx.currency_code,
    label: tx.merchant || tx.item_description || 'Pengeluaran',
    occurredOn: tx.occurred_on,
  })
}

export async function prepareCorrectionFromDashboard(
  supabase: AdminClient,
  account: AccountContext,
  transactionId: string,
): Promise<string> {
  const tx = await getTransactionById(supabase, account, transactionId)
  if (!tx) return 'Transaksi tidak ditemukan atau sudah dihapus.'

  await setPending(supabase, account, 'correction_target', { transaction_id: tx.id })
  const categories = await loadAvailableCategories(supabase, account.account.id)
  const { byId } = categoryMaps(categories)
  const category = byId.get(tx.category_id)?.name || null
  const subcategory = tx.subcategory_id ? byId.get(tx.subcategory_id)?.name || null : null

  return formatCorrectionReady({
    amount: Number(tx.amount),
    currency: tx.currency_code === 'JPY' ? 'JPY' : 'IDR',
    label: tx.merchant || tx.item_description || 'Pengeluaran',
    occurredOn: tx.occurred_on,
    category: category ? `${category}${subcategory ? ` › ${subcategory}` : ''}` : null,
  })
}
