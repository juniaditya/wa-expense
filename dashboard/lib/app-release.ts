import release from './app-release.json' with { type: 'json' }

/** Ditulis oleh aplikasi/rilis.sh, jangan diubah dengan tangan. */
export const appRelease: { version: string; file: string; bytes: number; date: string } = release
export const APP_VERSION_KEY = 'wa-expense-app-version'

/** Apakah versi a lebih lama daripada b (format 1.2.3). */
export function isOlder(a: string, b: string) {
  const [left, right] = [a, b].map((value) => value.split('.').map(Number))
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] < right[i]
  return false
}
