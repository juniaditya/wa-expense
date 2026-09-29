'use client'

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { formatMoney } from '@/lib/format'

const COLORS = ['#0f8f65','#2f6f89','#8f6b3d','#7c5fb2','#b35c65','#4b7d4f','#6d7680','#b28d32']

export function CategoryChart({ data, currency }: { data: { name: string; value: number }[]; currency: string }) {
  if (!data.length) return <div className="empty">Belum ada data kategori bulan ini.</div>
  return (
    <>
      <div className="chart-wrap" style={{ height: 230 }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius={62} outerRadius={92} paddingAngle={2}>
              {data.map((_, index) => <Cell key={index} fill={COLORS[index % COLORS.length]} />)}
            </Pie>
            <Tooltip formatter={(value) => formatMoney(Number(value), currency)} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div style={{ display: 'grid', gap: 8 }}>
        {data.slice(0, 6).map((item, index) => (
          <div key={item.name} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><i style={{ width: 8, height: 8, borderRadius: 9, background: COLORS[index % COLORS.length] }} />{item.name}</span>
            <strong>{formatMoney(item.value, currency)}</strong>
          </div>
        ))}
      </div>
    </>
  )
}
