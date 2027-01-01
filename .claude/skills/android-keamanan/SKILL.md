---
name: android-keamanan
description: Memeriksa keamanan aplikasi Android WA Expense - izin, komponen terbuka, tautan, kunci tanda tangan, dan rahasia. Pakai setiap kali manifest, pustaka, atau kunci berubah.
---

# Keamanan

1. **Izin:** baca dari APK jadi (`aapt2 dump permissions`), bukan dari manifest sumber, karena pustaka bisa menambahkan izin. Mikrofon dan kamera diminta browser, jadi aplikasi tidak perlu memintanya. Satu-satunya izin sensitif adalah `POST_NOTIFICATIONS`.
2. **Komponen terbuka:** hanya `LauncherActivity` yang boleh `exported="true"` tanpa izin, ditambah `ShortcutTrampolineActivity` bawaan pustaka (menolak alamat di luar website ini, diperiksa di 2.8.0; periksa lagi kalau versinya naik). `DelegationService` juga terbuka supaya browser bisa menitipkan notifikasi; pustaka menolak pemanggil yang belum diverifikasi, dan `NotifikasiTest` memastikannya. `ProfileInstallReceiver` dilindungi izin sistem `DUMP`. Provider tetap `exported="false"`, dengan jalur sempit di `filepaths.xml` dan tidak pernah `/`.
3. **Tautan:** sidik SHA-256 di `assetlinks.json` harus sama dengan APK. Kalau tidak, muncul bilah alamat browser.
4. **Intent:** jangan meneruskan Intent dari aplikasi lain. PendingIntent baru memakai `FLAG_IMMUTABLE`.
5. **Kunci:** repo ini publik. `*.jks` dan `kunci.properties` tidak boleh masuk git, log, atau chat. Jangan membuat kunci baru untuk aplikasi yang sudah beredar.
6. **Rahasia:** APK bisa dibongkar siapa saja. Tidak boleh ada token atau kunci server di dalamnya.
7. `allowBackup` tetap `false`.

Disarikan dari `android-permissions-security` dan `android-intent-security` (github.com/android/skills, Apache-2.0).
