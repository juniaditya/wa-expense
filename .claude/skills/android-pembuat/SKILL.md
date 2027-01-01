---
name: android-pembuat
description: Mengubah atau membangun proyek Android WA Expense di aplikasi/android (Gradle, AGP, manifest, ikon, pustaka androidbrowserhelper). Bukan untuk menaikkan versi rilis.
---

# Pembuat

- `applicationId` `id.waexpense.app` tidak boleh berubah.
- Tidak ada kode Java/Kotlin sendiri; pakai `LauncherActivity` dari `androidbrowserhelper`. Tambah kelas hanya kalau pustaka tidak bisa.
- Alamat website ada di tiga tempat dan harus sama: `app/build.gradle`, `AndroidManifest.xml`, `strings.xml`. `?app=<versi>` dipakai website untuk mengetahui versi terpasang.
- Kalau SDK belum ada: `sdkmanager "platforms;android-36" "build-tools;36.0.0"` dari `dl.google.com`.
- Cocokkan AGP, Gradle, dan JDK dengan tabel kompatibilitas di catatan rilis AGP sebelum menaikkan salah satunya. Pindah ke AGP 9: perbarui dependensi, hapus plugin Kotlin terpisah, lalu sesuaikan DSL; kerjakan sebagai perubahan tersendiri.
- R8 dan penyusutan sumber daya menyala. Jangan menambah aturan `-keep` yang luas; kalau rilis rusak, cari kelas yang benar-benar dipakai lewat refleksi.
- Ikon adaptif: isi penting di dalam lingkaran 66dp dari 108dp, sertakan `monochrome`.

Disarikan dari `agp-9-upgrade` dan `r8-analyzer` (github.com/android/skills, Apache-2.0).
