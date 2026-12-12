import React, { useMemo } from 'react'
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts'
import { t } from '../../../common/i18n'

type Row = Record<string, unknown>
const num = (v: unknown): number => Number(v ?? 0)

const compact = (v: number): string =>
  v >= 1_000_000 ? `${+(v / 1_000_000).toFixed(1)}M` : v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : String(Math.round(v))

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

interface Props {
  data: Row[]
  valueKey: string
  color?: string
  height?: number
  variant?: 'area' | 'bars'
  emptyText?: string
  /** حقل التسمية على المحور (افتراضي date) */
  labelKey?: string
  /** سلسلة ثانية اختيارية لمنحنى المساحة */
  secondKey?: string
  secondColor?: string
  secondName?: string
  name?: string
  /** ألوان مخصصة للأعمدة (تتناوب) — للأكثر مبيعاً برتقالي/تركوازي */
  barColors?: string[]
}
/**
 * رسم بياني تفاعلي للتقارير — RTL.
 * المحاور تُعرض LTR (من اليسار لليمين) ليبقى الزمن مقروءاً، بينما النصوص والتلميحات عربية RTL.
 * labelKey: اتركه 'date' للتجميع اليومي، أو مرّر مفتاحاً مخصصاً (lbl) للأسبوعي والشهري.
 */
export const TrendChart: React.FC<Props> = ({
  data,
  valueKey,
  color = '#7c3aed',
  height = 240,
  variant = 'area',
  emptyText = t('لا بيانات يومية في الفترة'),
  labelKey = 'date',
  secondKey,
  secondColor = '#10b981',
  secondName = t('القيمة الثانية'),
  name = t('القيمة'),
  barColors,
}) => {
  const rows = useMemo(() => {
    const list = (data || []).slice(-31).map((r) => ({
      label: String(r[labelKey] ?? '').slice(labelKey === 'date' ? 5 : 0) || '—',
      fullDate: String(r[labelKey] ?? ''),
      value: num(r[valueKey]),
      value2: secondKey ? num(r[secondKey]) : 0,
    }))
    return list
  }, [data, valueKey, labelKey, secondKey])

  if (!rows.length || rows.every((r) => r.value === 0 && r.value2 === 0)) {
    return <div className="rep-state">{emptyText}</div>
  }

  const max = Math.max(1, ...rows.map((r) => r.value))
  const gid = `rep-area-${color.replace('#', '')}`
  const gid2 = `rep-area2-${secondColor.replace('#', '')}`
  const fmtTip = (v: unknown) => t('{value} دج', { value: Number(v).toLocaleString('en-US') })
  const hasSecond = !!secondKey

  return (
    <div dir="ltr" style={{ width: '100%', height }}>
      <ResponsiveContainer width="100%" height="100%">
        {variant === 'area' ? (
          <AreaChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={0.42} />
                <stop offset="100%" stopColor={color} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 6" stroke="#e8edf3" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
            <YAxis tickFormatter={compact} tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} width={46} orientation="right" />
            <Tooltip
              contentStyle={tooltipStyle}
              labelFormatter={(_, payload) => (payload?.[0]?.payload as { fullDate?: string })?.fullDate || ''}
              formatter={(v, _n, props) => [fmtTip(v), (props as { dataKey?: string } | undefined)?.dataKey === 'value2' ? secondName : name]}
            />
            <Legend
              formatter={(_v, _e, index) => <span style={{ fontSize: 11.5, fontWeight: 700, color: '#4a5b73' }}>{index === 1 && hasSecond ? secondName : name}</span>}
              iconType="circle"
              iconSize={8}
            />
            <Area type="monotone" dataKey="value" name={name} stroke={color} strokeWidth={2.5} fill={`url(#${gid})`} dot={false} activeDot={{ r: 4, fill: color }} />
            {hasSecond ? (
              <>
                <defs>
                  <linearGradient id={gid2} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={secondColor} stopOpacity={0.34} />
                    <stop offset="100%" stopColor={secondColor} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <Area type="monotone" dataKey="value2" name={secondName} stroke={secondColor} strokeWidth={2.5} fill={`url(#${gid2})`} dot={false} activeDot={{ r: 4, fill: secondColor }} />
              </>
            ) : null}
          </AreaChart>
        ) : (
          <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap={hasSecond ? '22%' : '30%'}>
            <CartesianGrid strokeDasharray="3 6" stroke="#e8edf3" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} interval="preserveStartEnd" />
            <YAxis tickFormatter={compact} tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} width={46} orientation="right" />
            <Tooltip
              contentStyle={tooltipStyle}
              labelFormatter={(_, payload) => (payload?.[0]?.payload as { fullDate?: string })?.fullDate || ''}
              formatter={(v, _n, props) => [fmtTip(v), (props as { dataKey?: string } | undefined)?.dataKey === 'value2' ? secondName : name]}
              cursor={{ fill: 'rgba(37,99,235,.07)' }}
            />
            {hasSecond ? (
              <Legend
                formatter={(_v, _e, index) => <span style={{ fontSize: 11.5, fontWeight: 700, color: '#4a5b73' }}>{index === 1 ? secondName : name}</span>}
                iconType="circle"
                iconSize={8}
              />
            ) : null}
            <Bar dataKey="value" name={name} fill={color} radius={[5, 5, 0, 0]} maxBarSize={hasSecond ? 18 : 26} fillOpacity={0.92} />
            {hasSecond ? <Bar dataKey="value2" name={secondName} fill={secondColor} radius={[5, 5, 0, 0]} maxBarSize={18} fillOpacity={0.92} /> : null}
          </BarChart>
        )}
      </ResponsiveContainer>
      {barColors && barColors.length && variant === 'bars' && !hasSecond ? (
        <div className="rep-legend">
          {barColors.map((c, i) => <span key={i}><i style={{ background: c }} />{t('القيمة {index}', { index: i + 1 })}</span>)}
        </div>
      ) : null}
    </div>
  )
}

export default TrendChart
