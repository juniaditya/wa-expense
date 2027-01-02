import type { Classification, CurrencyCode } from './types.ts'

export const MAX_AMOUNT = 1_000_000_000_000

/** Kriteria pencarian transaksi. Dipakai laporan, koreksi, dan hapus. */
export type Find = {
  id?: string
  text?: string | null
  category?: string | null
  sub?: string | null
  payment?: string | null
  currency?: CurrencyCode | null
  amount?: number | null
  from?: string | null
  to?: string | null
  last?: boolean
  selected?: boolean
  /** Nomor di daftar yang baru saja dicatat. */
  recent?: number
  all?: boolean
}

export type Fields = {
  amount?: number
  currency?: CurrencyCode
  item?: string
  merchant?: string
  payment?: string
  date?: string
  category?: string
  sub?: string
  /** Hanya untuk pendapatan: gaji sebelum potongan. */
  gross?: number
}

export type Deduction = { name: string; amount: number }

/** Uang yang masuk. amount selalu yang benar-benar diterima; gross dan deductions hanya rincian dari slip. */
export type Income = { id: string; name: string; amount: number; currency: CurrencyCode; date: string; gross: number | null; deductions: Deduction[] }
export type IncomeSet = Partial<Omit<Income, 'id'>>

export type ReportMetric =
  | 'total' | 'count' | 'list' | 'largest' | 'top_categories' | 'top_merchants' | 'recent' | 'average' | 'compare'

export type ReportQuery = {
  metric: ReportMetric
  from: string
  to: string
  vs_from?: string | null
  vs_to?: string | null
  find: Find
  limit: number
  sort: 'time_desc' | 'time_asc' | 'amount_desc' | 'amount_asc'
}

/** Analisis yang bisa diminta atau dipilih. Periodenya selalu pasti. */
export type Ask = {
  kind: 'category' | 'expensive' | 'why' | 'often' | 'save' | 'enough' | 'weekend' | 'forecast' | 'small' | 'nospend' | 'tips'
  category?: string
  sub?: string
  text?: string
  from: string
  to: string
  currency?: CurrencyCode
}
/** key diisi bila keadaannya berubah dan pantas ditawarkan lagi, misalnya budget yang baru saja lewat. */
export type Option = { label: string; ask: Ask; key?: string }

type BudgetScope = { category: string; sub?: string | null; month: string; currency?: CurrencyCode | null }

/** Hasil pemahaman pesan. Belum ada yang dijalankan pada tahap ini. */
export type Action =
  | ({ do: 'record'; amount: number } & Omit<Fields, 'amount'> & { known?: Classification })
  | ({ do: 'amend'; n: number } & Fields)
  | { do: 'drop'; n: number }
  | { do: 'edit'; find: Find; set: Fields }
  | { do: 'delete'; find: Find }
  | ({ do: 'budget_set'; amount: number | null; mode: 'set' | 'add' | 'subtract'; repeat: boolean | null } & BudgetScope)
  | ({ do: 'budget_delete' } & BudgetScope)
  | ({ do: 'budget_view' } & BudgetScope)
  /** Minta pertimbangan. Tidak pernah mencatat apa pun. amount null = "hari ini boleh jajan berapa". */
  | { do: 'advise'; amount: number | null; item?: string; category?: string; sub?: string; currency?: CurrencyCode; month: string }
  | { do: 'currency'; currency: CurrencyCode }
  | { do: 'bill_set'; name: string; amount?: number; day?: number; category?: string; sub?: string; currency?: CurrencyCode }
  | { do: 'bill_delete'; name: string }
  | { do: 'bill_paid'; name: string; date?: string }
  | { do: 'bill_view' }
  | { do: 'notify'; what: NotifyKind; on: boolean }
  | { do: 'report'; query: ReportQuery }
  | { do: 'insight' }
  /** "Kopi kayak biasa": harganya dicari dari catatan, lalu menjadi record biasa. */
  | { do: 'usual'; text: string; payment?: string; date?: string }
  | ({ do: 'analyze' } & Ask)
  /** Tanpa amount berarti yang diketahui baru gaji kotornya, atau belum ada angkanya. */
  | { do: 'income'; name?: string; amount?: number; gross?: number; deductions?: Deduction[]; currency?: CurrencyCode; date?: string; slip?: boolean }
  | { do: 'income_edit'; last?: boolean; month?: string; name?: string; set: IncomeSet }
  | { do: 'income_delete'; month?: string; name?: string }
  /** Kosong berarti minta ditanya dulu potongannya. */
  | { do: 'income_cut'; deductions: Deduction[]; id?: string }
  | { do: 'income_view'; month: string }
  | { do: 'payday' }
  | { do: 'unsupported'; what: 'refund' | 'payday' | 'returned' | 'cash' | 'saving' | 'others' | 'reminder' | 'recurring' | 'export' | 'other' }
  | { do: 'ask'; question: string }
  | { do: 'chat'; kind: 'greeting' | 'thanks' | 'other' }

export type NotifyKind = 'weekly' | 'daily' | 'budget' | 'all'

export type Ref = { id: string; name: string }

export type Row = {
  id: string
  label: string
  amount: number
  currency: CurrencyCode
  date: string
  payment: string | null
  category: string | null
  merchant: string | null
  item: string | null
}

/** Perubahan yang sudah pasti dan menunggu persetujuan. Inilah yang ditampilkan dan yang disimpan. */
export type PlanItem = { key: string } & (
  | {
    kind: 'record'
    logId: string
    index: number
    raw: string
    amount: number
    currency: CurrencyCode
    item: string | null
    merchant: string | null
    payment: string | null
    date: string
    category: Ref | null
    sub: Ref | null
    source: Classification['source']
    confidence: number | null
    provider: string | null
    model: string | null
    /** Diketik langsung: tersimpan begitu kategorinya jelas, tanpa menunggu persetujuan. */
    direct?: boolean
  }
  | {
    kind: 'income'
    logId: string
    index: number
    name: string
    amount: number
    currency: CurrencyCode
    date: string
    gross: number | null
    deductions: Deduction[]
    /** Dibaca dari foto slip. */
    slip?: boolean
    /** Bulan itu sudah ada yang sama persis. */
    twin?: boolean
    direct?: boolean
  }
  | { kind: 'income_edit'; row: Income; set: IncomeSet; direct?: boolean }
  | { kind: 'income_delete'; row: Income }
  | { kind: 'edit'; rows: Row[]; set: Omit<Fields, 'category' | 'sub'> & { category?: Ref; sub?: Ref | null } }
  | { kind: 'delete'; rows: Row[] }
  | {
    kind: 'budget_set'
    category: Ref | null
    sub: Ref | null
    start: string
    currency: CurrencyCode
    before: number | null
    amount: number
    repeat: boolean | null
  }
  | { kind: 'budget_delete'; budgets: Array<{ id: string; label: string; amount: number; currency: CurrencyCode }>; start: string }
  | { kind: 'currency'; currency: CurrencyCode }
  | {
    kind: 'bill_set'
    name: string
    amount: number
    currency: CurrencyCode
    day: number
    category: Ref | null
    sub: Ref | null
    before: { amount: number; currency: CurrencyCode; day: number } | null
  }
  | { kind: 'bill_delete'; id: string; name: string; amount: number; currency: CurrencyCode }
  | { kind: 'notify'; what: NotifyKind; on: boolean }
)

export type PlanState = {
  rev?: string
  plan?: { at: number; items: PlanItem[] }
  /** Beberapa transaksi cocok; menunggu pengguna memilih. */
  select?: { at: number; rows: Row[]; set: Extract<PlanItem, { kind: 'edit' }>['set'] | null }
  /** Transaksi yang dipilih dari halaman Analitik. */
  target?: { at: number; row: Row }
  report?: { at: number; query: ReportQuery }
  /** Pembelian yang baru ditanyakan, siap dicatat bila jadi dibeli. */
  offer?: { at: number; items: Array<Extract<PlanItem, { kind: 'record' }>> }
  /** Transaksi dari penyimpanan terakhir, untuk "undo" dan "yang tadi". */
  batch?: string[]
  /** Pendapatan dari penyimpanan yang sama. */
  incomes?: Income[]
  /** Yang sedang ditanyakan tentang gaji: jumlah bersihnya, atau potongannya. */
  salary?: { at: number; need: 'net' | 'cut'; id?: string; name: string; currency: CurrencyCode; date?: string; gross?: number }
  batchAt?: number
  /** Hal terakhir yang terjadi adalah penyimpanan itu, jadi "undo" pasti maksudnya. */
  undo?: boolean
  /** Pilihan analisis yang ditawarkan balasan terakhir; "1" berarti yang pertama. */
  next?: { at: number; options: Option[] }
  /** Analisis yang baru dibuka atau ditawarkan, terbaru di depan, supaya saran bergilir. */
  seen?: { at: number; keys: string[] }
  /** Pengguna meminta saran tidak ditampilkan. */
  quiet?: boolean
}

export type QuickReply = { label: string; value: string; tone?: 'default' | 'primary' | 'danger' }
export type Reply = { reply: string; quickReplies: QuickReply[] }
