import type { AdminClient } from './supabase.ts'
import type { AccountContext, CategoryRecord } from './types.ts'
import type { Find, Row } from './plan-types.ts'
import { normalizeRuleText } from './normalize.ts'

const PAGE = 1000

// deno-lint-ignore no-explicit-any
export type TransactionRow = Record<string, any>

/** Cari kategori dari nama yang tampil ke pengguna. Nama subkategori saja juga dikenali. */
export function findCategory(categories: CategoryRecord[], category?: string | null, sub?: string | null) {
  const same = (c: CategoryRecord, name: string) => normalizeRuleText(c.name) === normalizeRuleText(name)
  let main = category ? categories.find((c) => !c.parent_id && same(c, category)) || null : null
  const wanted = sub || (category && !main ? category : null)
  const child = wanted
    ? categories.find((c) => c.parent_id && same(c, wanted) && (!main || c.parent_id === main.id)) || null
    : null
  if (child && !main) main = categories.find((c) => c.id === child.parent_id) || null
  return { category: main, sub: main ? child : null }
}

export async function findTransactions(
  supabase: AdminClient,
  account: AccountContext,
  find: Find,
  categories: CategoryRecord[],
): Promise<TransactionRow[]> {
  const scope = findCategory(categories, find.category, find.sub)
  // Kategori yang tidak dikenal tidak boleh diam-diam berarti "semua transaksi".
  if ((find.category || find.sub) && !scope.category) return []

  const rows: TransactionRow[] = []
  for (let offset = 0; ; offset += PAGE) {
    let query = supabase
      .from('transactions')
      .select('id,amount,currency_code,merchant,item_description,payment_method,category_id,subcategory_id,occurred_on,created_at')
      .eq('account_id', account.account.id)
      .is('deleted_at', null)
    if (find.id) query = query.eq('id', find.id)
    if (find.from) query = query.gte('occurred_on', find.from)
    if (find.to) query = query.lte('occurred_on', find.to)
    if (find.currency) query = query.eq('currency_code', find.currency)
    if (find.amount) query = query.eq('amount', find.amount)
    if (scope.category) query = query.eq('category_id', scope.category.id)
    if (scope.sub) query = query.eq('subcategory_id', scope.sub.id)
    if (find.payment) query = query.ilike('payment_method', find.payment.replace(/[%_\\]/g, '\\$&'))
    const { data, error } = await query
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + PAGE - 1)
    if (error) throw error
    rows.push(...(data || []))
    if ((data || []).length < PAGE) break
  }

  const words = normalizeRuleText(find.text || '').split(' ').filter(Boolean)
  if (!words.length) return rows
  return rows.filter((row) => {
    const text = normalizeRuleText(`${row.merchant || ''} ${row.item_description || ''}`)
    return words.every((word) => text.includes(word))
  })
}

export function toRow(row: TransactionRow, categories: CategoryRecord[]): Row {
  const name = (id: string | null) => categories.find((c) => c.id === id)?.name || null
  return {
    id: row.id,
    label: row.merchant || row.item_description || 'Pengeluaran',
    amount: Number(row.amount || 0),
    currency: row.currency_code === 'JPY' ? 'JPY' : 'IDR',
    date: row.occurred_on,
    payment: row.payment_method || null,
    category: name(row.subcategory_id) || name(row.category_id),
    merchant: row.merchant || null,
    item: row.item_description || null,
  }
}

/** Salah hanya bila pesan jelas menyebut kategori utamanya dan tidak menyebut subkategorinya. */
export function namesSub(message: string, category: string, sub: string): boolean {
  const words = (value: string) => normalizeRuleText(value).split(' ').filter((word) => word.length >= 4)
  const said = words(message)
  const hits = (word: string, names: string[]) => names.some((name) => name.startsWith(word) || word.startsWith(name))
  const main = said.filter((word) => hits(word, words(category)))
  return !main.length || said.some((word) => !main.includes(word) && hits(word, words(sub)))
}
