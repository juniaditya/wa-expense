---
name: android-tampilan
description: Merancang atau memeriksa tampilan website WA Expense saat berjalan sebagai aplikasi Android (ukuran sentuh, layar lipat, bilah sistem, keyboard, offline).
---

# Tampilan

Tampilannya website, jadi aturan Material diterapkan di CSS, bukan Compose. Pemilik suka visual dengan sedikit teks.

- Sasaran sentuh minimal 48px, jarak antarsasaran minimal 8px.
- Kontras teks 4,5:1; ikon dan batas kontrol 3:1.
- Navigasi bawah: ikon dan label, yang aktif terlihat jelas.
- Warna bilah status (`batang`) dan latar (`latar`) di `colors.xml` sama dengan `themeColor` dan latar website.
- Periksa lebar 320, 390, dan 800px, keyboard terbuka di chat, huruf sistem 200%, dan `prefers-reduced-motion`.
- Tombol kembali Android mengikuti riwayat halaman. Lembar atau dialog baru tidak boleh membuat pengguna terjebak.
- Offline hanya menampilkan `offline.html`. Jangan menyimpan data keuangan di cache.

Disarikan dari `android-ux` (github.com/rcosteira79/android-skills, MIT) dan `edge-to-edge` (github.com/android/skills, Apache-2.0).
