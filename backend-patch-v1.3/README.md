# Backend patch v1.3

Mencakup v1.2 + perubahan auth dashboard v1.3.

Perubahan auth v1.3:
- `DASHBOARD`, `RESET PASSWORD`, `LUPA PASSWORD` selalu menghasilkan link password setup/reset baru.
- Tidak bergantung pada Supabase Phone Auth/Twilio.
- Edge Function hanya membuat token setup; pembuatan/update Auth user dilakukan oleh dashboard server.
