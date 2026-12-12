import React, { useMemo, useRef, useState } from 'react'
import { Button, Card, Col, Collapse, Form, Input, InputNumber, Popconfirm, Row, Segmented, Select, Slider, Space, Switch, Tag, Typography } from 'antd'
import { BgColorsOutlined, CompressOutlined, DragOutlined, RedoOutlined, TagsOutlined, UndoOutlined } from '@ant-design/icons'
import {
  LABEL_ALIGN_OPTIONS,
  LABEL_CURRENCY_POSITIONS,
  LABEL_DIVIDER_STYLES,
  LABEL_FONT_OPTIONS,
  getDefaultLabelTemplate,
  labelBlockFontMm,
  resetLabelLayout,
  type LabelAlign,
  type LabelBlock,
  type LabelBlockId,
  type LabelCurrencyPosition,
  type LabelDividerStyle,
  type LabelTemplate,
} from '../../../common/utils/labelTemplate'
import { labelBarcodeBoxMm, labelDocumentCss, renderLabelInnerHtml, type BarcodeFormatPref, type LabelData } from '../../utils/labelPrint'
import type { Locale } from '../../../common/i18n'
import { t } from '../../../common/i18n'
import '../../styles/settings.css'

const { Text } = Typography

const PX_PER_MM = 3.7795275591
const ROYAL = '#1f5fbf'

/** حقل بعنوان مرتبط فعلياً بالعنصر (htmlFor) — يعمل مع النقر على العنوان وقارئات الشاشة */
const Field: React.FC<{
  label?: React.ReactNode
  extra?: React.ReactNode
  style?: React.CSSProperties
  children: React.ReactElement<{ id?: string }>
}> = ({ label, extra, style, children }) => {
  const id = React.useId()
  return (
    <Form.Item label={label} htmlFor={id} extra={extra} style={style}>
      {React.cloneElement(children, { id })}
    </Form.Item>
  )
}

/** تسميات كتل الملصق — مشتركة بين المصمم والمفاتيح السريعة */
export const LABEL_BLOCK_LABELS: Array<{ id: LabelBlockId; label: string }> = [
  { id: 'store', label: 'اسم المتجر' },
  { id: 'storeInfo', label: 'هاتف وعنوان المتجر' },
  { id: 'name', label: 'اسم المنتج' },
  { id: 'barcode', label: 'الباركود' },
  { id: 'barcodeNumber', label: 'رقم الباركود' },
  { id: 'price', label: 'السعر' },
  { id: 'oldPrice', label: 'السعر القديم والشارة' },
  { id: 'expiry', label: 'تاريخ الانتهاء' },
  { id: 'batch', label: 'رقم الدفعة' },
  { id: 'custom', label: 'نص مخصص' },
  { id: 'divider', label: 'فاصل خطي' },
]

const ALIGN_LABELS: Record<LabelAlign, string> = { right: 'يمين', center: 'وسط', left: 'يسار' }
const ALIGN_OPTIONS: Array<{ value: LabelAlign; label: string }> = LABEL_ALIGN_OPTIONS.map((a) => ({ value: a, label: ALIGN_LABELS[a] }))

/** تقييد قيمة رقمية داخل حدودها بدل قبول صفر/فراغ يجعل الكتلة تختفي */
function clampNum(value: unknown, min: number, max: number, fallback: number, decimals = 1): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  const factor = Math.pow(10, decimals)
  return Math.round(Math.min(max, Math.max(min, n)) * factor) / factor
}

/** معاينة داخل Shadow DOM: نفس CSS الطباعة بلا iframe، فتكون حركة السحب سلسة */
const LabelPreviewHost: React.FC<{
  css: string
  html: string
  width: number
  height: number
  fontFamily: string
  color: string
  dir: 'rtl' | 'ltr'
}> = ({ css, html, width, height, fontFamily, color, dir }) => {
  const hostRef = useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
    root.innerHTML = `<style>${css}</style><div style="font-family:${fontFamily}, Tahoma, Arial, sans-serif;color:${color};direction:${dir}">${html}</div>`
  }, [css, html, fontFamily, color, dir])
  return <div ref={hostRef} data-testid="label-preview" style={{ width, height, overflow: 'hidden', background: '#fff', outline: '1px solid #d7dce3', borderRadius: 4 }} />
}

export interface LabelDesignerProps {
  template: LabelTemplate
  onChange: (next: LabelTemplate) => void
  size: { widthMm: number; heightMm: number }
  /** بيانات المعاينة الفعلية (منتج حقيقي أو عيّنة) */
  data: LabelData
  locale: Locale
  /** عملة البرنامج — تُعرض كتلميح في حقل العملة */
  currency?: string
  /** صيغة الباركود المستخدمة في المعاينة */
  formatPref?: BarcodeFormatPref
  /** عناصر أسفل المعاينة (بيانات العينة، اختبار الطباعة...) */
  previewFooter?: React.ReactNode
  /** عنصر إضافي في رأس بطاقة التصميم (شارة تغييرات غير محفوظة...) */
  designExtra?: React.ReactNode
}

/**
 * مصمّم ملصق قابل لإعادة الاستخدام: نفس محرّر الإعدادات لكن بلا حفظ ولا طابعة،
 * فيُستخدم للقالب العام في الإعدادات ولقالب كل منتج على حدة.
 */
export const LabelDesigner: React.FC<LabelDesignerProps> = ({
  template,
  onChange,
  size,
  data,
  locale,
  currency = '',
  formatPref = 'auto',
  previewFooter,
  designExtra,
}) => {
  const [selected, setSelected] = useState<LabelBlockId>('price')
  const [hovered, setHovered] = useState<LabelBlockId | null>(null)
  const [zoom, setZoom] = useState(150)
  const canvasRef = useRef<HTMLDivElement>(null)

  const contentWmm = Math.max(1, size.widthMm - template.canvas.padLeftMm - template.canvas.padRightMm)
  const contentHmm = Math.max(1, size.heightMm - template.canvas.padTopMm - template.canvas.padBottomMm)

  const previewInner = useMemo(() => {
    try {
      return renderLabelInnerHtml(data, size, template, formatPref)
    } catch {
      return ''
    }
  }, [data, size, template, formatPref])

  const previewCss = useMemo(() => labelDocumentCss(size, template), [size, template])

  /** ارتفاع تقديري لكتلة ما — لتحديد منطقة السحب في المعاينة */
  const blockHeightMm = (id: LabelBlockId): number => {
    if (id === 'barcode') return labelBarcodeBoxMm(template, size).heightMm
    if (id === 'divider') return Math.max(0.6, template.divider.thicknessMm)
    const lines = id === 'name' ? Math.max(1, template.name.maxLines) : 1
    return labelBlockFontMm(template, id, size.heightMm) * 1.4 * lines
  }

  const patchBlock = (id: LabelBlockId, patch: Partial<LabelBlock>) => {
    onChange({ ...template, [id]: { ...(template[id] as LabelBlock), ...patch } })
  }

  const patchTemplate = <K extends keyof LabelTemplate>(key: K, patch: Partial<LabelTemplate[K]>) => {
    onChange({ ...template, [key]: { ...(template[key] as object), ...(patch as object) } as LabelTemplate[K] })
  }

  // ── السحب داخل المعاينة ──
  const dragRef = useRef<{ id: LabelBlockId; startX: number; startY: number; x: number; y: number } | null>(null)
  const startDrag = (id: LabelBlockId, e: React.PointerEvent) => {
    e.preventDefault()
    // preventDefault يمنع التركيز التلقائي، لذا نركّز المعاينة يدوياً حتى تعمل أسهم لوحة المفاتيح
    canvasRef.current?.focus({ preventScroll: true })
    setSelected(id)
    const block = template[id] as LabelBlock
    dragRef.current = { id, startX: e.clientX, startY: e.clientY, x: block.x, y: block.y }
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
  }
  const onDrag = (e: React.PointerEvent) => {
    const drag = dragRef.current
    if (!drag) return
    const scale = zoom / 100
    const dxPct = ((e.clientX - drag.startX) / scale / PX_PER_MM / contentWmm) * 100
    const dyPct = ((e.clientY - drag.startY) / scale / PX_PER_MM / contentHmm) * 100
    patchBlock(drag.id, {
      x: Math.round(Math.min(100, Math.max(0, drag.x + dxPct)) * 10) / 10,
      y: Math.round(Math.min(100, Math.max(0, drag.y + dyPct)) * 10) / 10,
    })
  }
  const endDrag = (e: React.PointerEvent) => {
    if (!dragRef.current) return
    dragRef.current = null
    ;(e.target as HTMLElement).releasePointerCapture?.(e.pointerId)
  }

  const nudge = (dxMm: number, dyMm: number) => {
    const block = template[selected] as LabelBlock
    patchBlock(selected, {
      x: Math.round(Math.min(100, Math.max(0, block.x + (dxMm / contentWmm) * 100)) * 10) / 10,
      y: Math.round(Math.min(100, Math.max(0, block.y + (dyMm / contentHmm) * 100)) * 10) / 10,
    })
  }

  const onPreviewKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 1 : 0.2
    if (e.key === 'ArrowLeft') { e.preventDefault(); nudge(-step, 0) }
    else if (e.key === 'ArrowRight') { e.preventDefault(); nudge(step, 0) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); nudge(0, -step) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); nudge(0, step) }
  }

  // ── خصائص الكتلة المحددة ──
  const renderBlockFields = (id: LabelBlockId) => {
    const block = template[id] as LabelBlock
    // الحجم والخط والمحاذاة لا معنى لها في الباركود والفاصل
    const isTextBlock = id !== 'barcode' && id !== 'divider'
    const rows: React.ReactNode[] = [
      <Row gutter={12} key="common">
        <Col xs={24} sm={12}>
          <Field label={t('الموضع الأفقي X (%)')} style={{ marginBottom: 10 }}>
            <InputNumber min={0} max={100} step={0.5} value={block.x} onChange={(v) => patchBlock(id, { x: clampNum(v, 0, 100, block.x, 1) })} style={{ width: '100%' }} />
          </Field>
        </Col>
        <Col xs={24} sm={12}>
          <Field label={t('الموضع الرأسي Y (%)')} style={{ marginBottom: 10 }}>
            <InputNumber min={0} max={100} step={0.5} value={block.y} onChange={(v) => patchBlock(id, { y: clampNum(v, 0, 100, block.y, 1) })} style={{ width: '100%' }} />
          </Field>
        </Col>
        <Col xs={24} sm={12}>
          <Field label={t('العرض (%)')} style={{ marginBottom: 10 }}>
            <InputNumber min={2} max={100} step={1} value={block.w} onChange={(v) => patchBlock(id, { w: clampNum(v, 2, 100, block.w, 1) })} style={{ width: '100%' }} />
          </Field>
        </Col>
        {isTextBlock && (
          <>
            <Col xs={24} sm={12}>
              <Field label={t('حجم الخط (مم)')} extra={t('0 = تلقائي — يتقلّص الخط تلقائياً ليتّسع النص')} style={{ marginBottom: 10 }}>
                <InputNumber min={0} max={20} step={0.2} value={block.fontMm} onChange={(v) => patchBlock(id, { fontMm: clampNum(v, 0, 20, 0, 2) })} style={{ width: '100%' }} />
              </Field>
            </Col>
            <Col xs={24} sm={12}>
              <Field label={t('محاذاة النص')} style={{ marginBottom: 10 }}>
                <Select
                  value={block.align}
                  onChange={(v) => patchBlock(id, { align: v as LabelAlign })}
                  options={ALIGN_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))}
                  style={{ width: '100%' }}
                />
              </Field>
            </Col>
            <Col xs={24} sm={12}>
              <Field label={t('خط عريض')} style={{ marginBottom: 0 }}>
                <Switch checked={block.bold} onChange={(v) => patchBlock(id, { bold: v })} />
              </Field>
            </Col>
          </>
        )}
      </Row>,
    ]

    if (id === 'name') {
      rows.push(
        <Field key="maxLines" label={t('عدد أسطر الاسم')} style={{ marginBottom: 0 }}>
          <Segmented
            block
            value={template.name.maxLines <= 1 ? 1 : 2}
            onChange={(v) => patchTemplate('name', { maxLines: Number(v) })}
            options={[{ value: 1, label: t('سطر واحد') }, { value: 2, label: t('سطران') }]}
          />
        </Field>
      )
    }

    if (id === 'barcode') {
      const bcBox = labelBarcodeBoxMm(template, size)
      const bcLength = template.barcode.rotation === 90 ? bcBox.heightMm : bcBox.widthMm
      rows.push(
        <Row gutter={12} key="barcode">
          <Col xs={24} sm={12}>
            <Field label={t('ارتفاع الباركود (مم)')} extra={t('0 = تلقائي')} style={{ marginBottom: 10 }}>
              <InputNumber
                min={0}
                max={100}
                step={0.5}
                value={template.barcode.heightMm}
                onChange={(v) => patchTemplate('barcode', { heightMm: clampNum(v, 0, 100, 0, 1) })}
                style={{ width: '100%' }}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label={t('الهامش الأبيض حول الباركود (مم)')} style={{ marginBottom: 10 }}>
              <InputNumber
                min={0}
                max={5}
                step={0.1}
                value={template.barcode.quietMm}
                onChange={(v) => patchTemplate('barcode', { quietMm: clampNum(v, 0, 5, 0, 2) })}
                style={{ width: '100%' }}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label={t('اتجاه الباركود')} style={{ marginBottom: 0 }}>
              <Segmented
                block
                value={template.barcode.rotation}
                onChange={(v) => patchTemplate('barcode', { rotation: Number(v) })}
                options={[{ value: 0, label: t('أفقي') }, { value: 90, label: t('عمودي') }]}
              />
            </Field>
          </Col>
        </Row>,
        <Space key="bc-warn" direction="vertical" size={2} style={{ display: 'flex' }}>
          <Text type={bcLength < 25 ? 'danger' : 'secondary'} style={{ display: 'block', fontSize: 12 }}>
            {t('طول الباركود الحالي: {mm} مم — أقل من 25 مم قد يصعّب المسح', {
              mm: Math.round(bcLength * 10) / 10,
            })}
          </Text>
          {template.barcode.rotation === 90 && (
            <Text type="secondary" style={{ display: 'block', fontSize: 12 }}>
              {t('في الوضع العمودي يمتد الباركود على ارتفاع الملصق، ونسبة العرض تُحسب من الارتفاع.')}
            </Text>
          )}
        </Space>
      )
    }

    if (id === 'price') {
      rows.push(
        <Row gutter={12} key="price">
          <Col xs={24} sm={12}>
            <Field label={t('بادئة السعر (اختياري)')} style={{ marginBottom: 10 }}>
              <Input value={template.price.prefix} maxLength={40} onChange={(e) => patchTemplate('price', { prefix: e.target.value })} placeholder={t('مثال: السعر')} />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label={t('الكسور العشرية')} style={{ marginBottom: 10 }}>
              <Select
                value={template.price.decimals}
                onChange={(v) => patchTemplate('price', { decimals: Number(v) })}
                options={[
                  { value: 0, label: t('بدون كسور') },
                  { value: 1, label: t('رقم عشري واحد') },
                  { value: 2, label: t('رقمان عشريان') },
                ]}
                style={{ width: '100%' }}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label={t('موضع العملة')} style={{ marginBottom: 10 }}>
              <Select
                value={template.price.currencyPosition}
                onChange={(v) => patchTemplate('price', { currencyPosition: v as LabelCurrencyPosition })}
                options={LABEL_CURRENCY_POSITIONS.map((p) => ({ value: p, label: p === 'after' ? t('بعد الرقم') : t('قبل الرقم') }))}
                style={{ width: '100%' }}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label={t('رمز العملة (فارغ = عملة البرنامج)')} style={{ marginBottom: 0 }}>
              <Input value={template.price.currency} maxLength={10} onChange={(e) => patchTemplate('price', { currency: e.target.value })} placeholder={currency} />
            </Field>
          </Col>
        </Row>
      )
    }

    if (id === 'oldPrice') {
      rows.push(
        <Field key="badge" label={t('إظهار شارة نسبة التخفيض')} style={{ marginBottom: 0 }}>
          <Switch checked={template.oldPrice.showBadge} onChange={(v) => patchTemplate('oldPrice', { showBadge: v })} />
        </Field>
      )
    }

    if (id === 'expiry' || id === 'batch') {
      const key = id === 'expiry' ? 'expiry' : 'batch'
      rows.push(
        <Field key="prefix" label={t('البادئة قبل القيمة')} style={{ marginBottom: 0 }}>
          <Input value={template[key].prefix} maxLength={40} onChange={(e) => patchTemplate(key, { prefix: e.target.value })} />
        </Field>
      )
    }

    if (id === 'custom') {
      rows.push(
        <Field key="text" label={t('النص المخصص')} style={{ marginBottom: 8 }}>
          <Input value={template.custom.text} maxLength={120} onChange={(e) => patchTemplate('custom', { text: e.target.value })} />
        </Field>,
        <Field key="prefix" label={t('البادئة قبل النص')} style={{ marginBottom: 0 }}>
          <Input value={template.custom.prefix} maxLength={40} onChange={(e) => patchTemplate('custom', { prefix: e.target.value })} />
        </Field>
      )
    }

    if (id === 'divider') {
      rows.push(
        <Row gutter={12} key="divider">
          <Col xs={24} sm={12}>
            <Field label={t('نمط الفاصل')} style={{ marginBottom: 0 }}>
              <Select
                value={template.divider.style}
                onChange={(v) => patchTemplate('divider', { style: v as LabelDividerStyle })}
                options={LABEL_DIVIDER_STYLES.map((s) => ({ value: s, label: s === 'solid' ? t('خط متصل') : s === 'dashed' ? t('خط متقطع') : t('خط منقط') }))}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12}>
            <Field label={t('السماكة (مم)')} style={{ marginBottom: 0 }}>
              <InputNumber
                min={0.05}
                max={3}
                step={0.05}
                value={template.divider.thicknessMm}
                onChange={(v) => patchTemplate('divider', { thicknessMm: clampNum(v, 0.05, 3, 0.2, 2) })}
                style={{ width: '100%' }}
              />
            </Field>
          </Col>
        </Row>
      )
    }

    return <Space direction="vertical" style={{ width: '100%' }}>{rows}</Space>
  }

  const selectedBlock = template[selected] as LabelBlock

  const canvasItems = [
    {
      key: 'canvas',
      label: t('الورقة والهوامش والإطار'),
      children: (
        <Row gutter={12}>
          <Col xs={24} sm={12} md={8}>
            <Field label={t('نوع الخط')} style={{ marginBottom: 10 }}>
              <Select
                value={template.canvas.fontFamily}
                onChange={(v) => patchTemplate('canvas', { fontFamily: v })}
                options={LABEL_FONT_OPTIONS.map((f) => ({ value: f, label: f }))}
                style={{ width: '100%' }}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12} md={8}>
            <Field label={t('لون النص')} style={{ marginBottom: 10 }}>
              <Input
                type="color"
                value={template.canvas.textColor}
                onChange={(e) => patchTemplate('canvas', { textColor: e.target.value })}
                style={{ width: 90 }}
              />
            </Field>
          </Col>
          <Col xs={24} sm={12} md={8}>
            <Field label={t('إطار حول الملصق')} style={{ marginBottom: 10 }}>
              <Switch checked={template.canvas.border} onChange={(v) => patchTemplate('canvas', { border: v })} />
            </Field>
          </Col>
          <Col xs={12} sm={12} md={12} xl={6}>
            <Field label={t('هامش علوي (مم)')} style={{ marginBottom: 10 }}>
              <InputNumber min={0} max={15} step={0.2} value={template.canvas.padTopMm} onChange={(v) => patchTemplate('canvas', { padTopMm: clampNum(v, 0, 15, 0, 1) })} style={{ width: '100%' }} />
            </Field>
          </Col>
          <Col xs={12} sm={12} md={12} xl={6}>
            <Field label={t('هامش سفلي (مم)')} style={{ marginBottom: 10 }}>
              <InputNumber min={0} max={15} step={0.2} value={template.canvas.padBottomMm} onChange={(v) => patchTemplate('canvas', { padBottomMm: clampNum(v, 0, 15, 0, 1) })} style={{ width: '100%' }} />
            </Field>
          </Col>
          <Col xs={12} sm={12} md={12} xl={6}>
            <Field label={t('هامش أيسر (مم)')} style={{ marginBottom: 10 }}>
              <InputNumber min={0} max={15} step={0.2} value={template.canvas.padLeftMm} onChange={(v) => patchTemplate('canvas', { padLeftMm: clampNum(v, 0, 15, 0, 1) })} style={{ width: '100%' }} />
            </Field>
          </Col>
          <Col xs={12} sm={12} md={12} xl={6}>
            <Field label={t('هامش أيمن (مم)')} style={{ marginBottom: 10 }}>
              <InputNumber min={0} max={15} step={0.2} value={template.canvas.padRightMm} onChange={(v) => patchTemplate('canvas', { padRightMm: clampNum(v, 0, 15, 0, 1) })} style={{ width: '100%' }} />
            </Field>
          </Col>
          <Col xs={12} sm={12} md={12} xl={12}>
            <Field label={t('سماكة الإطار (مم)')} style={{ marginBottom: 0 }}>
              <InputNumber min={0.05} max={2} step={0.05} value={template.canvas.borderThicknessMm} onChange={(v) => patchTemplate('canvas', { borderThicknessMm: clampNum(v, 0.05, 2, 0.2, 2) })} style={{ width: '100%' }} />
            </Field>
          </Col>
        </Row>
      ),
    },
    {
      key: 'blocks',
      label: t('عناصر الملصق وإظهارها'),
      children: (
        <Space direction="vertical" style={{ width: '100%' }} size={6}>
          {LABEL_BLOCK_LABELS.map(({ id, label }) => {
            const block = template[id] as LabelBlock
            const active = selected === id
            return (
              <div
                key={id}
                className={`label-block-row${active ? ' is-active' : ''}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '6px 10px',
                  borderRadius: 8,
                }}
              >
                <Switch size="small" checked={block.show} onChange={(v) => patchBlock(id, { show: v })} />
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: active ? 700 : 500 }}>{t(label)}</span>
                <Button size="small" style={{ flexShrink: 0 }} icon={<DragOutlined />} onClick={() => setSelected(id)}>
                  {t('تحديد')}
                </Button>
              </div>
            )
          })}
        </Space>
      ),
    },
  ]

  return (
    <Row gutter={16} className="label-settings-tab">
      <Col xs={24} lg={14}>
        <Card
          title={<span><BgColorsOutlined /> {t('تصميم الملصق')}</span>}
          style={{ marginBottom: 16 }}
          extra={designExtra}
        >
          <Text type="secondary">{t('اختر كتلة من القائمة أو من المعاينة واسحبها بالماوس. تُحفظ المواضع كنسب من مقاس الملصق لتتكيّف مع كل المقاسات.')}</Text>
          <Collapse items={canvasItems} defaultActiveKey={['canvas', 'blocks']} style={{ marginTop: 12 }} />
        </Card>
      </Col>

      <Col xs={24} lg={10}>
        <Card
          title={<span><TagsOutlined /> {t('خصائص الكتلة المحددة')}</span>}
          style={{ marginBottom: 16 }}
          extra={<Tag color="blue">{t(LABEL_BLOCK_LABELS.find((b) => b.id === selected)?.label || '')}</Tag>}
        >
          <div className="label-selected-summary">
            <Text type="secondary">{t('الموضع الحالي: {x}% / {y}% — العرض {w}%', { x: selectedBlock.x, y: selectedBlock.y, w: selectedBlock.w })}</Text>
            <Button size="small" icon={<CompressOutlined />} onClick={() => patchBlock(selected, { x: 0, w: 100 })}>{t('عرض كامل')}</Button>
          </div>
          {renderBlockFields(selected)}
        </Card>

        <Card
          title={t('معاينة الملصق')}
          style={{ position: 'sticky', top: 16 }}
          extra={
            <Space>
              <Text type="secondary">{t('تكبير')}</Text>
              <Slider min={80} max={250} step={10} value={zoom} onChange={setZoom} style={{ width: 90 }} />
            </Space>
          }
        >
          <Text type="secondary" style={{ display: 'block', marginBottom: 8, textAlign: 'center' }}>
            {t('المقاس: {width} × {height} مم — اسحب الكتل داخل المعاينة', { width: size.widthMm, height: size.heightMm })}
          </Text>
          <div
            ref={canvasRef}
            tabIndex={0}
            className="label-preview-canvas"
            onKeyDown={onPreviewKeyDown}
            style={{ display: 'flex', justifyContent: 'center', borderRadius: 8, padding: 12, overflow: 'auto', outline: 'none' }}
            title={t('الأسهم تحرّك الكتلة المحددة — Shift لخطوة أكبر')}
          >
            <div style={{ position: 'relative', width: size.widthMm * PX_PER_MM * (zoom / 100), height: size.heightMm * PX_PER_MM * (zoom / 100), flex: '0 0 auto' }}>
              <div style={{ position: 'absolute', top: 0, left: 0, width: size.widthMm * PX_PER_MM, height: size.heightMm * PX_PER_MM, transform: `scale(${zoom / 100})`, transformOrigin: 'top left' }}>
                <LabelPreviewHost
                  css={previewCss}
                  html={previewInner}
                  width={size.widthMm * PX_PER_MM}
                  height={size.heightMm * PX_PER_MM}
                  fontFamily={template.canvas.fontFamily}
                  color={template.canvas.textColor}
                  dir={locale === 'ar' ? 'rtl' : 'ltr'}
                />
                {(() => {
                  const barcodeBox = labelBarcodeBoxMm(template, size)
                  return LABEL_BLOCK_LABELS.map(({ id }) => {
                    const block = template[id] as LabelBlock
                    if (!block.show) return null
                    const left = (template.canvas.padLeftMm + (contentWmm * block.x) / 100) * PX_PER_MM
                    const top = (template.canvas.padTopMm + (contentHmm * block.y) / 100) * PX_PER_MM
                    const widthMm = id === 'barcode' ? barcodeBox.widthMm : (contentWmm * block.w) / 100
                    const heightMm = id === 'barcode' ? barcodeBox.heightMm : blockHeightMm(id)
                    const width = Math.max(8, widthMm * PX_PER_MM)
                    const height = Math.max(8, heightMm * PX_PER_MM)
                    const active = selected === id
                    const highlighted = active || hovered === id
                    return (
                      <div
                        key={id}
                        onPointerDown={(e) => startDrag(id, e)}
                        onPointerMove={onDrag}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                        onPointerEnter={() => setHovered(id)}
                        onPointerLeave={() => setHovered((prev) => (prev === id ? null : prev))}
                        title={t(LABEL_BLOCK_LABELS.find((b) => b.id === id)?.label || '')}
                        style={{
                          position: 'absolute',
                          left,
                          top,
                          width,
                          height,
                          border: `1px ${active ? 'solid' : highlighted ? 'solid' : 'dashed'} ${active ? ROYAL : highlighted ? 'rgba(31,95,191,0.55)' : 'transparent'}`,
                          background: active ? 'rgba(31,95,191,0.06)' : highlighted ? 'rgba(31,95,191,0.04)' : 'transparent',
                          borderRadius: 2,
                          cursor: 'move',
                          touchAction: 'none',
                        }}
                      />
                    )
                  })
                })()}
              </div>
            </div>
          </div>

          <Space wrap style={{ marginTop: 10 }}>
            <Button size="small" icon={<UndoOutlined />} onClick={() => onChange(resetLabelLayout(template))}>{t('ترتيب افتراضي')}</Button>
            <Popconfirm
              title={t('إعادة ضبط تصميم الملصق كاملاً؟')}
              description={t('يشمل الإظهار والمواضع والخطوط والنصوص والألوان.')}
              okText={t('نعم، أعد الضبط')}
              cancelText={t('إلغاء')}
              onConfirm={() => onChange(getDefaultLabelTemplate(locale))}
            >
              <Button size="small" icon={<RedoOutlined />}>{t('إعادة ضبط')}</Button>
            </Popconfirm>
          </Space>

          {previewFooter}
        </Card>
      </Col>
    </Row>
  )
}

export default LabelDesigner
