export function normalizeLoginPhone(value: string) {
  let phone = String(value || '').trim().replace(/[\s()-]/g, '')

  if (phone.startsWith('+')) {
    return `+${phone.slice(1).replace(/\D/g, '')}`
  }

  phone = phone.replace(/\D/g, '')
  if (!phone) return ''

  // Untuk nomor lokal Indonesia, 08... dinormalisasi menjadi +628...
  // Nomor negara lain sebaiknya ditulis lengkap, misalnya +8190...
  if (phone.startsWith('0')) return `+62${phone.slice(1)}`
  return `+${phone}`
}
