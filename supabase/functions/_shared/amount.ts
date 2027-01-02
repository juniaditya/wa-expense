import type { AmountMatch, CurrencyCode } from './types.ts'

function parsePlainNumber(raw: string): number {
  let value = raw.trim().replace(/\s/g, '')
  if (!value) return 0

  const hasDot = value.includes('.')
  const hasComma = value.includes(',')

  if (hasDot && hasComma) {
    const lastDot = value.lastIndexOf('.')
    const lastComma = value.lastIndexOf(',')
    const decimalSep = lastDot > lastComma ? '.' : ','
    const thousandSep = decimalSep === '.' ? ',' : '.'
    value = value.split(thousandSep).join('')
    value = value.replace(decimalSep, '.')
    return Number.parseFloat(value) || 0
  }

  const sep = hasDot ? '.' : hasComma ? ',' : ''
  if (sep) {
    const pieces = value.split(sep)
    if (pieces.length > 1 && pieces.slice(1).every((p) => p.length === 3)) {
      return Number(pieces.join('')) || 0
    }
    value = value.replace(',', '.')
    return Number.parseFloat(value) || 0
  }

  return Number(value.replace(/\D/g, '')) || 0
}

function parseMultiplierNumber(raw: string): number {
  const normalized = raw.trim().replace(/\s/g, '').replace(',', '.')
  const cleaned = normalized.replace(/[^\d.]/g, '')
  const parsed = Number.parseFloat(cleaned)
  return Number.isFinite(parsed) ? parsed : 0
}

function makeMatch(
  input: string,
  match: RegExpExecArray,
  amount: number,
  currencyCode: CurrencyCode,
  explicitCurrency: boolean,
): AmountMatch | null {
  if (!Number.isFinite(amount) || amount <= 0) return null
  return {
    amount: Math.round(amount),
    currencyCode,
    matchedText: match[0],
    start: match.index,
    end: match.index + match[0].length,
    explicitCurrency,
  }
}

export function parseAmount(
  input: string,
  activeCurrency: CurrencyCode,
): AmountMatch | null {
  const text = String(input || '').normalize('NFKC')

  // Yen dengan satuan: 1.5k yen, 200rb yen, ¥200rb, 20万円
  let re = /(?:¥\s*([0-9][0-9.,]*)\s*(rb|ribu|k|jt|juta)\b|([0-9][0-9.,]*)\s*(rb|ribu|k|jt|juta|man|万)\s*(?:yen|jpy|円)|([0-9][0-9.,]*)\s*(万))/i
  let m = re.exec(text)
  if (m) {
    const unit = String(m[2] || m[4] || m[6]).toLowerCase()
    const times = unit === 'jt' || unit === 'juta' ? 1_000_000 : unit === 'man' || unit === '万' ? 10_000 : 1000
    return makeMatch(text, m, parseMultiplierNumber(m[1] || m[3] || m[5]) * times, 'JPY', true)
  }

  // ¥1500
  re = /¥\s*([0-9][0-9.,]*)/i
  m = re.exec(text)
  if (m) {
    return makeMatch(text, m, parsePlainNumber(m[1]), 'JPY', true)
  }

  // 1500 yen / 1500円
  re = /([0-9][0-9.,]*)\s*(?:yen|jpy|円)/i
  m = re.exec(text)
  if (m) {
    return makeMatch(text, m, parsePlainNumber(m[1]), 'JPY', true)
  }

  // Rp15.000 / Rp15k / Rp1,5jt
  re = /rp\.?\s*([0-9][0-9.,]*)\s*(rb|ribu|k|jt|juta)?\b/i
  m = re.exec(text)
  if (m) {
    const suffix = String(m[2] || '').toLowerCase()
    let amount = suffix ? parseMultiplierNumber(m[1]) : parsePlainNumber(m[1])
    if (suffix === 'rb' || suffix === 'ribu' || suffix === 'k') amount *= 1000
    if (suffix === 'jt' || suffix === 'juta') amount *= 1_000_000
    return makeMatch(text, m, amount, 'IDR', true)
  }

  // 15rb / 15k / 1.5jt — intentionally treated as IDR even when active currency is JPY.
  re = /([0-9][0-9.,]*)\s*(rb|ribu|k|jt|juta)\b/i
  m = re.exec(text)
  if (m) {
    const suffix = m[2].toLowerCase()
    let amount = parseMultiplierNumber(m[1])
    if (suffix === 'rb' || suffix === 'ribu' || suffix === 'k') amount *= 1000
    if (suffix === 'jt' || suffix === 'juta') amount *= 1_000_000
    return makeMatch(text, m, amount, 'IDR', true)
  }

  // Plain number. Avoid common date tokens such as 28/09/2026.
  const candidates = [...text.matchAll(/\b([0-9][0-9.,]*)\b/g)]
    .filter((candidate) => {
      const idx = candidate.index ?? 0
      const around = text.slice(Math.max(0, idx - 1), idx + candidate[0].length + 1)
      return !/[\/\-]/.test(around)
    })

  if (candidates.length === 1) {
    m = candidates[0] as RegExpExecArray
    return makeMatch(text, m, parsePlainNumber(m[1]), activeCurrency, false)
  }

  // In many expense sentences the last standalone number is the amount.
  if (candidates.length > 1) {
    const last = candidates[candidates.length - 1] as RegExpExecArray
    const value = parsePlainNumber(last[1])
    if (value > 0) return makeMatch(text, last, value, activeCurrency, false)
  }

  return null
}

export function hasAmountLikeToken(input: string): boolean {
  return /(?:rp\.?\s*\d|¥\s*\d|\d\s*(?:rb|ribu|k|jt|juta|yen|jpy|円|万)(?![a-z])|\b\d{2,}\b)/i.test(
    String(input || '').normalize('NFKC'),
  )
}
