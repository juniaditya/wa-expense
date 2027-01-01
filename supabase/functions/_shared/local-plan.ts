import type { AccountContext, CategoryRecord, CurrencyCode } from './types.ts'
import type { Action, Ask, Fields, Find, PlanState, ReportMetric, ReportQuery } from './plan-types.ts'
import { hasAmountLikeToken, parseAmount } from './amount.ts'
import { explicitCurrency, findBudgetCategory, isTotalBudgetRequest, looksLikeBudgetCommand, repeatRequest, resolveMonth } from './budgets.ts'
import { matchCategoryByText } from './categories.ts'
import { dateRange, parseNaturalDate, parseNaturalDateSpan, resolveNamedMonthRange, shiftYmd, todayYmd } from './date.ts'
import { looksLikeInsightRequest } from './insights.ts'
import { normalizeRuleText } from './normalize.ts'
import { parseLocalDraft, splitTransactionCandidates } from './parser.ts'
import { detectPaymentMethod, knownPaymentFromText } from './payment.ts'
import { fresh } from './plan-state.ts'
import { namesSub } from './transactions-find.ts'

/** Kata yang membuat kalimat bernominal BELUM TENTU pengeluaran biasa, jadi harus dipahami AI. */
const NOT_PLAIN = /\b(?:gaji\w*|bonus|thr|pemasukan|masuk|terima|diterima|dapa?e?t|transferan|refund|cashback|ingat\w*|inget\w*|reminder|tiap|setiap|per bulan|rutin|otomatis|patungan|split|bagian\w*|bagi|berdua|bertiga|berempat|budget|anggaran|hapus|buang|delete|hilangkan|batal\w*|undo|semua|ganti|ubah|edit|koreksi|naik\w*|turun\w*|pindah\w*|jadi|harusnya|seharusnya|mestinya|salah|keliru|bukan|kalau|kalo|kl|boleh|bisa|berapa|brp|sisa|total|laporan|rekap|banding\w*|rata|cukup|aman|sanggup|mampu|worth|gimana|gmn|bagaimana|apakah|gak|ga|gk|nggak|ngga|enggak|tidak|sih|depan|mau|pengen|rencana|nanti|besok|lusa|balikin|kembaliin|ngembaliin|dibalikin|dikembalikan|mengembalikan|(?:tarik|narik|ambil) (?:tunai|cash|uang|duit)|atm|kayak|kaya|kyk|utang|hutang|pinjam\w*|minjam\w*|bayarin|target|nabung|tabung\w*|tapi|eh|yang|yg|nomor|no|currency|kurensi|kali|x|biji|orang)\b|[?@*=+]/i

const MONTH_WORD = /\b(?:jan|feb|mar|apr|mei|jun|jul|agu|agt|sep|okt|nov|des)[a-z]*\b/i

/** Pengeluaran sederhana ("kopi 18k, parkir 5k") tidak perlu AI. Ragu sedikit saja: null. */
export function plainRecords(message: string, account: AccountContext): Action[] | null {
  const text = normalizeRuleText(message)
  if (message.length > 300 || NOT_PLAIN.test(text) || /[?]/.test(message)) return null
  // "sama roti 12rb" melanjutkan pesan sebelumnya; kata sambungnya bukan nama barang.
  const parts = splitTransactionCandidates(message).map((part) => part.replace(/^\s*(?:(?:sama|dan|terus|trus|lalu|plus|tambah|oh iya|oiya|oh|juga)\s+)+/i, ''))
  const actions = parts.map((part): Action | null => {
    const amount = parseAmount(part, account.activeCurrency)
    const draft = parseLocalDraft(part, account.activeCurrency, account.account.timezone)
    if (!amount || !draft?.item_description) return null
    // "kopi 18" bisa berarti 18 ribu, dan dua angka polos tidak jelas mana harganya.
    if (!amount.explicitCurrency && (amount.currencyCode === 'IDR' && amount.amount < 1000)) return null
    const rest = part.replace(amount.matchedText, ' ')
    const date = parseNaturalDate(part, account.account.timezone).matchedText
    if (/\d/.test(date ? rest.toLowerCase().replace(date, ' ') : rest)) return null
    // Nama hari tanpa "kemarin/lalu" tidak pasti maksudnya; biar AI yang membaca.
    if (!date && /\b(?:senin|selasa|rabu|kamis|jumat|sabtu|minggu)\b/i.test(rest)) return null
    if (!date && MONTH_WORD.test(rest) && /\bbulan\b/i.test(rest)) return null
    if (draft.item_description.split(' ').length > 6) return null
    return {
      do: 'record', amount: draft.amount, currency: draft.currency_code, item: draft.item_description,
      payment: draft.payment_method || undefined, date: draft.occurred_on,
    }
  })
  return actions.length && actions.every(Boolean) ? actions as Action[] : null
}

/** "Hari ini boleh jajan berapa" dan "sisa budget" selalu berarti sama, jadi tidak perlu AI. */
export function plainAdvice(message: string, account: AccountContext): Action[] | null {
  const text = normalizeRuleText(message).replace(/[?!.,]/g, ' ').replace(/\s+/g, ' ').trim()
  const month = todayYmd(account.account.timezone).slice(0, 7)
  if (/^(?:sisa|lihat|cek|status) budget(?: bulan ini)?$/.test(text)) return [{ do: 'budget_view', category: '', month }]
  const rest = text.replace(/\b(?:hari ini|aku|saya|gue|gw|masih|boleh|bisa|aman|jajan|belanja|habisin|ngabisin|keluar|pakai|pake|berapa|brp|lagi|sih|ya|kak|dong)\b/g, '').trim()
  return !rest && /\b(?:boleh|bisa|aman)\b/.test(text) && /\b(?:berapa|brp)\b/.test(text) ? [{ do: 'advise', amount: null, month }] : null
}

/** Uang yang berpindah tetapi bukan pengeluaran. Hanya kalimat tunggal yang jelas; selebihnya dibaca AI. */
export function plainNotSpending(message: string): Action[] | null {
  const text = normalizeRuleText(message)
  if (/\b(?:dibanding\w*|banding\w*|daripada|dari pada) (?:(?:sama|dengan|ama) )?(?:orang(?: orang)?(?: lain)?|yang lain|user lain|pengguna lain|rata rata orang)(?: (?:gak|ga|nggak|sih|ya))*$/.test(text)) return [{ do: 'unsupported', what: 'others' }]
  if (/[,\n?]/.test(message.trim()) && !/\d,\d/.test(message)) return null
  if (/\b(?:dan|terus|trus|lalu|sama|biaya|admin|fee|bunga|catat|hapus|ubah|budget)\b/.test(text)) return null
  const what = /^(?:(?:tadi|barusan|abis|habis|baru) )?(?:(?:tarik|narik) (?:tunai|cash|uang|duit)\b|ambil (?:tunai|cash|uang|duit)\b.*\batm\b|(?:transfer|tf|pindah\w*|setor)\b.*\brekening sendiri\b)/.test(text) ? 'cash'
    : /^(?:(?:aku|saya|gue|gw|mau|pengen|pingin|ingin|target|lagi|mulai) )*(?:nabung|menabung|tabungan)\b/.test(text) ? 'saving'
      : /^(?!(?:aku|saya|gue|gw|mau|udah|sudah|tadi|baru|barusan|kemarin|harus|lupa)\b)[\p{L}.']+(?: [\p{L}.']+)? (?:(?:udah|sudah|udh|sdh|baru|barusan|tadi|kemarin) )*(?:balikin|ngembaliin|kembaliin|mengembalikan|bayar (?:utang|hutang))\b(?!.*\bke\b)/u.test(text) ? 'returned' : null
  return what && [{ do: 'unsupported', what }]
}

/** "kopi kayak biasa", "makan siang seperti biasa pakai qris". */
export function plainUsual(message: string, account: AccountContext): Action[] | null {
  if (/[,\n?]/.test(message.trim()) || hasAmountLikeToken(message)) return null
  const zone = account.account.timezone
  const date = parseNaturalDate(message, zone)
  const payment = knownPaymentFromText(message)
  let text = normalizeRuleText(date.matchedText ? message.toLowerCase().replace(date.matchedText, ' ') : message)
  if (payment) text = normalizeRuleText(text.replace(detectPaymentMethod(text).matchedText || '', ' ')).replace(/ (?:pakai|pake|via|lewat|bayar)$/, '')
  const name = text.match(/^(?:(?:beli|catat|tadi) )*([\p{L}][\p{L}\p{N}' -]{1,40}?) (?:(?:kayak|kaya|kyk|seperti|spt) biasa(?:nya)?|harga biasa)(?: (?:ya|dong|aja|lagi))*$/u)?.[1]
  return name && name.split(' ').length <= 4 ? [{ do: 'usual', text: name, ...(payment ? { payment } : {}), ...(date.matchedText ? { date: date.occurredOn } : {}) }] : null
}

/** Dicoba lebih dulu: kalimatnya memuat kata seperti "hari" atau "banding" yang biasanya diserahkan ke AI. */
const SPECIAL: Array<[Ask['kind'], RegExp]> = [
  ['weekend', /\b(?:banding\w* )?(?:weekend|akhir pekan) (?:vs|dan|sama|dengan|dibanding|atau) (?:hari (?:biasa|kerja)|weekday)\b|\b(?:banding\w* )?(?:hari (?:biasa|kerja)|weekday) (?:vs|dan|sama|dengan|dibanding|atau) (?:weekend|akhir pekan)\b/],
  ['forecast', /\b(?:perkiraan|prediksi|estimasi)\b(?: (?:habis|pengeluaran|total|sampai|sampe))*(?: akhir bulan| (?=bulan (?:ini|depan)))|\bbulan depan\b (?:kira[- ]?kira|bakal|akan)(?: (?:habis|keluar|berapa|bakal))+|^(?:kira[- ]?kira )(?:bulan depan )?(?:habis|sampai akhir bulan)(?: (?:berapa|habis))*(?: bulan depan)?/],
  ['small', /\b(?:jajan|belanja|pengeluaran) (?:kecil|receh)\b(?: yang (?:diam diam besar|menumpuk|numpuk))?|\bbocor halus\b/],
  ['nospend', /\b(?:berapa )?hari (?:tanpa|gak|ga|tidak) (?:belanja|jajan|pengeluaran)\b|\bno spend\b/],
  ['tips', /^(?:(?:kasih|minta|beri) )?(?:(?:lagi|aku|saya) )*(?:bokek\w*(?: nih)? )?(?:(?:gimana|bagaimana|apa|3|tiga) )*(?:cara|tips|ide|saran)(?: (?:biar|supaya|untuk|buat|paling))*(?: (?:hemat|berhemat|ngirit|irit))+(?: paling terasa)?|^(?:biar|supaya|gimana biar) (?:bisa )?(?:lebih )?hemat/],
]

const ANALYSIS: Array<[Ask['kind'], RegExp]> = [
  ['why', /^(?:kenapa|knp|mengapa|kok)\b(?=.*\b(?:naik|turun|boros|banyak|besar|tinggi|membengkak|bengkak)\b)/],
  ['often', /^(?:seberapa|se) ?sering\b/],
  ['save', /\bhemat berapa\b|\bhemat\b.*\bdikurangi\b/],
  ['enough', /\bcukup\b.*\bakhir bulan\b|^budget\b.*\blewat berapa\b/],
  ['expensive', /\b(?:termahal|paling mahal|mahal)\b/],
  ['category', /^(?:tolong )?(?:analisis|analisa|analisakan|analisiskan|bedah)\b/],
]
const ANALYSIS_WORDS = /\b(?:kenapa|knp|mengapa|kok|naik|turun|boros|banyak|besar|tinggi|membengkak|bengkak|lebih|jadi|seberapa|sering|hemat|berapa|kalau|kalo|dikurangi|cukup|gak|ga|nggak|tidak|sampai|akhir|budget|lewat|termahal|paling|mahal|tolong|analisis|analisa|analisakan|analisiskan|bedah|cek|lihat|tampilkan|daftar|apa|saja|aja|kategori|barang|semua|pengeluaran|belanjaan|aku|saya|ku|beli|jajan|minum|makannya|bulan|ini|lalu|kemarin|kali|lipat|yang|yg|di|ya|sih|dong|untuk)\b/g

/** Analisis dengan kalimat baku, termasuk isi tombol pilihannya. Ada kata yang tidak dikenali: null, biar AI yang membaca. */
export function plainAnalysis(message: string, account: AccountContext, categories: CategoryRecord[]): Action[] | null {
  const zone = account.account.timezone
  const text = normalizeRuleText(message).replace(/[.,%]/g, ' ').replace(/\s+/g, ' ').trim()
  const special = SPECIAL.find(([, pattern]) => pattern.test(text))
  const kind = special?.[0] || ANALYSIS.find(([, pattern]) => pattern.test(text))?.[0]
  const body = special ? text.replace(special[1], ' ').trim() : text
  if (!kind || hasAmountLikeToken(message.replace(/\b(?:20\d\d|\d+ ?%|\d+(?:[.,]\d)?x lipat)/g, ' ')) || NOT_ANALYSIS.test(body)) return null
  const named = resolveNamedMonthRange(message, zone)
  const range = /\bbulan (?:lalu|kemarin)\b/.test(text) ? dateRange('last_month', zone) : named || dateRange('month', zone)
  let rest = body.replace(/\bdepan\b/, ' ').replace(ANALYSIS_WORDS, ' ')
  if (named) rest = rest.replace(MONTH_WORD, ' ')
  rest = rest.replace(/\b\d+x?\b|</g, ' ').replace(/\s+/g, ' ').trim()
  const base = { do: 'analyze' as const, kind, from: range.start, to: range.end }
  if (kind === 'often' || kind === 'save') return rest && rest.split(' ').length <= 3 ? [{ ...base, text: rest }] : null
  if (!rest) return [base]
  const main = categories.find((c) => !c.parent_id && [normalizeRuleText(c.name), c.name.split(/ & |, /)[0].toLowerCase()].includes(rest))
    || (/^(?:makan|makanan|jajan|jajanan)$/.test(rest) ? categories.find((c) => !c.parent_id && /^makan/i.test(c.name)) : null)
  if (main) return [{ ...base, category: main.name }]
  const sub = categories.find((c) => c.parent_id && [normalizeRuleText(c.name), ...c.name.split(/ & |, /).map((part) => part.toLowerCase())].includes(rest))
  const parent = sub && categories.find((c) => c.id === sub.parent_id)
  return parent ? [{ ...base, category: parent.name, sub: sub!.name }] : null
}
/** Periode dan maksud yang tidak ditangani aturan baku. */
const NOT_ANALYSIS = /\b(?:hari|minggu|tahun|banding\w*|dan|terus|hapus|ubah|ganti|catat)\b|\b(?:aman|kalau beli)\b/

/** Tagihan rutin dan notifikasi dengan kalimat baku, termasuk isi tombol saran. */
export function plainBills(message: string, account: AccountContext): Action[] | null {
  const text = normalizeRuleText(message).replace(/[?!]/g, '').trim()
  if (/^(?:(?:lihat|cek|daftar) )?tagihan(?: rutin)?$/.test(text)) return [{ do: 'bill_view' }]
  const toggle = text.match(/^(nyalakan|aktifkan|matikan|stop|hentikan) (rekap mingguan|ringkasan harian|peringatan budget|(?:semua )?notifikasi)$/)
  if (toggle) {
    const what = ({ 'rekap mingguan': 'weekly', 'ringkasan harian': 'daily', 'peringatan budget': 'budget' } as const)[toggle[2] as 'rekap mingguan'] || 'all'
    return [{ do: 'notify', what, on: /^(?:nyala|aktif)/.test(toggle[1]) }]
  }
  const gone = text.match(/^(?:hapus|stop|matikan|hentikan) (?:pengingat|tagihan rutin) (\p{L}[\p{L}\p{N} ]*)$/u)
  if (gone) return [{ do: 'bill_delete', name: gone[1] }]
  const set = message.trim().match(/^(?:tolong )?ing[ae]t(?:kan|in)?(?: saya| aku)?(?: bayar)? (.+?) (?:tiap|setiap)(?: bulan)?(?: (?:tanggal|tgl))? (\d{1,2})$/i)
  if (!set || Number(set[2]) < 1 || Number(set[2]) > 31) return null
  const amount = parseAmount(set[1], account.activeCurrency)
  if (!amount || (amount.currencyCode === 'IDR' && amount.amount < 1000)) return null
  const name = set[1].replace(amount.matchedText, ' ').replace(/\s+/g, ' ').trim()
  return /^\p{L}[\p{L} ]*$/u.test(name) && !/\b(?:dan|sama|terus)\b/i.test(name)
    ? [{ do: 'bill_set', name, amount: amount.amount, currency: amount.currencyCode, day: Number(set[2]) }] : null
}

/** "Kalau beli sepatu 500rb masih aman?" saat AI tidak tersedia. Ragu sedikit saja: null. */
function localAdvice(message: string, account: AccountContext): Action[] | null {
  const text = normalizeRuleText(message)
  if (!/\b(?:kalau|kalo|kl|mau|pengen|boleh|bisa|sanggup)\b/.test(text) || !/\b(?:aman|cukup|boleh|bisa|sanggup|mampu)\b/.test(text)) return null
  if (/\b(?:depan|besok|lusa|nanti|dan|sama|cicil\w*|x)\b|[@*]/.test(text)) return null
  const amount = parseAmount(message, account.activeCurrency)
  if (!amount || (amount.currencyCode === 'IDR' && !amount.explicitCurrency && amount.amount < 1000)) return null
  const item = text.replace(normalizeRuleText(amount.matchedText), ' ').replace(/[?!.,]/g, ' ')
    .replace(/\b(?:kalau|kalo|kl|mau|pengen|boleh|bisa|sanggup|mampu|aman|cukup|masih|budget\w*|anggaran|beli|bayar|harga\w*|seharga|aku|saya|gue|gw|gak|ga|nggak|tidak|apa|apakah|ya|sih|dong|lagi|bulan ini|hari ini|kah|nya|untuk|buat)\b/g, ' ')
    .replace(/\s+/g, ' ').trim()
  return !item || item.split(' ').length > 4 || /\d/.test(item) ? null
    : [{ do: 'advise', amount: amount.amount, item, currency: amount.currencyCode, month: todayYmd(account.account.timezone).slice(0, 7) }]
}

const PLAIN_REPORT = /^(?:(?:total|berapa|lihat|laporan|rekap)\s+)?(?:pengeluaran|laporan|rekap)?\s*(hari ini|kemarin|minggu ini|bulan ini|bulan lalu|bulan kemarin|tahun ini)(?:\s+(?:berapa|habis berapa|apa saja|apa aja))?$/

export function plainReport(message: string, account: AccountContext): Action[] | null {
  const text = normalizeRuleText(message)
  const match = text.match(PLAIN_REPORT)
  if (!match) return null
  const zone = account.account.timezone
  const span = parseNaturalDateSpan(match[1], zone)
  return [report({ metric: /apa (?:saja|aja)$/.test(text) ? 'list' : 'total', from: span.start, to: span.end })]
}

export function plainCurrency(message: string): Action[] | null {
  const match = normalizeRuleText(message).match(/^(?:(?:ganti|ubah|pindah|set) (?:mata uang|currency|kurensi)|currency|kurensi)(?: (?:ke|jadi))? (idr|rupiah|jpy|yen)$/)
  return match ? [{ do: 'currency', currency: /jpy|yen/.test(match[1]) ? 'JPY' : 'IDR' }] : null
}

function report(value: Partial<ReportQuery> & Pick<ReportQuery, 'metric' | 'from' | 'to'>): Action {
  return { do: 'report', query: { find: {}, limit: 20, sort: 'time_desc', ...value } }
}

/** Isi perubahan dari kalimat koreksi: "jadi 48k qris", "kategori transportasi", "ke kemarin". */
export function localFields(message: string, currency: CurrencyCode, categories: CategoryRecord[], zone: string): Fields {
  const fields: Fields = {}
  const date = parseNaturalDate(message, zone)
  const amount = parseAmount(date.matchedText ? message.toLowerCase().replace(date.matchedText, ' ') : message, currency)
  if (amount) Object.assign(fields, { amount: amount.amount, ...(amount.explicitCurrency ? { currency: amount.currencyCode } : {}) })
  if (date.matchedText && date.matchedText !== 'tadi') fields.date = date.occurredOn
  const payment = knownPaymentFromText(message)
  if (payment) fields.payment = payment
  const category = matchCategoryByText(categories, message)
  if (category) Object.assign(fields, { category: category.category.name, sub: category.subcategory?.name })
  return fields
}

/** Koreksi pendek terhadap yang sedang ditunggu, tanpa AI. */
export function plainAmend(message: string, account: AccountContext, state: PlanState, categories: CategoryRecord[], recent = 0): Action[] | null {
  const text = normalizeRuleText(message).replace(/[.,]$/, '')
  const items = state.plan?.items || []
  // Jawaban atas "masuk kategori apa?" cukup nama kategorinya.
  const asked = items.length === 1 && items[0].kind === 'record' && !items[0].category
  const named = asked ? categories.find((c) => normalizeRuleText(c.name) === text) : null
  if (named) return [{ do: 'amend', n: 1, category: named.name }]
  const drop = text.match(/^(?:hapus|buang|batal|batalkan|tanpa)\s+(?:nomor|no|yang ke)\s*-?(\d{1,2})$/)
  if (items.length && drop) return [{ do: 'drop', n: Number(drop[1]) }]
  if (drop && Number(drop[1]) <= recent) return [{ do: 'delete', find: { recent: Number(drop[1]) } }]

  const numbered = text.match(/^(?:nomor|no|yang ke)\s*-?(\d{1,2})\s+(?:jadi|harusnya|ganti|ubah)\s+(.+)$/)
  const words: Record<string, number> = { pertama: 1, kedua: 2, ketiga: 3 }
  const ordinal = text.match(/^yang (pertama|kedua|ketiga)\s+(?:jadi\s+|harusnya\s+)?(.+)$/)
  const single = text.match(/^(?:jadi|harusnya|ganti jadi|ubah jadi|pakai|pake|kategori(?: jadi)?)\s+(.+)$/)
  const n = numbered ? Number(numbered[1]) : ordinal ? words[ordinal[1]] : 0
  const body = numbered?.[2] || ordinal?.[2] || single?.[1] || ''
  if (!body || body.split(' ').length > 5) return null

  const fields = localFields(body, account.activeCurrency, categories, account.account.timezone)
  // Setiap kata harus terpakai; kalau ada sisa yang tidak dimengerti, serahkan ke AI.
  const known = Object.keys(fields).filter((k) => k !== 'currency' && k !== 'sub').length
  if (known !== 1 || (fields.amount && body.split(' ').length > 2)) return null
  if (n && items.length) return [{ do: 'amend', n, ...fields }]
  if (!n && items.length === 1) return [{ do: 'amend', n: 1, ...fields }]
  if (!n && !items.length && fresh(state.target?.at)) return [{ do: 'edit', find: { selected: true }, set: fields }]
  if (!items.length && recent && (n ? n <= recent : recent === 1)) return [{ do: 'edit', find: { recent: n || 1 }, set: fields }]
  return null
}

// ---------------------------------------------------------------- cadangan saat AI tidak bisa dipakai

const DELETE = /\b(?:hapus|delete|buang|hilangkan|bersihkan|singkirkan)\b/
const EDIT = /^(?:ganti|ubah|edit|koreksi|betulkan|perbaiki|pindahkan|yang tadi|tadi bukan)|\bjadi\b|\b(?:salah|keliru|harusnya|mestinya|seharusnya)\b/
const REPORT = /\b(?:laporan|rekap|berapa|total\w*|pengeluaran|habis|terbesar|termahal|mahal|terakhir|banding\w*|rata|merchant|kategori|toko|apa saja|apa aja|rincian|detail|tampilkan|urutkan|transaksi|riwayat|catatan)\b/
const STOP = /\b(?:hapus|delete|buang|hilangkan|bersihkan|singkirkan|ganti|ubah|edit|koreksi|betulkan|perbaiki|pindahkan|catatan|transaksi|pengeluaran|riwayat|data|yang|yg|di|pada|tanggal|hari|ini|lalu|kemarin|bulan|minggu|tahun|dan|semua|semuanya|seluruh|saya|aku|tolong|mohon|tadi|terakhir|barusan|saja|aja|dong|deh|nih|itu|salah|keliru|harusnya|mestinya|seharusnya|nominal\w*|harga\w*|jadi|dari|kategori\w*|\d[\d.,]*(?:k|rb|ribu|jt|juta|yen)?|januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember|rp|yen)\b/g

function localFind(message: string, account: AccountContext): Find {
  const text = normalizeRuleText(message)
  const span = parseNaturalDateSpan(message, account.account.timezone)
  const month = !span.matchedText ? resolveNamedMonthRange(message, account.account.timezone) : null
  const dated = span.matchedText && span.matchedText !== 'tadi'
  const amount = parseAmount(dated ? message.toLowerCase().replace(span.matchedText!, ' ') : message, account.activeCurrency)
  const words = text.replace(STOP, ' ').replace(/[.,]/g, ' ').split(/\s+/).filter((word) => word.length >= 3).join(' ')
  const all = /\b(?:semua|semuanya|seluruh)\b/.test(text)
  return {
    ...(words ? { text: words } : {}),
    ...(dated ? { from: span.start, to: span.end } : month ? { from: month.start, to: month.end } : {}),
    ...(amount ? { amount: amount.amount } : {}),
    ...(/\b(?:tadi|terakhir|barusan)\b/.test(text) ? { last: true } : {}),
    ...(all || (!words && !amount && (dated || month)) ? { all: true } : {}),
  }
}

const REPORT_WORDS = /\b(?:banding\w*|vs|versus|dengan|sama|dan|kategori\w*|merchant|toko|tempat|mana|besar|terbesar|terkecil|termahal|termurah|mahal|murah|paling|tinggi|rata|ratanya|per|hari|harian|hariannya|kali|berapa|brp|jumlah\w*|transaksi\w*|terakhir|apa|saja|aja|rincian\w*|detail\w*|daftar\w*|tampilkan|urutkan|lihat|total\w*|habis|pengeluaran\w*|pengeluaranku|belanja\w*|laporan|rekap|bulan|minggu|tahun|ini|saya|aku|sudah|udah|dari|untuk|buat|pada|yang|yg|cuma|hanya|khusus|kalau|dong|nih|ya|sih|beli|bayar|pakai|pake|lewat|via)\b/g

/** null bila ada kata yang tidak dikenali: lebih baik tidak menjawab daripada memberi angka untuk pertanyaan lain. */
export function localReport(message: string, account: AccountContext, categories: CategoryRecord[], previous?: ReportQuery): Action | null {
  const zone = account.account.timezone
  const text = normalizeRuleText(message)
  const today = todayYmd(zone)
  const has = (pattern: RegExp) => pattern.test(text)
  const metric: ReportMetric | null =
    has(/\bbanding\w*|\bvs\b|versus/) ? 'compare'
      : has(/kategori.*(?:besar|paling|tinggi)|paling.*kategori/) ? 'top_categories'
        : has(/(?:merchant|toko|tempat).*(?:besar|paling|tinggi)/) ? 'top_merchants'
          : has(/terbesar|termahal|paling mahal/) ? 'largest'
            : has(/rata/) ? 'average'
              : has(/berapa kali|jumlah transaksi|berapa transaksi/) ? 'count'
                : has(/\bterakhir\b/) && !has(/\d+ (?:hari|bulan|minggu) terakhir/) ? 'recent'
                  : has(/apa (?:saja|aja)|rincian|detail|daftar|tampilkan|urutkan/) ? 'list' : null
  const span = parseNaturalDateSpan(message, zone)
  const month = resolveNamedMonthRange(message, zone)
  const days = text.match(/\b(\d{1,3}) hari terakhir\b/)
  const range = days ? { start: shiftYmd(today, 1 - Number(days[1])), end: today }
    : month && !/\d/.test(span.matchedText || '') ? month
      : span.matchedText ? span : null
  const place = text.match(/\bdi\s+([\p{L}\p{N}.'-]{3,40})/u)?.[1]
  const payment = knownPaymentFromText(message)
  const fallback = dateRange('month', zone)
  const last = dateRange('last_month', zone)

  // Cadangan hanya bisa membandingkan bulan ini dengan bulan lalu; periode lain dibiarkan tersisa dan ditolak.
  const period = metric === 'compare' ? /\bbulan (?:ini|lalu|kemarin|sebelumnya)\b/g : null
  let rest = period ? text.replace(period, ' ') : text.replace(normalizeRuleText(span.matchedText || ''), ' ')
  if (!period && month) rest = rest.replace(MONTH_WORD, ' ').replace(/\b20\d\d\b/, ' ')
  if (days) rest = rest.replace(days[0], ' ')
  if (place) rest = rest.replace(new RegExp(`\\bdi\\s+${place.replace(/[.]/g, '\\$&')}`), ' ')
  if (payment) rest = rest.replace(detectPaymentMethod(message).matchedText!, ' ')
  const words = rest.replace(REPORT_WORDS, ' ').split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3 || /\d/.test(word))
  // Ditebak dari kata yang tersisa saja, supaya "7 hari terakhir" tidak menjadi "Kebutuhan Harian".
  const byName = matchCategoryByText(categories, message)
  const guess = byName || !words.length ? null : findBudgetCategory(words.join(' '), categories)
  const category = byName || (guess?.category ? { category: guess.category, subcategory: guess.subcategory && namesSub(message, guess.category.name, guess.subcategory.name) ? guess.subcategory : null } : null)
  const names = normalizeRuleText(`${category?.category.name || ''} ${category?.subcategory?.name || ''}`).split(' ')
  const unknown = words.filter((word) => !(word.length >= 4 && names.some((name) => name.startsWith(word))) && !names.includes(word))
  if (unknown.length) return null

  return report({
    metric: metric || previous?.metric || 'total',
    from: metric === 'compare' ? fallback.start : range?.start || previous?.from || fallback.start,
    to: metric === 'compare' ? fallback.end : range?.end || previous?.to || fallback.end,
    ...(metric === 'compare' ? { vs_from: last.start, vs_to: last.end } : previous?.metric === 'compare' && !metric ? { vs_from: previous.vs_from, vs_to: previous.vs_to } : {}),
    find: {
      ...previous?.find,
      ...(category ? { category: category.category.name, sub: category.subcategory?.name } : {}),
      ...(place ? { text: place } : {}),
      ...(payment ? { payment } : {}),
    },
    sort: has(/terbesar|termahal|mahal|terkecil|murah/) ? (has(/terkecil|murah/) ? 'amount_asc' : 'amount_desc') : 'time_desc',
  })
}

const COMMAND = /\b(?:budget|anggaran)\b|(?:hapus|buang|delete|ubah|ganti|pindah|naik|turun)/

/** Aturan sederhana bila AI habis kuota atau gagal. Hasilnya diperlakukan sama seperti hasil AI. */
export function localPlan(message: string, account: AccountContext, state: PlanState, categories: CategoryRecord[]): Action[] {
  const zone = account.account.timezone
  const text = normalizeRuleText(message)
  const unsure: Action[] = [{ do: 'ask', question: 'Asisten sedang penuh dan kalimat ini belum bisa saya pahami sendiri, jadi belum ada yang disimpan. Coba kirim lagi semenit lagi, atau tulis satu hal singkat seperti *kopi 18k* atau *pengeluaran bulan ini*.' }]

  // Beberapa perintah sekaligus butuh AI; mengambil salah satunya saja bisa salah sasaran.
  const nominals = Math.max(message.split(/\s+/).filter(hasAmountLikeToken).length, message.match(/\d[\d.,]*\s*(?:k|rb|ribu|jt|juta|yen)\b/gi)?.length || 0)
  if (COMMAND.test(text) && (/\b(?:terus|trus|kemudian|sekalian|habis itu)\b/.test(text) || (looksLikeBudgetCommand(message) && nominals > 1))) return unsure

  const advice = localAdvice(message, account)
  if (advice) return advice
  if (/\b(?:kalau|kalo|aman|cukup)\b/.test(text) && nominals) return unsure

  if (looksLikeBudgetCommand(message)) {
    const month = resolveMonth(message, zone).start.slice(0, 7)
    const match = findBudgetCategory(message, categories)
    const amount = parseAmount(message, account.activeCurrency)
    const currency = explicitCurrency(message) || amount?.currencyCode
    const total = isTotalBudgetRequest(text)
    const scope = { category: match.category?.name || (total ? 'total' : ''), sub: match.subcategory?.name, month, currency }
    if (DELETE.test(text)) return [{ do: 'budget_delete', ...scope, currency: explicitCurrency(message), category: match.category ? scope.category : /\bsemua\b/.test(text) ? 'semua' : scope.category }]
    const repeat = repeatRequest(text)
    if (amount || repeat !== null) {
      if (!scope.category) return [{ do: 'ask', question: 'Budget untuk kategori apa? Belum ada yang diubah.' }]
      const mode = /\b(?:naik\w*|tambah\w*)\b/.test(text) ? 'add' : /\b(?:turun\w*|kurang\w*)\b/.test(text) ? 'subtract' : 'set'
      return [{ do: 'budget_set', ...scope, amount: amount?.amount ?? null, mode, repeat }]
    }
    return [{ do: 'budget_view', ...scope, currency: explicitCurrency(message) }]
  }
  if (DELETE.test(text)) return [{ do: 'delete', find: localFind(message, account) }]
  if (EDIT.test(text)) {
    const [before, ...after] = message.split(/\b(?:jadi|harusnya|seharusnya|mestinya)\b/i)
    const set = after.length ? localFields(after.join(' '), account.activeCurrency, categories, zone) : {}
    const find = localFind(before, account)
    return [{ do: 'edit', find: fresh(state.target?.at) && !find.text && !find.amount && !find.from ? { selected: true } : find, set }]
  }
  if (looksLikeInsightRequest(message)) return [{ do: 'insight' }]
  const previous = fresh(state.report?.at) ? state.report!.query : undefined
  const followUp = previous && /^(?:yang|yg|cuma|hanya|khusus|totalnya|rinciannya|detailnya|urutkan|kalau)\b/.test(text)
  if (followUp || (REPORT.test(text) && !(hasAmountLikeToken(message) && /\b(?:beli|bayar)\b/.test(text)))) {
    const query = localReport(message, account, categories, followUp ? previous : undefined)
    return query ? [query] : unsure
  }
  return plainRecords(message, account) || unsure
}
