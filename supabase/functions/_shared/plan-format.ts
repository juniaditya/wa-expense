import type { CurrencyCode } from './types.ts'
import type { Income, NotifyKind, PlanItem, QuickReply, Row } from './plan-types.ts'
import { dayText } from './bills.ts'
import { slipText } from './income.ts'
import { shiftYmd } from './date.ts'
import { dateLabel, formatMoney } from './response-formatters.ts'

function when(ymd: string, today: string) {
  if (ymd === today) return 'hari ini'
  if (ymd === shiftYmd(today, -1)) return 'kemarin'
  return dateLabel(ymd)
}

const monthLabel = (start: string) =>
  new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${start}T00:00:00Z`))

export function totalText(rows: Array<{ amount: number; currency: CurrencyCode }>) {
  const totals = new Map<CurrencyCode, number>()
  for (const row of rows) totals.set(row.currency, (totals.get(row.currency) || 0) + row.amount)
  return [...totals].map(([currency, amount]) => formatMoney(amount, currency)).join(' + ')
}

export function rowLine(row: Row, today: string) {
  return `${row.label} · ${formatMoney(row.amount, row.currency)} · ${when(row.date, today)}`
}

export const NOTIFY_LABEL: Record<NotifyKind, string> = {
  weekly: 'rekap mingguan', daily: 'ringkasan harian', budget: 'peringatan budget', all: 'semua notifikasi',
}

type EditSet = Extract<PlanItem, { kind: 'edit' }>['set']

function changes(set: EditSet, today: string, only?: Row) {
  const arrow = (before: string | null | undefined, after: string) => `${only && before && before !== after ? `${before} ` : ''}→ *${after}*`
  const currency = set.currency || only?.currency || 'IDR'
  return [
    set.amount !== undefined ? arrow(only && formatMoney(only.amount, only.currency), formatMoney(set.amount, currency))
      : set.currency ? `Mata uang ${arrow(only?.currency, set.currency)}` : null,
    set.category ? `Kategori ${arrow(only?.category, set.sub?.name || set.category.name)}` : null,
    set.date ? `Tanggal ${arrow(only && when(only.date, today), when(set.date, today))}` : null,
    set.payment ? `Metode ${arrow(only?.payment, set.payment)}` : null,
    set.merchant ? `Tempat ${arrow(only?.merchant, set.merchant)}` : null,
    set.item ? `Nama ${arrow(only?.item, set.item)}` : null,
  ].filter(Boolean) as string[]
}

/** Satu-satunya cara menampilkan perubahan: dibaca langsung dari data yang akan disimpan. */
export function describeItem(item: PlanItem, today: string, done = false): string {
  if (item.kind === 'record') {
    const name = item.merchant && item.item ? `${item.merchant} · ${item.item}` : item.merchant || item.item || 'Pengeluaran'
    const category = item.sub?.name || item.category?.name || '❓ kategori belum jelas'
    return `${done ? '' : '➕ '}*${name}* · *${formatMoney(item.amount, item.currency)}*\n   ${[category, when(item.date, today), item.payment].filter(Boolean).join(' · ')}`
  }
  if (item.kind === 'income') {
    const twin = item.twin ? '\n   ⚠️ Bulan itu sudah ada yang sama persis' : ''
    return `💴 ${item.name} · *${formatMoney(item.amount, item.currency)}*\n   ${when(item.date, today)} · masuk rekening${item.gross ? `\n${slipText(item).replace(/^/gm, '   ').split('\n').slice(0, -1).join('\n')}` : ''}${twin}`
  }
  if (item.kind === 'income_edit') {
    const { row, set } = item
    const next = { ...row, ...set }
    if (set.deductions?.length) return `💴 ${row.name} · ${when(row.date, today)}\n\n${slipText(next)}\n\nPotongan tidak dihitung sebagai pengeluaran.`
    const money = (value: Pick<Income, 'amount' | 'currency'>) => formatMoney(value.amount, value.currency)
    return `💴 *${row.name}* · ${when(row.date, today)}\n   ${[
      set.amount !== undefined || set.currency ? `${money(row)} → *${money(next)}*` : null,
      set.gross !== undefined ? next.gross ? `Kotor → *${formatMoney(next.gross, next.currency)}*` : 'Tanpa rincian kotor' : null,
      set.date ? `Tanggal → *${when(set.date, today)}*` : null,
      set.name ? `Nama → *${set.name}*` : null,
      set.deductions && row.deductions.length ? 'Rincian potongan lama dihapus karena tidak cocok lagi' : null,
    ].filter(Boolean).join('\n   ')}`
  }
  if (item.kind === 'income_delete') return `🗑️ Hapus pendapatan *${item.row.name}* · *${formatMoney(item.row.amount, item.row.currency)}*\n   ${when(item.row.date, today)}`
  if (item.kind === 'edit') {
    const one = item.rows.length === 1 ? item.rows[0] : undefined
    return `✏️ ${one ? `*${one.label}* · ${when(one.date, today)}` : `*Ubah ${item.rows.length} transaksi* · total ${totalText(item.rows)}`}\n   ${changes(item.set, today, one).join('\n   ')}`
  }
  if (item.kind === 'delete') {
    return item.rows.length === 1
      ? `🗑️ Hapus *${item.rows[0].label}* · *${formatMoney(item.rows[0].amount, item.rows[0].currency)}*\n   ${when(item.rows[0].date, today)}`
      : `🗑️ *Hapus ${item.rows.length} transaksi* · total ${totalText(item.rows)}`
  }
  if (item.kind === 'budget_set') {
    const label = item.sub ? `${item.category?.name} › ${item.sub.name}` : item.category?.name || 'Semua pengeluaran'
    const amount = formatMoney(item.amount, item.currency)
    const change = item.before === null ? `*${amount}*` : item.before === item.amount ? amount : `${formatMoney(item.before, item.currency)} → *${amount}*`
    const repeat = item.repeat === null ? '' : item.repeat ? ' · 🔁 tiap bulan' : ' · tidak diulang'
    return `🎯 Budget *${label}* · ${change}\n   ${monthLabel(item.start)}${repeat}`
  }
  if (item.kind === 'budget_delete') {
    return `🗑️ Hapus budget ${monthLabel(item.start)}\n   ${item.budgets.map((b) => `${b.label} · ${formatMoney(b.amount, b.currency)}`).join('\n   ')}`
  }
  if (item.kind === 'bill_set') {
    const now = `*${formatMoney(item.amount, item.currency)}*`
    const old = item.before && formatMoney(item.before.amount, item.before.currency)
    const day = item.before && item.before.day !== item.day ? `tanggal ${item.before.day} → *${dayText(item.day)}*` : dayText(item.day)
    return `🔔 *${item.name}* · ${old && old !== formatMoney(item.amount, item.currency) ? `${old} → ` : ''}${now}\n   ${[day, item.sub?.name || item.category?.name].filter(Boolean).join(' · ')}\n   Diingatkan sehari sebelumnya lewat WhatsApp`
  }
  if (item.kind === 'bill_delete') return `🗑️ Hapus tagihan rutin *${item.name}* · ${formatMoney(item.amount, item.currency)}\n   Catatan pengeluarannya tetap ada`
  if (item.kind === 'notify') return `${item.on ? '🔔 Nyalakan' : '🔕 Matikan'} *${NOTIFY_LABEL[item.what]}*${item.on && item.what === 'weekly' ? '\n   Tiap Minggu sekitar pukul 19.00 lewat WhatsApp' : ''}`
  return `💱 Mata uang aktif → *${item.currency}*`
}

/** Perubahan lebih dari satu transaksi selalu memperlihatkan contohnya. */
function sample(item: PlanItem, today: string) {
  if ((item.kind !== 'edit' && item.kind !== 'delete') || item.rows.length < 2) return ''
  const more = item.rows.length - 3
  return `\n${item.rows.slice(0, 3).map((row) => `   • ${rowLine(row, today)}`).join('\n')}${more > 0 ? `\n   • …dan ${more} lainnya` : ''}`
}

const bulk = (items: PlanItem[]) => items.some((item) => (item.kind === 'edit' || item.kind === 'delete') && item.rows.length > 3)
const deletesOnly = (items: PlanItem[]) => items.every((item) => item.kind === 'delete' || item.kind === 'budget_delete' || item.kind === 'bill_delete' || item.kind === 'income_delete')

export function formatCard(items: PlanItem[], today: string, web: boolean) {
  const [slip] = items
  if (items.length === 1 && slip.kind === 'income' && slip.gross) {
    return `*${slip.slip ? 'Cocok dengan slipnya?' : 'Sudah cocok?'}* Belum disimpan.\n\n${slipText(slip)}\n\n💴 ${slip.name} · ${when(slip.date, today)}${slip.twin ? '\n⚠️ Bulan itu sudah ada yang sama persis' : ''}\n\n${web ? 'Ada yang salah? Tulis misalnya *bersih 210rb*.' : 'Balas *YA* untuk simpan atau *BATAL*.\nAda yang salah? Tulis misalnya *bersih 210rb*.'}`
  }
  const lines = items.map((item, i) => `${items.length > 1 ? `${i + 1}. ` : ''}${describeItem(item, today)}${sample(item, today)}`)
  const records = items.filter((item) => item.kind === 'record')
  const total = records.length > 1 ? `\n\n*Total baru ${totalText(records)}*` : ''
  const fix = records.length ? ', misalnya *yang pertama 20k*' : items.some((item) => item.kind === 'bill_set') ? ', misalnya *jadi 450k*'
    : items.some((item) => item.kind === 'edit' || item.kind === 'delete') ? ', misalnya *bukan itu, yang kemarin*' : ''
  const hint = web
    ? 'Ada yang salah? Tulis saja perbaikannya.'
    : `Balas *YA* untuk ${deletesOnly(items) ? 'hapus' : 'simpan'} atau *BATAL*.${bulk(items) ? ' *DAFTAR* untuk lihat semua.' : ''}\nAda yang salah? Tulis perbaikannya${fix}.`
  return `📝 *Cek dulu, belum disimpan*\n\n${lines.join('\n\n')}${total}\n\n${hint}`
}

export function cardButtons(items: PlanItem[]): QuickReply[] {
  const only = items.length === 1 ? items[0] : null
  const count = only && (only.kind === 'edit' || only.kind === 'delete') && only.rows.length > 1 ? ` ${only.rows.length}` : ''
  const yes: QuickReply = deletesOnly(items)
    ? { label: `🗑️ Hapus${count}`, value: 'ya', tone: 'danger' }
    : { label: only?.kind === 'edit' ? `✅ Ubah${count}` : '✅ Simpan', value: 'ya', tone: 'primary' }
  return [
    yes,
    bulk(items) ? { label: 'Lihat daftar', value: 'daftar' } : { label: '✏️ Ubah', value: 'ubah' },
    { label: '✖️ Batal', value: 'batal' },
  ]
}

/** Yang baru tersimpan, beserta cara termudah membetulkannya. */
export function formatSaved(lines: string[], records: Array<{ amount: number; currency: CurrencyCode }>, web: boolean) {
  const many = lines.length > 1
  const body = lines.map((line, i) => many ? `${i + 1}. ${line}` : line).join('\n\n')
  const total = many ? `\n\n*Total ${totalText(records)}*` : ''
  const hint = web ? 'Salah? Tulis saja perbaikannya.' : `Salah? Tulis *${many ? 'yang pertama 20k' : 'jadi 20k'}* atau *UNDO*.`
  return `✅ *Tercatat*\n\n${body}${total}\n\n${hint}`
}

export function formatIncomeSaved(lines: string[], web: boolean, slip: boolean) {
  const hint = web ? 'Salah? Tulis saja perbaikannya.' : `Salah? Tulis *jadi 210rb* atau *UNDO*.${slip ? '' : '\nAda potongan di slip? Balas *TAMBAH POTONGAN*.'}`
  return `✅ *Pendapatan tercatat*\n\n${lines.join('\n\n')}\n\n${hint}`
}

/** Hanya kategorinya yang kurang, jadi hanya itu yang ditanyakan. */
export function askCategory(items: Array<Extract<PlanItem, { kind: 'record' }>>, mains: string[]): { text: string; buttons: QuickReply[] } {
  const one = items.length === 1
  const lines = items.map((item, i) => `${one ? '' : `${i + 1}. `}*${item.merchant || item.item || 'Pengeluaran'}* · *${formatMoney(item.amount, item.currency)}*`)
  return {
    text: `❓ *Masuk kategori apa?* Belum disimpan.\n\n${lines.join('\n')}\n\n${one ? `Balas salah satu: ${mains.join(', ')}.` : `Tulis misalnya *nomor 1 ganti ${mains[0]}*. Pilihannya: ${mains.join(', ')}.`}`,
    buttons: [
      ...(one ? mains.slice(0, 8).map((name) => ({ label: name, value: name })) : []),
      { label: '✖️ Batal', value: 'batal' },
    ],
  }
}
