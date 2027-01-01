export const NOTIFICATION_COLUMNS = 'enabled,budget_alerts,bill_alerts,daily_summary,daily_summary_hour,weekly_summary,push_enabled,push_reminder,push_budget,push_bills,push_insights,push_weekly,push_daily,push_amounts,reminder_hour'

const DEFAULTS = {
  enabled: true, budget_alerts: true, bill_alerts: true, daily_summary: false, daily_summary_hour: 20, weekly_summary: false,
  push_enabled: true, push_reminder: true, push_budget: true, push_bills: true, push_insights: true, push_weekly: true, push_daily: false, push_amounts: false, reminder_hour: 20,
}
export type NotificationPrefs = typeof DEFAULTS
type Flag = { [K in keyof NotificationPrefs]: NotificationPrefs[K] extends boolean ? K : never }[keyof NotificationPrefs]

export const KINDS: Array<{ icon: string; name: string; text: string; app: Flag; whatsapp?: Flag }> = [
  { icon: '✍️', name: 'Pengingat mencatat', text: 'Hanya kalau hari itu masih kosong', app: 'push_reminder' },
  { icon: '🎯', name: 'Budget', text: 'Saat 80% dan saat lewat', app: 'push_budget', whatsapp: 'budget_alerts' },
  { icon: '🔔', name: 'Tagihan', text: 'Sehari sebelum jatuh tempo', app: 'push_bills', whatsapp: 'bill_alerts' },
  { icon: '🔍', name: 'Temuan menarik', text: 'Termahal, kategori naik, dan lainnya', app: 'push_insights' },
  { icon: '📊', name: 'Rekap mingguan', text: 'Tiap Minggu malam', app: 'push_weekly', whatsapp: 'weekly_summary' },
  { icon: '🌙', name: 'Ringkasan harian', text: 'Total hari itu', app: 'push_daily', whatsapp: 'daily_summary' },
]

export function readNotificationPrefs(row: Partial<Record<keyof NotificationPrefs, unknown>> | null): NotificationPrefs {
  return Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => {
    const own = row?.[key as keyof NotificationPrefs]
    return [key, own === null || own === undefined ? value : typeof value === 'number' ? Number(own) : Boolean(own)]
  })) as NotificationPrefs
}

/** Menyala hanya kalau salurannya juga menyala. */
export const isOn = (prefs: NotificationPrefs, flag: Flag, channel: 'app' | 'whatsapp') => prefs[channel === 'app' ? 'push_enabled' : 'enabled'] && prefs[flag]

/** Menyalakan satu jenis saat salurannya mati: yang lain tetap mati, seperti yang terlihat di layar. */
export function toggle(prefs: NotificationPrefs, flag: Flag, channel: 'app' | 'whatsapp'): Partial<NotificationPrefs> {
  const master = channel === 'app' ? 'push_enabled' : 'enabled'
  if (prefs[master]) return { [flag]: !prefs[flag] }
  const flags = KINDS.flatMap((kind) => channel === 'app' ? [kind.app] : kind.whatsapp ? [kind.whatsapp] : [])
  return { ...Object.fromEntries(flags.map((item) => [item, item === flag])), [master]: true }
}
