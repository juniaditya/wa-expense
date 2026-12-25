// Pengganti Supabase untuk tes: menyimpan baris sungguhan di memori dan membatasi 1.000 baris seperti PostgREST.
type Row = Record<string, any>
type Tables = Record<string, Row[]>

const read = (row: Row, column: string) => column.includes('->>') ? row[column.split('->>')[0]]?.[column.split('->>')[1]] ?? null : row[column] ?? null

export function fakeDb(tables: Tables) {
  const writes: Array<{ table: string; op: string; rows: number }> = []
  const fail = { table: '', op: '' }
  let id = 0
  const from = (table: string) => {
    tables[table] ||= []
    let op = 'select'
    let value: any
    let options: any = {}
    let single = false
    let range: [number, number] | null = null
    const filters: Array<(row: Row) => boolean> = []
    const orders: Array<[string, boolean]> = []
    const run = () => {
      if (fail.table === table && fail.op === op) return { data: null, error: { message: 'gagal buatan', code: 'XX' } }
      const hits = () => tables[table].filter((row) => filters.every((f) => f(row)))
      if (op === 'insert' || op === 'upsert') {
        const added: Row[] = []
        for (const input of [value].flat()) {
          const keys = options.onConflict?.split(',')
          const same = keys && tables[table].find((row) => keys.every((k: string) => row[k] === input[k]))
          if (same) {
            if (!options.ignoreDuplicates) added.push(Object.assign(same, structuredClone(input)))
            continue
          }
          if (op === 'insert' && table === 'notification_delivery_log' && tables[table].some((row) => row.account_id === input.account_id && row.event_key === input.event_key)) return { data: null, error: { code: '23505' } }
          if (table === 'conversation_state' && tables[table].some((row) => row.phone_id === input.phone_id)) return { data: null, error: { code: '23505' } }
          const row = { id: `${table}-${++id}`, created_at: new Date(Date.UTC(2026, 11, 25, 0, 0, id)).toISOString(), deleted_at: null, ...structuredClone(input) }
          tables[table].push(row)
          added.push(row)
        }
        writes.push({ table, op, rows: added.length })
        return { data: single ? structuredClone(added[0] ?? null) : added, error: null }
      }
      let rows = hits()
      if (op === 'update') {
        rows.forEach((row) => Object.assign(row, structuredClone(value)))
        writes.push({ table, op, rows: rows.length })
      }
      if (op === 'delete') {
        tables[table] = tables[table].filter((row) => !rows.includes(row))
        writes.push({ table, op, rows: rows.length })
      }
      for (const [column, up] of [...orders].reverse()) rows = [...rows].sort((a, b) => String(read(a, column)).localeCompare(String(read(b, column))) * (up ? 1 : -1))
      rows = range ? rows.slice(range[0], Math.min(range[1] + 1, range[0] + 1000)) : rows.slice(0, 1000)
      return { data: single ? structuredClone(rows[0] ?? null) : structuredClone(rows), error: null }
    }
    const query: any = {
      select: () => query,
      insert: (v: any) => { op = 'insert'; value = v; return query },
      upsert: (v: any, o: any) => { op = 'upsert'; value = v; options = o; return query },
      update: (v: any) => { op = 'update'; value = v; return query },
      delete: () => { op = 'delete'; return query },
      eq: (c: string, v: any) => { filters.push((r) => read(r, c) === v); return query },
      is: (c: string, v: any) => { filters.push((r) => read(r, c) === v); return query },
      gte: (c: string, v: any) => { filters.push((r) => read(r, c) >= v); return query },
      lte: (c: string, v: any) => { filters.push((r) => read(r, c) <= v); return query },
      lt: (c: string, v: any) => { filters.push((r) => read(r, c) < v); return query },
      in: (c: string, v: any[]) => { filters.push((r) => v.includes(read(r, c))); return query },
      ilike: (c: string, v: string) => { filters.push((r) => String(read(r, c)).toLowerCase() === v.toLowerCase()); return query },
      or: () => query,
      order: (c: string, o?: any) => { orders.push([c, o?.ascending !== false]); return query },
      limit: (n: number) => { range = [0, n - 1]; return query },
      range: (a: number, b: number) => { range = [a, b]; return query },
      maybeSingle: () => { single = true; return query },
      single: () => { single = true; return query },
      then: (ok: any, no: any) => Promise.resolve().then(run).then(ok, no),
    }
    return query
  }
  const rpc = async (name: string, args: any) => { writes.push({ table: `rpc:${name}`, op: 'call', rows: 1 }); (tables.rpc ||= []).push(args); return { data: null, error: null } }
  /** Semua tulisan ke data keuangan; state percakapan dan log tidak dihitung. */
  const money = () => writes.filter((w) => !['conversation_state', 'ai_usage_logs'].includes(w.table) && w.rows)
  return { client: { from, rpc } as any, tables, writes, money, fail }
}
