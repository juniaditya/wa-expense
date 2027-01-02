import type { AdminClient } from './supabase.ts'
import type { AccountContext, CategoryRecord, CurrencyCode } from './types.ts'
import type { Action, Deduction, Income, Option, PlanItem, PlanState, QuickReply, Reply, Row } from './plan-types.ts'
import { loadAvailableCategories } from './categories.ts'
import type { Open } from './app-alerts.ts'
import { type About, analyze, ICONS, nextOptions, optionKey, usualPurchase } from './analysis.ts'
import { handleStaticCommands } from './commands.ts'
import { AI } from './config.ts'
import { todayYmd } from './date.ts'
import { localPlan, plainAdvice, plainAmend, plainAnalysis, plainBills, plainCurrency, plainNotSpending, plainRecords, plainReport, plainUsual } from './local-plan.ts'
import { normalizeRuleText } from './normalize.ts'
import { amendItem, changeItem, executePlan, lastRows, parseActions, readyToEdit, replaces, resolveActions, resolvePaid, type Resolved } from './plan-actions.ts'
import { isPayday, loadIncomes, plainIncome } from './income.ts'
import { askCategory, cardButtons, formatCard, formatIncomeSaved, formatSaved, rowLine } from './plan-format.ts'
import { changeState, fresh, loadState, PLAN_TTL, SHORT_TTL } from './plan-state.ts'
import { planWithAi } from './planner.ts'
import { formatFirstRecord, formatStructuredInputRejected } from './response-formatters.ts'
import { findTransactions, toRow } from './transactions-find.ts'

type Request = { account: AccountContext; message: string; messageLogId: string; web: boolean; /** Voice note bisa salah dengar, jadi catatannya diperlihatkan dulu. */ review?: boolean }

const YES = 'ya|y|iya|yes|yoi|ok|oke|okay|okey|sip|simpan|lanjut|lanjutkan|konfirmasi|setuju|betul|benar|gas|catat'
const YES_ONLY = new RegExp(`^(?:${YES})(?: (?:${YES}|saja|aja|dong|deh|semua|semuanya|kak|min))*$`)
const NO_ONLY = /^(?:batal|batalkan|batalin|cancel|jangan|tidak|nggak|enggak|gak|ga|tidak jadi|nggak jadi|gak jadi|ga jadi)(?: (?:dong|deh|aja|saja|semua))*$/
const UNDO_WORD = /^(?:batal|batalkan|batalin|cancel|tidak jadi|nggak jadi|gak jadi|ga jadi)(?: (?:dong|deh|aja|saja))*$/
const SHOWN_CHOICES = 8

/** about: hal yang sedang dibahas, dasar tiga pilihan analisis di bawah balasan. */
type Answer = Reply & { about?: About; /** Pilihan sebelumnya masih berlaku. */ keep?: boolean }

const only = (reply: string, quickReplies: QuickReply[] = []): Answer => ({ reply, quickReplies })
const clean = (message: string) => normalizeRuleText(message).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()

function looksLikeDump(message: string) {
  const tableLines = message.split(/\r?\n/).filter((line) => /^\s*\|.*\|\s*$/.test(line)).length
  return message.includes('```') || tableLines >= 2 || (message.length >= 250 && (message.match(/\|/g) || []).length >= 6)
}

type RecordItem = Extract<PlanItem, { kind: 'record' }>
type IncomeItem = Extract<PlanItem, { kind: 'income' }>
const isReady = (item: PlanItem): item is RecordItem | IncomeItem => (item.kind === 'record' && Boolean(item.direct && item.category)) || (item.kind === 'income' && Boolean(item.direct))

function card(state: PlanState, account: AccountContext, web: boolean, categories: CategoryRecord[] = []): Reply {
  const items = state.plan!.items
  if (categories.length && items.every((item): item is RecordItem => item.kind === 'record' && Boolean(item.direct) && !item.category)) {
    const ask = askCategory(items, categories.filter((c) => !c.parent_id).map((c) => c.name))
    return only(ask.text, ask.buttons)
  }
  return only(formatCard(items, todayYmd(account.account.timezone), web), cardButtons(items))
}

function choices(rows: Row[], verb: 'ubah' | 'hapus', today: string): Reply {
  const shown = rows.slice(0, SHOWN_CHOICES)
  const more = rows.length > shown.length ? `\n…dan ${rows.length - shown.length} lainnya. Sebutkan tanggal atau nominalnya supaya lebih tepat.` : ''
  return only(
    `🔎 *${rows.length} transaksi cocok.* Mana yang mau di${verb}?\n\n${shown.map((row, i) => `*${i + 1}* · ${rowLine(row, today)}`).join('\n')}${more}\n\nBalas nomornya, *SEMUA*, atau *BATAL*.`,
    [
      ...shown.map((row, i) => ({ label: `${i + 1}. ${rowLine(row, today)}`.slice(0, 72), value: String(i + 1) })),
      { label: `Semua (${rows.length})`, value: 'semua', tone: 'danger' as const },
      { label: '✖️ Batal', value: 'batal' },
    ],
  )
}

function pickRows(text: string, rows: Row[]): Row[] | null {
  if (/^(?:semua|semuanya|seluruhnya|semua \d+)$/.test(text)) return rows
  const match = text.match(/^(?:pilih |nomor |no |yang |yang ke )?((?:\d{1,2})(?:(?: dan | )\d{1,2})*)$/)
  if (!match) return null
  const picked = [...new Set(match[1].match(/\d+/g)!.map(Number))]
  return picked.every((n) => n >= 1 && n <= Math.min(rows.length, SHOWN_CHOICES)) ? picked.map((n) => rows[n - 1]) : []
}

/** Rencana lama ditampilkan ulang dulu bila isinya mengubah atau menghapus data yang sudah ada. */
const needsRecheck = (plan: NonNullable<PlanState['plan']>) =>
  !fresh(plan.at, SHORT_TTL) && plan.items.some((item) => item.kind !== 'record' && item.kind !== 'income')

/** Belum pernah ada catatan lain, termasuk yang sudah dihapus. Gagal memeriksa tidak boleh mengganggu balasan. */
async function isFirstRecord(supabase: AdminClient, account: AccountContext, saved: number) {
  if (!saved) return false
  const { data, error } = await supabase.from('transactions').select('id').eq('account_id', account.account.id).limit(saved + 1)
  return !error && data?.length === saved
}

/** Jalankan dan catat hasilnya. Yang gagal kembali menunggu, supaya tidak ada yang hilang diam-diam. */
async function run(supabase: AdminClient, account: AccountContext, items: PlanItem[]) {
  const done = { keys: new Set<string>(), lines: [] as string[], batch: [] as string[], incomes: [] as Income[] }
  let failed = false
  try {
    await executePlan(supabase, account, items, done)
  } catch (error) {
    failed = true
    console.error('executePlan failed:', error)
  }
  const left = items.filter((item) => !done.keys.has(item.key)).map((item) => item.kind === 'record' || item.kind === 'income' || item.kind === 'income_edit' ? { ...item, direct: undefined } : item)
  const onlyRecords = items.every((item) => item.kind === 'record' || item.kind === 'income')
  const saved = done.batch.length + done.incomes.length > 0
  const edited = new Map(items.flatMap((item) => item.kind === 'income_edit' && done.keys.has(item.key) ? [[item.row.id, item.set] as const] : []))
  await changeState(supabase, account, (now) => ({
    ...now,
    // Satu penyimpanan = satu "undo", termasuk bila isinya pengeluaran dan pendapatan sekaligus.
    ...(saved ? { batch: done.batch.length ? done.batch : undefined, incomes: done.incomes.length ? done.incomes : undefined, batchAt: Date.now() }
      : edited.size ? { incomes: now.incomes?.map((item) => ({ ...item, ...edited.get(item.id) })) } : {}),
    ...(done.incomes.length || edited.size ? { salary: undefined } : {}),
    undo: Boolean(saved && onlyRecords) || undefined,
    ...(left.length ? { plan: { at: Date.now(), items: [...left, ...(now.plan?.items || [])] } } : {}),
  }), done.batch.length ? { last_transaction_id: done.batch.at(-1) } : {})
  return { done, left, failed }
}

function failure(lines: string[], left: PlanItem[]): Reply {
  const saved = lines.length ? `Yang sudah tersimpan:\n${lines.join('\n')}\n\n` : ''
  return only(`⚠️ *${left.length} perubahan belum tersimpan*\n\n${saved}Sisanya masih menunggu. Balas *YA* untuk coba lagi.`, [
    { label: 'Coba lagi', value: 'ya', tone: 'primary' }, { label: '✖️ Batal', value: 'batal' },
  ])
}

const AFTER_SAVE: QuickReply[] = [{ label: '↩️ Urungkan', value: 'undo' }, { label: 'Lihat hari ini', value: 'pengeluaran hari ini' }]

const SEE_INCOME: QuickReply = { label: 'Lihat sisa bulan ini', value: 'pendapatan bulan ini' }
const afterIncome = (incomes: Array<{ gross: number | null }>): QuickReply[] => [
  { label: '↩️ Batalkan', value: 'undo' }, incomes.length === 1 && !incomes[0].gross ? { label: '➕ Tambah potongan', value: 'tambah potongan' } : SEE_INCOME,
]

/** Kategori dengan nominal terbesar yang dibahas; mata uangnya mengikuti catatan terbanyak. */
function aboutRecords(records: RecordItem[]): About | undefined {
  const count = (currency: CurrencyCode) => records.filter((item) => item.currency === currency).length
  const currency = [...records].sort((a, b) => count(b.currency) - count(a.currency))[0]?.currency
  const totals = new Map<string, number>()
  const mine = records.filter((item) => item.currency === currency && item.category)
  for (const item of mine) totals.set(item.category!.name, (totals.get(item.category!.name) || 0) + item.amount)
  const category = [...totals].sort((a, b) => b[1] - a[1])[0]?.[0]
  const main = mine.filter((item) => item.category!.name === category).sort((a, b) => b.amount - a.amount)[0]
  return main && { category: category!, item: main.item || main.merchant, currency }
}

/** Simpan tanpa menunggu persetujuan: pengeluaran yang diketik, atau perbaikan atas yang baru saja dicatat. */
async function saveNow(supabase: AdminClient, req: Request, items: PlanItem[]): Promise<Answer & { failed: boolean }> {
  const { done, left, failed } = await run(supabase, req.account, items)
  if (failed) return { ...failure(done.lines, left), failed }
  const records = items.filter((item): item is RecordItem => item.kind === 'record')
  const incomes = items.filter((item): item is IncomeItem => item.kind === 'income')
  // Di done.lines, pengeluaran selalu lebih dulu.
  const income = incomes.length ? formatIncomeSaved(done.lines.slice(records.length), req.web, incomes.length > 1 || Boolean(incomes[0].gross)) : ''
  if (income && !records.length) return { ...only(income, afterIncome(incomes)), failed }
  if (!records.length) {
    const cut = items.length === 1 && items[0].kind === 'income_edit' && items[0].set.deductions?.length
    if (cut) return { ...only(`✅ *Potongan tercatat*\n\n${done.lines[0]}`, [SEE_INCOME]), failed }
    const gone = items.every((item) => item.kind === 'delete')
    return { ...only(`${gone ? '🗑️ *Terhapus*' : '✅ *Diperbaiki*'}\n\n${done.lines.join('\n\n')}`, [items.some((item) => item.kind === 'income_edit') ? SEE_INCOME : { label: 'Lihat hari ini', value: 'pengeluaran hari ini' }]), failed }
  }
  const welcome = await isFirstRecord(supabase, req.account, done.batch.length) ? `\n\n${formatFirstRecord(req.web)}` : ''
  return { ...only([income, formatSaved(done.lines.slice(0, records.length), records, req.web) + welcome].filter(Boolean).join('\n\n———\n\n'), AFTER_SAVE), failed, about: welcome ? undefined : aboutRecords(records) }
}

/** Batalkan penyimpanan terakhir. null bila yang terakhir terjadi bukan penyimpanan, jadi harus ditanyakan dulu. */
async function undoLast(supabase: AdminClient, req: Request, state: PlanState, ttl: number): Promise<Reply | null> {
  const { account } = req
  if (!state.undo || !fresh(state.batchAt, ttl)) return null
  const rows = state.batch?.length ? (await lastRows(supabase, { account, categories: [], state })).filter((row) => state.batch!.includes(row.id)) : []
  const incomes = state.incomes?.length ? await loadIncomes(supabase, account, { ids: state.incomes.map((item) => item.id) }) : []
  if (!rows.length && !incomes.length) return null
  const seen = state.rev
  const claimed = await changeState(supabase, account, (now) => now.rev === seen ? { ...now, batch: undefined, incomes: undefined, batchAt: undefined, undo: undefined, salary: undefined } : null)
  if (!claimed) return only('✅ Sudah diproses.')
  const { left, failed } = await run(supabase, account, [
    ...(rows.length ? [changeItem(`${req.messageLogId}:0`, rows, null)] : []),
    ...incomes.map((row, i): PlanItem => ({ key: `${req.messageLogId}:i${i}`, kind: 'income_delete', row })),
  ])
  if (failed) return failure([], left)
  const today = todayYmd(account.account.timezone)
  return only(`↩️ *Tidak jadi dicatat*\n\n${[...rows.map((row) => `• ${rowLine(row, today)}`), ...incomes.map((row) => `• ${rowLine({ ...row, label: row.name, payment: null, category: null, merchant: null, item: null }, today)}`)].join('\n')}`, [rows.length ? { label: 'Lihat hari ini', value: 'pengeluaran hari ini' } : SEE_INCOME])
}

async function confirm(supabase: AdminClient, req: Request, state: PlanState): Promise<Answer> {
  const { account } = req
  const unclear = state.plan!.items.filter((item) => item.kind === 'record' && !item.category)
  if (unclear.length) {
    const n = state.plan!.items.indexOf(unclear[0]) + 1
    return only(`❓ *Kategorinya belum jelas*, jadi belum disimpan.\n\nTulis misalnya *${state.plan!.items.length > 1 ? `nomor ${n} ganti ` : 'kategori '}Transportasi*.`, [{ label: '✖️ Batal', value: 'batal' }])
  }
  if (needsRecheck(state.plan!)) {
    const next = await changeState(supabase, account, (now) => now.plan ? { ...now, plan: { ...now.plan, at: Date.now() } } : null)
    if (next) return card(next, account, req.web)
  }

  // Ambil rencana secara atomik: dua "ya" yang datang bersamaan hanya menjalankan satu kali.
  const seen = state.rev
  const claimed = await changeState(supabase, account, (now) => now.rev === seen && now.plan ? { ...now, plan: undefined, select: undefined, target: undefined } : null)
  if (!claimed) {
    const { state: now } = await loadState(supabase, account)
    return now.plan?.items.length ? card(now, account, req.web) : only('✅ Sudah diproses.')
  }

  const items = state.plan!.items
  const { done, left, failed } = await run(supabase, account, items)
  if (failed) return failure(done.lines, left)
  const deleted = items.every((item) => item.kind === 'delete' || item.kind === 'budget_delete' || item.kind === 'bill_delete' || item.kind === 'income_delete')
  const welcome = await isFirstRecord(supabase, account, done.batch.length) ? `\n\n${formatFirstRecord(req.web)}` : ''
  const saved = items.filter((item): item is RecordItem => item.kind === 'record')
  return { ...only(`${deleted ? '🗑️ *Terhapus*' : '✅ *Tersimpan*'}\n\n${done.lines.join('\n\n')}${welcome}`, done.batch.length ? AFTER_SAVE
    : done.incomes.length ? afterIncome(done.incomes)
    : items.some((item) => item.kind === 'income_edit' || item.kind === 'income_delete') ? [SEE_INCOME]
    : items.some((item) => item.kind === 'bill_set' || item.kind === 'bill_delete') ? [{ label: 'Lihat tagihan', value: 'daftar tagihan' }]
    : [{ label: 'Lihat bulan ini', value: 'pengeluaran bulan ini' }]), about: saved.length && !welcome ? aboutRecords(saved) : undefined }
}

function listAll(items: PlanItem[], today: string) {
  const blocks = items.flatMap((item) => (item.kind === 'edit' || item.kind === 'delete')
    ? [item.rows.slice(0, 40).map((row, i) => `${i + 1}. ${rowLine(row, today)}`).join('\n') + (item.rows.length > 40 ? `\n…dan ${item.rows.length - 40} lainnya` : '')]
    : [])
  return blocks.join('\n\n')
}

/** Gabungkan hasil ke rencana yang menunggu, lalu susun satu balasan. */
async function present(supabase: AdminClient, req: Request, resolved: Resolved, categories: CategoryRecord[], before: Answer[] = []): Promise<Answer> {
  const { account, web } = req
  const today = todayYmd(account.account.timezone)
  const notes: string[] = []
  let changed = false
  let dropped = false
  let ready: Array<RecordItem | IncomeItem> = []
  const next = await changeState(supabase, account, (now) => {
    notes.length = 0
    changed = dropped = false
    const live = fresh(now.plan?.at, PLAN_TTL) ? now.plan!.items : []
    if (now.plan && !live.length) notes.push('⌛ Daftar lama sudah lewat 24 jam, jadi tidak disimpan.')
    let items = live
    for (const { key, fields } of resolved.amends) {
      const item = items.find((x) => x.key === key)
      const problem = item ? amendItem(item, fields, categories) : '❓ Bagian itu sudah tidak menunggu lagi.'
      if (problem) notes.push(problem)
      else changed = true
    }
    if (resolved.drops.length) {
      items = items.filter((item) => !resolved.drops.includes(item.key))
      changed = dropped = true
    }
    const added = resolved.items.filter((item) => !items.some((x) => x.key === item.key))
    if (added.length) {
      items = [...items.filter((old) => !added.some((item) => replaces(item, old))), ...added]
      changed = true
    }
    // Yang tadinya hanya kurang kategori kini lengkap: ambil dari daftar tunggu dan simpan.
    ready = items.filter(isReady)
    if (ready.length) items = items.filter((item) => !isReady(item))
    return {
      ...now,
      ...(changed ? { undo: undefined } : {}),
      plan: items.length ? { at: changed ? Date.now() : now.plan!.at, items } : undefined,
      select: resolved.select || (changed ? undefined : now.select),
      target: resolved.target || (changed ? undefined : now.target),
      report: resolved.report || now.report,
      offer: resolved.offer || now.offer,
      salary: resolved.salary || now.salary,
    }
  })

  if (ready.length) before = [...before, await saveNow(supabase, req, ready)]
  const parts = [...before.map((item) => item.reply), ...resolved.answers, ...notes]
  let buttons: QuickReply[] = []
  if (next?.plan && changed) {
    const shown = card(next, account, web, categories)
    parts.push(shown.reply)
    buttons = shown.quickReplies
  } else if (dropped) parts.push('✅ Dibuang. Tidak ada lagi yang menunggu.')
  else if (next?.plan) {
    parts.push(`⏳ *${next.plan.items.length} hal masih menunggu* dan belum disimpan.${web ? '' : ' Balas *YA* atau *BATAL*.'}`)
    buttons = [{ label: 'Lihat', value: 'cek' }, ...cardButtons(next.plan.items).filter((b) => b.value === 'ya' || b.value === 'batal')]
  }
  if (resolved.offer && !resolved.select) {
    const { items } = resolved.offer
    if (!web) parts.push('Jadi beli? Balas *CATAT ITU*.')
    buttons = [{ label: items.length > 1 ? `Catat ${items.length} barang` : `Catat ${items[0].merchant || items[0].item}`.slice(0, 40), value: 'catat itu' }, ...(buttons.length ? buttons : [{ label: 'Lihat budget', value: 'lihat budget' }])]
  }
  if (!buttons.length) buttons = before.at(-1)?.quickReplies || []
  if (resolved.buttons?.length && !buttons.length) buttons = resolved.buttons
  if (resolved.select) {
    const pick = choices(resolved.select.rows, resolved.select.set ? 'ubah' : 'hapus', today)
    parts.push(pick.reply)
    buttons = pick.quickReplies
  }
  // Selama masih ada yang harus dijawab, angka dan tombolnya hanya untuk itu.
  const busy = next?.plan || resolved.offer || resolved.select || resolved.target || resolved.salary
  return { ...only(parts.join('\n\n') || '❓ Bisa diperjelas maksudnya?', buttons), about: busy ? undefined : resolved.about || before.at(-1)?.about }
}

async function understand(supabase: AdminClient, req: Request, state: PlanState, categories: CategoryRecord[], recent: Row[]) {
  const understood = await read(supabase, req, state, categories, recent)
  // "Kayak biasa" menjadi catatan biasa setelah harganya ketemu di riwayat.
  const actions: Action[] = []
  for (const action of understood.actions) actions.push(action.do === 'usual' ? await usualPurchase(supabase, req.account, action, categories) : action)
  return { ...understood, actions }
}

async function read(supabase: AdminClient, req: Request, state: PlanState, categories: CategoryRecord[], recent: Row[]) {
  const { account, message } = req
  const local = plainAmend(message, account, state, categories, recent.length) || plainIncome(message, account, state) || plainNotSpending(message) || plainUsual(message, account) || plainAnalysis(message, account, categories) || plainAdvice(message, account) || plainBills(message, account) || plainRecords(message, account) || plainReport(message, account) || plainCurrency(message)
  if (local) return { actions: local, provider: null, model: null }
  if (AI.enabled()) {
    try {
      const ai = await planWithAi(supabase, { account, message, messageLogId: req.messageLogId, state, recent, categories })
      const actions = parseActions(ai.actions, account.account.timezone)
      if (actions.length) return { ...ai, actions }
    } catch (error) {
      console.error('AI planner failed, memakai aturan lokal:', error)
    }
  }
  return { actions: localPlan(message, account, state, categories), provider: null, model: null }
}

async function propose(supabase: AdminClient, req: Request, state: PlanState, categories: CategoryRecord[], understood: { actions: Action[]; provider: string | null; model: string | null }, recent: Row[] = []) {
  const ctx = {
    account: req.account, categories, state, recent, message: req.message, messageLogId: req.messageLogId,
    source: !understood.provider ? 'unknown' as const : understood.provider === AI.primary()?.name ? 'ai_primary' as const : 'ai_fallback' as const,
    provider: understood.provider, model: understood.model, review: req.review,
  }
  if (req.review) return present(supabase, req, await resolveActions(supabase, ctx, understood.actions), categories)

  // Pengeluaran disimpan lebih dulu, supaya jawaban lain di pesan yang sama sudah ikut menghitungnya.
  const before: Answer[] = []
  const first = (action: Action) => action.do === 'record' || action.do === 'income' || action.do === 'payday'
  const records = understood.actions.filter(first)
  const opening = records.length ? await resolveActions(supabase, ctx, records) : nothing()
  const items = opening.items.map((item) => item.kind === 'record' ? { ...item, direct: true } : item)
  const ready = items.filter(isReady)
  if (ready.length) {
    const saved = await saveNow(supabase, req, ready)
    before.push(saved)
    if (saved.failed) return saved
  }
  const resolved = await resolveActions(supabase, {
    ...ctx, base: records.length, state: ready.length ? (await loadState(supabase, req.account)).state : state,
  }, understood.actions.filter((action) => !first(action)))
  resolved.answers.unshift(...opening.answers)
  resolved.salary ||= opening.salary

  // Memperbaiki yang baru saja dicatat adalah bagian dari mencatat; yang lebih lama tetap ditanyakan.
  const just = new Set(recent.map((row) => row.id))
  const fixes = resolved.items.filter((item) => (item.kind === 'income_edit' && item.direct) || ((item.kind === 'edit' || item.kind === 'delete') && item.rows.every((row) => just.has(row.id))))
  if (fixes.length) {
    const saved = await saveNow(supabase, req, fixes)
    before.push(saved)
    if (saved.failed) return { ...saved, reply: before.map((item) => item.reply).join('\n\n') }
  }
  // "Kos sudah dibayar": satu tagihan berarti jelas maksudnya.
  const paid = resolved.items.filter((item) => item.kind === 'record')
  if (paid.length === 1) paid[0].direct = true
  resolved.items = [...items.filter((item) => !isReady(item)), ...resolved.items.filter((item) => !fixes.includes(item))]
  return present(supabase, req, resolved, categories, before)
}

const nothing = (): Resolved => ({ items: [], amends: [], drops: [], answers: [] })

/** Tempelkan pilihan analisis ke balasan. Gagal menyiapkannya tidak boleh mengganggu balasan utamanya. */
async function withOptions(supabase: AdminClient, req: Request, answer: Answer): Promise<Reply> {
  const { about, reply, quickReplies, keep } = answer
  if (keep) return only(reply, quickReplies)
  let options: Option[] = []
  try {
    const { state } = await loadState(supabase, req.account)
    if (about && !state.quiet) options = await nextOptions(supabase, req.account, about, await loadAvailableCategories(supabase, req.account.account.id), fresh(state.seen?.at, PLAN_TTL) ? state.seen!.keys : [])
    // Angka selalu merujuk ke pilihan di balasan terakhir, jadi yang lama dibuang.
    if (options.length || state.next) await changeState(supabase, req.account, (now) => {
      const old = fresh(now.seen?.at, PLAN_TTL) ? now.seen!.keys : []
      const shown = about?.shown ? [optionKey({ kind: about.shown, category: about.category || undefined, sub: about.sub || undefined, text: about.text })] : []
      const keys = [...new Set([...shown, ...options.map(({ ask, key }) => key || optionKey(ask)), ...old])].slice(0, 20)
      return { ...now, next: options.length ? { at: Date.now(), options } : undefined, ...(options.length ? { seen: { at: Date.now(), keys } } : {}) }
    })
  } catch (error) {
    console.error('Pilihan analisis gagal disiapkan:', error)
    return only(reply, quickReplies)
  }
  if (!options.length) return only(reply, quickReplies)
  const buttons = [...options.map(({ label, ask }) => ({ label: `${ICONS[ask.kind]} ${label}`, value: label })), ...quickReplies.filter((item) => item.value === 'undo')]
  return only(req.web ? reply : `${reply}\n\n*Mau lihat?* Balas angkanya.\n${options.map(({ label }, i) => `${i + 1}️⃣ ${label}`).join('\n')}`, buttons)
}

/** Pintu masuk semua pesan teks dan voice note, dari WhatsApp maupun Web Chat. Pengeluaran yang diketik langsung tersimpan. */
export async function respond(supabase: AdminClient, req: Request): Promise<Reply> {
  return withOptions(supabase, req, await answer(supabase, req))
}

async function answer(supabase: AdminClient, req: Request): Promise<Answer> {
  const { account, web } = req
  const text = clean(req.message)
  const today = todayYmd(account.account.timezone)
  const { state } = await loadState(supabase, account)
  if (!fresh(state.select?.at)) delete state.select
  const waiting = fresh(state.plan?.at, PLAN_TTL) ? state.plan : undefined

  if (state.select) {
    if (NO_ONLY.test(text)) {
      await changeState(supabase, account, (now) => ({ ...now, select: undefined }))
      return waiting ? card(state, account, web) : only('✖️ Dibatalkan. Tidak ada yang berubah.')
    }
    const picked = pickRows(text, state.select.rows)
    if (picked && !picked.length) return only(`❓ Pilih nomor 1–${Math.min(state.select.rows.length, SHOWN_CHOICES)}.`, choices(state.select.rows, state.select.set ? 'ubah' : 'hapus', today).quickReplies)
    if (picked) {
      const { set } = state.select
      if (set && !Object.keys(set).length) {
        if (picked.length > 1) return only('❓ Pilih satu dulu, atau tulis langsung perubahannya, misalnya *semua kopi jadi 20k*.')
        await changeState(supabase, account, (now) => ({ ...now, select: undefined, target: { at: Date.now(), row: picked[0] } }))
        return only(readyToEdit(picked[0]))
      }
      return present(supabase, req, { ...nothing(), items: [changeItem(`${req.messageLogId}:0`, picked, set)] }, [])
    }
  }

  if (!waiting && fresh(state.salary?.at) && NO_ONLY.test(text)) {
    await changeState(supabase, account, (now) => ({ ...now, salary: undefined }))
    return only(state.salary!.need === 'cut' ? '✖️ Tidak jadi. Gajimu tetap tercatat.' : '✖️ Tidak ada yang dicatat.')
  }

  if (fresh(state.offer?.at) && /^(?:(?:jadi )?(?:catat|beli) itu|jadi(?: beli)?)$|^catat$/.test(text) && !(waiting && text === 'catat')) {
    const items = state.offer!.items.map((item) => ({ ...item, key: `${req.messageLogId}:${item.index}`, logId: req.messageLogId, date: today }))
    await changeState(supabase, account, (now) => ({ ...now, offer: undefined }))
    return present(supabase, req, { ...nothing(), items: items.map((item) => ({ ...item, direct: !req.review })) }, await loadAvailableCategories(supabase, account.account.id))
  }

  if (waiting) {
    const deleting = waiting.items.every((item) => item.kind === 'delete')
    if (YES_ONLY.test(text) || (deleting && /^hapus(?: semua)?$/.test(text)) || /^(?:👍|✅|🆗)+$/u.test(req.message.trim())) return confirm(supabase, req, state)
    if (NO_ONLY.test(text)) {
      await changeState(supabase, account, (now) => ({ ...now, plan: undefined, target: undefined, undo: undefined }))
      return only('✖️ Dibatalkan. Yang menunggu tadi tidak disimpan.')
    }
    if (/^(?:cek|lihat|tampilkan)$/.test(text)) return card(state, account, web)
    if (/^(?:daftar|lihat daftar|rincian|detail)$/.test(text)) {
      const list = listAll(waiting.items, today)
      return list ? only(`📋 *Daftar lengkap*, belum ada yang berubah\n\n${list}`, cardButtons(waiting.items).filter((b) => b.value !== 'daftar')) : card(state, account, web)
    }
    if (/^(?:ubah|edit|koreksi|ganti)$/.test(text)) {
      return only(`✏️ Tulis perbaikannya, misalnya:\n• *${waiting.items.length > 1 ? 'nomor 1 jadi 20k' : 'jadi 20k'}*\n• *${waiting.items.length > 1 ? 'buang nomor 2' : 'pakai qris'}*`, [{ label: '✖️ Batal', value: 'batal' }])
    }
  } else if (YES_ONLY.test(text)) {
    if (!state.plan && state.undo && fresh(state.batchAt)) return only('👌 Sudah tersimpan, tidak perlu balas YA lagi.')
    return only(state.plan ? '⌛ Daftar itu sudah lewat 24 jam, jadi *tidak disimpan*. Kirim lagi kalau masih perlu.' : '👌 Tidak ada yang sedang menunggu disimpan.')
  } else if (NO_ONLY.test(text)) {
    const undone = UNDO_WORD.test(text) && !state.target ? await undoLast(supabase, req, state, SHORT_TTL) : null
    if (undone) return undone
    if (state.target) await changeState(supabase, account, (now) => ({ ...now, target: undefined }))
    return only('✖️ Tidak ada yang berubah.')
  }

  const quiet = text.match(/^(?:(matikan|stop|hentikan|nyalakan|aktifkan) saran(?: chat)?|(?:jangan|tidak usah|ga usah|gak usah) (?:kasih|beri) saran(?: lagi)?)$/)
  if (quiet) {
    const on = /^(?:nyala|aktif)/.test(quiet[1] || '')
    await changeState(supabase, account, (now) => ({ ...now, quiet: on ? undefined : true }))
    return only(on ? '💡 *Saran dinyalakan*\n\nPilihan analisis muncul lagi setelah mencatat.' : '🔕 *Saran dimatikan*\n\nAnalisis tetap bisa diminta, misalnya *analisis makanan*. Mau lagi? Tulis *nyalakan saran*.')
  }
  const offered = !waiting && fresh(state.next?.at, PLAN_TTL) ? state.next!.options : []
  const number = text.match(/^(?:nomor |no |yang )?(\d)$/)
  const chosen = offered.find(({ label }, i) => number ? Number(number[1]) === i + 1 : clean(label) === text)
  if (chosen) {
    const categories = await loadAvailableCategories(supabase, account.account.id)
    return propose(supabase, { ...req, review: false, message: chosen.label }, state, categories, { actions: [{ do: 'analyze', ...chosen.ask }], provider: null, model: null })
  }
  if (number && offered.length) return { ...only(`❓ Pilih angka 1${offered.length > 1 ? `–${offered.length}` : ''}.\n\n${offered.map(({ label }, i) => `${i + 1}️⃣ ${label}`).join('\n')}`), keep: true }

  const fixed = await handleStaticCommands(supabase, account, req.message)
  if (fixed) return only(fixed)
  if (looksLikeDump(req.message)) return only(formatStructuredInputRejected())

  const categories = await loadAvailableCategories(supabase, account.account.id)
  // Balasan pengingat tagihan: "sudah", "sudah kos", "kos sudah dibayar".
  const paid = text.match(/^(?:(.+) )?(?:sudah|udah|sdh|udh|lunas)(?: (?:di ?bayar|bayar|lunas|beres|transfer))*(?: (.+))?$/)
  if (paid && !isPayday(text) && !/[?\d]/.test(req.message) && !/\b(?:apa|apakah|belum|kapan|dan)\b/.test(text)) {
    const resolved = await resolvePaid(supabase, { account, categories, message: req.message, messageLogId: req.messageLogId }, (paid[1] || paid[2] || '').replace(/^(?:tagihan|semua)\b ?/, ''))
    // Beberapa tagihan sekaligus tetap diperlihatkan dulu: "sudah" belum tentu berarti semuanya.
    if (resolved) return present(supabase, req, { ...resolved, items: resolved.items.map((item) => item.kind === 'record' ? { ...item, direct: !req.review && resolved.items.length === 1 } : item) }, categories)
  }
  if (/^(?:undo|urungkan|hapus terakhir|batalkan terakhir|batal terakhir|hapus yang tadi|hapus yang terakhir)$/.test(text)) {
    const undone = await undoLast(supabase, req, state, PLAN_TTL)
    if (undone) return undone
    const rows = await lastRows(supabase, { account, categories, state })
    return rows.length
      ? present(supabase, req, { ...nothing(), items: [changeItem(`${req.messageLogId}:0`, rows, null)] }, categories)
      : only('Tidak ada transaksi terakhir.')
  }
  const recent = state.batch?.length && fresh(state.batchAt)
    ? (await lastRows(supabase, { account, categories, state })).filter((row) => state.batch!.includes(row.id)) : []
  return propose(supabase, req, state, categories, await understand(supabase, req, state, categories, recent), recent)
}

export type SalarySlip = { amount: number; gross: number | null; deductions: Deduction[]; currency: CurrencyCode; date: string }

/** Foto slip gaji selalu dicocokkan dulu: salah baca satu angka langsung mengubah sisa bulan ini. */
export async function respondSlip(supabase: AdminClient, req: Request, slip: SalarySlip): Promise<Reply> {
  const [{ state }, categories] = await Promise.all([loadState(supabase, req.account), loadAvailableCategories(supabase, req.account.account.id)])
  return withOptions(supabase, req, await propose(supabase, { ...req, review: true }, state, categories, {
    provider: null, model: null, actions: [{ do: 'income', slip: true, ...slip, gross: slip.gross || undefined }],
  }))
}

export type ReceiptRecord = { amount: number; currency: CurrencyCode; merchant: string | null; item: string | null; payment: string | null; date: string }

/** Foto struk: datanya sudah terbaca, jadi langsung disiapkan untuk dikonfirmasi. */
export async function respondReceipt(supabase: AdminClient, req: Request, record: ReceiptRecord): Promise<Reply> {
  const [{ state }, categories] = await Promise.all([loadState(supabase, req.account), loadAvailableCategories(supabase, req.account.account.id)])
  return withOptions(supabase, req, await propose(supabase, { ...req, review: true }, state, categories, {
    provider: null, model: null,
    actions: [{
      do: 'record', amount: record.amount, currency: record.currency, date: record.date,
      merchant: record.merchant || undefined, item: record.item || undefined, payment: record.payment || undefined,
    }],
  }))
}

/** Notifikasi yang diketuk: langsung jawabannya. Hanya membaca, tidak pernah mencatat. */
export async function openNotification(supabase: AdminClient, req: Request, id: string): Promise<Reply> {
  const logs = () => supabase.from('notification_delivery_log').select('id,payload').eq('account_id', req.account.account.id).eq('channel', 'app')
  const { data: row, error } = await logs().eq('id', id).maybeSingle()
  if (error) throw error
  if (!row?.payload?.open) return only('Notifikasi ini sudah tidak ada.')
  const { data: together, error: failed } = await logs().eq('payload->>group', row.payload.group).order('created_at', { ascending: true })
  if (failed) throw failed
  const opens = (together || []).flatMap((item) => item.payload?.open ? [item.payload.open as Open] : []).slice(0, 5)
  const categories = await loadAvailableCategories(supabase, req.account.account.id)
  const replies: string[] = []
  const quickReplies: QuickReply[] = []
  let about: Answer['about']
  for (const open of opens) {
    if ('text' in open) { replies.push(open.text); quickReplies.push(...(open.quick || [])); continue }
    const { answer, ask } = await analyze(supabase, req.account, open.ask, categories)
    replies.push(answer)
    about ||= { category: ask.category || null, sub: ask.sub, currency: ask.currency, from: ask.from, to: ask.to, shown: ask.kind, text: ask.text }
  }
  return withOptions(supabase, req, { reply: replies.join('\n\n———\n\n'), quickReplies, ...(quickReplies.length ? { keep: true } : { about: about || { category: null } }) })
}

/** Transaksi yang dipilih di halaman Analitik, siap dikoreksi lewat chat. */
export async function selectTransaction(supabase: AdminClient, account: AccountContext, transactionId: string): Promise<Reply> {
  const categories = await loadAvailableCategories(supabase, account.account.id)
  const found = (await findTransactions(supabase, account, { id: transactionId }, categories))[0]
  if (!found) return only('Transaksi tidak ditemukan atau sudah dihapus.')
  const row = toRow(found, categories)
  await changeState(supabase, account, (now) => ({ ...now, target: { at: Date.now(), row }, next: undefined }))
  return only(readyToEdit(row))
}
