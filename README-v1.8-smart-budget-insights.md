# v1.8 — Stability + Smart Budget + Insights

Gabungan tahap yang aman untuk dilakukan sekaligus setelah v1.7:

1. **Smart Budget lewat Chat** — buat/update, cek sisa/status, dan hapus dengan konfirmasi.
2. **On-demand Smart Insights** — MTD vs periode tanggal setara bulan lalu, kategori/merchant/hari terbesar, plus warning budget >=80%.
3. **Budget page chat-first** — form CRUD manual dihilangkan; halaman hanya untuk membaca progress dan membuka Chat.
4. **Chat prefill** — CTA dari halaman Budget dapat membuka Chat dengan contoh perintah sudah terisi.
5. **QA pack** — checklist end-to-end dan SQL audit read-only.

## File backend baru

- `supabase/functions/_shared/budgets.ts`
- `supabase/functions/_shared/insights.ts`
- `supabase/functions/_shared/commands.ts`

## File dashboard berubah

- `dashboard/components/chat-client.tsx`
- `dashboard/components/budgets-client.tsx`
- `dashboard/app/dashboard/budgets/page.tsx`
- `dashboard/app/globals.css`

## Tidak ada migration wajib

v1.8 memakai tabel `budgets`, `transactions`, `categories`, dan `conversation_state` yang sudah ada.
`sql/14_qa_audit.sql` bersifat read-only untuk pemeriksaan.

## Deploy

```powershell
cd "C:\Users\junia\Documents\wa-expense"

npx.cmd supabase functions deploy whatsapp-webhook --project-ref whxklxktdfpwmhqygyfs --no-verify-jwt
npx.cmd supabase functions deploy web-chat --project-ref whxklxktdfpwmhqygyfs
```

Dashboard lokal:

```powershell
cd "C:\Users\junia\Documents\wa-expense\dashboard"
Remove-Item -Recurse -Force .next -ErrorAction SilentlyContinue
npm.cmd run dev
```

## Test cepat

```text
buat budget makan 1jt bulan ini
sisa budget makan
insight bulan ini
hapus budget makan bulan ini
KONFIRMASI HAPUS BUDGET
```

## Catatan proactive alerts

v1.8 membuat insight **on-demand**. Push alert otomatis seperti “budget sudah 80%” belum dijadwalkan karena itu lebih tepat dipasang setelah deployment publik, saat scheduler/cron dan kanal notifikasi sudah final.
