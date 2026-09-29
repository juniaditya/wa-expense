-- ============================================================
-- 15_notifications.sql
-- Notification preferences + idempotent delivery log.
-- Safe to run more than once.
-- ============================================================

begin;

create table if not exists public.notification_preferences (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  enabled boolean not null default true,
  budget_alerts boolean not null default true,
  daily_summary boolean not null default false,
  daily_summary_hour smallint not null default 20
    check (daily_summary_hour between 0 and 23),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.notification_delivery_log (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  event_type text not null,
  event_key text not null,
  channel text not null default 'whatsapp'
    check (channel in ('whatsapp')),
  status text not null default 'processing'
    check (status in ('processing','sent','failed')),
  payload jsonb not null default '{}'::jsonb,
  error_text text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (account_id, event_key)
);

create index if not exists notification_delivery_log_account_created_idx
  on public.notification_delivery_log(account_id, created_at desc);

create index if not exists notification_delivery_log_status_idx
  on public.notification_delivery_log(status, created_at desc);

-- Seed sensible defaults for existing accounts.
insert into public.notification_preferences (account_id)
select id from public.accounts
on conflict (account_id) do nothing;

alter table public.notification_preferences enable row level security;
alter table public.notification_delivery_log enable row level security;

-- Preferences: users can read/create/update only their own row.
drop policy if exists "Users read own notification preferences" on public.notification_preferences;
create policy "Users read own notification preferences"
on public.notification_preferences
for select
to authenticated
using (
  exists (
    select 1 from public.accounts a
    where a.id = notification_preferences.account_id
      and a.auth_user_id = (select auth.uid())
  )
);

drop policy if exists "Users insert own notification preferences" on public.notification_preferences;
create policy "Users insert own notification preferences"
on public.notification_preferences
for insert
to authenticated
with check (
  exists (
    select 1 from public.accounts a
    where a.id = notification_preferences.account_id
      and a.auth_user_id = (select auth.uid())
  )
);

drop policy if exists "Users update own notification preferences" on public.notification_preferences;
create policy "Users update own notification preferences"
on public.notification_preferences
for update
to authenticated
using (
  exists (
    select 1 from public.accounts a
    where a.id = notification_preferences.account_id
      and a.auth_user_id = (select auth.uid())
  )
)
with check (
  exists (
    select 1 from public.accounts a
    where a.id = notification_preferences.account_id
      and a.auth_user_id = (select auth.uid())
  )
);

-- Delivery history is read-only to the browser; Edge Functions write via secret key.
drop policy if exists "Users read own notification deliveries" on public.notification_delivery_log;
create policy "Users read own notification deliveries"
on public.notification_delivery_log
for select
to authenticated
using (
  exists (
    select 1 from public.accounts a
    where a.id = notification_delivery_log.account_id
      and a.auth_user_id = (select auth.uid())
  )
);

grant select, insert, update on public.notification_preferences to authenticated;
grant select on public.notification_delivery_log to authenticated;
revoke insert, update, delete on public.notification_delivery_log from authenticated, anon;

commit;

-- Verification
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('notification_preferences','notification_delivery_log')
order by tablename, policyname;
