# Expense Chat — iOS Analytics v1.6

Patch UI/UX untuk dashboard v1.5.

## Perubahan utama

- Mobile navigation tidak lagi berupa topnav horizontal yang overflow.
- Mobile memakai fixed app bar + floating bottom navigation 4 tab.
- Desktop sidebar tetap sticky dan sekarang menunjukkan active state.
- Analytics diubah ke modular, iOS-inspired fintech layout.
- Hero total pengeluaran + compare period + rata-rata + jumlah transaksi.
- Trend chart berada di container besar tersendiri.
- 4 quick insight widgets: hari terboros, kategori terbesar, top merchant, payment utama.
- Category + merchant menjadi modular containers.
- Calendar menampilkan tanggal, nominal ringkas, dan jumlah transaksi pada setiap hari.
- Hari ini diberi indicator; hari terboros diberi peak marker; tanggal terpilih tetap jelas.
- Daily history menjadi container besar dengan sub-container per hari, bukan card per transaksi.
- Detail transaksi tetap lewat drawer/bottom sheet dan koreksi tetap diarahkan ke Chat.
- Mobile content menyisakan safe space agar tidak tertutup floating bottom nav.

## File yang diganti

Copy isi folder `dashboard/` ke project dashboard lokal lalu Replace:

- `components/sidebar.tsx`
- `components/analytics-client.tsx`
- `app/dashboard/analytics/page.tsx`
- `app/globals.css`

## Tidak perlu

- Tidak ada SQL baru.
- Tidak perlu deploy ulang Edge Function.
- Tidak perlu mengubah Supabase Auth/Storage.

## Setelah copy

Di PowerShell:

```powershell
cd "C:\Users\junia\Documents\wa-expense\dashboard"
Remove-Item -Recurse -Force .next -ErrorAction SilentlyContinue
npm.cmd run dev
```

Buka:

```text
http://localhost:3000/dashboard/analytics
```

## Checklist mobile

Uji minimal pada lebar 390px dan 320px:

- Tidak ada horizontal scrollbar.
- App bar selalu terlihat di atas.
- Bottom nav tidak menutup histori/chat composer.
- 7 kolom calendar tetap muat.
- Nominal calendar terbaca (`250rb`, `1,2jt`, dst.).
- Tap calendar -> history tanggal itu.
- Tap transaksi -> bottom sheet detail.
