# WA Expense Dashboard v1.3 — Internal Email Auth

Versi ini menggunakan Supabase Email + Password secara internal. User tetap login di UI menggunakan Nomor WhatsApp + Password.

- Phone Auth / Twilio tidak diperlukan.
- Email Supabase Auth bersifat internal dan dibuat server-side.
- `accounts.auth_user_id` dan seluruh RLS tetap digunakan seperti sebelumnya.
- `DASHBOARD` dapat digunakan untuk setup pertama maupun reset password.

Lihat `dashboard/README.md` untuk setup dasar dan patch notes dari percakapan untuk langkah migrasi.
