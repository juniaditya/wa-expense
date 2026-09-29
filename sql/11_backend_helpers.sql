-- ============================================================
-- 11_backend_helpers.sql
-- Run after 01-10 database scripts.
-- ============================================================

-- ------------------------------------------------------------
-- Atomic currency switching.
-- Avoids racing against the one_active_currency_per_account
-- unique partial index.
-- ------------------------------------------------------------
create or replace function public.set_active_currency(
  p_account_id uuid,
  p_currency_code text
)
returns void
language plpgsql
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.currencies c
    where c.code = upper(p_currency_code)
      and c.is_active = true
  ) then
    raise exception 'Currency % tidak tersedia.', p_currency_code;
  end if;

  update public.account_currencies
  set is_active = false
  where account_id = p_account_id
    and is_active = true;

  insert into public.account_currencies (
    account_id,
    currency_code,
    is_active
  )
  values (
    p_account_id,
    upper(p_currency_code),
    true
  )
  on conflict (account_id, currency_code)
  do update set is_active = true;
end;
$$;

revoke execute on function public.set_active_currency(uuid, text) from public, anon;
grant execute on function public.set_active_currency(uuid, text) to authenticated, service_role;


-- ------------------------------------------------------------
-- Durable message processing / retry lookup.
-- ------------------------------------------------------------
create index if not exists message_logs_status_created_idx
on public.message_logs(status, created_at)
where direction = 'inbound';


-- ------------------------------------------------------------
-- Idempotency inside a single inbound WhatsApp message.
-- One WhatsApp message may create multiple transactions, hence
-- the item index rather than making source_message_log_id unique.
-- ------------------------------------------------------------
alter table public.transactions
add column if not exists source_item_index integer;

create unique index if not exists transactions_source_message_item_unique
on public.transactions(source_message_log_id, source_item_index);


-- ------------------------------------------------------------
-- Useful lookup for latest transaction corrections.
-- ------------------------------------------------------------
create index if not exists transactions_account_created_active_idx
on public.transactions(account_id, created_at desc)
where deleted_at is null;


-- ------------------------------------------------------------
-- Verification session cleanup lookup.
-- ------------------------------------------------------------
create index if not exists verification_sessions_active_idx
on public.verification_sessions(expires_at)
where used_at is null;


-- Verification
select routine_name
from information_schema.routines
where routine_schema = 'public'
  and routine_name = 'set_active_currency';
