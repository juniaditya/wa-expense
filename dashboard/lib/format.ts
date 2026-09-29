export function formatMoney(amount: number | string | null | undefined, currency = 'IDR') {
  const value = Number(amount || 0)
  const symbol = currency === 'JPY' ? '¥' : 'Rp'
  const number = new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 0,
  }).format(value)
  return currency === 'IDR' ? `${symbol}${number}` : `${symbol}${number}`
}

export function formatDate(value: string) {
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${value}T00:00:00`))
}

export function maskPhone(phone: string) {
  if (phone.length <= 7) return phone
  return `${phone.slice(0, 4)}••••${phone.slice(-4)}`
}
