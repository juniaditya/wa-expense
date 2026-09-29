'use client'

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatMoney } from '@/lib/format'

export function SpendingLineChart({ data, currency }: { data: { date: string; total: number }[]; currency: string }) {
  return (
    <div className="chart-wrap">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e7ecee" />
          <XAxis dataKey="date" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
          <YAxis tick={{ fontSize: 11 }} axisLine={false} tickLine={false} width={70} tickFormatter={(v) => Intl.NumberFormat('id-ID', { notation: 'compact' }).format(Number(v))} />
          <Tooltip formatter={(value) => formatMoney(Number(value), currency)} />
          <Line type="monotone" dataKey="total" stroke="#0f8f65" strokeWidth={3} dot={false} activeDot={{ r: 5 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
