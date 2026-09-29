# WA Expense Chat-first Patch v1.4

Perubahan utama:
- `/dashboard` langsung ke `/dashboard/chat`.
- Tidak ada lagi form tambah/edit transaksi sebagai jalur utama.
- Text chat memakai command/parser/classifier yang sama dengan WhatsApp.
- Foto struk -> Supabase Storage private -> Groq Vision -> parser transaksi.
- Voice note -> Supabase Storage private -> Groq Whisper -> parser transaksi.
- Riwayat WhatsApp dan web ditampilkan dalam timeline chat yang sama.
- Analytics, Budget, Settings tetap tersedia.

## 1. SQL
Jalankan `sql/13_chat_dashboard.sql` di Supabase SQL Editor.

## 2. Copy dashboard patch
Copy isi `dashboard/` ke folder dashboard project dan Replace.

## 3. Copy Edge Function patch
Copy:
- `supabase/functions/_shared/account.ts`
- `supabase/functions/_shared/config.ts`
- `supabase/functions/_shared/media.ts`
- folder `supabase/functions/web-chat/`

ke project Supabase lokal.

## 4. Secrets
Gunakan Groq key yang sama atau khusus media:

- `GROQ_MEDIA_API_KEY` = Groq API key (opsional bila `AI_PRIMARY_API_KEY` sudah Groq)
- `AI_VISION_MODEL` = `qwen/qwen3.8-27b`
- `AI_SPEECH_MODEL` = `whisper-large-v3-turbo`

## 5. Deploy
```powershell
npx.cmd supabase functions deploy web-chat --project-ref whxklxktdfpwmhqygyfs --no-verify-jwt
npx.cmd supabase functions deploy whatsapp-webhook --project-ref whxklxktdfpwmhqygyfs --no-verify-jwt
```

`web-chat` sengaja dideploy `--no-verify-jwt` karena project modern menggunakan publishable keys; function tetap memverifikasi JWT user sendiri melalui Supabase Auth sebelum menyentuh account.

## 6. Test
Text:
- `sate 15k bca`
- `bulan ini habis berapa?`
- `undo`

Image:
- upload foto struk dengan total yang terbaca jelas.

Voice:
- rekam `tadi makan nasi padang dua puluh lima ribu pakai QRIS`.
