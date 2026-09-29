# QA v1.8 — Stability, Smart Budget & Insights

Jalankan setelah deploy `whatsapp-webhook` dan `web-chat`.

## A. Core transaction regression

1. `sate 15k bca` → 1 transaksi IDR.
2. `makan 25k, kopi 18k qris, bensin 50k` → 3 transaksi.
3. `ramen 1500 yen` → JPY, tidak tercampur IDR.
4. `undo` → transaksi terakhir soft-delete.
5. `salah 12k` atau koreksi yang sebelumnya dipakai → revision tetap bekerja.
6. Foto struk via Web → transaksi tercatat.
7. Voice note via Web → transkripsi lalu transaksi tercatat.

## B. Contextual analytics regression

Kirim berurutan:

- `pengeluaran hari ini apa saja?`
- `yang makanan saja`
- `yang paling mahal`
- `totalnya berapa`
- `reset filter`

Pastikan follow-up mempertahankan periode dan filter yang relevan, dan angka berasal dari database.

## C. Smart Budget

- `buat budget makan 1jt bulan ini`
- `sisa budget makan`
- `lihat budget bulan ini`
- `buat budget makan 1200000 bulan ini` → harus UPDATE budget yang sama, bukan membuat duplikat.
- `hapus budget makan bulan ini` → belum menghapus; meminta konfirmasi.
- `KONFIRMASI HAPUS BUDGET` → baru terhapus.

Coba juga JPY: `buat budget makan 30000 yen bulan ini`.

## D. Insights

- `insight bulan ini`
- `saya boros di mana`
- `apa yang perlu diperhatikan`

Pastikan:
- IDR dan JPY dipisah.
- Perbandingan bulan menggunakan tanggal berjalan yang setara, bukan bulan penuh vs bulan parsial.
- Jika budget >=80%, warning muncul.

## E. Multi-user / RLS

Buat akun Auth kedua melalui nomor WhatsApp kedua dan login ke dashboard akun tersebut.

Pastikan akun kedua tidak bisa melihat:
- transaksi akun pertama,
- budget akun pertama,
- `message_logs` akun pertama,
- file `chat-media` akun pertama,
- personal merchant/keyword rules akun pertama.

Lakukan test ini melalui aplikasi dengan session Auth masing-masing. Query SQL Editor dijalankan sebagai role administratif sehingga bukan alat yang valid untuk membuktikan RLS user-to-user.

## F. UI

- `/dashboard/budgets` tidak punya form manual tambah/edit/hapus.
- CTA `Atur lewat Chat` membuka Chat dengan prefill.
- Mobile tidak mengalami horizontal overflow.
- Budget >80% berwarna warning dan >100% berwarna danger hanya sebagai status, bukan dekorasi.
