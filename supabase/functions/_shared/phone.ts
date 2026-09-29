import { APP } from './config.ts'

export function isLikelyGroup(payload: { member?: string }): boolean {
  return Boolean(String(payload.member || '').trim())
}

export function normalizePhone(input: unknown): string {
  let raw = String(input || '').trim()
  raw = raw
    .replace('@c.us', '')
    .replace('@s.whatsapp.net', '')
    .replace(/[^\d+]/g, '')

  if (!raw) return ''

  if (raw.startsWith('+')) {
    const digits = raw.slice(1).replace(/\D/g, '')
    return digits ? `+${digits}` : ''
  }

  const digits = raw.replace(/\D/g, '')
  if (!digits) return ''

  if (digits.startsWith('0')) {
    return `+${APP.defaultCountryCode()}${digits.slice(1)}`
  }

  return `+${digits}`
}

export function phoneForFonnte(e164: string): string {
  return String(e164 || '').replace(/^\+/, '')
}
