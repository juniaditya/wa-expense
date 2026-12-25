export const budgetStep = (currency: string) => currency === 'JPY' ? 1_000 : 50_000

/** Dibulatkan sesuai angka yang tertulis di tombol, supaya "1,2jt" benar-benar mengisi 1.200.000. */
function rounded(value: number, currency: string) {
  const unit = value >= 9_950_000 ? 1_000_000 : value >= 995_000 ? 100_000 : currency === 'JPY' ? (value >= 9_950 ? 1_000 : 100) : value >= 9_500 ? 10_000 : 1_000
  return Math.round(value / unit) * unit
}

/** Pilihan cepat: kebiasaan pengguna dulu, lalu nominal umum. Tanpa nilai kosong atau kembar. */
export function budgetPresets(history: number[], currency: string, total: boolean) {
  const average = rounded(history.reduce((sum, value) => sum + value, 0) / (history.length || 1), currency)
  const last = rounded(history.at(-1) || 0, currency)
  const common = currency === 'JPY'
    ? total ? [50_000, 100_000, 200_000] : [10_000, 50_000, 100_000]
    : total ? [2_000_000, 5_000_000, 10_000_000] : [500_000, 1_000_000, 2_000_000]
  return [{ label: 'Rata-rata', amount: average }, { label: 'Bulan lalu', amount: last }, ...common.map((amount) => ({ label: '', amount }))]
    .filter((item, index, all) => item.amount > 0 && all.findIndex((other) => other.amount === item.amount) === index)
}

/** Naik atau turun ke kelipatan berikutnya: 680rb menjadi 700rb, bukan 730rb. */
export const stepBudget = (amount: number, step: number, direction: 1 | -1) =>
  Math.max(0, direction === 1 ? (Math.floor(amount / step) + 1) * step : (Math.ceil(amount / step) - 1) * step)
