import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { fakeDb } from './fake-db.ts'

const env: Record<string, string> = {}
;(globalThis as any).Deno = { env: { get: (k: string) => env[k] } }
mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-25T05:00:00Z') })
const { respond } = await import('./assistant.ts')
const { formatAccountCreated, formatUnregistered } = await import('./response-formatters.ts')

const account = { account: { id: 'a', timezone: 'Asia/Jakarta', auth_user_id: null }, phone: { id: 'p' }, activeCurrency: 'IDR' } as any
let db: ReturnType<typeof fakeDb>
let log = 0
const say = async (message: string, web = false) => (await respond(db.client, { account, message, messageLogId: `log${++log}`, web })).reply

beforeEach(() => {
  env.DASHBOARD_URL = 'https://contoh.test/'
  db = fakeDb({
    categories: [{ id: '1', parent_id: null, name: 'Makanan & Minuman', account_id: null, slug: 'm', is_active: true }] as any,
    keyword_rules: ['kopi', 'teh'].map((term) => ({ term, category_id: '1', subcategory_id: null, match_type: 'contains', is_active: true, account_id: null, priority: 1, confidence: 1 })),
    merchant_rules: [], transactions: [], budgets: [], recurring_bills: [],
  })
})

test('sapaan dan akun siap menjelaskan MENU dan memuat link panduan', () => {
  assert.match(formatUnregistered(), /DAFTAR namamu[^]*https:\/\/contoh\.test\/panduan[^]*TAUTKAN/)
  assert.match(formatAccountCreated('Rina'), /Akun siap, Rina![^]*kopi 18k[^]*Ketik \*MENU\* untuk melihat semua pilihannya[^]*https:\/\/contoh\.test\/panduan[^]*DASHBOARD/)
  env.DASHBOARD_URL = ''
  for (const text of [formatUnregistered(), formatAccountCreated('Rina')]) assert.doesNotMatch(text, /undefined|📖|panduan/)
})

test('MENU dan PANDUAN memuat link', async () => {
  assert.match(await say('menu'), /Yang bisa saya bantu[^]*contoh\.test\/panduan/)
  assert.match(await say('Panduan'), /contoh\.test\/panduan[^]*MENU/)
})

test('ajakan lanjutan hanya setelah catatan pertama', async () => {
  assert.doesNotMatch(await say('kopi 18k, teh 5k'), /Catatan pertamamu/)
  assert.match(await say('ya'), /Tersimpan[^]*Catatan pertamamu tersimpan[^]*DASHBOARD[^]*MENU/)
  await say('teh 5k')
  assert.doesNotMatch(await say('ya'), /Catatan pertamamu/)
})

test('menghapus lalu mencatat lagi bukan catatan pertama', async () => {
  await say('kopi 18k', true)
  assert.doesNotMatch(await say('ya', true), /DASHBOARD/)
  await say('undo'); assert.doesNotMatch(await say('ya'), /Catatan pertamamu/)
  await say('kopi 18k')
  assert.doesNotMatch(await say('ya'), /Catatan pertamamu/)
})

test('nomor baru: menyapa, nama terpakai, lalu akun jadi', async () => {
  Object.assign(env, { FONNTE_TOKEN: 'x', FONNTE_WEBHOOK_SECRET: 'x', SUPABASE_URL: 'http://x', SUPABASE_SERVICE_ROLE_KEY: 'x' })
  const sent: string[] = []
  mock.method(globalThis, 'fetch', async (_url: string, init: any) => {
    sent.push(init.body instanceof FormData || init.body instanceof URLSearchParams ? String(init.body.get('message')) : String(init.body))
    return new Response(JSON.stringify({ status: true, id: ['1'] }))
  })
  mock.method(console, 'error', () => {})
  const { processInboundMessage } = await import('./processor.ts')
  Object.assign(db.tables, { accounts: [], account_phones: [], message_logs: [] })
  const from = db.client.from.bind(db.client)
  let taken = false
  ;(db.client as any).from = (table: string) => {
    if (table === 'accounts' && taken) {
      const fail = { select: () => ({ single: async () => ({ data: null, error: { code: '23505' } }) }) }
      return { insert: () => fail } as any
    }
    return from(table)
  }
  const chat = async (message: string) => {
    const messageLogId = `in${++log}`
    db.tables.message_logs.push({ id: messageLogId, status: 'received' })
    await processInboundMessage(db.client as any, { messageLogId, payload: {} as any, phoneE164: '+628', message })
    return [sent.at(-1), db.tables.message_logs.find((row) => row.id === messageLogId)!.status]
  }
  for (const text of ['halo', 'daftar', 'DAFTAR R']) assert.match(String((await chat(text))[0]), /Halo! Saya bantu catat/)
  taken = true
  const [reply, status] = await chat('DAFTAR Rina')
  assert.match(String(reply), /Nama Rina sudah dipakai[^]*DAFTAR Rina2/)
  assert.equal(status, 'processed')
  taken = false
  assert.match(String((await chat('DAFTAR Rina2'))[0]), /Akun siap, Rina2![^]*MENU[^]*panduan/)
  assert.equal(db.tables.accounts.length, 1)
})
