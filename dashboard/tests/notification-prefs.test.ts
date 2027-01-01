import assert from 'node:assert/strict'
import test from 'node:test'
import { isOn, readNotificationPrefs, toggle } from '../lib/notification-prefs.ts'

test('akun tanpa pengaturan memakai bawaan, dan pilihan lama dihormati', () => {
  const fresh = readNotificationPrefs(null)
  assert.deepEqual([fresh.push_reminder, fresh.push_daily, fresh.push_amounts, fresh.weekly_summary, fresh.reminder_hour], [true, false, false, false, 20])
  assert.equal(readNotificationPrefs({ budget_alerts: false, daily_summary_hour: 0 }).budget_alerts, false)
  assert.equal(readNotificationPrefs({ daily_summary_hour: 0 }).daily_summary_hour, 0)
})

test('menyalakan satu jenis saat WhatsApp mati tidak ikut menyalakan yang lain', () => {
  const off = { ...readNotificationPrefs(null), enabled: false }
  assert.equal(isOn(off, 'budget_alerts', 'whatsapp'), false)
  const next = { ...off, ...toggle(off, 'weekly_summary', 'whatsapp') }
  assert.deepEqual([isOn(next, 'weekly_summary', 'whatsapp'), isOn(next, 'budget_alerts', 'whatsapp'), isOn(next, 'bill_alerts', 'whatsapp')], [true, false, false])
  assert.equal(next.push_budget, true)
  assert.deepEqual(toggle(next, 'weekly_summary', 'whatsapp'), { weekly_summary: false })
})
