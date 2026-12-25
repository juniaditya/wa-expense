export function compactMoney(value: number, currency: string) {
  const format = (n: number) => n.toLocaleString('id-ID', { maximumFractionDigits: n < 10 ? 1 : 0 })
  const abs = Math.abs(value)
  const text = abs >= 999_500_000 ? `${format(abs / 1e9)}M`
    : abs >= 999_500 ? `${format(abs / 1e6)}jt`
      : abs >= 1_000 ? `${format(abs / 1e3)}rb`
        : format(abs)
  return `${value < 0 ? '−' : ''}${currency === 'JPY' ? '¥' : ''}${text}`
}
