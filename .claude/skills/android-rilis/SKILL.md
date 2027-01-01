---
name: android-rilis
description: Merilis versi baru aplikasi Android WA Expense - nomor versi, catatan versi, APK bertanda tangan di folder versinya, dan penayangan.
---

# Rilis

1. Pastikan rilis memang perlu (lihat `aplikasi-android`).
2. Pilih nomor: perbaikan `1.0.1`, fitur `1.1.0`, perubahan besar `2.0.0`. Kode versi naik otomatis.
3. Tulis `## v<versi> · <tanggal>` di `aplikasi/CATATAN-VERSI.md` dengan bahasa pengguna.
4. Minta pemilik melampirkan berkas kunci kalau tidak ada di mesin ini. Simpan di luar repo.
5. Jalankan `aplikasi/rilis.sh <versi>`, lalu `android-keamanan` dan `android-penguji`.
6. Tunjukkan hasilnya. Push dan tayangkan hanya setelah pemilik setuju.

Folder versi lama tidak diubah atau dihapus. Aplikasi dengan versi lama akan melihat tombol **Perbarui** di Pengaturan.

Aplikasi dibagikan di luar Play Store. Periksa aturan verifikasi pengembang Android terbaru sebelum membagikannya ke orang lain.
