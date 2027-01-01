---
name: android-penguji
description: Menguji aplikasi Android WA Expense dan bagian website pendukungnya sebelum rilis atau setelah tayang.
---

# Penguji

**Otomatis, sebelum rilis**
- `npm test`, `npm run typecheck`, `npm run lint`, dan `npm run build` di `dashboard/`.
- `BukaAplikasiTest` membuka aplikasi seperti mengetuk ikonnya, di simulator JVM. Simulator lebih longgar daripada HP, jadi lulus di sini belum berarti lulus di HP.
- `NotifikasiTest` memeriksa layanan, ikon, dan layar izin notifikasi.
- `aplikasi/rilis.sh` menjalankan tes itu dan menolak kunci yang salah, versi lama, dan folder versi yang sudah ada.
- Periksa APK jadi: tanda tangan (`apksigner verify --min-sdk-version 24`), izin, dan komponen terbuka.
- Tanpa login, harus 200: `/.well-known/assetlinks.json`, `/manifest.webmanifest`, `/sw.js`, `/offline.html`, dan berkas APK.

**Di HP asli, tidak bisa digantikan**
- Terpasang dan terbuka tanpa bilah alamat.
- Masuk, lalu tutup dan buka lagi: tetap masuk.
- Kirim teks, foto struk, dan voice note.
- Nyalakan notifikasi, izinkan, lalu "Coba kirim notifikasi" saat aplikasi tertutup. Nama dan ikonnya harus WA Expense, dan ketukannya membuka aplikasi.
- Tombol kembali, mode pesawat, lalu tersambung lagi.
- Pasang versi baru di atas versi lama tanpa menghapus.

Laporkan terpisah mana yang sudah dicoba di HP dan mana yang belum.

Disarikan dari `testing-setup` (github.com/android/skills, Apache-2.0) dan `android-testing` (github.com/rcosteira79/android-skills, MIT).
