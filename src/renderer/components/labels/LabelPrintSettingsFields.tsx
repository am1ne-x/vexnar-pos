import React from 'react'
import { Alert, Button, Card, Col, Divider, Form, InputNumber, Row, Select, Space } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import {
  BARCODE_FORMAT_OPTIONS,
  LABEL_SIZES,
  LABEL_MAX_HEIGHT_MM,
  LABEL_MAX_WIDTH_MM,
  LABEL_MIN_HEIGHT_MM,
  LABEL_MIN_WIDTH_MM,
  MAX_COPIES,
  type BarcodeFormatPref,
} from '../../../common/utils/labelConfig'
import { t } from '../../../common/i18n'

/** حقل بعنوان مرتبط فعلياً بالعنصر (htmlFor) — يعمل مع النقر على العنوان وقارئات الشاشة */
export const LabelField: React.FC<{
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

/** تقييد قيمة رقمية داخل حدودها بدل قبول صفر/فراغ يجعل الكتلة تختفي */
export function clampLabelNumber(value: unknown, min: number, max: number, fallback: number, decimals = 1): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  const factor = Math.pow(10, decimals)
  return Math.round(Math.min(max, Math.max(min, n)) * factor) / factor
}

export interface PrinterOption {
  name: string
  isDefault?: boolean
}

export interface LabelPrintSettingsValue {
  sizeKey: string
  customW: number
  customH: number
  copies: number
  formatPref: BarcodeFormatPref
  printer: string
  labelMode: 'tspl' | 'html'
  labelDpi: 203 | 300
  labelGap: number
}

interface Props {
  value: LabelPrintSettingsValue
  onChange: (patch: Partial<LabelPrintSettingsValue>) => void
  printers: PrinterOption[]
  printersLoading: boolean
  onReloadPrinters: () => void
  savedPrinterMissing?: boolean
  /** إظهار بطاقة الطابعة وطريقة الطباعة والدقة والفجوة: مشتركة لكل ملصقات الجهاز */
  showDeviceSettings?: boolean
  /** تنبيه فوق إعدادات الجهاز يوضّح أنها ليست خاصة بالمنتج */
  deviceNotice?: React.ReactNode
  /** إخفاء بطاقة العنوان عند التضمين داخل بطاقة أخرى */
  hideTitle?: boolean
  /** تعطيل حقول المقاس والنسخ والباركود (وضع عرض القالب العام) مع إبقاء إعدادات الطابعة قابلة للتعديل */
  geometryReadOnly?: boolean
}

const sizeOptions = (): Array<{ value: string; label: string }> =>
  LABEL_SIZES.map((s) => ({
    value: s.key,
    label: s.key === 'custom' ? t('مخصص...') : t('{width} × {height} مم', { width: s.widthMm, height: s.heightMm }),
  }))

const formatOptions = (): Array<{ value: BarcodeFormatPref; label: string }> =>
  BARCODE_FORMAT_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))

/**
 * حقول إعدادات الملصق المشتركة: المقاس والنسخ وصيغة الباركود،
 * وإعدادات الطابعة المحلية للجهاز. يستخدمها تبويب الإعدادات ونافذة تخصيص ملصق المنتج
 * حتى تبقى الخيارات متطابقة في المكانين.
 */
export const LabelPrintSettingsFields: React.FC<Props> = ({
  value,
  onChange,
  printers,
  printersLoading,
  onReloadPrinters,
  savedPrinterMissing,
  showDeviceSettings = true,
  deviceNotice,
  hideTitle,
  geometryReadOnly = false,
}) => {
  const body = (
    <>
      <Row gutter={12}>
        <Col xs={24} md={8}>
          <LabelField label={t('مقاس الملصق')} style={{ marginBottom: 10 }}>
            <Select value={value.sizeKey} onChange={(v) => onChange({ sizeKey: String(v) })} options={sizeOptions()} disabled={geometryReadOnly} />
          </LabelField>
        </Col>
        <Col xs={12} md={8}>
          <LabelField label={t('العرض المخصص (مم)')} style={{ marginBottom: 10 }}>
            <InputNumber
              min={LABEL_MIN_WIDTH_MM}
              max={LABEL_MAX_WIDTH_MM}
              value={value.customW}
              disabled={geometryReadOnly || value.sizeKey !== 'custom'}
              onChange={(v) => onChange({ customW: clampLabelNumber(v, LABEL_MIN_WIDTH_MM, LABEL_MAX_WIDTH_MM, 40, 0) })}
              style={{ width: '100%' }}
            />
          </LabelField>
        </Col>
        <Col xs={12} md={8}>
          <LabelField label={t('الارتفاع المخصص (مم)')} style={{ marginBottom: 10 }}>
            <InputNumber
              min={LABEL_MIN_HEIGHT_MM}
              max={LABEL_MAX_HEIGHT_MM}
              value={value.customH}
              disabled={geometryReadOnly || value.sizeKey !== 'custom'}
              onChange={(v) => onChange({ customH: clampLabelNumber(v, LABEL_MIN_HEIGHT_MM, LABEL_MAX_HEIGHT_MM, 30, 0) })}
              style={{ width: '100%' }}
            />
          </LabelField>
        </Col>
        <Col xs={12} md={8}>
          <LabelField label={t('عدد النسخ الافتراضي')} style={{ marginBottom: 10 }}>
            <InputNumber
              min={1}
              max={MAX_COPIES}
              value={value.copies}
              disabled={geometryReadOnly}
              onChange={(v) => onChange({ copies: clampLabelNumber(v, 1, MAX_COPIES, 3, 0) })}
              style={{ width: '100%' }}
            />
          </LabelField>
        </Col>
        <Col xs={12} md={8}>
          <LabelField label={t('صيغة الباركود')} style={{ marginBottom: 10 }}>
            <Select
              value={value.formatPref}
              onChange={(v) => onChange({ formatPref: v as BarcodeFormatPref })}
              options={formatOptions()}
              disabled={geometryReadOnly}
            />
          </LabelField>
        </Col>
        <Col xs={24} md={8}>
          <LabelField
            label={t('الفجوة بين الملصقات (مم)')}
            extra={t('المسافة الفارغة بين الملصقات على بكرة الطباعة.')}
            style={{ marginBottom: 10 }}
          >
            <InputNumber
              min={0}
              max={10}
              step={0.5}
              value={value.labelGap}
              disabled={geometryReadOnly}
              onChange={(v) => onChange({ labelGap: clampLabelNumber(v, 0, 10, 2) })}
              style={{ width: '100%' }}
            />
          </LabelField>
        </Col>
      </Row>

      {showDeviceSettings && (
        <>
          <Divider style={{ margin: '6px 0 12px' }} />
          {deviceNotice}
          <Row gutter={12}>
            <Col xs={24} md={16}>
              <LabelField
                label={t('طابعة الملصقات')}
                extra={t('تُستخدم لاختبار الطباعة وطباعة ملصقات الباركود من البرنامج.')}
                style={{ marginBottom: 10 }}
              >
                <Space.Compact style={{ width: '100%' }}>
                  <Select
                    value={value.printer || undefined}
                    onChange={(v) => onChange({ printer: String(v || '') })}
                    allowClear
                    showSearch
                    loading={printersLoading}
                    placeholder={printers.length ? t('اختر طابعة الملصقات') : t('لا توجد طابعات مثبتة')}
                    options={printers.map((p) => ({
                      value: p.name,
                      label: p.isDefault ? t('{name} (الافتراضية)', { name: p.name }) : p.name,
                    }))}
                    style={{ width: '100%' }}
                  />
                  <Button
                    icon={<ReloadOutlined />}
                    loading={printersLoading}
                    onClick={onReloadPrinters}
                    title={t('تحديث قائمة الطابعات')}
                  />
                </Space.Compact>
              </LabelField>
              {savedPrinterMissing && (
                <Alert
                  type="warning"
                  showIcon
                  style={{ marginTop: 8 }}
                  message={t('الطابعة المحفوظة غير موصولة الآن')}
                  description={t('{name} غير موجودة في قائمة طابعات Windows — أعد توصيلها أو اختر طابعة أخرى.', {
                    name: value.printer,
                  })}
                />
              )}
            </Col>
            <Col xs={24} md={8}>
              <LabelField
                label={t('طريقة طباعة الملصقات')}
                extra={t('TSPL خام يرسل الملصق مباشرة إلى الطابعة ويتجاوز Chromium (موصى به).')}
                style={{ marginBottom: 10 }}
              >
                <Select
                  value={value.labelMode}
                  onChange={(v) => onChange({ labelMode: v === 'html' ? 'html' : 'tspl' })}
                  options={[
                    { value: 'tspl', label: t('TSPL خام (موصى به)') },
                    { value: 'html', label: t('HTML عبر تعريف Windows') },
                  ]}
                />
              </LabelField>
            </Col>
            <Col xs={12} md={8}>
              <LabelField
                label={t('دقة طابعة الملصقات')}
                extra={t('اختر الدقة المطابقة لطابعتك.')}
                style={{ marginBottom: 10 }}
              >
                <Select
                  value={value.labelDpi}
                  onChange={(v) => onChange({ labelDpi: Number(v) === 300 ? 300 : 203 })}
                  options={[
                    { value: 203, label: t('203 dpi (الشائع)') },
                    { value: 300, label: '300 dpi' },
                  ]}
                />
              </LabelField>
            </Col>
          </Row>
        </>
      )}
    </>
  )

  if (hideTitle) return <div>{body}</div>

  return (
    <Card title={t('المقاس والنسخ والباركود')} style={{ marginBottom: 16 }}>
      {body}
    </Card>
  )
}

export default LabelPrintSettingsFields
