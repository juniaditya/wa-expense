# WA Expense — Response Design System v1

Tujuan: membuat balasan bot terasa seperti aplikasi keuangan modern di WhatsApp: cepat dipindai, konsisten, tidak cerewet, dan tetap informatif.

## Prinsip

- Satu emoji utama di awal sebagai status/konteks.
- Gunakan bold WhatsApp (`*teks*`) untuk nominal, judul, dan total.
- Nominal harus menjadi elemen visual terkuat.
- Hindari label form seperti `Nominal:`, `Kategori:`, `Tanggal:` jika informasi sudah jelas dari susunan.
- Detail sekunder hanya ditampilkan bila ada.
- IDR dan JPY tidak pernah dijumlahkan menjadi satu total.
- Error teknis internal tidak pernah ditampilkan ke user.
- Pertanyaan lanjutan memakai konteks sebelumnya; jangan meminta user mengulang periode/kategori tanpa alasan.
- Gunakan istilah yang konsisten: `Tercatat`, `Diperbarui`, `Dibatalkan`, `Belum tersimpan`.
- Jangan menjelaskan apakah AI/rule/merchant history digunakan.

---

## 1. Satu transaksi berhasil

```text
✅ *Tercatat*

*Rp25.000* · Makan
Ayam geprek

QRIS · Hari ini, 18.42
```

Tanpa metode pembayaran:

```text
✅ *Tercatat*

*Rp25.000* · Makan
Ayam geprek

Hari ini, 18.42
```

Dengan merchant:

```text
✅ *Tercatat*

*Rp85.000* · Belanja
Indomaret · Susu & kebutuhan rumah

QRIS · Hari ini, 19.12
```

---

## 2. Beberapa transaksi

```text
✅ *3 transaksi tercatat*

1. *Rp25.000* · Makan
   Ayam geprek

2. *Rp12.000* · Transportasi
   Gojek

3. *Rp35.000* · Belanja
   Indomaret

────────
*Total Rp72.000*
```

Campuran IDR + JPY:

```text
✅ *3 transaksi tercatat*

🇮🇩 *IDR*
• Rp25.000 · Makan
• Rp12.000 · Transportasi
*Total Rp37.000*

🇯🇵 *JPY*
• ¥850 · Makan
*Total ¥850*
```

---

## 3. Duplicate/idempotent message

```text
✅ *Sudah tercatat sebelumnya*

*Rp25.000* · Makan
Ayam geprek

Tidak dibuat transaksi baru.
```

---

## 4. Edit transaksi

```text
✏️ *Diperbarui*

Sebelumnya
Rp25.000 · Makan

Sekarang
*Rp35.000* · Makan
Ayam geprek
```

---

## 5. Undo

```text
↩️ *Dibatalkan*

*Rp35.000* · Makan
Ayam geprek
```

---

## 6. Ambigu / perlu klarifikasi

```text
❓ *Perlu sedikit detail*

Saya menemukan *Rp50.000*, tapi belum yakin kategorinya.

Ini untuk apa?
```

Jika merchant terbaca:

```text
❓ *Perlu sedikit detail*

*Rp50.000* di Central

Ini Makan, Belanja, Transportasi, atau lainnya?
```

---

## 7. Nominal tidak terbaca

```text
⚠️ *Nominal belum terbaca*

Coba kirim seperti:
• makan ayam 25k
• grab 18rb qris
• kopi 450 yen
```

---

## 8. Input bukan transaksi

```text
💬 Saya belum membaca itu sebagai pengeluaran.

Contoh:
*makan siang 25k qris*

Ketik *MENU* untuk contoh lainnya.
```

---

## 9. Error proses

```text
⚠️ *Belum berhasil disimpan*

Pesanmu belum tersimpan.
Coba kirim ulang sebentar lagi.
```

Jangan tampilkan error Supabase/Fonnte/Groq.

---

## 10. Laporan hari ini

```text
📊 *Pengeluaran hari ini*

*Rp185.000*

Makan · Rp75.000
Belanja · Rp60.000
Transportasi · Rp50.000

5 transaksi
```

---

## 11. Laporan bulanan

```text
📊 *September 2026*

*Rp2.485.000* total pengeluaran

Terbesar
1. Makan · Rp850.000
2. Belanja · Rp620.000
3. Transportasi · Rp415.000

42 transaksi
```

---

## 12. Transaksi terbesar

```text
💸 *Terbesar bulan ini*

*Rp185.000* · Belanja
ACE Hardware

23 Sep · 14.32
```

---

## 13. Tidak ada data

```text
📊 *Belum ada pengeluaran*

Tidak ada transaksi untuk periode ini.
```

---

## 14. Budget normal

```text
💰 *Budget Makan*

*Rp800.000 / Rp1.000.000*
80% terpakai

Sisa *Rp200.000*
```

---

## 15. Alert budget 80%

```text
⚠️ *Budget Makan sudah 80%*

Rp800.000 dari Rp1.000.000
Sisa *Rp200.000*
```

---

## 16. Budget terlewati

```text
🚨 *Budget Makan terlewati*

Budget Rp1.000.000
Terpakai *Rp1.125.000*

Lebih *Rp125.000*
```

---

## 17. Receipt sukses

```text
🧾 *Struk terbaca*

*Rp87.500* · Belanja
Indomaret

3 item · QRIS
Sudah dicatat.
```

Jika perlu konfirmasi:

```text
🧾 *Saya membaca struk ini sebagai*

Indomaret
*Rp87.500*
3 item

Simpan transaksi ini?
```

---

## 18. Voice sukses

```text
🎙️ *Tercatat dari voice*

*Rp28.000* · Makan
Nasi goreng

QRIS · Hari ini, 12.18
```

Transkrip hanya ditampilkan jika confidence rendah atau user meminta.

---

## 19. Currency switch

```text
💱 *Mata uang aktif diubah*

Sekarang menggunakan *JPY (¥)*.
```

---

## 20. Dashboard link

```text
📊 *Dashboard WA Expense*

Lihat transaksi, analytics, budget, dan chat:
<dashboard-link>

Link setup berlaku terbatas jika akun belum memiliki password.
```

---

## 21. Nomor berhasil ditautkan

```text
🔗 *Nomor berhasil ditautkan*

Transaksi dari nomor ini sekarang masuk ke akun yang sama.
```

---

## 22. Akun berhasil dibuat

```text
✅ *Akun siap*

Juni
IDR · Asia/Makassar

Coba kirim:
*makan siang 25k qris*
```

---

## 23. Menu

```text
📌 *WA Expense*

Catat
• sate 15k
• hokben 45k bca
• ramen 1500 yen
• makan 25k, kopi 18k, bensin 50k

Laporan
• pengeluaran hari ini
• bulan ini habis berapa
• yang paling mahal
• yang makanan saja

Aksi
• undo
• ubah jadi transportasi
• budget makan 1 juta
• dashboard
```

---

## 24. Insight

```text
✨ *Insight September*

Pengeluaran *Rp2.485.000*
Naik 8% dari periode yang sama bulan lalu.

Terbesar
Makan · Rp850.000 · 34%

Perlu diperhatikan
Budget Makan sudah 85%.
```

Gunakan bahasa netral. Hindari kata seperti “boros” kecuali user sendiri menanyakannya.

---

## Aturan waktu

Untuk dashboard dan balasan bot, bedakan:

- `occurred_on` = tanggal transaksi.
- `created_at` = waktu transaksi dicatat di sistem.

Jika user hanya berkata “kemarin makan 25k”, jangan menyebut `created_at` sebagai waktu transaksi. Tampilkan sebagai `Dicatat 18.42` bila konteks membutuhkan audit.

Di daftar dashboard:
`Makan · QRIS · Dicatat 18.42`

Di detail:
- Tanggal transaksi: 27 Sep 2026
- Dicatat: 27 Sep 2026, 18.42

Jika nanti diperlukan waktu kejadian transaksi yang sebenarnya, tambahkan `occurred_at` sebagai field terpisah.
