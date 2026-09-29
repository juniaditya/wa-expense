# WA Expense Dashboard v1.5 — Visual Analytics

## Fokus revisi
Analytics diubah dari tabel menjadi visual-first analytics dengan drill-down ke histori harian.

### Fitur
- filter bulan dan mata uang
- ringkasan total, rata-rata per hari, jumlah transaksi, perbandingan periode, hari tertinggi
- area chart pengeluaran harian; klik titik untuk fokus histori tanggal tersebut
- horizontal ranked bars kategori; klik kategori untuk memfilter analytics
- top merchant
- calendar heatmap
- metode pembayaran
- histori transaksi per hari yang collapsible
- transaction detail drawer
- CTA "Koreksi lewat Chat" agar tetap konsisten dengan pola chat-first
- responsive desktop/mobile

## Instalasi patch
Copy/replace:
- `dashboard/app/dashboard/analytics/page.tsx`
- `dashboard/components/analytics-client.tsx`
- `dashboard/app/globals.css`

Tidak ada SQL baru dan tidak ada Edge Function baru.

Lalu restart Next.js:

```powershell
cd "C:\Users\junia\Documents\wa-expense\dashboard"
Remove-Item -Recurse -Force .next -ErrorAction SilentlyContinue
npm.cmd run dev
```

Buka:
`http://localhost:3000/dashboard/analytics`

## Catatan data
Analytics membaca `v_transactions_active` melalui Supabase SSR client sehingga RLS user yang sedang login tetap berlaku. Data IDR/JPY tidak pernah digabung; user memilih currency dari filter.

Untuk bulan berjalan, pembanding bulan lalu menggunakan jumlah hari yang sama (contoh 1–29 Sep dibanding 1–29 Agu) agar lebih adil.
