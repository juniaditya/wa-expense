-- ============================================================
-- 21_app_notifications.sql
-- Notifikasi aplikasi: perangkat yang terdaftar dan pilihan per jenis.
-- Aman dijalankan lebih dari sekali. Tidak mengubah pilihan WhatsApp yang sudah ada.
-- ============================================================

begin;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  -- Satu perangkat hanya milik akun yang terakhir masuk di sana.
  endpoint text not null unique check (char_length(endpoint) <= 2000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  tested_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_account_idx on public.push_subscriptions(account_id);

-- Alamat perangkat bersifat rahasia. Hanya Edge Function yang boleh membaca dan menulisnya.
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;

alter table public.notification_preferences
  add column if not exists bill_alerts boolean not null default true,
  add column if not exists push_enabled boolean not null default true,
  add column if not exists push_reminder boolean not null default true,
  add column if not exists push_budget boolean not null default true,
  add column if not exists push_bills boolean not null default true,
  add column if not exists push_insights boolean not null default true,
  add column if not exists push_weekly boolean not null default true,
  add column if not exists push_daily boolean not null default false,
  add column if not exists push_amounts boolean not null default false,
  add column if not exists reminder_hour smallint not null default 20 check (reminder_hour between 8 and 20);

alter table public.notification_delivery_log drop constraint if exists notification_delivery_log_channel_check;
alter table public.notification_delivery_log
  add constraint notification_delivery_log_channel_check check (channel in ('whatsapp', 'app'));

commit;
