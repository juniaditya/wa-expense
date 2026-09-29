import type { AdminClient } from './supabase.ts'
import type { AccountContext, CategoryRecord, Classification, ParsedDraft, StoredTransaction } from './types.ts'
import { splitTransactionCandidates, parseLocalDraft } from './parser.ts'
import { classifyDeterministically, learnMerchantRule } from './classifier.ts'
import { loadAvailableCategories, resolveAiCategory } from './categories.ts'
import { classifyDraftsWithAi, parseMessageWithAi } from './ai.ts'
import { AI, APP } from './config.ts'
import { todayYmd } from './date.ts'
import {
  formatDuplicateTransactions,
  formatMultipleTransactionSuccess,
  formatSingleTransactionSuccess,
  formatCategoryClarification,
} from './response-formatters.ts'

function aiSource(provider: string): 'ai_primary' | 'ai_fallback' {
  return provider === AI.primary()?.name ? 'ai_primary' : 'ai_fallback'
}

async function classificationFromAiItem(
  supabase: AdminClient,
  args: {
    account: AccountContext
    categories: CategoryRecord[]
    item: any
    provider: string
    model: string
    draft: ParsedDraft
  },
): Promise<Classification> {
  const resolved = await resolveAiCategory(supabase, {
    accountId: args.account.account.id,
    categories: args.categories,
    categorySlug: args.item?.category_slug || null,
    subcategorySlug: args.item?.subcategory_slug || null,
    newSubcategoryName: args.item?.new_subcategory_name || null,
  })

  const category = resolved.category
  const subcategory = resolved.subcategory

  return {
    category_id: category?.id || null,
    subcategory_id: subcategory?.id || null,
    category_name: category?.name || 'Perlu kategori',
    subcategory_name: subcategory?.name || null,
    merchant: args.item?.merchant || args.draft.merchant || null,
    item_description: args.item?.item_description || args.draft.item_description || null,
    source: aiSource(args.provider),
    confidence: Math.max(0, Math.min(1, Number(args.item?.confidence ?? 0.75))),
    ai_provider: args.provider,
    ai_model: args.model,
  }
}

export async function processTransactionMessage(
  supabase: AdminClient,
  args: {
    account: AccountContext
    message: string
    messageLogId: string
  },
): Promise<{ transactions: StoredTransaction[]; reply: string }> {
  // Idempotency: if this inbound message already created transactions, do not create them again.
  const { data: existingRows, error: existingError } = await supabase
    .from('transactions')
    .select('id, amount, currency_code, category_id, subcategory_id, merchant, item_description, payment_method, occurred_on, classification_source, source_item_index')
    .eq('source_message_log_id', args.messageLogId)
    .eq('account_id', args.account.account.id)
    .is('deleted_at', null)
    .order('source_item_index', { ascending: true })

  if (existingError) throw existingError
  if (existingRows?.length) {
    return {
      transactions: existingRows as StoredTransaction[],
      reply: formatDuplicateTransactions(
        existingRows.map((tx: any) => ({
          amount: Number(tx.amount || 0),
          currency_code: tx.currency_code,
          merchant: tx.merchant,
          item_description: tx.item_description,
        })),
      ),
    }
  }

  const categories = await loadAvailableCategories(supabase, args.account.account.id)
  const segments = splitTransactionCandidates(args.message)
  const drafts = segments.map((segment) =>
    parseLocalDraft(
      segment,
      args.account.activeCurrency,
      args.account.account.timezone || APP.defaultTimezone(),
    ),
  )

  let finalDrafts: ParsedDraft[] = []
  let classifications: Classification[] = []

  if (drafts.length && drafts.every(Boolean)) {
    finalDrafts = drafts as ParsedDraft[]
    classifications = new Array(finalDrafts.length)
    const unresolved: number[] = []

    for (let i = 0; i < finalDrafts.length; i++) {
      const deterministic = await classifyDeterministically(supabase, {
        accountId: args.account.account.id,
        draft: finalDrafts[i],
        categories,
      })
      if (deterministic) classifications[i] = deterministic
      else unresolved.push(i)
    }

    if (unresolved.length && AI.enabled()) {
      try {
        const subset = unresolved.map((i) => finalDrafts[i])
        const ai = await classifyDraftsWithAi(supabase, {
          accountId: args.account.account.id,
          messageLogId: args.messageLogId,
          drafts: subset,
          categories,
        })

        for (const item of ai.items) {
          const originalIndex = unresolved[Number(item.index)]
          if (originalIndex === undefined) continue
          classifications[originalIndex] = await classificationFromAiItem(supabase, {
            account: args.account,
            categories,
            item,
            provider: ai.provider,
            model: ai.model,
            draft: finalDrafts[originalIndex],
          })
        }
      } catch (error) {
        console.error('AI classification failed:', error)
      }
    }
  } else if (AI.enabled()) {
    const ai = await parseMessageWithAi(supabase, {
      accountId: args.account.account.id,
      messageLogId: args.messageLogId,
      message: args.message,
      activeCurrency: args.account.activeCurrency,
      today: todayYmd(args.account.account.timezone),
      categories,
    })

    for (const item of ai.transactions) {
      const amount = Math.round(Number(item.amount || 0))
      if (amount <= 0) continue
      const currency = item.currency === 'JPY' ? 'JPY' : item.currency === 'IDR' ? 'IDR' : args.account.activeCurrency
      const draft: ParsedDraft = {
        raw: args.message,
        amount,
        currency_code: currency,
        payment_method: item.payment_method || null,
        occurred_on: /^20\d{2}-\d{2}-\d{2}$/.test(String(item.occurred_on || ''))
          ? String(item.occurred_on)
          : todayYmd(args.account.account.timezone),
        merchant: item.merchant || null,
        item_description: item.item_description || null,
        descriptionText: `${item.merchant || ''} ${item.item_description || ''}`.trim(),
      }
      finalDrafts.push(draft)
      classifications.push(
        await classificationFromAiItem(supabase, {
          account: args.account,
          categories,
          item,
          provider: ai.provider,
          model: ai.model,
          draft,
        }),
      )
    }
  }

  if (!finalDrafts.length) {
    throw new Error('Nominal transaksi tidak dapat dibaca. Contoh: "sate 15k" atau "ramen 1500".')
  }

  for (let i = 0; i < finalDrafts.length; i++) {
    if (classifications[i]) continue
    classifications[i] = {
      category_id: null,
      subcategory_id: null,
      category_name: 'Perlu kategori',
      subcategory_name: null,
      merchant: finalDrafts[i].merchant,
      item_description: finalDrafts[i].item_description,
      source: 'unknown',
      confidence: null,
      ai_provider: null,
      ai_model: null,
    }
  }

  const unresolvedIndex = classifications.findIndex((item) => !item?.category_id)
  if (unresolvedIndex >= 0) {
    const draft = finalDrafts[unresolvedIndex]
    const mains = categories
      .filter((category) => !category.parent_id && category.slug !== 'other')
      .map((category) => category.name)
      .slice(0, 8)
    return {
      transactions: [],
      reply: formatCategoryClarification({
        label: draft.item_description || draft.merchant || 'Pengeluaran',
        amount: draft.amount,
        currency: draft.currency_code,
        categories: mains,
      }),
    }
  }

  const rows = finalDrafts.map((draft, i) => {
    const c = classifications[i]
    return {
      account_id: args.account.account.id,
      source_phone_id: args.account.phone.id,
      source_message_log_id: args.messageLogId,
      source_item_index: i,
      amount: draft.amount,
      currency_code: draft.currency_code,
      category_id: c.category_id,
      subcategory_id: c.subcategory_id,
      merchant: c.merchant || draft.merchant,
      item_description: c.item_description || draft.item_description,
      payment_method: draft.payment_method,
      occurred_on: draft.occurred_on,
      original_message: args.message,
      input_mode: 'whatsapp_text',
      classification_source: c.source,
      classification_confidence: c.confidence,
      ai_provider: c.ai_provider || null,
      ai_model: c.ai_model || null,
      metadata: {
        segment: draft.raw,
      },
    }
  })

  const { data, error } = await supabase
    .from('transactions')
    .insert(rows)
    .select('id, amount, currency_code, category_id, subcategory_id, merchant, item_description, payment_method, occurred_on, classification_source')
  if (error) throw error

  const stored = (data || []) as StoredTransaction[]
  const last = stored[stored.length - 1]
  if (last) {
    const expiresAt = new Date(Date.now() + APP.contextMinutes() * 60_000).toISOString()
    const { error: stateError } = await supabase.from('conversation_state').upsert(
      {
        account_id: args.account.account.id,
        phone_id: args.account.phone.id,
        last_transaction_id: last.id,
        last_message_log_id: args.messageLogId,
        pending_intent: null,
        pending_data: {},
        context_expires_at: expiresAt,
        last_message_at: new Date().toISOString(),
      },
      { onConflict: 'phone_id' },
    )
    if (stateError) console.error('conversation_state upsert failed:', stateError)
  }

  for (let i = 0; i < stored.length; i++) {
    const c = classifications[i]
    if (
      c?.merchant &&
      c.category_id &&
      c.source.startsWith('ai_') &&
      Number(c.confidence || 0) >= 0.8
    ) {
      try {
        await learnMerchantRule(supabase, {
          accountId: args.account.account.id,
          merchant: c.merchant,
          categoryId: c.category_id,
          subcategoryId: c.subcategory_id,
          source: 'ai',
          confidence: c.confidence || 0.8,
        })
      } catch (error) {
        console.error('merchant learning failed:', error)
      }
    }
  }

  const replyRows = stored.map((tx, i) => ({
    amount: Number(tx.amount || 0),
    currency_code: tx.currency_code,
    category_name: classifications[i]?.category_name || 'Perlu kategori',
    subcategory_name: classifications[i]?.subcategory_name || null,
    merchant: tx.merchant,
    item_description: tx.item_description,
    payment_method: tx.payment_method,
    occurred_on: tx.occurred_on,
  }))

  if (replyRows.length === 1) {
    return {
      transactions: stored,
      reply: formatSingleTransactionSuccess(
        replyRows[0],
        args.account.account.timezone || APP.defaultTimezone(),
      ),
    }
  }

  return {
    transactions: stored,
    reply: formatMultipleTransactionSuccess(replyRows),
  }
}
