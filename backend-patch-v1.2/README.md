# Backend patch v1.2

Patch ini **diterapkan setelah v1.1**. Jangan replace `classifier.ts` atau `corrections.ts` dari v1.1.

File yang diganti:

- `hash.ts`
- `config.ts`
- `account.ts`
- `commands.ts`
- `processor.ts`

Tambahkan Edge Function Secret:

```text
DASHBOARD_URL=https://domain-dashboard-kamu.vercel.app
```

Untuk local/LAN test, value boleh sementara berupa URL yang bisa dibuka dari perangkat yang menerima WhatsApp, misalnya `http://192.168.1.10:3000`.

Deploy:

```powershell
npx.cmd supabase functions deploy whatsapp-webhook --project-ref whxklxktdfpwmhqygyfs --no-verify-jwt
```

Test dari WhatsApp:

```text
DASHBOARD
```
