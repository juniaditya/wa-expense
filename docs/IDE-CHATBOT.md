# Ide chatbot

Daftar ide yang disetujui untuk disimpan. Belum ada yang dibuat. Angka di contoh hanya karangan.

Aturan untuk semuanya: kode yang menghitung, AI hanya memahami pertanyaan. Kalau datanya kurang, bot bilang belum cukup data.

## Paket 1

- **Bedah kategori** · "analisis makan bulan ini": total, naik/turun, pembagian subkategori, hari paling sering.
- **Barang mahal** · "barang mahal bulan ini": beberapa barang terbesar dan porsinya, ditambah barang yang lebih mahal dari harga biasanya (kopi Rp45.000, biasanya Rp18.000).
- **Kenapa naik** · "kenapa bulan ini boros": selisih dari periode lalu diurai per penyebab, dan dipisah antara yang sekali saja dan yang makin sering.

## Paket 2

- **Bocor halus**: jumlah dari banyak belanja kecil.
- **Perkiraan akhir bulan**: total bila polanya berlanjut.
- **Simulasi hemat**: "kopi 15x jadi 8x = hemat berapa".
- **Langganan tersembunyi**: pembayaran berulang yang belum jadi tagihan rutin.
- **Pola hari**: hari kerja dibanding akhir pekan.

## Batasan data

- Nama toko jarang terisi. Kelompokkan berdasarkan nama barang dan subkategori.
- Hanya pengeluaran yang dicatat, jadi analisis gaji dan tabungan belum bisa.
