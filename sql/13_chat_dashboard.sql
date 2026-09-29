-- 13_chat_dashboard.sql
-- Chat-first dashboard support: private media bucket + message history RLS.
-- Safe to run more than once.

begin;

-- Private bucket for receipt photos and voice notes.
insert into storage.buckets (id, name, public)
values ('chat-media', 'chat-media', false)
on conflict (id) do update set public = false;

-- Ensure message_logs can represent both Fonnte and web chat when an older
-- provider CHECK constraint only allowed 'fonnte'.
do $$
declare
  r record;
begin
  for r in
    select conname, pg_get_constraintdef(oid) as definition
    from pg_constraint
    where conrelid = 'public.message_logs'::regclass
      and contype = 'c'
  loop
    if r.definition ilike '%provider%'
       and r.definition ilike '%fonnte%'
       and r.definition not ilike '%web%'
    then
      execute format('alter table public.message_logs drop constraint %I', r.conname);
    end if;
  end loop;
end $$;

-- Add a narrow provider constraint only when no provider-related CHECK remains.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.message_logs'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%provider%'
  ) then
    alter table public.message_logs
      add constraint message_logs_provider_check
      check (provider in ('fonnte', 'web'));
  end if;
end $$;

-- Authenticated users may read only conversation rows belonging to their account.
alter table public.message_logs enable row level security;

drop policy if exists "Users read own message logs" on public.message_logs;
create policy "Users read own message logs"
on public.message_logs
for select
to authenticated
using (
  exists (
    select 1
    from public.accounts a
    where a.id = message_logs.account_id
      and a.auth_user_id = (select auth.uid())
  )
);

grant select on public.message_logs to authenticated;

-- Storage policies: each user owns the top-level folder named with auth.uid().
drop policy if exists "Users upload own chat media" on storage.objects;
create policy "Users upload own chat media"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'chat-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Users read own chat media" on storage.objects;
create policy "Users read own chat media"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'chat-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Users delete own chat media" on storage.objects;
create policy "Users delete own chat media"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'chat-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

commit;
