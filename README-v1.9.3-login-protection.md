# v1.9.3 — Login Protection

Adds persistent server-side brute-force protection to `/api/login`.

## Protection model

- 5 failed attempts per IP + phone pair in a rolling 15-minute window.
- 25 failed attempts per IP across phone numbers in the same window.
- Rate-limited requests return HTTP 429 with `Retry-After: 900`.
- Successful login clears failures for that IP + phone pair.
- Invalid credentials keep the same generic error response.
- Raw IP addresses, raw phone numbers, and passwords are never written to the rate-limit table.
- IP and phone identifiers are HMAC-SHA256 hashes using `LOGIN_RATE_LIMIT_SECRET`.
- Login failure events are deleted automatically after 7 days.

## Install

### 1. Database

Run `sql/17_login_protection.sql` in the Supabase SQL Editor.

### 2. Generate the HMAC secret

Windows PowerShell:

```powershell
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$rng.Dispose()
$loginRateLimitSecret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
$loginRateLimitSecret.Length
```

Expected length: `64`.

Do not send or commit this value.

### 3. Local environment

Add to `dashboard/.env.local`:

```text
LOGIN_RATE_LIMIT_SECRET=<64-character secret>
```

### 4. Vercel Production

From `dashboard`:

```powershell
npx.cmd vercel env add LOGIN_RATE_LIMIT_SECRET production
```

Paste the same 64-character secret when prompted.

### 5. Replace dashboard files

Apply the patch files, then run:

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
```

### 6. Deploy

```powershell
npx.cmd vercel --prod
```

## Notes

`/api/health` is explicitly kept public in the included proxy file; this preserves the production fix from v1.9.2.
