# Ide chatbot

Daftar ide yang disetujui untuk disimpan. Angka di contoh hanya karangan.

Aturan untuk semuanya: kode yang menghitung, AI hanya memahami pertanyaan. Kalau datanya kurang, bot bilang belum cukup data.

## Paket 1 (dibuat, muncul sebagai 3 pilihan di bawah balasan)

- **Bedah kategori** · "analisis makan bulan ini": total, naik/turun, pembagian subkategori, hari paling sering.
- **Barang mahal** · "barang mahal bulan ini": beberapa barang terbesar dan porsinya, ditambah barang yang lebih mahal dari harga biasanya (kopi Rp45.000, biasanya Rp18.000).
- **Kenapa naik** · "kenapa bulan ini boros": selisih dari periode lalu diurai per penyebab, dan dipisah antara yang sekali saja dan yang makin sering.

## Paket 2

- **Bocor halus** (dibuat): jumlah dari banyak belanja kecil.
- **Perkiraan akhir bulan** (dibuat, juga bulan depan): total bila polanya berlanjut.
- **Simulasi hemat** (dibuat): "kopi 15x jadi 8x = hemat berapa".
- **Langganan tersembunyi**: pembayaran berulang yang belum jadi tagihan rutin.
- **Pola hari** (dibuat): hari kerja dibanding akhir pekan.

## Uang masuk dan tujuan

- Catat pemasukan, supaya "uangku tinggal berapa" bisa dijawab.
- Utang-piutang: siapa yang belum membayar. Sekarang uang yang kembali hanya ditolak dengan penjelasan.
- Target tabungan dengan progresnya.

## Aplikasi

- Unduh catatan ke Excel.
- Tombol catat cepat untuk barang yang sering dibeli.

## Notifikasi di aplikasi

Notifikasi yang bisa dinyalakan dan dimatikan per jenis di Pengaturan:

- pengingat mengisi pengeluaran,
- kategori yang melewati budget,
- barang termahal bulan ini dan saran analisis lain.

Isinya bisa memakai `analysis.ts`. Supaya muncul saat aplikasi tertutup, perlu izin notifikasi dan kemungkinan versi aplikasi baru.

## Nota per barang

Satu foto nota masih disimpan sebagai satu total. Dipecah per barang, "makanan termahal" bisa membandingkan menu, bukan hanya nota.

## Batasan data

- Nama toko jarang terisi. Kelompokkan berdasarkan nama barang dan subkategori.
- Hanya pengeluaran yang dicatat, jadi analisis gaji dan tabungan belum bisa.
