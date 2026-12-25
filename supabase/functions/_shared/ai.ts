import { AI } from './config.ts'
import type { AdminClient } from './supabase.ts'
import type { CategoryRecord, CurrencyCode, ParsedDraft } from './types.ts'
import { extractJsonObject } from './json.ts'

export type AiClassificationItem = {
  index: number
  category_slug: string | null
  subcategory_slug: string | null
  new_subcategory_name?: string | null
  merchant?: string | null
  item_description?: string | null
  confidence?: number
}

export type AiParsedTransaction = {
  amount: number
  currency: CurrencyCode
  category_slug: string | null
  subcategory_slug: string | null
  new_subcategory_name?: string | null
  merchant?: string | null
  item_description?: string | null
  payment_method?: string | null
  occurred_on?: string | null
  confidence?: number
}

export type AiReportIntent = {
  metric?:
    | 'total'
    | 'count'
    | 'list'
    | 'largest'
    | 'top_categories'
    | 'top_merchants'
    | 'recent'
    | 'compare_months'
    | null
  period?: 'today' | 'yesterday' | 'week' | 'month' | 'last_month' | 'year' | null
  currency?: CurrencyCode | null
  category_slug?: string | null
  subcategory_slug?: string | null
  merchant?: string | null
  payment_method?: string | null
  limit?: number | null
  sort?: 'time_desc' | 'time_asc' | 'amount_desc' | 'amount_asc' | null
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
  },
): Promise<{ json: any; provider: string; model: string }> {
  const started = Date.now()
  try {
    const response = await fetch(`${provider.baseUrl}/chat/completions`, {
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
        max_tokens: 1200,
        response_format: { type: 'json_object' },
      }),
    })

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

async function callAiWithFallback(
  supabase: AdminClient,
  args: {
    accountId: string
    messageLogId?: string | null
    purpose: string
    system: string
    user: string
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
Subkategori boleh memilih subcategory_slug yang tersedia. Jika benar-benar perlu subkategori baru, isi new_subcategory_name dalam Bahasa Indonesia, singkat, dan jangan buat kategori utama baru.
Pisahkan merchant (nama toko/brand/tempat) dari item_description (barang/makanan/jasa) jika dapat diketahui.
confidence dari 0 sampai 1.

Kategori tersedia:\n${categoryPrompt(args.categories)}

Format:
{"items":[{"index":0,"category_slug":"food_drink","subcategory_slug":"food_dining","new_subcategory_name":null,"merchant":"HokBen","item_description":null,"confidence":0.95}]}`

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

export async function parseMessageWithAi(
  supabase: AdminClient,
  args: {
    accountId: string
    messageLogId?: string | null
    message: string
    activeCurrency: CurrencyCode
    today: string
    categories: CategoryRecord[]
  },
): Promise<{ transactions: AiParsedTransaction[]; provider: string; model: string }> {
  const system = `Kamu adalah parser pengeluaran pribadi.
Balas HANYA JSON valid.
Pesan dapat berisi satu atau beberapa pengeluaran.
Semua transaksi adalah PENGELUARAN, bukan pemasukan.
Mata uang default user: ${args.activeCurrency}.
Tanggal hari ini: ${args.today}.
Aturan currency: rb/ribu/k/jt/juta/Rp => IDR; yen/¥/円 => JPY; jika tidak eksplisit gunakan default user.
Tanggal output yyyy-MM-dd.
Jangan menciptakan kategori utama baru. WAJIB gunakan category_slug dari daftar jika transaksi dapat dipahami; jangan gunakan kategori 'other' atau 'Lainnya'. Subkategori baru boleh diusulkan lewat new_subcategory_name.

Kategori:\n${categoryPrompt(args.categories)}

Format:
{"transactions":[{"amount":25000,"currency":"IDR","category_slug":"food_drink","subcategory_slug":"food_dining","new_subcategory_name":null,"merchant":null,"item_description":"Sate","payment_method":"BCA","occurred_on":"${args.today}","confidence":0.95}]}`

  const result = await callAiWithFallback(supabase, {
    accountId: args.accountId,
    messageLogId: args.messageLogId,
    purpose: 'transaction_parse',
    system,
    user: args.message,
  })

  return {
    transactions: Array.isArray(result.json?.transactions) ? result.json.transactions : [],
    provider: result.provider,
    model: result.model,
  }
}

export async function parseReportIntentWithAi(
  supabase: AdminClient,
  args: {
    accountId: string
    messageLogId?: string | null
    message: string
    categories: CategoryRecord[]
    previousContext?: AiReportIntent | null
  },
): Promise<AiReportIntent | null> {
  const previous = args.previousContext
    ? JSON.stringify(args.previousContext)
    : 'null'

  const system = `Ubah pesan user menjadi JSON intent laporan pengeluaran pribadi.
Jangan hitung uang sendiri. Tugasmu hanya memahami maksud user.
User boleh memakai bahasa natural dan pesan lanjutan yang pendek seperti:
- "yang makanan saja"
- "yang qris"
- "yang paling mahal"
- "totalnya berapa"
- "apa saja"
- "urutkan dari terbesar"
- "5 teratas"

Jika ada previous_context, anggap pesan pendek sebagai lanjutan konteks tersebut.
Pertahankan filter/periode sebelumnya kecuali user secara eksplisit mengubahnya.

Metric yang diperbolehkan:
- total = total nominal
- count = jumlah transaksi
- list = daftar/rincian item transaksi
- largest = satu transaksi terbesar
- top_categories = ranking kategori
- top_merchants = ranking merchant
- recent = transaksi terakhir tanpa terikat periode
- compare_months = bandingkan bulan ini dengan bulan lalu

Period hanya: today, yesterday, week, month, last_month, year.
Currency hanya IDR atau JPY jika eksplisit; jika tidak, pertahankan previous_context atau null.
payment_method adalah teks metode pembayaran seperti QRIS, BCA, Tunai, GoPay, dst.
sort hanya: time_desc, time_asc, amount_desc, amount_asc.
Untuk pertanyaan "apa saja", "rincian", "tampilkan", gunakan metric=list.
Untuk "yang paling mahal" gunakan metric=largest.
Untuk "totalnya" gunakan metric=total.
Untuk "urutkan dari terbesar" gunakan metric=list dan sort=amount_desc.
Limit maksimum 20.

Kategori:\n${categoryPrompt(args.categories)}

previous_context:
${previous}

Balas HANYA JSON valid dengan seluruh konteks yang sudah di-resolve:
{"metric":"list","period":"today","currency":null,"category_slug":null,"subcategory_slug":null,"merchant":null,"payment_method":null,"limit":20,"sort":"time_desc"}`

  try {
    const result = await callAiWithFallback(supabase, {
      accountId: args.accountId,
      messageLogId: args.messageLogId,
      purpose: 'report_query',
      system,
      user: args.message,
    })
    return result.json as AiReportIntent
  } catch {
    return null
  }
}

export type AiAssistantAction = {
  action?: 'delete' | 'edit' | 'report' | 'none' | null
  confidence?: number | null
}

export async function parseAssistantActionWithAi(
  supabase: AdminClient,
  args: {
    accountId: string
    messageLogId?: string | null
    message: string
  },
): Promise<AiAssistantAction | null> {
  const system = `Klasifikasikan maksud pesan user untuk aplikasi pencatat pengeluaran.
Balas HANYA JSON valid.

Action yang diizinkan:
- delete: user ingin menghapus satu atau beberapa catatan/transaksi
- edit: user ingin mengoreksi/mengubah transaksi yang sudah ada
- report: user meminta laporan, total, daftar, statistik, atau riwayat
- none: bukan salah satu di atas

Aturan penting:
- Kalimat pencatatan baru seperti "beli ayam 25k" atau "bensin 50k" adalah none, bukan edit.
- Kata waktu seperti "kemarin" atau "hari ini" tidak otomatis berarti report.
- Bahasa santai tetap harus dipahami dari maksudnya, bukan hanya keyword.
- "hapus catatan kemarin dan hari ini" => delete.
- "catatan kemarin gak perlu" => delete.
- "buang yang bensin kemarin" => delete.
- "betulkan bensin kemarin jadi 48k" => edit.
- "yang bensin kemarin salah" => edit.
- "bensin tadi harusnya 48k" => edit.
- "kemarin habis berapa" => report.
- "catatan kemarin apa aja" => report.
- Pesan samar seperti "catatan kemarin gimana" boleh memilih action terdekat tetapi confidence harus lebih rendah.
- Jangan pernah mengeksekusi aksi; hanya klasifikasikan intent.
- Gunakan confidence secara konservatif: >=0.82 hanya bila maksud benar-benar jelas.

Format:
{"action":"delete","confidence":0.98}`

  try {
    const result = await callAiWithFallback(supabase, {
      accountId: args.accountId,
      messageLogId: args.messageLogId,
      purpose: 'assistant_intent',
      system,
      user: args.message,
    })
    return result.json as AiAssistantAction
  } catch {
    return null
  }
}
