-- ============================================================
-- 20_recurring_bills.sql
-- Tagihan rutin bulanan dan rekap mingguan. Aman dijalankan lebih dari sekali.
-- Tidak mengubah transaksi, budget, atau pengaturan yang sudah ada.
-- ============================================================

begin;

create table if not exists public.recurring_bills (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  -- Nama yang sudah dinormalkan, supaya "Kos" dan "kos" tidak menjadi dua tagihan.
  name_key text not null,
  amount bigint not null check (amount > 0),
  currency_code text not null references public.currencies(code),
  category_id uuid references public.categories(id) on delete set null,
  subcategory_id uuid references public.categories(id) on delete set null,
  -- 29–31 berarti hari terakhir pada bulan yang lebih pendek.
  due_day smallint not null check (due_day between 1 and 31),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, name_key)
);

alter table public.recurring_bills enable row level security;

drop policy if exists "Users read own recurring bills" on public.recurring_bills;
create policy "Users read own recurring bills"
on public.recurring_bills
for select
to authenticated
using (
  exists (
    select 1 from public.accounts a
    where a.id = recurring_bills.account_id
      and a.auth_user_id = (select auth.uid())
  )
);

-- Penulisan hanya lewat Edge Function, setelah dikonfirmasi di chat.
revoke all on public.recurring_bills from anon, authenticated;
grant select on public.recurring_bills to authenticated;
grant select, insert, update, delete on public.recurring_bills to service_role;

alter table public.notification_preferences
  add column if not exists weekly_summary boolean not null default false;

commit;
