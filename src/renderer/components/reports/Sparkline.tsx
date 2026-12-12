import React, { useMemo } from 'react'

type Row = Record<string, unknown>
const num = (v: unknown): number => Number(v ?? 0)

interface Props {
  data: Row[]
  valueKey: string
  /** لون الخط — يُورَث من نبرة البطاقة عادةً */
  color?: string
  /** شكل الرسم */
  kind?: 'area' | 'bars'
  height?: number
  /** عدد النقاط المعروضة (الأخيرة) */
  limit?: number
  /** نسبة تعبئة المساحة تحت الخط */
  fill?: number
}

const uid = (() => { let n = 0; return () => `sl${++n}` })()

/**
 * خطّ مصغّر (sparkline) بـ SVG خام — بدون recharts.
 * سبب عدم استخدام recharts هنا: 8 بطاقات KPI ترسم خطاً صغيراً، وكل نسخة
 * ResponsiveContainer تكلّف رَسم وقياس. SVG خام أخف بكثير وأسرع.
 */
export const Sparkline: React.FC<Props> = ({
  data, valueKey, color = '#2563eb', kind = 'area', height = 62, limit = 40, fill = 0.22,
}) => {
  const { points, path, area, bars, gid } = useMemo(() => {
    const rows = (data || []).slice(-limit)
    const values = rows.map((r) => num(r[valueKey]))
    const max = Math.max(1, ...values)
    const w = 100
    const h = 100
    const n = values.length

    if (n === 0) return { points: [], path: '', area: '', bars: [], gid: uid() }

    const step = n > 1 ? w / (n - 1) : w
    const pts = values.map((v, i) => ({ x: +(i * step).toFixed(2), y: +(h - (v / max) * (h - 8) - 4).toFixed(2) }))
    const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ')
    const areaPath = n > 1 ? `${line} L${w},${h} L0,${h} Z` : ''
    const barW = n > 1 ? Math.max(1.5, (w / n) * 0.62) : 6
    const barList = pts.map((p) => ({ x: +(p.x - barW / 2).toFixed(2), y: p.y, w: +barW.toFixed(2), h: +(h - p.y).toFixed(2) }))

    return { points: pts, path: line, area: areaPath, bars: barList, gid: uid() }
  }, [data, valueKey, limit])

  if (!points.length) {
    return <div className="spark-empty" style={{ height }} aria-hidden="true" />
  }

  return (
    <svg className="spark" viewBox="0 0 100 100" preserveAspectRatio="none" style={{ height, width: '100%' }} aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={fill} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      {kind === 'area' ? (
        <>
          {area ? <path d={area} fill={`url(#${gid})`} /> : null}
          <path d={path} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        </>
      ) : (
        bars.map((b, i) => (
          <rect key={i} x={b.x} y={b.y} width={b.w} height={Math.max(1, b.h)} rx={1.2} fill={color} opacity={0.85} />
        ))
      )}
    </svg>
  )
}

export default Sparkline