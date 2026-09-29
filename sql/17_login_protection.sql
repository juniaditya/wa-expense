-- ============================================================
-- 17_login_protection.sql
-- Server-side login brute-force protection support.
-- Safe to run more than once.
-- ============================================================

begin;

create table if not exists public.login_rate_limit_events (
  id bigint generated always as identity primary key,
  ip_hash text not null check (length(ip_hash) = 64),
  phone_hash text not null check (length(phone_hash) = 64),
  created_at timestamptz not null default now()
);

create index if not exists login_rate_limit_events_combo_created_idx
  on public.login_rate_limit_events(ip_hash, phone_hash, created_at desc);

create index if not exists login_rate_limit_events_ip_created_idx
  on public.login_rate_limit_events(ip_hash, created_at desc);

-- The browser must never be able to inspect or mutate login security telemetry.
alter table public.login_rate_limit_events enable row level security;

revoke all on public.login_rate_limit_events from anon, authenticated;
revoke all on sequence public.login_rate_limit_events_id_seq from anon, authenticated;

-- Secret/service-role backend access remains available for /api/login.
grant all on public.login_rate_limit_events to service_role;
grant usage, select on sequence public.login_rate_limit_events_id_seq to service_role;

commit;

-- Keep only a short security history. Re-running cron.schedule with the same
-- name replaces the existing job, so this block is idempotent.
create extension if not exists pg_cron;

select cron.schedule(
  'wa-expense-login-attempt-cleanup',
  '25 3 * * *',
  $$
    delete from public.login_rate_limit_events
    where created_at < now() - interval '7 days';
  $$
);

-- Verification: RLS should be on, browser roles should have no table access.
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  has_table_privilege('anon', 'public.login_rate_limit_events', 'SELECT') as anon_select,
  has_table_privilege('authenticated', 'public.login_rate_limit_events', 'SELECT') as authenticated_select,
  has_table_privilege('authenticated', 'public.login_rate_limit_events', 'INSERT') as authenticated_insert
from pg_class c
where c.oid = 'public.login_rate_limit_events'::regclass;

select jobid, jobname, schedule, active
from cron.job
where jobname = 'wa-expense-login-attempt-cleanup';
