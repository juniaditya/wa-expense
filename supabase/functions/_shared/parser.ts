import { parseAmount, hasAmountLikeToken } from './amount.ts'
import { parseNaturalDate } from './date.ts'
import { detectPaymentMethod } from './payment.ts'
import { normalizeRuleText, stripNoise, titleCaseSimple } from './normalize.ts'
import type { CurrencyCode, ParsedDraft } from './types.ts'

const FILLER_PATTERNS = [
  /\b(?:bayar|beli|belanja|habis|sebesar|seharga|total|harga)\b/gi,
  /\b(?:pakai|pake|menggunakan|via|dengan)\b/gi,
  /\b(?:hari ini|kemarin|tadi pagi|tadi siang|tadi sore|tadi malam|tadi)\b/gi,
]

export function splitTransactionCandidates(message: string): string[] {
  const raw = String(message || '').trim()
  if (!raw) return []

  const firstPass = raw
    .split(/[;\n]+/)
    .map((x) => x.trim())
    .filter(Boolean)

  const result: string[] = []

  for (const part of firstPass) {
    const commaParts = part.split(/\s*,\s*/).filter(Boolean)
    if (commaParts.length > 1 && commaParts.filter(hasAmountLikeToken).length >= 2) {
      result.push(...commaParts)
      continue
    }

    const andParts = part.split(/\s+(?:dan|terus|lalu)\s+/i).filter(Boolean)
    if (andParts.length > 1 && andParts.filter(hasAmountLikeToken).length >= 2) {
      result.push(...andParts)
      continue
    }

    result.push(part)
  }

  return result
}

function cleanDescription(
  raw: string,
  removeTexts: Array<string | null>,
): string {
  let value = raw

  for (const item of removeTexts) {
    if (!item) continue
    value = value.replace(item, ' ')
  }

  value = value.replace(/\b(?:rp|idr|jpy|yen)\b/gi, ' ')
  value = value.replace(/[¥円]/g, ' ')

  for (const pattern of FILLER_PATTERNS) {
    value = value.replace(pattern, ' ')
  }

  value = value.replace(/\b(?:di|ke|untuk)\b\s*$/gi, ' ')
  value = stripNoise(value.replace(/\s+/g, ' '))

  return titleCaseSimple(value)
}

export function parseLocalDraft(
  segment: string,
  activeCurrency: CurrencyCode,
  timeZone: string,
): ParsedDraft | null {
  const amount = parseAmount(segment, activeCurrency)
  if (!amount) return null

  const date = parseNaturalDate(segment, timeZone)
  const payment = detectPaymentMethod(segment)

  const description = cleanDescription(segment, [
    amount.matchedText,
    date.matchedText,
    payment.matchedText,
  ])

  return {
    raw: segment,
    amount: amount.amount,
    currency_code: amount.currencyCode,
    payment_method: payment.method,
    occurred_on: date.occurredOn,
    merchant: null,
    item_description: description || null,
    descriptionText: normalizeRuleText(description || segment),
  }
}
