-- ============================================================
-- 16_schedule_alerts_template.sql
-- JANGAN jalankan sebelum mengganti __ALERT_CRON_SECRET__.
-- Jalankan sekali setelah scheduled-alerts sudah dideploy.
-- ============================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Project URL bukan secret, tetapi disimpan di Vault agar job mudah dipindahkan.
select vault.create_secret(
  'https://whxklxktdfpwmhqygyfs.supabase.co',
  'wa_expense_project_url',
  'WA Expense Supabase project URL'
);

-- HARUS sama persis dengan Edge Function secret ALERT_CRON_SECRET.
select vault.create_secret(
  '__ALERT_CRON_SECRET__',
  'wa_expense_alert_cron_secret',
  'Secret used by Supabase Cron to invoke scheduled-alerts'
);

-- Menjalankan alert checker setiap jam pada menit ke-5.
-- Function sendiri memakai timezone masing-masing account untuk daily summary.
select cron.schedule(
  'wa-expense-alerts-hourly',
  '5 * * * *',
  $$
  select net.http_post(
    url := (
      select decrypted_secret
      from vault.decrypted_secrets
      where name = 'wa_expense_project_url'
      limit 1
    ) || '/functions/v1/scheduled-alerts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'wa_expense_alert_cron_secret'
        limit 1
      )
    ),
    body := jsonb_build_object('source','supabase-cron','invoked_at',now()),
    timeout_milliseconds := 15000
  ) as request_id;
  $$
);

-- Verification
select jobid, jobname, schedule, active
from cron.job
where jobname = 'wa-expense-alerts-hourly';
