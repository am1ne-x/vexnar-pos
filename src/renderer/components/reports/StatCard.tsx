import React from 'react'
import { ArrowDownOutlined, ArrowUpOutlined, MinusOutlined } from '@ant-design/icons'
import { Sparkline } from './Sparkline'
import { t } from '../../../common/i18n'

/** نبرة البيانات — لون مميّز لكل نوع تقرير (أزرق/أخضر/بنفسجي/برتقالي/أحمر/سماوي) */
export type Tone = 'brand' | 'sales' | 'profit' | 'purchase' | 'expense' | 'debt' | 'inventory'

type Row = Record<string, unknown>

interface Props {
  /** عنوان المؤشر — بلون النبرة */
  label: string
  /** القيمة — العنصر الأبرز في البطاقة */
  value: React.ReactNode
  icon?: React.ReactNode
  tone?: Tone
  /**
   * المقارنة بالفترة السابقة:
   * - رقم => نسبة مئوية
   * - null => لا توجد بيانات للمقارنة (يُعرض سطر توضيحي فقط)
   * - undefined => لا يُعرض سطر المقارنة إطلاقاً
   */
  delta?: number | null
  /** نص بجانب النسبة (مثل قيمة الفترة السابقة) */
  deltaHint?: React.ReactNode
  /** بديل سطر المقارنة: سطر سفلي اعتيادي */
  hint?: React.ReactNode
  /** نص المقارنة الافتراضي عند وجود نسبة */
  compareLabel?: string
  /** الخطّ المصغّر داخل البطاقة */
  spark?: { data: Row[]; valueKey: string; kind?: 'area' | 'bars' }
  /** للقراءة فقط: خطّ المصغّر لكن بلا نسبة مقارنة */
  readOnly?: boolean
  /** اتجاه «الجيد»: للمصاريف والديون ارتفاع القيمة ليس أمراً جيداً */
  invertDelta?: boolean
  hero?: boolean
  muted?: boolean
  loading?: boolean
}

/**
 * بطاقة مؤشر بالهوية المرجعية: أيقونة دائرية ملوّنة + عنوان ملوّن + قيمة بارزة
 * + سطر مقارنة مستقل + خطّ مصغّر. ارتفاع موحّد بين البطاقات المجاورة.
 */
export const StatCard: React.FC<Props> = ({
  label, value, icon, tone = 'brand', delta, deltaHint, hint, compareLabel = t('مقارنة بالفترة السابقة'),
  spark, readOnly, invertDelta, hero, muted, loading,
}) => {
  const hasDelta = delta !== undefined
  const good = delta === null || delta === undefined ? null : invertDelta ? delta < 0 : delta > 0
  const cls = delta === null || delta === undefined ? 'flat' : good ? 'up' : delta === 0 ? 'flat' : 'down'

  return (
    <article className={`kpi${hero ? ' is-hero' : ''}${muted ? ' is-muted' : ''}`} data-tone={tone}>
      <header className="kpi-head">
        {icon ? <span className="kpi-ico">{icon}</span> : null}
        <h4 className="kpi-label">{label}</h4>
      </header>

      <div className="kpi-value">{loading ? '—' : value}</div>

      {(hasDelta && !readOnly) || (hint !== undefined && hint !== null) ? (
        <footer className="kpi-foot">
          {hasDelta && !readOnly ? (
            delta === null ? (
              <span className="kpi-hint is-empty">{deltaHint ?? t('لا بيانات في الفترة السابقة')}</span>
            ) : (
              <>
                <span className={`kpi-delta ${cls}`}>
                  {delta === 0 ? <MinusOutlined /> : delta > 0 ? <ArrowUpOutlined /> : <ArrowDownOutlined />}
                  {Math.abs(delta)}٪
                </span>
                <span className="kpi-compare">
                  <i className="kpi-dot" />
                  {deltaHint ?? compareLabel}
                </span>
              </>
            )
          ) : (
            <span className="kpi-hint">{hint}</span>
          )}
        </footer>
      ) : null}

      {spark ? (
        <div className="kpi-spark">
          <Sparkline data={spark.data} valueKey={spark.valueKey} kind={spark.kind || 'area'} height={58} />
        </div>
      ) : (
        <div className="kpi-spark is-empty" aria-hidden="true" />
      )}
    </article>
  )
}

export default StatCard