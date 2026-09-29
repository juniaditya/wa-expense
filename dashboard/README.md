# Dashboard setup

## 1. Environment

Copy `.env.example` menjadi `.env.local`.

Ambil nilai dari Supabase Dashboard → Connect / Settings → API Keys:

```text
NEXT_PUBLIC_SUPABASE_URL=https://PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_SECRET_KEY=sb_secret_...
LOGIN_RATE_LIMIT_SECRET=<random 64-character hex secret>
```

`SUPABASE_SECRET_KEY` wajib server-only. Jangan pernah ubah menjadi `NEXT_PUBLIC_SUPABASE_SECRET_KEY`.

## 2. Install

PowerShell:

```powershell
npm.cmd install
npm.cmd run typecheck
npm.cmd run dev
```

Buka `http://localhost:3000`.

## 3. Deploy Vercel

Import repository/folder ini ke Vercel dan set Root Directory ke `dashboard` bila dashboard berada di monorepo.

Tambahkan 4 environment variables yang sama di Vercel. `LOGIN_RATE_LIMIT_SECRET` harus tetap server-only.

Sesudah mendapat URL deployment final, set Edge Function Secret:

```text
DASHBOARD_URL=https://nama-project.vercel.app
```

Deploy ulang `whatsapp-webhook` setelah patch v1.2 dipasang. Perubahan value secret sendiri tidak membutuhkan redeploy, tetapi patch source membutuhkan deploy.

## 4. Aktivasi user

Dari WhatsApp account yang sudah terdaftar:

```text
DASHBOARD
```

Buka link yang diberikan bot, buat password, lalu dashboard akan login otomatis.

Login berikutnya memakai nomor WhatsApp utama + password.

## 5. Current pages

- `/dashboard` — summary, daily trend, category split, recent transactions.
- `/dashboard/transactions` — filter, create, edit, soft-delete.
- `/dashboard/budgets` — budget bulanan per currency/kategori.
- `/dashboard/analytics` — monthly/merchant/payment analytics.
- `/dashboard/settings` — username, timezone, password, phones, active currency.
