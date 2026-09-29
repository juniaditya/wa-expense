export function normalizeText(value: string): string {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[“”„‟]/g, '"')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeRuleText(value: string): string {
  return normalizeText(value)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[!?;:()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function titleCaseSimple(value: string): string {
  const raw = String(value || '').trim()
  if (!raw) return ''
  if (/[^\u0000-\u024F]/.test(raw)) return raw
  return raw
    .split(/\s+/)
    .map((part) => part ? part[0].toUpperCase() + part.slice(1) : part)
    .join(' ')
}

export function stripNoise(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .replace(/^[,.;:\-–—\s]+|[,.;:\-–—\s]+$/g, '')
    .trim()
}
