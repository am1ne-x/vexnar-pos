import React from 'react'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { t } from '../../../common/i18n'

export interface DonutSlice {
  name: string
  value: number
  color?: string
}

interface Props {
  data: DonutSlice[]
  height?: number
  /** نص صغير تحت الإجمالي في مركز الدائرة */
  centerLabel?: string
  /** تنسيق القيمة داخل المركز */
  format?: (n: number) => string
  /** إظهار قائمة النسب أسفل/جانب الدائرة */
  legend?: boolean
}

const tooltipStyle = {
  background: '#ffffff',
  border: '1px solid #e6ecf5',
  borderRadius: 10,
  boxShadow: '0 8px 24px -14px rgba(15,23,42,.35)',
  color: '#0f172a',
  fontSize: 12,
  fontFamily: 'Tajawal, Cairo, sans-serif',
  direction: 'rtl' as const,
}

const PALETTE = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316', '#64748b', '#ef4444', '#14b8a6']

/** مخطط دائري (Donut) بإجمالي في المركز وقائمة نِسب ملوّنة — RTL */
export const DonutChart: React.FC<Props> = ({ data, height = 210, centerLabel, format, legend = true }) => {
  const total = data.reduce((s, d) => s + d.value, 0)
  const fmt = format || ((n: number) => n.toLocaleString('en-US'))
  const rows = data.map((d, i) => ({ ...d, color: d.color || PALETTE[i % PALETTE.length] }))

  if (!rows.length || total <= 0) {
    return <div className="rep-state" style={{ minHeight: height }}>{t('لا بيانات للتوزيع في هذه الفترة')}</div>
  }

  return (
    <div className={`donut${legend ? ' is-with-legend' : ''}`}>
      <div className="donut-chart" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={rows}
              dataKey="value"
              nameKey="name"
              innerRadius="66%"
              outerRadius="92%"
              paddingAngle={2}
              strokeWidth={0}
              startAngle={90}
              endAngle={-270}
            >
              {rows.map((d, i) => <Cell key={i} fill={d.color} />)}
            </Pie>
            <Tooltip
              contentStyle={tooltipStyle}
              formatter={(v: number, n: string) => [t('{value} دج ({percent}٪)', { value: fmt(Number(v)), percent: Math.round((Number(v) / total) * 1000) / 10 }), n]}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="donut-center">
          <b dir="ltr">{fmt(total)}</b>
          {centerLabel ? <span>{centerLabel}</span> : null}
        </div>
      </div>

      {legend ? (
        <ul className="donut-legend">
          {rows.map((d, i) => (
            <li key={`${d.name}-${i}`}>
              <span className="dot" style={{ background: d.color }} />
              <span className="name">{d.name}</span>
              <span className="pct" dir="ltr">{Math.round((d.value / total) * 1000) / 10}٪</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export default DonutChart