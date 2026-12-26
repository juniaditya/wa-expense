export function env(name: string, fallback = ''): string {
  return Deno.env.get(name)?.trim() || fallback
}

export function requireEnv(name: string): string {
  const value = env(name)
  if (!value) throw new Error(`Missing required environment variable: ${name}`)
  return value
}

export const APP = {
  fonnteToken: () => requireEnv('FONNTE_TOKEN'),
  fonnteWebhookSecret: () => requireEnv('FONNTE_WEBHOOK_SECRET'),
  fonnteDeviceNumber: () => env('FONNTE_DEVICE_NUMBER'),
  fonnteSendUrl: () => env('FONNTE_SEND_URL', 'https://api.fonnte.com/send'),
  defaultCountryCode: () => env('DEFAULT_COUNTRY_CODE', '62'),
  defaultTimezone: () => env('DEFAULT_TIMEZONE', 'Asia/Jakarta'),
  dashboardUrl: () => requireEnv('DASHBOARD_URL').replace(/\/$/, ''),
  /** Kosong bila alamat website belum diatur; pesannya tetap terkirim tanpa link. */
  guideUrl: () => {
    const url = env('DASHBOARD_URL').replace(/\/$/, '')
    return url && `${url}/panduan`
  },
  allowAiSubcategory: () => env('ALLOW_AI_SUBCATEGORY', 'true').toLowerCase() === 'true',
  contextMinutes: () => Number(env('CONTEXT_MINUTES', '10')) || 10,
  maxMessageLength: () => Number(env('MAX_MESSAGE_LENGTH', '4000')) || 4000,
  mediaApiKey: () => env('GROQ_MEDIA_API_KEY') || env('AI_PRIMARY_API_KEY'),
  visionModel: () => env('AI_VISION_MODEL', 'qwen/qwen3.8-27b'),
  speechModel: () => env('AI_SPEECH_MODEL', 'whisper-large-v3-turbo'),
}

export type AiProviderConfig = {
  name: string
  baseUrl: string
  apiKey: string
  model: string
}

function provider(prefix: 'AI_PRIMARY' | 'AI_FALLBACK'): AiProviderConfig | null {
  const baseUrl = env(`${prefix}_BASE_URL`)
  const apiKey = env(`${prefix}_API_KEY`)
  const model = env(`${prefix}_MODEL`)
  if (!baseUrl || !apiKey || !model) return null
  return {
    name: env(`${prefix}_NAME`, prefix === 'AI_PRIMARY' ? 'primary' : 'fallback'),
    baseUrl: baseUrl.replace(/\/$/, ''),
    apiKey,
    model,
  }
}

export const AI = {
  primary: () => provider('AI_PRIMARY'),
  fallback: () => provider('AI_FALLBACK'),
  enabled: () => Boolean(provider('AI_PRIMARY') || provider('AI_FALLBACK')),
}
