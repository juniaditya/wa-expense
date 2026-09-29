# Expense Chat v1.7 — Contextual Analytics Chat

Patch ini membuat pertanyaan laporan tidak lagi bergantung pada beberapa kalimat template saja. User dapat memakai bahasa natural dan follow-up pendek yang mewarisi konteks sebelumnya.

## Contoh

```text
User: pengeluaran hari ini apa saja?
Bot : daftar item + harga + kategori/metode + total

User: yang makanan saja
Bot : daftar yang sama, tetapi difilter kategori makanan dan tetap periode hari ini

User: yang QRIS saja
Bot : tetap memakai konteks sebelumnya + filter QRIS

User: yang paling mahal
Bot : transaksi terbesar dari konteks/filter terakhir

User: totalnya berapa
Bot : total dari konteks/filter terakhir

User: urutkan dari terbesar
Bot : daftar diurutkan dari nominal terbesar
```

## Cara pasang

Copy folder `supabase/functions/_shared/` dari patch ini ke:

```text
C:\Users\junia\Documents\wa-expense\supabase\functions\_shared\
```

Replace:
- `ai.ts`
- `reports.ts`
- `commands.ts`

Tidak ada SQL baru. Patch memakai tabel `conversation_state` yang sudah dipakai oleh sistem koreksi/transaksi sekarang (`pending_intent`, `pending_data`, `context_expires_at`).

Lalu deploy ulang webhook dan web-chat karena keduanya mengimpor shared engine yang sama:

```powershell
cd "C:\Users\junia\Documents\wa-expense"

npx.cmd supabase functions deploy whatsapp-webhook --project-ref whxklxktdfpwmhqygyfs --no-verify-jwt
npx.cmd supabase functions deploy web-chat --project-ref whxklxktdfpwmhqygyfs
```

## Test yang disarankan

```text
pengeluaran hari ini apa saja?
yang makanan saja
yang QRIS saja
yang paling mahal
totalnya berapa
```

Lalu mulai konteks baru:

```text
pengeluaran bulan ini apa saja?
urutkan dari terbesar
5 teratas
```

Konteks laporan berlaku mengikuti `CONTEXT_MINUTES` (default engine sebelumnya: 10 menit). Pencatatan transaksi baru akan mengganti/mereset konteks seperti sebelumnya.

## Keamanan/akurasi

AI hanya digunakan sebagai fallback untuk memahami intent bahasa natural. Angka, item, filter, total, ranking, dan daftar transaksi selalu berasal dari query Supabase; AI tidak menghitung nominal transaksi.
