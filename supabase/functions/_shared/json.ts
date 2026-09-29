export function extractJsonObject(content: string): any {
  const raw = String(content || '').trim()
  const first = raw.indexOf('{')
  const last = raw.lastIndexOf('}')
  if (first < 0 || last < first) throw new Error('JSON object tidak ditemukan dalam respons AI.')
  return JSON.parse(raw.slice(first, last + 1))
}
