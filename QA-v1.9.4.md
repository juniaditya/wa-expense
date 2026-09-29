# QA — v1.9.4 Response Design

Checklist setelah deploy:

- [ ] `makan ayam 25k qris` tersimpan dan reply memakai `✅ *Tercatat*`.
- [ ] nominal tampil `Rp25.000`, bukan `25000`.
- [ ] kategori berada di baris nominal.
- [ ] payment method dan waktu berada di metadata line.
- [ ] transaksi multi-IDR menjumlahkan IDR dengan benar.
- [ ] transaksi campuran IDR/JPY memiliki total terpisah.
- [ ] `undo` membatalkan transaksi dan reply ringkas.
- [ ] correction/edit tetap mengubah data yang benar.
- [ ] `pengeluaran hari ini` masih menghasilkan report valid.
- [ ] `yang paling mahal` tetap memakai context report.
- [ ] budget create/status/delete tetap berfungsi.
- [ ] insight tetap berfungsi.
- [ ] `MENU` menampilkan contoh yang ringkas.
- [ ] `dashboard` tetap menghasilkan setup/reset URL valid.
- [ ] input non-transaksi memberi contoh, tidak membuat transaksi.
- [ ] error internal/database tidak tampil ke user.
- [ ] Web Chat merender teks di antara `*...*` sebagai bold.
- [ ] scheduled-alerts manual smoke test tetap sukses.
