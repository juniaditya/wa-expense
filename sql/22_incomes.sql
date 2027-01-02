-- ============================================================
-- 22_incomes.sql
-- Pendapatan dan gaji tetap. Aman dijalankan lebih dari sekali.
-- Disimpan terpisah dari transaksi, supaya total pengeluaran dan budget tidak pernah ikut berubah.
-- ============================================================

begin;

create table if not exists public.incomes (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  name text not null default 'Gaji' check (char_length(name) between 1 and 80),
  -- Yang benar-benar masuk rekening. Hanya angka ini yang dihitung.
  amount bigint not null check (amount > 0),
  currency_code text not null references public.currencies(code),
  received_on date not null,
  -- Rincian dari slip, boleh kosong: [{"name":"Pensiun","amount":24000}]. Bukan pengeluaran.
  gross bigint,
  deductions jsonb not null default '[]'::jsonb check (jsonb_typeof(deductions) = 'array'),
  source_message_log_id uuid references public.message_logs(id) on delete set null,
  source_item_index integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint incomes_gross_check check (gross is null or gross >= amount),
  -- Pesan yang diproses dua kali tetap menjadi satu catatan.
  unique (source_message_log_id, source_item_index)
);

create index if not exists incomes_account_received_idx
  on public.incomes(account_id, received_on desc) where deleted_at is null;

alter table public.incomes enable row level security;

drop policy if exists "Users read own incomes" on public.incomes;
create policy "Users read own incomes"
on public.incomes
for select
to authenticated
using (
  exists (
    select 1 from public.accounts a
    where a.id = incomes.account_id
      and a.auth_user_id = (select auth.uid())
  )
);

-- Penulisan hanya lewat chat.
revoke all on public.incomes from anon, authenticated;
grant select on public.incomes to authenticated;
grant select, insert, update, delete on public.incomes to service_role;

create table if not exists public.salary_settings (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  enabled boolean not null default false,
  amount bigint not null check (amount > 0 and amount <= 1000000000000),
  currency_code text not null references public.currencies(code),
  -- 29–31 berarti hari terakhir pada bulan yang lebih pendek.
  pay_day smallint not null check (pay_day between 1 and 31),
  updated_at timestamptz not null default now()
);

alter table public.salary_settings enable row level security;

drop policy if exists "Users manage own salary setting" on public.salary_settings;
create policy "Users manage own salary setting"
on public.salary_settings
for all
to authenticated
using (
  exists (
    select 1 from public.accounts a
    where a.id = salary_settings.account_id
      and a.auth_user_id = (select auth.uid())
  )
)
with check (
  exists (
    select 1 from public.accounts a
    where a.id = salary_settings.account_id
      and a.auth_user_id = (select auth.uid())
  )
);

revoke all on public.salary_settings from anon, authenticated;
grant select, insert, update on public.salary_settings to authenticated;
grant select, insert, update, delete on public.salary_settings to service_role;

commit;
