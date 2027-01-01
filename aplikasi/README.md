# Aplikasi Android WA Expense

Aplikasi ini membuka website WA Expense layar penuh (Trusted Web Activity). Perubahan website langsung terlihat di aplikasi, tanpa memasang ulang.

| Bagian | Tempat |
|---|---|
| Kode aplikasi | `aplikasi/android/` |
| Nomor versi | `aplikasi/android/versi.properties` |
| Catatan versi | `aplikasi/CATATAN-VERSI.md` |
| Berkas yang dibagikan | `dashboard/public/aplikasi/v<versi>/WA-Expense-v<versi>.apk` |

**Rilis baru hanya perlu** kalau ikon, nama, alamat website, atau bagian Android berubah.

1. Tulis bagian `## v1.0.1 · tanggal` di catatan versi.
2. Jalankan `WA_EXPENSE_KUNCI=/folder/kunci ANDROID_HOME=/folder/sdk aplikasi/rilis.sh 1.0.1`.
3. Tayangkan website, karena berkasnya diunduh dari sana.

**Kunci tanda tangan** (`wa-expense.jks` dan `kunci.properties`) tidak ada di repo dan harus disimpan pemiliknya. Tanpa kunci yang sama, HP menolak pembaruan dan aplikasi harus dihapus lalu dipasang lagi. Data tidak hilang karena tersimpan di server.
