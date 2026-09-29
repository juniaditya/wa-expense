import { createAdminClient } from '../_shared/supabase.ts'
import { NOTIFY } from '../_shared/notification-config.ts'

type CurrencyCode = 'IDR' | 'JPY'

type AccountRow = {
  id: string
  username: string
  timezone: string
  status: string
}

type PreferenceRow = {
  enabled: boolean
  budget_alerts: boolean
  daily_summary: boolean
  daily_summary_hour: number
}

type BudgetRow = {
  id: string
  currency_code: CurrencyCode
  category_id: string | null
  subcategory_id: string | null
  period_start: string
  period_end: string
  amount: number
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

function readableError(error: unknown) {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object') {
    const value = error as Record<string, unknown>
    return [value.message, value.details, value.hint, value.code]
      .filter(Boolean)
      .map(String)
      .join(' | ')
  }
  return String(error)
}

function formatMoney(amount: number, currency: CurrencyCode) {
  const n = Math.round(Number(amount) || 0).toLocaleString('id-ID')
  return currency === 'JPY' ? `¥${n}` : `Rp${n}`
}

function localParts(timeZone: string) {
  const now = new Date()
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)?.value || ''
  return {
    ymd: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour') || 0),
  }
}

async function sendWhatsApp(target: string, message: string) {
  const token = NOTIFY.fonnteToken()
  if (!token) throw new Error('FONNTE_TOKEN belum diatur.')

  const form = new FormData()
  form.set('target', target)
  form.set('message', message)
  form.set('countryCode', '0')

  const response = await fetch(NOTIFY.fonnteSendUrl(), {
    method: 'POST',
    headers: { Authorization: token },
    body: form,
  })

  const raw = await response.text()
  let payload: any = null
  try { payload = raw ? JSON.parse(raw) : null } catch { payload = { raw } }

  if (!response.ok || payload?.status === false) {
    throw new Error(`Fonnte gagal: ${payload?.reason || payload?.detail || raw || response.status}`)
  }
  return payload
}

async function claimDelivery(
  supabase: ReturnType<typeof createAdminClient>,
  accountId: string,
  eventType: string,
  eventKey: string,
  payload: Record<string, unknown>,
) {
  const { data, error } = await supabase
    .from('notification_delivery_log')
    .insert({
      account_id: accountId,
      event_type: eventType,
      event_key: eventKey,
      channel: 'whatsapp',
      status: 'processing',
      payload,
    })
    .select('id')
    .single()

  if (error) {
    if (error.code === '23505') return null
    throw error
  }
  return String(data.id)
}

async function markDelivery(
  supabase: ReturnType<typeof createAdminClient>,
  id: string,
  status: 'sent' | 'failed',
  errorText?: string,
) {
  const { error } = await supabase
    .from('notification_delivery_log')
    .update({
      status,
      sent_at: status === 'sent' ? new Date().toISOString() : null,
      error_text: errorText || null,
    })
    .eq('id', id)
  if (error) throw error
}

async function primaryPhone(
  supabase: ReturnType<typeof createAdminClient>,
  accountId: string,
) {
  const { data, error } = await supabase
    .from('account_phones')
    .select('phone_e164')
    .eq('account_id', accountId)
    .eq('is_primary', true)
    .eq('is_verified', true)
    .maybeSingle()
  if (error) throw error
  return data?.phone_e164 ? String(data.phone_e164) : ''
}

async function preferences(
  supabase: ReturnType<typeof createAdminClient>,
  accountId: string,
): Promise<PreferenceRow> {
  const { data, error } = await supabase
    .from('notification_preferences')
    .select('enabled,budget_alerts,daily_summary,daily_summary_hour')
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) throw error
  return {
    enabled: data?.enabled ?? true,
    budget_alerts: data?.budget_alerts ?? true,
    daily_summary: data?.daily_summary ?? false,
    daily_summary_hour: Number(data?.daily_summary_hour ?? 20),
  }
}

async function categoryMap(supabase: ReturnType<typeof createAdminClient>) {
  const { data, error } = await supabase.from('categories').select('id,name')
  if (error) throw error
  return new Map((data || []).map((row: any) => [String(row.id), String(row.name)]))
}

async function sendDailySummary(
  supabase: ReturnType<typeof createAdminClient>,
  account: AccountRow,
  phone: string,
  localDate: string,
) {
  const { data, error } = await supabase
    .from('transactions')
    .select('currency_code,amount')
    .eq('account_id', account.id)
    .eq('occurred_on', localDate)
    .is('deleted_at', null)
  if (error) throw error
  if (!data?.length) return false

  const totals = new Map<CurrencyCode, { amount: number; count: number }>()
  for (const row of data as any[]) {
    const currency = String(row.currency_code || 'IDR') as CurrencyCode
    const prev = totals.get(currency) || { amount: 0, count: 0 }
    prev.amount += Number(row.amount || 0)
    prev.count += 1
    totals.set(currency, prev)
  }

  const eventKey = `daily-summary:${localDate}`
  const deliveryId = await claimDelivery(supabase, account.id, 'daily_summary', eventKey, {
    local_date: localDate,
    totals: Object.fromEntries(totals),
  })
  if (!deliveryId) return false

  const lines = [...totals.entries()].map(([currency, v]) =>
    `• ${currency}: ${formatMoney(v.amount, currency)} · ${v.count} transaksi`
  )
  const message = `📊 *Ringkasan hari ini*\n\n${lines.join('\n')}`

  try {
    await sendWhatsApp(phone, message)
    await markDelivery(supabase, deliveryId, 'sent')
    return true
  } catch (error) {
    await markDelivery(supabase, deliveryId, 'failed', readableError(error))
    throw error
  }
}

async function sendBudgetAlerts(
  supabase: ReturnType<typeof createAdminClient>,
  account: AccountRow,
  phone: string,
  localDate: string,
  categories: Map<string, string>,
) {
  const { data, error } = await supabase
    .from('budgets')
    .select('id,currency_code,category_id,subcategory_id,period_start,period_end,amount')
    .eq('account_id', account.id)
    .eq('period_type', 'monthly')
    .lte('period_start', localDate)
    .gte('period_end', localDate)
  if (error) throw error

  let sent = 0
  for (const budget of (data || []) as BudgetRow[]) {
    let query = supabase
      .from('transactions')
      .select('amount')
      .eq('account_id', account.id)
      .eq('currency_code', budget.currency_code)
      .is('deleted_at', null)
      .gte('occurred_on', budget.period_start)
      .lte('occurred_on', budget.period_end)

    if (budget.subcategory_id) query = query.eq('subcategory_id', budget.subcategory_id)
    else if (budget.category_id) query = query.eq('category_id', budget.category_id)

    const { data: tx, error: txError } = await query
    if (txError) throw txError

    const spent = (tx || []).reduce((sum: number, row: any) => sum + Number(row.amount || 0), 0)
    const limit = Number(budget.amount || 0)
    if (limit <= 0) continue
    const pct = (spent / limit) * 100
    const threshold = pct >= 100 ? 100 : pct >= 80 ? 80 : 0
    if (!threshold) continue

    const scope = budget.subcategory_id
      ? categories.get(budget.subcategory_id) || 'Subkategori'
      : budget.category_id
        ? categories.get(budget.category_id) || 'Kategori'
        : 'Semua pengeluaran'

    const eventKey = `budget:${budget.id}:threshold:${threshold}`
    const deliveryId = await claimDelivery(supabase, account.id, 'budget_threshold', eventKey, {
      budget_id: budget.id,
      threshold,
      percent: pct,
      spent,
      limit,
    })
    if (!deliveryId) continue

    const remaining = limit - spent
    const headline = threshold === 100 ? '🚨 *Budget terlewati*' : '⚠️ *Budget sudah 80%*'
    const remainder = remaining >= 0
      ? `Sisa ${formatMoney(remaining, budget.currency_code)}`
      : `Melebihi ${formatMoney(Math.abs(remaining), budget.currency_code)}`
    const message = `${headline}\n\n*${scope}*\n${formatMoney(spent, budget.currency_code)} / ${formatMoney(limit, budget.currency_code)} · ${Math.round(pct)}%\n${remainder}`

    try {
      await sendWhatsApp(phone, message)
      await markDelivery(supabase, deliveryId, 'sent')
      sent += 1
    } catch (error) {
      await markDelivery(supabase, deliveryId, 'failed', readableError(error))
    }
  }
  return sent
}

Deno.serve(async (req) => {
  const started = Date.now()
  const requestId = crypto.randomUUID()

  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const expected = NOTIFY.cronSecret()
  const received = req.headers.get('x-cron-secret') || ''
  if (!expected || received !== expected) return json({ error: 'Unauthorized' }, 401)

  const supabase = createAdminClient()
  let accountsChecked = 0
  let dailySent = 0
  let budgetSent = 0
  const errors: Array<{ accountId: string; error: string }> = []

  try {
    const [accountResult, categories] = await Promise.all([
      supabase.from('accounts').select('id,username,timezone,status').eq('status', 'active'),
      categoryMap(supabase),
    ])
    if (accountResult.error) throw accountResult.error

    for (const account of (accountResult.data || []) as AccountRow[]) {
      accountsChecked += 1
      try {
        const pref = await preferences(supabase, account.id)
        if (!pref.enabled) continue
        const phone = await primaryPhone(supabase, account.id)
        if (!phone) continue

        const local = localParts(account.timezone || 'Asia/Jakarta')
        if (pref.daily_summary && local.hour === pref.daily_summary_hour) {
          if (await sendDailySummary(supabase, account, phone, local.ymd)) dailySent += 1
        }
        if (pref.budget_alerts) {
          budgetSent += await sendBudgetAlerts(supabase, account, phone, local.ymd, categories)
        }
      } catch (error) {
        errors.push({ accountId: account.id, error: readableError(error) })
      }
    }

    console.log(JSON.stringify({
      level: 'info', message: 'scheduled-alerts completed', requestId,
      accountsChecked, dailySent, budgetSent, errors: errors.length,
      durationMs: Date.now() - started,
    }))

    return json({ ok: true, accountsChecked, dailySent, budgetSent, errors })
  } catch (error) {
    console.error(JSON.stringify({
      level: 'error', message: 'scheduled-alerts failed', requestId,
      error: readableError(error), durationMs: Date.now() - started,
    }))
    return json({ error: readableError(error) }, 500)
  }
})
