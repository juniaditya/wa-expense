const PAGE = 1000
type Page<T> = { data: T[] | null; count: number | null; error: unknown }

/** Supabase membatasi baris per permintaan. Ambil sampai habis, atau lempar error. */
export async function fetchAll<T>(load: (from: number, to: number) => PromiseLike<Page<T>>): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    const { data, count, error } = await load(rows.length, rows.length + PAGE - 1)
    if (error) throw error
    if (!data?.length) return rows
    rows.push(...data)
    if (count !== null && rows.length >= count) return rows
  }
}
