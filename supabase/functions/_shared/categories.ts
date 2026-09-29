import type { AdminClient } from './supabase.ts'
import type { CategoryRecord } from './types.ts'
import { normalizeRuleText } from './normalize.ts'
import { APP } from './config.ts'

export async function loadAvailableCategories(
  supabase: AdminClient,
  accountId: string,
): Promise<CategoryRecord[]> {
  const { data, error } = await supabase
    .from('categories')
    .select('id, account_id, parent_id, name, slug, icon, source, is_active')
    .or(`account_id.is.null,account_id.eq.${accountId}`)
    .eq('is_active', true)

  if (error) throw error
  return (data || []) as CategoryRecord[]
}

export function categoryMaps(categories: CategoryRecord[]) {
  const byId = new Map(categories.map((c) => [c.id, c]))
  const bySlug = new Map(
    categories.filter((c) => c.slug).map((c) => [String(c.slug), c]),
  )
  return { byId, bySlug }
}

export function matchCategoryByText(
  categories: CategoryRecord[],
  text: string,
): { category: CategoryRecord; subcategory: CategoryRecord | null } | null {
  const normalized = normalizeRuleText(text)
  const mains = categories.filter((c) => !c.parent_id)
  const subs = categories.filter((c) => c.parent_id)

  for (const sub of subs) {
    const n = normalizeRuleText(sub.name)
    if (n && normalized.includes(n)) {
      const parent = mains.find((c) => c.id === sub.parent_id)
      if (parent) return { category: parent, subcategory: sub }
    }
  }

  for (const main of mains) {
    const n = normalizeRuleText(main.name)
    if (n && normalized.includes(n)) {
      return { category: main, subcategory: null }
    }
  }

  return null
}

export async function resolveAiCategory(
  supabase: AdminClient,
  args: {
    accountId: string
    categories: CategoryRecord[]
    categorySlug: string | null
    subcategorySlug: string | null
    newSubcategoryName?: string | null
  },
): Promise<{ category: CategoryRecord | null; subcategory: CategoryRecord | null }> {
  const { bySlug } = categoryMaps(args.categories)
  const category = args.categorySlug ? bySlug.get(args.categorySlug) || null : null
  if (!category || category.parent_id) return { category: null, subcategory: null }

  if (args.subcategorySlug) {
    const sub = bySlug.get(args.subcategorySlug) || null
    if (sub && sub.parent_id === category.id) return { category, subcategory: sub }
  }

  const name = String(args.newSubcategoryName || '').trim()
  if (!name || !APP.allowAiSubcategory()) return { category, subcategory: null }

  const existing = args.categories.find(
    (c) =>
      c.account_id === args.accountId &&
      c.parent_id === category.id &&
      normalizeRuleText(c.name) === normalizeRuleText(name),
  )
  if (existing) return { category, subcategory: existing }

  const { data, error } = await supabase
    .from('categories')
    .insert({
      account_id: args.accountId,
      parent_id: category.id,
      name,
      source: 'ai',
      is_active: true,
    })
    .select('id, account_id, parent_id, name, slug, icon, source, is_active')
    .single()

  if (error) {
    // A concurrent request may have created it first.
    const { data: retry } = await supabase
      .from('categories')
      .select('id, account_id, parent_id, name, slug, icon, source, is_active')
      .eq('account_id', args.accountId)
      .eq('parent_id', category.id)
      .ilike('name', name)
      .maybeSingle()
    return { category, subcategory: (retry as CategoryRecord | null) || null }
  }

  return { category, subcategory: data as CategoryRecord }
}
