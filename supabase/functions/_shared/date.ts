function todayParts(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]))
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
  }
}

function toYmd(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) return ''
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function shiftYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() + days)
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

export function todayYmd(timeZone: string): string {
  const p = todayParts(timeZone)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

const MONTHS: Record<string, number> = {
  januari: 1, jan: 1,
  februari: 2, feb: 2,
  maret: 3, mar: 3,
  april: 4, apr: 4,
  mei: 5,
  juni: 6, jun: 6,
  juli: 7, jul: 7,
  agustus: 8, agu: 8, agt: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, okt: 10,
  november: 11, nov: 11,
  desember: 12, des: 12,
}

const MONTH_PATTERN =
  'januari|jan|februari|feb|maret|mar|april|apr|mei|juni|jun|juli|jul|' +
  'agustus|agu|agt|september|sept|sep|oktober|okt|november|nov|desember|des'

function monthBounds(year: number, month: number) {
  const nextYear = month === 12 ? year + 1 : year
  const nextMonth = month === 12 ? 1 : month + 1
  const start = `${year}-${String(month).padStart(2, '0')}-01`
  const end = shiftYmd(`${nextYear}-${String(nextMonth).padStart(2, '0')}-01`, -1)
  return { start, end }
}

export function resolveNamedMonthRange(
  input: string,
  timeZone: string,
): { start: string; end: string; label: string; matchedText: string } | null {
  const text = String(input || '').normalize('NFKC').toLowerCase()
  const today = todayYmd(timeZone)
  const [currentYear, currentMonth] = today.split('-').map(Number)

  const ym = text.match(/\b(20\d{2})[-\/](0?[1-9]|1[0-2])\b/)
  if (ym) {
    const year = Number(ym[1])
    const month = Number(ym[2])
    const range = monthBounds(year, month)
    const label = new Intl.DateTimeFormat('id-ID', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, month - 1, 1)))
    return { ...range, label, matchedText: ym[0] }
  }

  const monthRegex = new RegExp(`\\b(?:bulan\\s+)?(${MONTH_PATTERN})(?:\\s+(20\\d{2}))?\\b`, 'i')
  const match = monthRegex.exec(text)
  if (!match) return null

  const before = text.slice(0, match.index).trimEnd()
  if (/\d{1,2}$/.test(before)) return null

  const month = MONTHS[match[1].toLowerCase()]
  if (!month) return null

  let year = match[2] ? Number(match[2]) : currentYear
  if (!match[2] && month > currentMonth) year -= 1

  const range = monthBounds(year, month)
  const label = new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)))

  return { ...range, label, matchedText: match[0] }
}

export function parseNaturalDate(
  input: string,
  timeZone: string,
): { occurredOn: string; matchedText: string | null } {
  const text = String(input || '').normalize('NFKC').toLowerCase()
  const today = todayYmd(timeZone)

  const ymd = text.match(/\b(20\d{2})[-\/](\d{1,2})[-\/](\d{1,2})\b/)
  if (ymd) {
    const value = toYmd(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]))
    if (value) return { occurredOn: value, matchedText: ymd[0] }
  }

  const dmy = text.match(/\b(\d{1,2})[\/-](\d{1,2})[\/-](20\d{2})\b/)
  if (dmy) {
    const value = toYmd(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]))
    if (value) return { occurredOn: value, matchedText: dmy[0] }
  }

  const monthName = text.match(
    /\b(?:tanggal\s+)?(\d{1,2})\s+(januari|jan|februari|feb|maret|mar|april|apr|mei|juni|jun|juli|jul|agustus|agu|agt|september|sept|sep|oktober|okt|november|nov|desember|des)(?:\s+(20\d{2}))?\b/,
  )
  if (monthName) {
    const [currentYear] = today.split('-').map(Number)
    const at = (year: number) => toYmd(year, MONTHS[monthName[2]], Number(monthName[1]))
    // Tanpa tahun dan belum terjadi: yang dimaksud tahun lalu ("31 desember" yang ditulis bulan Januari).
    const value = monthName[3] ? at(Number(monthName[3])) : at(currentYear) > today ? at(currentYear - 1) : at(currentYear)
    if (value) return { occurredOn: value, matchedText: monthName[0] }
  }

  const twoPart = text.match(/(?:tanggal\s+)?(\d{1,2})[\/-](\d{1,2})\b/)
  if (twoPart) {
    const [year] = today.split('-').map(Number)
    const at = (y: number) => toYmd(y, Number(twoPart[2]), Number(twoPart[1]))
    const value = at(year) > today ? at(year - 1) : at(year)
    if (value) return { occurredOn: value, matchedText: twoPart[0] }
  }

  const daysAgo = text.match(/\b(\d{1,2})\s*hari\s*lalu\b/)
  if (daysAgo) {
    return {
      occurredOn: shiftYmd(today, -Number(daysAgo[1])),
      matchedText: daysAgo[0],
    }
  }

  // "minggu lalu" berarti pekan lalu, jadi hari Minggu harus ditulis "hari minggu".
  const weekday = text.match(/\b(?:hari\s+(senin|selasa|rabu|kamis|jumat|jum at|sabtu|minggu)(?:\s+(?:kemarin|lalu))?|(senin|selasa|rabu|kamis|jumat|jum at|sabtu)\s+(?:kemarin|lalu))\b/)
  if (weekday) {
    const target = ['minggu', 'senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu'].indexOf((weekday[1] || weekday[2]).replace('jum at', 'jumat'))
    const current = new Date(`${today}T00:00:00Z`).getUTCDay()
    return { occurredOn: shiftYmd(today, -(((current - target + 6) % 7) + 1)), matchedText: weekday[0] }
  }

  if (/\bkemarin\b/.test(text)) {
    return { occurredOn: shiftYmd(today, -1), matchedText: 'kemarin' }
  }

  const tanggalOnly = text.match(/\btanggal\s+(\d{1,2})\b/)
  if (tanggalOnly) {
    const [year, month] = today.split('-').map(Number)
    const day = Number(tanggalOnly[1])
    const current = toYmd(year, month, day)
    const value = current > today ? toYmd(month === 1 ? year - 1 : year, month === 1 ? 12 : month - 1, day) : current
    if (value) return { occurredOn: value, matchedText: tanggalOnly[0] }
  }

  const simpleToday = text.match(/\b(?:hari ini|tadi pagi|tadi siang|tadi sore|tadi malam|tadi)\b/)
  if (simpleToday) {
    return { occurredOn: today, matchedText: simpleToday[0] }
  }

  return { occurredOn: today, matchedText: null }
}

export function dateRange(
  kind: 'today' | 'yesterday' | 'week' | 'month' | 'last_month' | 'year',
  timeZone: string,
): { start: string; end: string } {
  const today = todayYmd(timeZone)
  const [y, m] = today.split('-').map(Number)

  if (kind === 'today') return { start: today, end: today }
  if (kind === 'yesterday') {
    const value = shiftYmd(today, -1)
    return { start: value, end: value }
  }
  if (kind === 'week') {
    return { start: shiftYmd(today, -6), end: today }
  }
  if (kind === 'month') {
    return {
      start: `${y}-${String(m).padStart(2, '0')}-01`,
      end: shiftYmd(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`, -1),
    }
  }
  if (kind === 'last_month') {
    const dt = new Date(Date.UTC(y, m - 1, 1))
    dt.setUTCMonth(dt.getUTCMonth() - 1)
    const py = dt.getUTCFullYear()
    const pm = dt.getUTCMonth() + 1
    const nextY = pm === 12 ? py + 1 : py
    const nextM = pm === 12 ? 1 : pm + 1
    return {
      start: `${py}-${String(pm).padStart(2, '0')}-01`,
      end: shiftYmd(`${nextY}-${String(nextM).padStart(2, '0')}-01`, -1),
    }
  }

  return { start: `${y}-01-01`, end: `${y}-12-31` }
}

export function parseNaturalDateSpan(
  input: string,
  timeZone: string,
): { start: string; end: string; matchedText: string | null } {
  const text = String(input || '').normalize('NFKC').toLowerCase()
  const today = todayYmd(timeZone)

  if (/\bkemarin\b/.test(text) && /\bhari ini\b/.test(text)) {
    return { start: shiftYmd(today, -1), end: today, matchedText: 'kemarin dan hari ini' }
  }
  if (/\b(?:bulan lalu|bulan kemarin|bulan sebelumnya|bulan sebelum ini)\b/.test(text)) {
    const match = text.match(/\b(?:bulan lalu|bulan kemarin|bulan sebelumnya|bulan sebelum ini)\b/)!
    return { ...dateRange('last_month', timeZone), matchedText: match[0] }
  }
  if (/\bbulan ini\b/.test(text)) return { ...dateRange('month', timeZone), matchedText: 'bulan ini' }
  if (/\bminggu ini\b|\b7 hari(?: terakhir)?\b/.test(text)) return { ...dateRange('week', timeZone), matchedText: 'minggu ini' }
  if (/\btahun ini\b/.test(text)) return { ...dateRange('year', timeZone), matchedText: 'tahun ini' }

  const exact = parseNaturalDate(input, timeZone)
  if (exact.matchedText) return { start: exact.occurredOn, end: exact.occurredOn, matchedText: exact.matchedText }

  return { start: '', end: '', matchedText: null }
}
