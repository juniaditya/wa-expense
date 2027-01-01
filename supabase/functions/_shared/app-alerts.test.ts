import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { fakeDb } from './fake-db.ts'

const env: Record<string, string> = {}
;(globalThis as any).Deno = { env: { get: (name: string) => env[name] } }
mock.timers.enable({ apis: ['Date'] })
const { runAlerts } = await import('./alerts.ts')
const { openNotification, respond } = await import('./assistant.ts')
const { isPushEndpoint, readSubscription, saveDevice } = await import('./devices.ts')

const categories = [
  ['1', null, 'Makanan & Minuman', 'food_drink'], ['2', null, 'Tempat Tinggal & Rumah', 'housing'], ['3', null, 'Transportasi', 'transport'],
].map(([id, parent_id, name, slug]) => ({ id, parent_id, name, account_id: null, slug, is_active: true }))
const account = { account: { id: 'a', timezone: 'Asia/Jakarta', auth_user_id: 'u' }, phone: { id: 'p' }, activeCurrency: 'IDR' } as any
let db: ReturnType<typeof fakeDb>
let wa: string[] = []
let app: any[] = []
let answer: () => Promise<'sent' | 'gone'>
let n = 0

const spend = (date: string, amount: number, name: string, category_id = '1') => db.tables.transactions.push({
  id: `t${++n}`, account_id: 'a', amount, currency_code: 'IDR', merchant: null, item_description: name, payment_method: null, category_id, subcategory_id: null, occurred_on: date, created_at: `${date}T01:00:00Z`, deleted_at: null,
})
const bill = (name: string, due_day: number) => db.tables.recurring_bills.push({ id: `r${++n}`, account_id: 'a', name, name_key: name.toLowerCase(), amount: 1500000, currency_code: 'IDR', category_id: '2', subcategory_id: null, due_day, created_at: '2026-10-01T00:00:00Z' })
const budget = (amount: number, category_id: string | null = null) => db.tables.budgets.push({ id: `b${++n}`, account_id: 'a', currency_code: 'IDR', category_id, subcategory_id: null, period_type: 'monthly', period_start: '2026-12-01', period_end: '2026-12-31', amount })
const prefs = (value: object) => Object.assign(db.tables.notification_preferences[0], value)
/** Waktu Jakarta. */
const tick = async (local: string) => {
  mock.timers.setTime(Date.parse(`${local}:05:00+07:00`))
  const [w, a] = [wa.length, app.length]
  const result = await runAlerts(db.client, async (_, message) => { wa.push(message) }, async (_, message) => { const ok = await answer(); if (ok === 'sent') app.push(message); return ok })
  return { ...result, wa: wa.slice(w), app: app.slice(a) }
}
const day = async (date: string) => { const out: any[] = []; for (let h = 0; h < 24; h++) for (const m of (await tick(`${date}T${String(h).padStart(2, '0')}`)).app) out.push([h, m.title]); return out }
const tap = (url: string) => openNotification(db.client, { account, message: 'x', messageLogId: 'm', web: true }, url.split('buka=')[1])

beforeEach(() => {
  wa = []; app = []; answer = async () => 'sent'
  db = fakeDb({
    categories: categories as any, keyword_rules: [], merchant_rules: [], transactions: [], budgets: [], recurring_bills: [], notification_delivery_log: [], conversation_state: [],
    accounts: [{ id: 'a', username: 'x', timezone: 'Asia/Jakarta', status: 'active', auth_user_id: 'u' }],
    account_phones: [{ id: 'p', account_id: 'a', phone_e164: '+620', is_primary: true, is_verified: true }], account_currencies: [{ account_id: 'a', currency_code: 'IDR', is_active: true }],
    notification_preferences: [{ account_id: 'a', enabled: true, budget_alerts: true, daily_summary: false, daily_summary_hour: 20, weekly_summary: false }],
    push_subscriptions: [{ id: 'd1', account_id: 'a', endpoint: 'https://fcm.googleapis.com/fcm/send/1', p256dh: 'k', auth: 'k', updated_at: '1' }],
  })
})

test('pengingat: pukul 20 dan hanya kalau hari itu kosong', async () => {
  assert.deepEqual(await day('2026-12-24'), [[20, '✍️ Hari ini belum ada catatan']])
  assert.equal(app[0].url, '/dashboard/chat')
  spend('2026-12-25', 5000, 'Kopi')
  assert.deepEqual(await day('2026-12-25'), [])
  prefs({ reminder_hour: 18 })
  assert.deepEqual(await day('2026-12-29'), [[18, '✍️ Hari ini belum ada catatan']])
  prefs({ push_reminder: false })
  assert.deepEqual(await day('2026-12-31'), [])
  assert.equal(wa.length, 0)
})

test('pengingat diabaikan lima hari menjadi seminggu sekali, dan kembali setelah mencatat', async () => {
  const sent: number[] = []
  for (let d = 1; d <= 20; d++) if ((await day(`2026-12-${String(d).padStart(2, '0')}`)).length) sent.push(d)
  assert.deepEqual(sent, [1, 2, 3, 4, 5, 12, 19])
  spend('2026-12-21', 5000, 'Kopi')
  await day('2026-12-21')
  assert.equal((await day('2026-12-22')).length, 1)
  assert.equal((await day('2026-12-23')).length, 1)
})

test('dua per hari, yang bersamaan digabung, dan tidak ada yang malam', async () => {
  bill('Kos', 25); bill('Wifi', 25); budget(100000, '1'); budget(1000000, '3')
  spend('2026-12-24', 85000, 'Makan')
  assert.equal((await tick('2026-12-24T08')).app.length, 0)
  const at9 = await tick('2026-12-24T09')
  assert.deepEqual(at9.app.map((m) => [m.title, m.body]), [['🔔 2 tagihan jatuh tempo besok', 'Kos, Wifi\nJuga: 🎯 Budget makanan hampir habis']])
  budget(20000, '2'); spend('2026-12-24', 19000, 'Galon', '2')
  assert.deepEqual((await tick('2026-12-24T13')).app.map((m) => [m.title, m.body]), [['🎯 Budget tempat tinggal hampir habis', 'Sudah 95%, masih 7 hari lagi.']])
  spend('2026-12-24', 20000, 'Makan')
  for (let h = 14; h < 24; h++) assert.equal((await tick(`2026-12-24T${h}`)).app.length, 0, `${h}`)
  for (const h of ['00', '07', '08']) assert.deepEqual((await tick(`2026-12-25T${h}`)).app, [])
  assert.equal((await tick('2026-12-25T09')).app[0].title, '🚨 Budget makanan lewat') // ditunda, bukan hilang
  assert.ok(wa.length >= 3) // WhatsApp tetap seperti biasa

  spend('2026-12-26', 950000, 'Servis', '3'); bill('Listrik', 27)
  const both = (await tick('2026-12-26T09')).app
  assert.deepEqual(both.map((m) => [m.title, m.body]), [['🔔 Listrik jatuh tempo besok', 'Ketuk kalau sudah dibayar.\nJuga: 🎯 Budget transportasi hampir habis']])
  const { reply, quickReplies } = await tap(both[0].url)
  assert.match(reply, /Listrik\* · \*Rp1\.500\.000\*\nJatuh tempo 27 Des 2026[^]*———[^]*🎯 \*Budget Transportasi/)
  assert.deepEqual(quickReplies.map((b) => b.value), ['sudah listrik'])
})

test('ringkasan harian tidak kalah oleh budget dan tagihan', async () => {
  prefs({ push_daily: true }); bill('Kos', 27); budget(100000, '1'); spend('2026-12-26', 90000, 'Makan')
  for (let h = 0; h < 12; h++) await tick(`2026-12-26T${String(h).padStart(2, '0')}`)
  spend('2026-12-26', 15000, 'Kopi')
  const out: any[] = []
  for (let h = 12; h < 24; h++) for (const m of (await tick(`2026-12-26T${h}`)).app) out.push([h, m.title, m.body])
  assert.equal(app.length, 2)
  assert.deepEqual(out, [[20, '🌙 Ringkasan hari ini', '2 catatan. Ketuk untuk lihat totalnya.\nJuga: 🚨 Budget makanan lewat']])
})

test('nominal hanya tampil kalau dinyalakan', async () => {
  const money = /Rp|\.\d{3}/
  const run = async () => { db.tables.notification_delivery_log = []; app = []; for (const d of ['2026-12-26', '2026-12-27']) await day(d); return app }
  prefs({ push_daily: true }); bill('Kos', 27); budget(100000, '1')
  spend('2026-12-26', 90000, 'Makan'); spend('2026-12-27', 15000, 'Kopi')
  const hidden = await run()
  assert.ok(hidden.length >= 3)
  for (const m of hidden) assert.doesNotMatch(`${m.title} ${m.body}`, money)
  prefs({ push_amounts: true })
  assert.match((await run()).map((m) => m.body).join('\n'), /Rp1\.500\.000\. Ketuk[^]*· 2 catatan, paling sering[^]*Rp15\.000 · 1 catatan/)
})

test('ringkasan harian dan rekap bisa sendiri di aplikasi tanpa WhatsApp', async () => {
  prefs({ push_daily: true, daily_summary_hour: 22 })
  spend('2026-12-27', 50000, 'Makan'); spend('2026-12-27', 20000, 'Bensin', '3'); spend('2026-12-27', 15000, 'Kopi')
  assert.deepEqual(await day('2026-12-27'), [[19, '📊 Rekap minggu ini'], [22, '🌙 Ringkasan hari ini']])
  assert.equal(app[0].body, '3 catatan, paling sering makanan.')
  assert.equal(wa.length, 0)
  const { reply } = await tap(app[0].url)
  assert.match(reply, /Rekap minggu ini[^]*Rp85\.000/)
  assert.doesNotMatch(reply, /Berhenti/)
})

test('temuan: Rabu dan Sabtu saja, bergantian, dan mengalah kalau ada yang lebih penting', async () => {
  for (let d = 1; d <= 30; d++) for (const [month, ride] of [['11', 10000], ['12', 30000]] as const) {
    spend(`2026-${month}-${String(d).padStart(2, '0')}`, 15000, 'Kopi'); if (d % 3 === 0) spend(`2026-${month}-${String(d).padStart(2, '0')}`, ride, 'Ojek', '3')
  }
  db.tables.transactions.forEach((row: any) => { if (row.occurred_on < '2026-11-02') row.occurred_on = '2026-11-01' })
  const titles: string[] = []
  for (let d = 15; d <= 27; d++) for (const [h, title] of await day(`2026-12-${d}`)) if (h === 12) titles.push(`${d} ${title}`)
  assert.deepEqual(titles.map((t) => t.slice(0, 2)), ['16', '19', '23', '26'])
  assert.equal(new Set(titles.map((t) => t.slice(3))).size, 4, titles.join())
  assert.match(titles[0], /🔍 Transportasi naik bulan ini/)
  const before = db.tables.transactions.length
  const { reply, quickReplies } = await tap(app[0].url)
  assert.match(reply, /Transportasi naik Rp/)
  assert.ok(quickReplies.length >= 1)
  assert.equal(db.tables.transactions.length, before)
  assert.match((await respond(db.client, { account, message: quickReplies[0].value, messageLogId: 'm2', web: true })).reply, /Rp/)
  bill('Kos', 31)
  assert.deepEqual(await day('2026-12-30'), [[9, '🔔 Kos jatuh tempo besok']])
})

test('notifikasi akun lain tidak bisa dibuka', async () => {
  spend('2026-12-24', 90000, 'Makan'); budget(100000, '1')
  const url = (await tick('2026-12-24T09')).app[0].url
  const other = { ...account, account: { ...account.account, id: 'lain' } }
  assert.match((await openNotification(db.client, { account: other, message: 'x', messageLogId: 'm', web: true }, url.split('buka=')[1])).reply, /sudah tidak ada/)
})

test('gagal kirim dicoba lagi; perangkat yang hilang dihapus; WhatsApp tidak terganggu', async () => {
  spend('2026-12-24', 90000, 'Makan'); budget(100000, '1')
  answer = async () => { throw new Error('mati') }
  const first = await tick('2026-12-24T09')
  assert.deepEqual([first.wa.length, first.app.length, first.errors.length], [1, 0, 1])
  answer = async () => 'sent'
  assert.equal((await tick('2026-12-24T10')).app.length, 1)
  assert.equal((await tick('2026-12-24T11')).app.length, 0)
  answer = async () => 'gone'
  await tick('2026-12-25T20')
  assert.equal(db.tables.push_subscriptions.length, 0)
  assert.equal((await tick('2026-12-26T20')).errors.length, 0)
})

test('tiap tombol hanya mematikan salurannya sendiri', async () => {
  spend('2026-12-24', 90000, 'Makan'); budget(100000, '1'); bill('Kos', 25)
  prefs({ push_budget: false, bill_alerts: false })
  const r = await tick('2026-12-24T09')
  assert.match(r.wa.join(), /Budget/); assert.doesNotMatch(r.wa.join(), /Kos/)
  assert.deepEqual(r.app.map((m) => m.title), ['🔔 Kos jatuh tempo besok'])
  db.tables.notification_delivery_log = []
  prefs({ enabled: false, push_enabled: false })
  const off = await tick('2026-12-24T10')
  assert.deepEqual([off.wa, off.app], [[], []])
  prefs({ push_enabled: true })
  assert.equal((await tick('2026-12-24T11')).app.length, 1)
})

test('tanpa nomor WhatsApp pun aplikasi tetap menerima', async () => {
  db.tables.account_phones = []
  assert.equal((await day('2026-12-24')).length, 1)
})

test('"matikan semua notifikasi" di chat juga berlaku di aplikasi', async () => {
  mock.timers.setTime(Date.parse('2026-12-24T05:00:00Z'))
  const say = (message: string) => respond(db.client, { account, message, messageLogId: `s${++n}`, web: true })
  await say('matikan semua notifikasi'); await say('ya')
  assert.deepEqual([db.tables.notification_preferences[0].enabled, db.tables.notification_preferences[0].push_enabled], [false, false])
})

test('hanya alamat layanan browser resmi yang diterima', () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-sg2p.notify.windows.com/w/?token=x']) assert.equal(isPushEndpoint(ok), true, ok)
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/x', 'https://evilfcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x', 'https://169.254.169.254/', 'x', null]) assert.equal(isPushEndpoint(bad), false, String(bad))
  const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }
  assert.ok(readSubscription({ endpoint: 'https://fcm.googleapis.com/x', keys }))
  assert.equal(readSubscription({ endpoint: 'https://fcm.googleapis.com/x', keys: { ...keys, auth: 'pendek' } }), null)
  assert.equal(readSubscription(null), null)
})

test('satu perangkat hanya milik akun yang terakhir masuk', async () => {
  await saveDevice(db.client, 'lain', { endpoint: 'https://fcm.googleapis.com/fcm/send/1', p256dh: 'k', auth: 'k' })
  assert.deepEqual(db.tables.push_subscriptions.map((d: any) => d.account_id), ['lain'])
})
