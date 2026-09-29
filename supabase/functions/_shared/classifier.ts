import type { AdminClient } from './supabase.ts'
import type { CategoryRecord, Classification, ParsedDraft } from './types.ts'
import { categoryMaps } from './categories.ts'
import { normalizeRuleText } from './normalize.ts'


function removeMatchedMerchantFromItem(
  itemDescription: string | null,
  matchedTerm: string | null,
): string | null {
  if (!itemDescription || !matchedTerm) return itemDescription

  const escaped = matchedTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const cleaned = itemDescription
    .replace(new RegExp(escaped, 'ig'), ' ')
    .replace(/\s+/g, ' ')
    .trim()

  return cleaned || null
}

function matchesRule(text: string, term: string, matchType: string): boolean {
  const normalizedText = normalizeRuleText(text)
  const normalizedTerm = normalizeRuleText(term)
  if (!normalizedTerm) return false

  if (matchType === 'exact') return normalizedText === normalizedTerm
  if (matchType === 'phrase') return normalizedText.includes(normalizedTerm)
  return normalizedText.includes(normalizedTerm)
}

export async function classifyDeterministically(
  supabase: AdminClient,
  args: {
    accountId: string
    draft: ParsedDraft
    categories: CategoryRecord[]
  },
): Promise<Classification | null> {
  const [keywordResult, merchantResult] = await Promise.all([
    supabase
      .from('keyword_rules')
      .select('id, account_id, term, normalized_term, match_type, category_id, subcategory_id, source, priority, confidence')
      .or(`account_id.is.null,account_id.eq.${args.accountId}`)
      .eq('is_active', true),
    supabase
      .from('merchant_rules')
      .select('id, account_id, term, normalized_term, canonical_merchant, match_type, category_id, subcategory_id, source, priority, confidence')
      .or(`account_id.is.null,account_id.eq.${args.accountId}`)
      .eq('is_active', true),
  ])

  if (keywordResult.error) throw keywordResult.error
  if (merchantResult.error) throw merchantResult.error

  type Candidate = {
    kind: 'keyword' | 'merchant'
    rule: any
    score: number
  }

  const candidates: Candidate[] = []
  const haystack = args.draft.descriptionText || args.draft.raw

  for (const rule of keywordResult.data || []) {
    if (!matchesRule(haystack, rule.term, rule.match_type)) continue
    // Item/keyword is intentionally stronger than merchant. A personal keyword is strongest.
    const personalBonus = rule.account_id ? 2000 : 0
    candidates.push({
      kind: 'keyword',
      rule,
      score: 5000 + personalBonus + Number(rule.priority || 0),
    })
  }

  for (const rule of merchantResult.data || []) {
    if (!matchesRule(haystack, rule.term, rule.match_type)) continue
    const personalBonus = rule.account_id ? 2000 : 0
    candidates.push({
      kind: 'merchant',
      rule,
      score: 1000 + personalBonus + Number(rule.priority || 0),
    })
  }

  if (!candidates.length) return null
  candidates.sort((a, b) => b.score - a.score)
  const winner = candidates[0]
  const merchantCandidate = candidates.find((candidate) => candidate.kind === 'merchant') || null

  const { byId } = categoryMaps(args.categories)
  const category = byId.get(winner.rule.category_id) || null
  const subcategory = winner.rule.subcategory_id
    ? byId.get(winner.rule.subcategory_id) || null
    : null

  if (!category) return null

  if (winner.kind === 'merchant') {
    const merchant = winner.rule.canonical_merchant || winner.rule.term
    const descNorm = normalizeRuleText(args.draft.item_description || '')
    const merchantNorm = normalizeRuleText(merchant)
    const item = descNorm === merchantNorm ? null : args.draft.item_description

    return {
      category_id: category.id,
      subcategory_id: subcategory?.id || null,
      category_name: category.name,
      subcategory_name: subcategory?.name || null,
      merchant,
      item_description: item,
      source: winner.rule.account_id ? 'user_rule' : 'merchant',
      confidence: Number(winner.rule.confidence ?? 1),
      ai_provider: null,
      ai_model: null,
    }
  }

  const matchedMerchant = merchantCandidate
    ? merchantCandidate.rule.canonical_merchant || merchantCandidate.rule.term
    : args.draft.merchant

  const cleanedItem = merchantCandidate
    ? removeMatchedMerchantFromItem(
        args.draft.item_description,
        merchantCandidate.rule.term,
      )
    : args.draft.item_description

  return {
    category_id: category.id,
    subcategory_id: subcategory?.id || null,
    category_name: category.name,
    subcategory_name: subcategory?.name || null,
    merchant: matchedMerchant || null,
    item_description: cleanedItem,
    source: winner.rule.account_id ? 'user_rule' : 'keyword',
    confidence: Number(winner.rule.confidence ?? 1),
    ai_provider: null,
    ai_model: null,
  }
}

export async function learnMerchantRule(
  supabase: AdminClient,
  args: {
    accountId: string
    merchant: string
    categoryId: string
    subcategoryId: string | null
    source: 'ai' | 'correction' | 'user'
    confidence?: number
  },
): Promise<void> {
  const term = args.merchant.trim()
  if (!term) return

  const normalized = normalizeRuleText(term)
  const { data: existing, error: findError } = await supabase
    .from('merchant_rules')
    .select('id')
    .eq('account_id', args.accountId)
    .eq('normalized_term', normalized)
    .maybeSingle()

  if (findError) throw findError

  const payload = {
    account_id: args.accountId,
    term,
    normalized_term: normalized,
    canonical_merchant: term,
    match_type: 'contains',
    category_id: args.categoryId,
    subcategory_id: args.subcategoryId,
    source: args.source,
    priority: args.source === 'correction' ? 500 : 200,
    confidence: args.confidence ?? 1,
    is_active: true,
    last_used_at: new Date().toISOString(),
  }

  if (existing) {
    const { error } = await supabase.from('merchant_rules').update(payload).eq('id', existing.id)
    if (error) throw error
    return
  }

  const { error } = await supabase.from('merchant_rules').insert(payload)
  if (error && error.code !== '23505') throw error
}

export async function learnKeywordRule(
  supabase: AdminClient,
  args: {
    accountId: string
    term: string
    categoryId: string
    subcategoryId: string | null
  },
): Promise<void> {
  const term = args.term.trim()
  if (!term) return
  const normalized = normalizeRuleText(term)

  const { data: existing } = await supabase
    .from('keyword_rules')
    .select('id')
    .eq('account_id', args.accountId)
    .eq('normalized_term', normalized)
    .maybeSingle()

  const payload = {
    account_id: args.accountId,
    term,
    normalized_term: normalized,
    match_type: 'contains',
    category_id: args.categoryId,
    subcategory_id: args.subcategoryId,
    source: 'correction',
    priority: 500,
    confidence: 1,
    is_active: true,
    last_used_at: new Date().toISOString(),
  }

  if (existing) {
    await supabase.from('keyword_rules').update(payload).eq('id', existing.id)
  } else {
    const { error } = await supabase.from('keyword_rules').insert(payload)
    if (error && error.code !== '23505') throw error
  }
}
