# QA v1.9.3 — Login Protection

## Expected configuration

- `LOGIN_RATE_LIMIT_SECRET` exists locally and in Vercel Production.
- SQL `17_login_protection.sql` has been applied.
- `/api/health` remains public.
- `/api/login` remains public but is protected by server-side rate limiting.

## Functional test

1. Correct phone + correct password → HTTP 200 and dashboard session is created.
2. Wrong password → HTTP 401 with `Nomor atau password tidak benar.`
3. Unknown but syntactically valid phone → same HTTP 401 message.
4. After 5 failed attempts for the same IP + phone within 15 minutes, the next attempt → HTTP 429.
5. HTTP 429 contains `Retry-After: 900`.
6. Correct login before reaching the threshold clears failures for that IP + phone pair.
7. Failures across many phone numbers are also capped per IP at 25 failures / 15 minutes.

## Privacy/security test

Run:

```sql
select count(*) from public.login_rate_limit_events;
```

Rows should contain only hashes and timestamps. No phone numbers, IP addresses, or passwords are stored.

Authenticated browser access should be denied by RLS + revoked privileges.

## Cleanup job

```sql
select jobid, jobname, schedule, active
from cron.job
where jobname = 'wa-expense-login-attempt-cleanup';
```

Expected schedule: `25 3 * * *`, active = true.
