import type { AdminClient } from './supabase.ts'
import type { CurrencyCode } from './types.ts'
import { APP } from './config.ts'

// WA Expense v1.14: WhatsApp media intelligence
export type DownloadedRemoteMedia = {
  blob: Blob
  contentType: string
  size: number
  finalUrl: string
}

function assertSafeRemoteMediaUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('URL lampiran tidak valid.')
  }

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Protokol lampiran tidak didukung.')
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    host === 'localhost' ||
    host === '::1' ||
    host.endsWith('.local') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^(?:fc|fd|fe8|fe9|fea|feb)[0-9a-f:]*$/i.test(host)
  ) {
    throw new Error('Host lampiran tidak diizinkan.')
  }

  return url
}

async function fetchRemoteMediaResponse(rawUrl: string, timeoutMs: number): Promise<Response> {
  let current = assertSafeRemoteMediaUrl(rawUrl)

  for (let redirectCount = 0; redirectCount <= 3; redirectCount++) {
    const response = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Accept: 'image/*,audio/*,application/octet-stream;q=0.8,*/*;q=0.5',
        'User-Agent': 'WA-Expense-Media/1.14',
      },
    })

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      if (!location) throw new Error('Redirect lampiran tidak valid.')
      current = assertSafeRemoteMediaUrl(new URL(location, current).toString())
      continue
    }

    return response
  }

  throw new Error('Terlalu banyak redirect saat mengambil lampiran.')
}

export async function downloadRemoteMedia(args: {
  url: string
  maxBytes?: number
  timeoutMs?: number
}): Promise<DownloadedRemoteMedia> {
  const maxBytes = Math.max(1, args.maxBytes ?? 10 * 1024 * 1024)
  const response = await fetchRemoteMediaResponse(args.url, args.timeoutMs ?? 20_000)

  if (!response.ok) {
    throw new Error(`Lampiran tidak dapat diunduh (HTTP ${response.status}).`)
  }

  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > maxBytes) throw new Error('Lampiran terlalu besar untuk diproses.')

  const contentType = (response.headers.get('content-type') || 'application/octet-stream')
    .split(';')[0]
    .trim()
    .toLowerCase()

  if (/^(?:text\/html|application\/json)$/.test(contentType)) {
    throw new Error('URL lampiran tidak mengarah ke file media.')
  }

  const reader = response.body?.getReader()
  if (!reader) throw new Error('Isi lampiran tidak tersedia.')

  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    if (!value) continue
    size += value.byteLength
    if (size > maxBytes) {
      try {
        await reader.cancel()
      } catch (_) {
        // Best effort.
      }
      throw new Error('Lampiran terlalu besar untuk diproses.')
    }
    chunks.push(value)
  }

  if (!size) throw new Error('Lampiran kosong.')

  return {
    blob: new Blob(chunks, { type: contentType }),
    contentType,
    size,
    finalUrl: response.url || args.url,
  }
}

async function logUsage(
  supabase: AdminClient,
  args: {
    accountId: string
    messageLogId: string
    purpose: string
    model: string
    started: number
    success: boolean
    errorText?: string | null
    inputTokens?: number | null
    outputTokens?: number | null
  },
) {
  await supabase.from('ai_usage_logs').insert({
    account_id: args.accountId,
    message_log_id: args.messageLogId,
    transaction_id: null,
    purpose: args.purpose,
    provider: 'groq',
    model: args.model,
    success: args.success,
    latency_ms: Date.now() - args.started,
    input_tokens: args.inputTokens ?? null,
    output_tokens: args.outputTokens ?? null,
    error_text: args.errorText || null,
  })
}

function mediaKey() {
  const key = APP.mediaApiKey()
  if (!key) throw new Error('GROQ_MEDIA_API_KEY / AI_PRIMARY_API_KEY belum dikonfigurasi.')
  return key
}

export async function transcribeVoice(
  supabase: AdminClient,
  args: {
    accountId: string
    messageLogId: string
    blob: Blob
    filename: string
  },
): Promise<string> {
  const started = Date.now()
  const model = APP.speechModel()
  try {
    const form = new FormData()
    form.append('model', model)
    form.append('response_format', 'json')
    form.append('temperature', '0')
    form.append('language', 'id')
    form.append('file', args.blob, args.filename || 'voice.webm')

    const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${mediaKey()}` },
      body: form,
    })

    const raw = await response.text()
    if (!response.ok) throw new Error(`Speech-to-text HTTP ${response.status}: ${raw}`)
    const data = JSON.parse(raw)
    const text = String(data?.text || '').trim()
    if (!text) throw new Error('Voice note tidak menghasilkan transkripsi.')

    await logUsage(supabase, {
      accountId: args.accountId,
      messageLogId: args.messageLogId,
      purpose: 'speech_to_text',
      model,
      started,
      success: true,
    })
    return text
  } catch (error) {
    await logUsage(supabase, {
      accountId: args.accountId,
      messageLogId: args.messageLogId,
      purpose: 'speech_to_text',
      model,
      started,
      success: false,
      errorText: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}

export async function readReceiptImage(
  supabase: AdminClient,
  args: {
    accountId: string
    messageLogId: string
    signedUrl: string
    activeCurrency: CurrencyCode
    today: string
    contextText?: string | null
  },
): Promise<{ engineText: string; extracted: Record<string, unknown> }> {
  const started = Date.now()
  const model = APP.visionModel()
  try {
    const context = String(args.contextText || '').trim().slice(0, 500)
    const prompt = `Baca gambar ini sebagai struk/bukti pembayaran untuk pencatatan pengeluaran pribadi.
Balas HANYA JSON valid tanpa markdown.
Jika bukan struk/bukti transaksi, gambar terlalu kabur, atau nominal total tidak dapat dipercaya, set is_receipt=false.
Gunakan TOTAL AKHIR yang benar-benar dibayar. Jika terlihat nominal/tagihan, biaya admin, dan total akhir, pilih total akhir.
Jangan menjumlahkan item sendiri jika bukti sudah mempunyai total akhir.
Caption/konteks user hanya petunjuk dan tidak boleh mengalahkan bukti visual: ${context || '(tidak ada)'}
Default currency user: ${args.activeCurrency}. Hari ini: ${args.today}.
Format:
{"is_receipt":true,"merchant":"Indomaret","total":85000,"currency":"IDR","payment_method":"QRIS","occurred_on":"2026-09-29","summary":"Belanja kebutuhan harian","confidence":0.95}`

    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mediaKey()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 700,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: args.signedUrl } },
            ],
          },
        ],
      }),
    })

    const raw = await response.text()
    if (!response.ok) throw new Error(`Receipt vision HTTP ${response.status}: ${raw}`)
    const outer = JSON.parse(raw)
    const content = outer?.choices?.[0]?.message?.content
    if (!content) throw new Error('Vision response kosong.')
    const extracted = JSON.parse(content)

    if (!extracted?.is_receipt) {
      throw new Error('Foto belum terbaca sebagai struk atau bukti pengeluaran.')
    }

    const confidence = Number(extracted?.confidence ?? 0)
    if (!Number.isFinite(confidence) || confidence < 0.65) {
      throw new Error('Foto belum cukup jelas untuk dicatat dengan aman.')
    }

    const total = Math.round(Number(extracted?.total || 0))
    if (total <= 0) throw new Error('Total pembayaran pada struk tidak dapat dibaca.')

    const currency: CurrencyCode = extracted?.currency === 'JPY'
      ? 'JPY'
      : extracted?.currency === 'IDR'
        ? 'IDR'
        : args.activeCurrency

    const merchant = String(extracted?.merchant || '').trim()
    const summary = String(extracted?.summary || '').trim()
    const payment = String(extracted?.payment_method || '').trim()
    const date = /^20\d{2}-\d{2}-\d{2}$/.test(String(extracted?.occurred_on || ''))
      ? String(extracted.occurred_on)
      : args.today

    const amountText = currency === 'JPY' ? `${total} yen` : `Rp${total}`
    const engineText = [merchant || summary || 'Belanja', amountText, payment, `tanggal ${date}`]
      .filter(Boolean)
      .join(' ')

    await logUsage(supabase, {
      accountId: args.accountId,
      messageLogId: args.messageLogId,
      purpose: 'receipt_vision',
      model,
      started,
      success: true,
      inputTokens: outer?.usage?.prompt_tokens ?? null,
      outputTokens: outer?.usage?.completion_tokens ?? null,
    })

    return { engineText, extracted }
  } catch (error) {
    await logUsage(supabase, {
      accountId: args.accountId,
      messageLogId: args.messageLogId,
      purpose: 'receipt_vision',
      model,
      started,
      success: false,
      errorText: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}
