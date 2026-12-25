import { AI } from './config.ts'
import type { AdminClient } from './supabase.ts'
import type { CategoryRecord, ParsedDraft } from './types.ts'
import { extractJsonObject } from './json.ts'

export type AiClassificationItem = {
  index: number
  category_slug: string | null
  subcategory_slug: string | null
  merchant?: string | null
  item_description?: string | null
  confidence?: number
}

function categoryPrompt(categories: CategoryRecord[]): string {
  const byParent = new Map<string | null, CategoryRecord[]>()
  for (const c of categories) {
    const key = c.parent_id || null
    if (!byParent.has(key)) byParent.set(key, [])
    byParent.get(key)!.push(c)
  }

  const mains = (byParent.get(null) || []).filter((c) => c.slug)
  return mains
    .map((main) => {
      const children = (byParent.get(main.id) || []).filter((c) => c.slug)
      const subs = children.map((x) => `${x.slug}=${x.name}`).join(', ')
      return `${main.slug}=${main.name}${subs ? ` -> ${subs}` : ''}`
    })
    .join('\n')
}

async function logAiUsage(
  supabase: AdminClient,
  args: {
    accountId: string
    messageLogId?: string | null
    transactionId?: string | null
    purpose: string
    provider: string
    model: string
    success: boolean
    latencyMs: number
    inputTokens?: number | null
    outputTokens?: number | null
    errorText?: string | null
  },
) {
  await supabase.from('ai_usage_logs').insert({
    account_id: args.accountId,
    message_log_id: args.messageLogId || null,
    transaction_id: args.transactionId || null,
    purpose: args.purpose,
    provider: args.provider,
    model: args.model,
    success: args.success,
    latency_ms: args.latencyMs,
    input_tokens: args.inputTokens ?? null,
    output_tokens: args.outputTokens ?? null,
    error_text: args.errorText || null,
  })
}

async function callProvider(
  supabase: AdminClient,
  provider: NonNullable<ReturnType<typeof AI.primary>>,
  args: {
    accountId: string
    messageLogId?: string | null
    purpose: string
    system: string
    user: string
    maxTokens?: number
  },
): Promise<{ json: any; provider: string; model: string }> {
  const started = Date.now()
  try {
    const send = () => fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: provider.model,
        messages: [
          { role: 'system', content: args.system },
          { role: 'user', content: args.user },
        ],
        temperature: 0.1,
        max_tokens: args.maxTokens ?? 1200,
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(20_000),
    })

    let response = await send()
    // Kuota per menit sering pulih dalam hitungan detik; tunggu sebentar sebelum memakai cadangan.
    for (let left = 10; response.status === 429;) {
      const wait = Number(response.headers.get('retry-after'))
      if (!(wait > 0 && wait <= left)) break
      left -= wait
      await response.body?.cancel()
      await new Promise((resolve) => setTimeout(resolve, wait * 1000 + 200))
      response = await send()
    }

    const raw = await response.text()
    if (!response.ok) throw new Error(`AI HTTP ${response.status}: ${raw}`)

    const outer = JSON.parse(raw)
    const content = outer?.choices?.[0]?.message?.content
    if (!content) throw new Error('AI response has no message content.')

    const json = extractJsonObject(content)
    await logAiUsage(supabase, {
      accountId: args.accountId,
      messageLogId: args.messageLogId,
      purpose: args.purpose,
      provider: provider.name,
      model: provider.model,
      success: true,
      latencyMs: Date.now() - started,
      inputTokens: outer?.usage?.prompt_tokens ?? null,
      outputTokens: outer?.usage?.completion_tokens ?? null,
    })

    return { json, provider: provider.name, model: provider.model }
  } catch (error) {
    await logAiUsage(supabase, {
      accountId: args.accountId,
      messageLogId: args.messageLogId,
      purpose: args.purpose,
      provider: provider.name,
      model: provider.model,
      success: false,
      latencyMs: Date.now() - started,
      errorText: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}

export async function callAiWithFallback(
  supabase: AdminClient,
  args: {
    accountId: string
    messageLogId?: string | null
    purpose: string
    system: string
    user: string
    maxTokens?: number
  },
) {
  const primary = AI.primary()
  const fallback = AI.fallback()

  if (!primary && !fallback) throw new Error('Tidak ada AI provider yang dikonfigurasi.')

  if (primary) {
    try {
      return await callProvider(supabase, primary, args)
    } catch (error) {
      if (!fallback) throw error
    }
  }

  return await callProvider(supabase, fallback!, args)
}

export async function classifyDraftsWithAi(
  supabase: AdminClient,
  args: {
    accountId: string
    messageLogId?: string | null
    drafts: ParsedDraft[]
    categories: CategoryRecord[]
  },
): Promise<{ items: AiClassificationItem[]; provider: string; model: string }> {
  const system = `Kamu adalah classifier pengeluaran pribadi Indonesia/Jepang.
Balas HANYA JSON valid.
Jangan menciptakan kategori utama baru.
WAJIB pilih category_slug dari daftar yang tersedia; jangan mengembalikan null jika transaksi dapat dipahami.
Subkategori hanya boleh memilih subcategory_slug yang tersedia; jika tidak ada yang cocok, isi null.
Pisahkan merchant (nama toko/brand/tempat) dari item_description (barang/makanan/jasa) jika dapat diketahui.
confidence dari 0 sampai 1.

Kategori tersedia:\n${categoryPrompt(args.categories)}

Format:
{"items":[{"index":0,"category_slug":"food_drink","subcategory_slug":"food_dining","merchant":"HokBen","item_description":null,"confidence":0.95}]}`

  const user = JSON.stringify(
    args.drafts.map((d, index) => ({
      index,
      text: d.raw,
      parsed_item: d.item_description,
      amount: d.amount,
      currency: d.currency_code,
    })),
  )

  const result = await callAiWithFallback(supabase, {
    accountId: args.accountId,
    messageLogId: args.messageLogId,
    purpose: 'classification',
    system,
    user,
  })

  return {
    items: Array.isArray(result.json?.items) ? result.json.items : [],
    provider: result.provider,
    model: result.model,
  }
}
