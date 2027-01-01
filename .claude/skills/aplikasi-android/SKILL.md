---
name: aplikasi-android
description: Koordinator aplikasi Android WA Expense. Pakai lebih dulu untuk permintaan apa pun tentang aplikasi Android, APK, atau pemasangan di HP, lalu teruskan ke skill tugasnya.
---

# Aplikasi Android WA Expense

Aplikasi ini Trusted Web Activity: bungkus Android tipis di atas website `dashboard/`. Baca `aplikasi/README.md` untuk letak berkas.

## Siapa mengerjakan apa

| Permintaan | Skill |
|---|---|
| Alamat, ikon, Gradle, versi pustaka | `android-pembuat` |
| Tampilan dan rasa di HP | `android-tampilan` |
| Izin, manifest, kunci, tautan | `android-keamanan` |
| Memeriksa sebelum rilis | `android-penguji` |
| Nomor versi, APK, pembaruan | `android-rilis` |

## Tentukan dulu: website atau aplikasi?

Hampir semua perubahan (layar, chat, budget) cukup di website dan langsung terlihat di aplikasi. Rilis APK baru hanya untuk ikon, nama, alamat website, izin, atau pustaka Android.

Jangan menulis ulang layar dengan Kotlin/Compose tanpa persetujuan pemilik: itu membuat dua aplikasi yang harus dirawat.
