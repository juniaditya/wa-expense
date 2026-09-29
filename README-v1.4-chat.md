# WA Expense Dashboard v1.4 — Chat First

Dashboard sekarang memakai percakapan sebagai input utama:
- text seperti WhatsApp,
- foto struk,
- voice note.

Tidak ada form transaksi manual pada alur utama. `/dashboard` dan `/dashboard/transactions` diarahkan ke `/dashboard/chat`.

## Install dari project v1.3
1. Jalankan `sql/13_chat_dashboard.sql` di SQL Editor.
2. Copy folder `dashboard/` ke dashboard lokal, Replace.
3. Copy overlay `supabase/functions/` ke folder Supabase project, Replace file `_shared/account.ts` dan `_shared/config.ts`, tambahkan `_shared/media.ts` dan `web-chat/index.ts`.
4. Tambahkan secrets opsional:
   - `GROQ_MEDIA_API_KEY` (boleh tidak diisi jika `AI_PRIMARY_API_KEY` adalah Groq key)
   - `AI_VISION_MODEL=qwen/qwen3.8-27b`
   - `AI_SPEECH_MODEL=whisper-large-v3-turbo`
5. Deploy:
   `npx.cmd supabase functions deploy web-chat --project-ref whxklxktdfpwmhqygyfs`
6. Restart dashboard: `npm.cmd run dev`.

Test text `sate 15k bca`, foto struk, dan voice `tadi makan 25 ribu pakai QRIS`.
