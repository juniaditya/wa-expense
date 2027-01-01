import type { AdminClient } from './supabase.ts'
import type { AccountContext, CategoryRecord, CurrencyCode } from './types.ts'
import type { Ask, Option } from './plan-types.ts'
import { advise, check, type Limit, loadLimits, monthOf, reservesOf, toSpend } from './advice.ts'
import { type Bill, billKey, isBillRow, loadBills, words } from './bills.ts'
import { shiftYmd, todayYmd } from './date.ts'
import { alignComparison, rangeLabel } from './reports.ts'
import { formatMoney } from './response-formatters.ts'
import { findCategory, findTransactions, type TransactionRow } from './transactions-find.ts'

/** Di bawah ini datanya terlalu sedikit untuk disebut pola. */
const ENOUGH_ROWS = 3
const OFTEN = 6
const UNUSUAL = 1.5

type Range = { from: string; to: string }
type Scope = { category: CategoryRecord | null; sub: CategoryRecord | null }
type Data = { rows: TransactionRow[]; bills: Bill[]; today: string; first: string | null; categories: CategoryRecord[] }

const sum = (rows: TransactionRow[]) => rows.reduce((total, row) => total + Number(row.amount || 0), 0)
const within = (rows: TransactionRow[], range: Range) => rows.filter((row) => row.occurred_on >= range.from && row.occurred_on <= range.to)
const inScope = (row: TransactionRow, scope: Scope) =>
  (!scope.category || row.category_id === scope.category.id) && (!scope.sub || row.subcategory_id === scope.sub.id)
const labelOf = (row: TransactionRow) => String(row.merchant || row.item_description || 'Pengeluaran')
const itemOf = (row: TransactionRow) => billKey(row.item_description || row.merchant || '')
const isBill = (row: TransactionRow, bills: Bill[]) => bills.some((bill) => isBillRow(bill, row))
const upper = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
const daysIn = (range: Range) => Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000) + 1
/** "Makanan & Minuman" cukup disebut "makanan". */
export const shortName = (name: string) => name.split(/ & |, /)[0].toLowerCase()
const scopeName = (scope: Scope) => scope.sub ? scope.sub.name.toLowerCase() : scope.category ? shortName(scope.category.name) : ''

function byText(rows: TransactionRow[], text: string) {
  const wanted = words(text)
  return rows.filter((row) => {
    const own = new Set(words(`${row.merchant || ''} ${row.item_description || ''}`))
    return wanted.every((word) => own.has(word))
  })
}

function periodWord(range: Range, today: string) {
  const same = (month: { start: string; end: string }) => range.from === month.start && range.to === month.end
  return same(monthOf(today)) ? 'bulan ini' : same(monthOf(today, -1)) ? 'bulan lalu' : rangeLabel(range.from, range.to, today)
}

/** Periode pembanding dengan jumlah hari yang sama. null bila catatannya belum ada sejak awal periode itu. */
function comparable(range: Range, today: string, first: string | null): { now: Range; before: Range } | null {
  const month = monthOf(range.from)
  const past = range.from === month.start && range.to === month.end
    ? monthOf(range.from, -1)
    : { start: shiftYmd(range.from, -daysIn(range)), end: shiftYmd(range.from, -1) }
  const r = alignComparison(range.from, range.to, past.start, past.end, today)
  return first !== null && first <= shiftYmd(r.vsFrom, 2) ? { now: { from: r.from, to: r.to }, before: { from: r.vsFrom, to: r.vsTo } } : null
}

async function load(supabase: AdminClient, account: AccountContext, categories: CategoryRecord[], from: string, to: string): Promise<Data> {
  const today = todayYmd(account.account.timezone)
  const start = [monthOf(today, -3).start, monthOf(from, -3).start].sort()[0]
  const end = [monthOf(today).end, to].sort()[1]
  const [rows, bills] = await Promise.all([findTransactions(supabase, account, { from: start, to: end }, categories), loadBills(supabase, account)])
  const first = rows.reduce<string | null>((min, row) => min === null || row.occurred_on < min ? row.occurred_on : min, null)
  return { rows, bills, today, first, categories }
}

type Group = { key: string; name: string; rows: TransactionRow[]; total: number }
function groupBy(rows: TransactionRow[], keyOf: (row: TransactionRow) => string, nameOf: (row: TransactionRow) => string): Group[] {
  const groups = new Map<string, Group>()
  for (const row of rows) {
    const key = keyOf(row)
    const group = groups.get(key) || { key, name: nameOf(row), rows: [], total: 0 }
    group.rows.push(row)
    group.total += Number(row.amount || 0)
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => b.total - a.total)
}

/** Semua pengeluaran dibagi per kategori, kategori per subkategori, dan bila hanya ada satu bagian, per barang. */
function split(rows: TransactionRow[], scope: Scope, categories: CategoryRecord[], deep = false) {
  const name = (id: string | null) => categories.find((c) => c.id === id)?.name
  const byItem = () => groupBy(rows, itemOf, labelOf)
  if (scope.sub) return byItem()
  const id = (row: TransactionRow) => String((scope.category || deep) ? row.subcategory_id || row.category_id : row.category_id)
  const groups = groupBy(rows, id, (row) => {
    const found = name(id(row))
    return !found ? 'Tanpa kategori' : scope.category && !row.subcategory_id ? 'Lainnya' : found
  })
  return scope.category && groups.length < 2 ? byItem() : groups
}

/** Harga yang biasa dibayar untuk barang bernama sama. Butuh tiga pembelian lain. */
function usualPrice(row: TransactionRow, rows: TransactionRow[]) {
  const key = itemOf(row)
  if (!key) return null
  const others = rows.filter((other) => other.id !== row.id && itemOf(other) === key).map((other) => Number(other.amount)).sort((a, b) => a - b)
  if (others.length < ENOUGH_ROWS) return null
  const middle = Math.floor(others.length / 2)
  return others.length % 2 ? others[middle] : (others[middle - 1] + others[middle]) / 2
}

/** Hari yang rata-ratanya paling besar; hanya bila jelas menonjol. */
function topWeekday(rows: TransactionRow[], range: Range) {
  if (rows.length < 8 || daysIn(range) < 14) return null
  const totals = Array(7).fill(0)
  const counts = Array(7).fill(0)
  for (let i = 0, day = range.from; i < daysIn(range); i++, day = shiftYmd(day, 1)) counts[new Date(`${day}T00:00:00Z`).getUTCDay()]++
  for (const row of rows) totals[new Date(`${row.occurred_on}T00:00:00Z`).getUTCDay()] += Number(row.amount || 0)
  const ranked = totals.map((total, day) => ({ day, average: total / counts[day] })).sort((a, b) => b.average - a.average)
  // Satu belanja besar bukan kebiasaan: tanpa yang terbesar pun harinya harus tetap teratas.
  const own = rows.filter((row) => new Date(`${row.occurred_on}T00:00:00Z`).getUTCDay() === ranked[0].day)
  const rest = ranked[0].average - Math.max(...own.map((row) => Number(row.amount))) / counts[ranked[0].day]
  if (own.length < ENOUGH_ROWS || rest < ranked[1].average) return null
  return { name: ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'][ranked[0].day], average: ranked[0].average }
}

const bar = (share: number) => { const full = Math.min(10, Math.max(1, Math.round(share * 10))); return '▓'.repeat(full) + '░'.repeat(10 - full) }
const percent = (share: number) => share > 0 && share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`
const day = (ymd: string, today: string) => ymd === today ? 'hari ini' : ymd === shiftYmd(today, -1) ? 'kemarin'
  : new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${ymd}T00:00:00Z`))
/** "1–25 Nov", tanpa tahun yang sudah jelas dari pembahasannya. */
const spanText = (range: Range, today: string) => range.from.slice(0, 7) === range.to.slice(0, 7) && range.to !== monthOf(range.from).end
  ? `${Number(range.from.slice(8))}–${day(shiftYmd(range.to, 0), '')}` : rangeLabel(range.from, range.to, today)
const times = (ratio: number) => `${(Math.round(ratio * 10) / 10).toLocaleString('id-ID')}x`

function limitFor(limits: Limit[], scope: Scope) {
  const own = scope.category ? limits.filter((limit) => limit.scopes[0].category) : limits
  return (scope.sub && own.find((limit) => limit.scopes[0].sub === scope.sub!.id)) || own.find((limit) => !limit.scopes[0].sub) || own[0] || null
}

/** Mata uang yang dibahas. Nominal berbeda mata uang tidak pernah dicampur. */
function pickCurrency(rows: TransactionRow[], asked: CurrencyCode | undefined, active: CurrencyCode): CurrencyCode {
  if (asked) return asked
  return !rows.length || rows.some((row) => row.currency_code === active) ? active : rows[0].currency_code
}

/** Jawaban analisis. Semua angka dihitung di sini; tidak ada yang disimpan. */
export async function analyze(
  supabase: AdminClient, account: AccountContext, ask: Ask, categories: CategoryRecord[],
): Promise<{ answer: string; ask: Ask; empty?: boolean }> {
  const scope = findCategory(categories, ask.category, ask.sub)
  if (ask.category && !scope.category) return { answer: `❓ Kategori *${ask.category}* belum saya kenali.`, ask }
  const range: Range = { from: ask.from, to: ask.to }
  const data = await load(supabase, account, categories, range.from, range.to)
  const { today, bills, first } = data
  const scoped = data.rows.filter((row) => inScope(row, scope))
  const mine = ask.text ? byText(scoped, ask.text) : scoped
  const currency = pickCurrency(within(mine, range), ask.currency, account.activeCurrency)
  const money = (value: number) => formatMoney(value, currency)
  /** Rata-rata tidak perlu sampai satuan rupiah. */
  const around = (value: number) => { const unit = currency === 'JPY' ? 10 : value >= 10_000 ? 1000 : 100; return money(Math.round(value / unit) * unit) }
  const all = mine.filter((row) => row.currency_code === currency)
  const rows = within(all, range)
  const period = periodWord(range, today)
  const name = ask.text || scopeName(scope)
  const title = upper([name || 'pengeluaran', period].join(' '))
  const others = within(mine, range).length - rows.length
  const note = others ? `\n\n${others} catatan mata uang lain tidak ikut dihitung.` : ''
  const done = (answer: string) => ({ answer: answer + note, ask: { ...ask, currency } })
  const elapsed: Range = { from: range.from, to: range.from <= today && today < range.to ? today : range.to }

  if (ask.kind === 'enough') {
    const about = { category: scope.category?.id || null, sub: scope.sub?.id || null }
    const limit = limitFor(await loadLimits(supabase, account, currency, today, [about], false, categories), scope)
    if (!limit) return { answer: await advise(supabase, account, { buys: [], about, currency, waiting: 0 }, categories), ask }
    const own = data.rows.filter((row) => row.currency_code === currency)
    const result = check(limit, toSpend(own, bills), [], today, first, reservesOf(bills, own, currency, today))
    const held = result.reserved.length ? `\n🔔 Sudah disisihkan ${money(result.reserved.reduce((total, item) => total + item.amount, 0))} untuk ${result.reserved.map((item) => item.name).join(', ')}` : ''
    const head = `🎯 *${/^Gabungan/.test(limit.label) ? limit.label : `Budget ${limit.label}`}*\n\n`
    const reserved = result.reserved.reduce((total, item) => total + item.amount, 0)
    if (result.left <= 0) return { answer: `${head}🔴 *${result.left === 0 ? 'Sudah habis' : result.left + reserved >= 0 ? `Kurang ${money(-result.left)} untuk tagihan` : `Lewat ${money(-result.left - reserved)}`}*\nMasih ${result.days} hari sampai akhir bulan${held}`, ask }
    const need = !result.need ? '' : result.usual ? `Biasanya masih terpakai ${around(result.need)} sampai akhir bulan` : `Kalau dibagi rata, perlu ${around(result.need)}`
    return {
      answer: `${head}${result.left >= result.need ? '🟢 *Cukup sampai akhir bulan*' : `⚠️ *Bisa kurang sekitar ${around(result.need - result.left)}*`}\n` +
        `Sisa *${money(result.left)}* untuk ${result.days} hari${need && `\n${need}`}\n\n👉 Supaya cukup: *${result.left / result.days >= 1000 && currency === 'IDR' ? money(Math.floor(result.left / result.days / 1000) * 1000) : money(Math.floor(result.left / result.days))}* per hari${held}`,
      ask,
    }
  }

  if (!rows.length) return { ...done(`📊 *Belum ada catatan*\n\n${title}`), empty: true }
  const total = sum(rows)
  const compare = comparable(range, today, first)
  const nowRows = compare ? within(all, compare.now) : []
  const beforeRows = compare ? within(all, compare.before) : []
  const span = compare ? spanText(compare.before, today) : ''

  if (ask.kind === 'category') {
    const groups = split(rows, scope, categories)
    const shown = groups.slice(0, groups.length > 6 ? 5 : 6)
    const rest = groups.slice(shown.length)
    const lines = [
      ...shown.map((group) => `*${group.name}* · ${money(group.total)}\n${bar(group.total / total)} ${percent(group.total / total)} · ${group.rows.length}x`),
      ...(rest.length ? [`${rest.length} lainnya · ${money(rest.reduce((all, group) => all + group.total, 0))}`] : []),
    ]
    const before = sum(beforeRows)
    const change = before > 0 ? (sum(nowRows) - before) / before : null
    const trend = change === null ? '' : Math.abs(change) < 0.01 ? `\nHampir sama dengan ${span}` : `\n${change > 0 ? '🔺 Naik' : '🔻 Turun'} ${percent(Math.abs(change))} dari ${span} (${money(before)})`
    const busy = topWeekday(rows.filter((row) => !isBill(row, bills)), elapsed)
    const current = range.from <= today && today <= range.to && range.from === monthOf(today).start
    const limit = current ? limitFor(await loadLimits(supabase, account, currency, today, [{ category: scope.category?.id || null, sub: scope.sub?.id || null }], false, categories), scope) : null
    const spent = limit ? data.rows.filter((row) => row.currency_code === currency && row.occurred_on >= monthOf(today).start && row.occurred_on <= monthOf(today).end
      && limit.scopes.some((s) => (!s.category || row.category_id === s.category) && (!s.sub || row.subcategory_id === s.sub))) : []
    const left = limit ? limit.amount - sum(spent) : 0
    const extra = [
      busy ? `📅 Paling boros hari ${busy.name}, rata-rata ${around(busy.average)}` : '',
      limit ? left < 0 ? `🎯 Budget ${limit.label} lewat *${money(-left)}*` : `🎯 Sisa budget ${limit.label} *${money(left)}*` : '',
    ].filter(Boolean).join('\n')
    return done(`📊 *${title}*\n\n*${money(total)}* · ${rows.length}x · rata-rata ${around(total / rows.length)}${trend}\n\n${lines.join('\n\n')}${extra ? `\n\n${extra}` : ''}`)
  }

  if (ask.kind === 'expensive') {
    // Kos dan listrik selalu paling besar dan tidak bisa dihindari, jadi tidak dibahas kecuali kategorinya yang ditanya.
    const list = scope.category ? rows : rows.filter((row) => !isBill(row, bills))
    if (!list.length) return done(`💸 *${title}*\n\nIsinya hanya tagihan rutin.`)
    const sorted = [...list].sort((a, b) => Number(b.amount) - Number(a.amount) || String(b.occurred_on).localeCompare(String(a.occurred_on)))
    const unusual = (row: TransactionRow) => { const usual = usualPrice(row, all); return usual && Number(row.amount) >= usual * UNUSUAL ? usual : null }
    // Tiap barang sekali saja, pada harga tertingginya.
    const top = sorted.filter((row, i) => !itemOf(row) || sorted.findIndex((other) => itemOf(other) === itemOf(row)) === i).slice(0, 5)
    const lines = top.map((row, i) => {
      const usual = unusual(row)
      return `${i + 1}. *${money(row.amount)}* · ${labelOf(row)} · ${day(row.occurred_on, today)}${usual ? `\n   👀 ${times(Number(row.amount) / usual)} dari biasanya (${money(usual)})` : ''}`
    })
    const more = sorted.filter((row) => !top.includes(row)).flatMap((row) => { const usual = unusual(row); return usual ? [`• ${labelOf(row)} ${money(row.amount)} · biasanya ${money(usual)} · ${day(row.occurred_on, today)}`] : [] }).slice(0, 3)
    const share = list.length > top.length ? `\n\n${top.length > 1 ? `${top.length} ini` : 'Ini saja'} = *${percent(sum(top) / sum(list))}* dari ${money(sum(list))}` : ''
    const skipped = rows.length - list.length ? '\nTagihan rutin tidak dihitung.' : ''
    return done(`💸 *${upper(name || 'barang')} termahal ${period}*\n\n${lines.join('\n')}${share}${skipped}${more.length ? `\n\n👀 *Lebih mahal dari biasanya*\n${more.join('\n')}` : ''}`)
  }

  if (ask.kind === 'why') {
    if (!compare || !beforeRows.length || !nowRows.length) return done(`🔍 *${title}*\n\n*${money(total)}* · ${rows.length}x\n\nBelum bisa dibandingkan, karena catatannya masih terlalu sedikit.`)
    const delta = sum(nowRows) - sum(beforeRows)
    const current = new Set(nowRows)
    const parts = split([...nowRows, ...beforeRows], scope, categories, true).map((group) => {
      const a = group.rows.filter((row) => current.has(row))
      const b = group.rows.filter((row) => !current.has(row))
      return { name: group.name, a, b, delta: sum(a) - sum(b) }
    }).filter((part) => part.delta)
    const text = (part: typeof parts[number]) => {
      const biggest = [...part.a].sort((x, y) => Number(y.amount) - Number(x.amount))[0]
      const once = part.delta > 0 && Number(biggest.amount) >= part.delta * 0.7
      const why = once ? [labelOf(biggest) === part.name ? null : labelOf(biggest), day(biggest.occurred_on, today)].filter(Boolean).join(', ')
        : part.a.length !== part.b.length ? `${part.b.length}x → ${part.a.length}x` : `lebih ${part.delta > 0 ? 'mahal' : 'murah'} tiap beli`
      return `${part.delta > 0 ? '+' : '−'}*${money(Math.abs(part.delta))}* ${part.name} (${why})`
    }
    const up = parts.filter((part) => part.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 3)
    const down = parts.filter((part) => part.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, 2)
    const other = delta - [...up, ...down].reduce((all, part) => all + part.delta, 0)
    const lines = [...(delta >= 0 ? [...up, ...down] : [...down, ...up]).map(text), ...(other ? [`${other > 0 ? '+' : '−'}${money(Math.abs(other))} lainnya`] : [])]
    const head = delta > 0 ? `🔺 *${upper(name || 'pengeluaran')} naik ${money(delta)}*` : delta < 0 ? `🔻 *${upper(name || 'pengeluaran')} turun ${money(-delta)}*` : `*${upper(name || 'pengeluaran')} sama saja*`
    return done(`${head}\n\n${spanText(compare.now, today)} · *${money(sum(nowRows))}*\n${span} · ${money(sum(beforeRows))}\n\n${lines.join('\n')}`)
  }

  const average = total / rows.length
  if (ask.kind === 'often') {
    const gap = daysIn(elapsed) / rows.length
    const busy = topWeekday(rows, elapsed)
    return done(`🔁 *${title}: ${rows.length}x*\n\nTotal *${money(total)}* · rata-rata ${around(average)}` +
      `${rows.length >= ENOUGH_ROWS ? gap < 1.5 ? '\nHampir tiap hari' : `\nKira-kira tiap ${Math.round(gap)} hari` : ''}` +
      `${compare ? `\n${nowRows.length > beforeRows.length ? '🔺' : nowRows.length < beforeRows.length ? '🔻' : '▪️'} ${span}: ${beforeRows.length}x` : ''}` +
      `${busy ? `\n📅 Paling banyak hari ${busy.name}` : ''}`)
  }

  // save
  if (rows.length < 2) return done(`✂️ *${title}*\n\nBaru ${rows.length}x, jadi belum ada yang perlu dikurangi.`)
  const goals = [...new Set([Math.ceil(rows.length / 2), Math.ceil(rows.length / 4)])].filter((goal) => goal < rows.length)
  return done(`✂️ *Kalau ${name || 'pengeluaran'} dikurangi*\n\n${upper(period)} ${rows.length}x · ${money(total)}\n\n` +
    `${goals.map((goal) => `Jadi ${goal}x → hemat sekitar *${around(average * (rows.length - goal))}*`).join('\n')}\n\nDihitung dari rata-rata ${around(average)} sekali beli.`)
}

// ---------------------------------------------------------------- pilihan lanjutan

/** Yang sedang dibahas: catatan yang baru tersimpan, laporan, atau analisis sebelumnya. */
export type About = { category: string | null; sub?: string | null; item?: string | null; currency?: CurrencyCode; from?: string; to?: string; shown?: Ask['kind']; text?: string }

/** Kategori yang wajar disarankan untuk dikurangi. Obat dan uang sekolah tidak termasuk. */
const CAN_CUT = new Set(['food_drink', 'shopping', 'entertainment', 'personal_care'])
const NEEDS = /bahan|buah|daging|kebutuhan/i

/** Paling banyak tiga, hanya yang datanya cukup untuk dijawab. */
export async function nextOptions(supabase: AdminClient, account: AccountContext, about: About, categories: CategoryRecord[]): Promise<Option[]> {
  const today = todayYmd(account.account.timezone)
  const scope = findCategory(categories, about.category, about.sub || undefined)
  if (about.category && !scope.category) return []
  const asked: Range = about.from && about.to ? { from: about.from, to: about.to } : { from: monthOf(today).start, to: monthOf(today).end }
  const data = await load(supabase, account, categories, asked.from, asked.to)
  const currency = pickCurrency(data.rows, about.currency, account.activeCurrency)
  const every = data.rows.filter((row) => row.currency_code === currency)
  const all = every.filter((row) => inScope(row, scope))
  // Awal bulan catatannya masih sedikit, jadi yang ditawarkan bulan lalu.
  const last = { from: monthOf(today, -1).start, to: monthOf(today, -1).end }
  const isThisMonth = asked.from === monthOf(today).start
  const range = isThisMonth && within(all, asked).length < ENOUGH_ROWS && within(all, last).length >= ENOUGH_ROWS ? last : asked
  const rows = within(all, range)
  const period = periodWord(range, today)
  const name = scopeName(scope)
  const base = { ...(scope.category ? { category: scope.category.name } : {}), ...(scope.sub ? { sub: scope.sub.name } : {}), ...range, currency }
  const option = (label: string, ask: Partial<Ask> & Pick<Ask, 'kind'>): Option => ({ label, ask: { ...base, ...ask } })
  const out: Option[] = []

  if (range.from === monthOf(today).start) {
    const limit = limitFor(await loadLimits(supabase, account, currency, today, [{ category: scope.category?.id || null, sub: scope.sub?.id || null }], false, categories), scope)
    if (limit) {
      const result = check(limit, toSpend(every, data.bills), [], today, data.first, reservesOf(data.bills, every, currency, today))
      const label = scope.category ? `Budget ${shortName(limit.label)}` : 'Budget'
      if (result.left <= 0) out.push(option(`${label} lewat berapa?`, { kind: 'enough' }))
      else if (result.left <= limit.amount * (result.verdict === 'safe' ? 0.1 : 0.4)) out.push(option(`${label} cukup sampai akhir bulan?`, { kind: 'enough' }))
    }
  }

  if (rows.length >= ENOUGH_ROWS) out.push(option(`Analisis ${name || 'pengeluaran'} ${period}`, { kind: 'category' }))

  const habit = rows.filter((row) => !isBill(row, data.bills))
  const own = about.text || about.item
  const top = own ? null : groupBy(habit, itemOf, labelOf).filter((group) => group.key).sort((a, b) => b.rows.length - a.rows.length)[0]
  const item = own ? billKey(own) : top?.key || ''
  const buys = item && item.split(' ').length <= 3 ? byText(habit, item) : []
  if (buys.length >= OFTEN) {
    out.push(option(`Seberapa sering beli ${item} ${period}`, { kind: 'often', text: item }))
    const sub = categories.find((c) => c.id === buys[0].subcategory_id)?.name || ''
    const main = categories.find((c) => c.id === buys[0].category_id)?.slug || ''
    if (CAN_CUT.has(main) && !NEEDS.test(sub)) out.push(option(`Hemat berapa kalau ${item} dikurangi`, { kind: 'save', text: item }))
  }

  if (rows.length > ENOUGH_ROWS) out.push(option(`${upper(name || 'barang')} termahal ${period}`, { kind: 'expensive' }))

  const compare = comparable(range, today, data.first)
  if (compare) {
    const now = within(all, compare.now)
    const before = within(all, compare.before)
    const change = sum(before) > 0 ? (sum(now) - sum(before)) / sum(before) : 0
    if (now.length >= ENOUGH_ROWS && before.length >= ENOUGH_ROWS && Math.abs(change) >= 0.1) {
      const size = change > 2 ? `${times(change + 1)} lipat` : percent(Math.abs(change))
      out.push(option(`Kenapa ${name || 'pengeluaran'} ${change > 0 ? 'naik' : 'turun'} ${size}${period === 'bulan ini' ? '' : ` ${period}`}`, { kind: 'why' }))
    }
  }

  const fresh = out.filter((item) => item.ask.kind !== about.shown)
  if (fresh.length < 3 && scope.category && within(every, range).length > rows.length + 1 && within(every, range).length >= 5) {
    fresh.push({ label: `Analisis semua pengeluaran ${period}`, ask: { kind: 'category', ...range, currency } })
  }
  return fresh.slice(0, 3)
}
