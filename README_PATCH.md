# WA Expense Hardening Patch v1.1

Patch ini hanya mengganti 3 file agar tidak menimpa perubahan date.ts/reports.ts yang sudah kamu lakukan.

Perbaikan:
1. `salah 25k` sekarang mengedit transaksi terakhir/context, bukan mencari transaksi lama yang nominalnya sudah 25k.
2. Keyword tetap menang untuk kategori, tetapi merchant tetap disimpan. Contoh `susu indomaret 25k` -> item `Susu`, merchant `Indomaret`, kategori `Makanan & Minuman > Grocery`.
3. Pesan berbentuk markdown table/log/code dump tidak lagi diproses sebagai transaksi.

## Cara pakai
Copy isi folder `supabase/functions/_shared/` ke folder project yang sama dan replace tiga file:
- corrections.ts
- classifier.ts
- processor.ts

Lalu deploy:

```powershell
npx.cmd supabase functions deploy whatsapp-webhook --project-ref whxklxktdfpwmhqygyfs --no-verify-jwt
```

## Retest
- `bakso 30k cash` -> `salah 25k` -> harus menjadi 25000.
- `susu indomaret 25k qris` -> merchant harus `Indomaret`, item harus `Susu`, kategori tetap Grocery.
- Paste tabel markdown panjang -> bot harus menolak dan tidak membuat transaction.
