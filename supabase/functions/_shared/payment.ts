import { normalizeRuleText } from './normalize.ts'

const PAYMENT_ALIASES: Array<[RegExp, string]> = [
  [/\bqris\b/i, 'QRIS'],
  [/\bbca\b/i, 'BCA'],
  [/\bmandiri\b/i, 'Mandiri'],
  [/\bbni\b/i, 'BNI'],
  [/\bbri\b/i, 'BRI'],
  [/\bjago\b/i, 'Jago'],
  [/\bseabank\b/i, 'SeaBank'],
  [/\bdana\b/i, 'DANA'],
  [/\bgopay\b/i, 'GoPay'],
  [/\bovo\b/i, 'OVO'],
  [/\bshopee\s*pay\b/i, 'ShopeePay'],
  [/\blinkaja\b/i, 'LinkAja'],
  [/\bpaypay\b/i, 'PayPay'],
  [/\bsuica\b/i, 'Suica'],
  [/\bpasmo\b/i, 'PASMO'],
  [/\bicoca\b/i, 'ICOCA'],
  [/\b(?:cash|tunai)\b/i, 'Tunai'],
  [/\b(?:debit|kartu debit)\b/i, 'Kartu Debit'],
  [/\b(?:credit|kartu kredit)\b/i, 'Kartu Kredit'],
]

export function detectPaymentMethod(input: string): { method: string | null; matchedText: string | null } {
  const normalized = normalizeRuleText(input)
  for (const [pattern, method] of PAYMENT_ALIASES) {
    const match = normalized.match(pattern)
    if (match) return { method, matchedText: match[0] }
  }
  return { method: null, matchedText: null }
}

export function knownPaymentFromText(input: string): string | null {
  return detectPaymentMethod(input).method
}
