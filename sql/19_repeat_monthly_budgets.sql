-- ============================================================
-- 19_repeat_monthly_budgets.sql
-- Budget yang diulang tiap bulan. Aman dijalankan lebih dari sekali.
--
-- Penanda repeat_monthly hanya hidup di budget terbaru. Saat bulan berganti,
-- budget disalin ke bulan baru dan penandanya ikut pindah, sehingga budget
-- yang dihapus pengguna tidak dibuat ulang.
-- ============================================================

begin;

alter table public.budgets
  add column if not exists repeat_monthly boolean not null default false;

-- Sama dengan view sebelumnya, ditambah kolom repeat_monthly di akhir.
create or replace view public.v_budget_progress with (security_invoker = true) as
select
  b.id as budget_id,
  b.account_id,
  b.currency_code,
  b.category_id,
  cat.name as category_name,
  b.subcategory_id,
  sub.name as subcategory_name,
  b.period_start,
  b.period_end,
  b.amount as budget_amount,
  coalesce(sum(t.amount), 0::numeric)::bigint as spent_amount,
  (b.amount::numeric - coalesce(sum(t.amount), 0::numeric))::bigint as remaining_amount,
  case
    when b.amount <= 0 then 0::numeric
    else round(coalesce(sum(t.amount), 0::numeric) / b.amount::numeric * 100::numeric, 2)
  end as percentage_used,
  b.repeat_monthly
from public.budgets b
left join public.categories cat on cat.id = b.category_id
left join public.categories sub on sub.id = b.subcategory_id
left join public.transactions t
  on t.account_id = b.account_id
  and t.currency_code = b.currency_code
  and t.deleted_at is null
  and t.occurred_on between b.period_start and b.period_end
  and (b.category_id is null or t.category_id = b.category_id)
  and (b.subcategory_id is null or t.subcategory_id = b.subcategory_id)
where b.is_active = true
group by b.id, cat.name, sub.name;

create or replace function public.repeat_monthly_budgets(p_now timestamptz default now())
returns integer
language plpgsql
set search_path = ''
as $$
declare
  created integer;
begin
  with due as (
    select b.*, m.start
    from public.budgets b
    join public.accounts a on a.id = b.account_id and a.status = 'active'
    cross join lateral (
      select date_trunc('month', p_now at time zone a.timezone)::date as start
    ) m
    where b.repeat_monthly and b.is_active and b.period_type = 'monthly' and b.period_start < m.start
  ),
  latest as (
    select distinct on (account_id, currency_code, category_id, subcategory_id) *
    from due
    order by account_id, currency_code, category_id, subcategory_id, period_start desc
  ),
  moved as (
    update public.budgets b set repeat_monthly = false from due where b.id = due.id
  ),
  copied as (
    insert into public.budgets (
      account_id, currency_code, category_id, subcategory_id, period_type,
      period_start, period_end, amount, alert_threshold_percent, repeat_monthly
    )
    select
      l.account_id, l.currency_code, l.category_id, l.subcategory_id, 'monthly',
      l.start, (l.start + interval '1 month' - interval '1 day')::date,
      l.amount, l.alert_threshold_percent, true
    from latest l
    where not exists (
      select 1 from public.budgets x
      where x.account_id = l.account_id
        and x.currency_code = l.currency_code
        and x.category_id is not distinct from l.category_id
        and x.subcategory_id is not distinct from l.subcategory_id
        and x.period_type = 'monthly'
        and x.period_start = l.start
    )
    returning 1
  )
  select count(*) into created from copied;
  return created;
end;
$$;

revoke all on function public.repeat_monthly_budgets(timestamptz) from public, anon, authenticated;

commit;

-- Tiap jam, supaya pergantian bulan mengikuti zona waktu tiap akun.
-- Nama yang sama menimpa jadwal lama, jadi blok ini idempotent.
select cron.schedule(
  'wa-expense-repeat-budgets',
  '1 * * * *',
  $$select public.repeat_monthly_budgets()$$
);
