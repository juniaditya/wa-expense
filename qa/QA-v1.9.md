# QA v1.9 — Production & Alerts

## Core regression
- Login, logout, reset password tetap berhasil.
- Chat text: `sate 15k bca` tercatat sekali.
- Contextual report: `pengeluaran hari ini apa saja?` lalu `yang paling mahal` tetap benar.
- Foto JPG/PNG/WebP diterima; format lain ditolak.
- Foto > 8 MB ditolak di browser.
- Voice note > 20 MB ditolak di browser/backend.
- Lebih dari 30 request web-chat dalam 60 detik menghasilkan HTTP 429.

## Notification preferences
- Pengaturan → Notifikasi WhatsApp terbaca.
- Master switch OFF mencegah seluruh alert otomatis.
- Budget alert OFF hanya mematikan alert budget.
- Daily summary bisa diaktifkan dan jamnya disimpan sesuai timezone akun.

## Scheduler
- Panggilan tanpa `x-cron-secret` menghasilkan 401.
- Panggilan dengan secret benar menghasilkan 200.
- Event budget yang sama tidak terkirim dua kali.
- Budget 80% mengirim warning satu kali; ketika kemudian >100% mengirim alert 100% satu kali.
- Daily summary hanya terkirim sekali per tanggal lokal.

## Production
- `/api/health` → `{ ok: true, database: "ok" }`.
- `.env.local` tidak ter-commit.
- `SUPABASE_SECRET_KEY` tidak memiliki prefix `NEXT_PUBLIC_`.
- Phone provider Supabase tetap tidak diperlukan.
- FONNTE token/webhook secret yang pernah terekspos sudah di-rotate sebelum production.
- Dashboard mobile tidak horizontal-scroll.
- Cek Supabase Database/Security Advisors setelah SQL v1.9.
