function env(name: string, fallback = ''): string {
  return Deno.env.get(name)?.trim() || fallback
}

export const NOTIFY = {
  cronSecret: () => env('ALERT_CRON_SECRET'),
  /** Kosong bila belum diatur; pesan tetap terkirim, hanya tanpa link. */
  dashboardUrl: () => env('DASHBOARD_URL').replace(/\/$/, ''),
  /** Kunci pengirim notifikasi aplikasi. Yang publik memang dibaca browser. */
  pushPublicKey: () => env('PUSH_PUBLIC_KEY'),
  pushPrivateKey: () => env('PUSH_PRIVATE_KEY'),
  fonnteToken: () => env('FONNTE_TOKEN'),
  fonnteSendUrl: () => env('FONNTE_SEND_URL', 'https://api.fonnte.com/send'),
}
