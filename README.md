# WA Expense Dashboard v1.10.3 TypeScript Hotfix

Fixes TS2719 in `app/dashboard/analytics/page.tsx`.

Cause:
- `components/analytics-client.tsx` requires `created_at`.
- The server page's local `Tx` type and Supabase select did not include `created_at`.

Changes:
1. Adds `created_at: string` to the page-level `Tx` type.
2. Adds `created_at` to the `v_transactions_active` select list.

Copy `dashboard/app/dashboard/analytics/page.tsx` over the same file in the project.

Then run:

```powershell
cd "C:\Users\junia\Documents\wa-expense\dashboard"
Remove-Item -Recurse -Force .next -ErrorAction SilentlyContinue
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
```

The multiple-lockfile/Turbopack-root message is a warning, not the TS2719 build failure.
