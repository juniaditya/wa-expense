export type TreeItem = { name: string; value: number }
export type TreeTile = TreeItem & { x: number; y: number; w: number; h: number }

/** Membagi bidang (persen) sesuai nilai. Item harus terurut dari yang terbesar. */
export function treemap(items: TreeItem[], x = 0, y = 0, w = 100, h = 100, ratio = 1.4): TreeTile[] {
  if (!items.length) return []
  if (items.length === 1) return [{ ...items[0], x, y, w, h }]
  const total = items.reduce((sum, item) => sum + item.value, 0)
  let first = 0
  let count = 0
  do first += items[count++].value
  while (count < items.length - 1 && first + items[count].value / 2 < total / 2)
  const share = first / total
  const [a, b] = [items.slice(0, count), items.slice(count)]
  return w * ratio >= h
    ? [...treemap(a, x, y, w * share, h, ratio), ...treemap(b, x + w * share, y, w * (1 - share), h, ratio)]
    : [...treemap(a, x, y, w, h * share, ratio), ...treemap(b, x, y + h * share, w, h * (1 - share), ratio)]
}
