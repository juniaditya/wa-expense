-- ============================================================
-- 12_dashboard_support.sql
-- Jalankan setelah SQL 01-11.
-- ============================================================

-- Frontend boleh mengubah hanya profil non-otorisasi.
-- auth_user_id dan status tetap tidak bisa diubah oleh browser.
revoke update on public.accounts from authenticated;
grant update (username, timezone) on public.accounts to authenticated;

-- UPDATE membutuhkan SELECT policy juga; SELECT sudah dibuat di 06_rls.sql.
drop policy if exists "Users update own account profile"
on public.accounts;

create policy "Users update own account profile"
on public.accounts
for update
to authenticated
using (
  auth_user_id = (select auth.uid())
)
with check (
  auth_user_id = (select auth.uid())
);

-- Index untuk lookup dashboard/auth linkage.
create index if not exists accounts_auth_user_active_idx
on public.accounts(auth_user_id)
where auth_user_id is not null;

-- Pastikan verification sessions cepat untuk lookup token setup.
create index if not exists verification_sessions_password_setup_idx
on public.verification_sessions(token_hash, expires_at)
where purpose = 'password_setup'
  and used_at is null;

-- Verification
select
  tablename,
  policyname,
  cmd
from pg_policies
where schemaname = 'public'
  and tablename = 'accounts'
order by policyname;
