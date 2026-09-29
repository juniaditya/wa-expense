import 'server-only'

/**
 * Supabase Auth memakai email internal yang tidak pernah ditampilkan ke user.
 * Identitas yang user lihat tetap nomor WhatsApp utama.
 */
export function internalEmailForAccount(accountId: string) {
  const id = accountId.trim().toLowerCase()
  if (!/^[0-9a-f-]{36}$/.test(id)) {
    throw new Error('Account ID tidak valid.')
  }
  return `wa-${id}@users.wa-expense.invalid`
}
