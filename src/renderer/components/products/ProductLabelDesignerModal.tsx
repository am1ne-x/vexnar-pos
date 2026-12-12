import React, { useEffect, useState } from 'react'
import { Alert, Button, Modal, Popconfirm, message } from 'antd'
import { BgColorsOutlined, ReloadOutlined, SaveOutlined } from '@ant-design/icons'
import { api } from '../../api/client'
import type { BarcodeFormatPref, LabelData } from '../../utils/labelPrint'
import type { SavedLabelConfig } from '../../utils/labelSettings'
import { PRODUCT_LABEL_CONFIG_VERSION, type ProductLabelConfig } from '../../../common/utils/labelConfig'
import type { LabelTemplate } from '../../../common/utils/labelTemplate'
import { LabelDesigner } from '../labels/LabelDesigner'
import { t } from '../../../common/i18n'
import type { Locale } from '../../../common/i18n'

const ROYAL = '#1f5fbf'

interface Props {
  open: boolean
  /** 0 = منتج لم يُحفظ بعد، فلا يمكن حفظ تخصيص له */
  productId: number
  productName: string
  /** بيانات المنتج الحقيقية لمعاينة الملصق */
  labelData: LabelData
  /** إعدادات الملصق العامة المحفوظة في قسم الإعدادات */
  globalConfig: SavedLabelConfig
  /** صيغة باركود بطاقة المنتج — تُستخدم في المعاينة */
  productFormatPref: BarcodeFormatPref
  currency: string
  locale: Locale
  /** null = المنتج يستخدم إعدادات الملصق العامة */
  currentConfig: ProductLabelConfig | null
  onClose: () => void
  onSaved: (config: ProductLabelConfig | null) => void
}

function cloneTemplate<T>(template: T): T {
  return JSON.parse(JSON.stringify(template)) as T
}

/**
 * نافذة تخصيص ملصق منتج واحد — المصمم الكامل فقط.
 * التصميم (المواضع والخطوط والألوان وإظهار الكتل) خاص بهذا المنتج،
 * بينما المقاس وعدد النسخ وصيغة الباركود تتبع إعدادات الملصقات العامة.
 */
export const ProductLabelDesignerModal: React.FC<Props> = ({
  open,
  productId,
  productName,
  labelData,
  globalConfig,
  productFormatPref,
  currency,
  locale,
  currentConfig,
  onClose,
  onSaved,
}) => {
  const [template, setTemplate] = useState<LabelTemplate>(() => cloneTemplate(currentConfig?.template ?? globalConfig.template))
  const [saving, setSaving] = useState(false)
  const [clearing, setClearing] = useState(false)

  // إعادة الضبط عند كل فتح أو تغيّر في التخصيص المحفوظ
  useEffect(() => {
    if (!open) return
    setTemplate(cloneTemplate(currentConfig?.template ?? globalConfig.template))
  }, [open, currentConfig, globalConfig.template])

  // المقاس الفعلي بعد الحفظ هو المقاس العام، لأن تخصيص المنتج لا يخزّن مقاساً
  const size = globalConfig.size
  const formatPref: BarcodeFormatPref = productFormatPref

  const save = async () => {
    if (!productId) {
      message.warning(t('احفظ المنتج أولاً ثم خصّص ملصقه'))
      return
    }
    setSaving(true)
    try {
      const config: ProductLabelConfig = {
        version: PRODUCT_LABEL_CONFIG_VERSION,
        template,
        // المقاس والنسخ من الإعدادات العامة، وصيغة الباركود تُحل من باركود المنتج
        sizeKey: null,
        widthMm: null,
        heightMm: null,
        copies: null,
        barcodeFormat: 'auto',
      }
      const saved = (await api.products.setLabelConfig(productId, config)) as ProductLabelConfig | null
      onSaved(saved ?? config)
      message.success(t('تم حفظ قالب ملصق المنتج'))
      onClose()
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('تعذر حفظ قالب الملصق'))
    } finally {
      setSaving(false)
    }
  }

  const clearCustom = async () => {
    if (!productId) return
    setClearing(true)
    try {
      await api.products.setLabelConfig(productId, null)
      onSaved(null)
      message.success(t('عاد المنتج إلى القالب العام'))
      onClose()
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('تعذر حفظ قالب الملصق'))
    } finally {
      setClearing(false)
    }
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={1180}
      destroyOnClose
      title={<span><BgColorsOutlined style={{ marginInlineEnd: 8, color: ROYAL }} />{t('تخصيص ملصق: {name}', { name: productName })}</span>}
      footer={[
        ...(currentConfig
          ? [
              <Popconfirm
                key="clear"
                title={t('إعادة المنتج إلى القالب العام؟')}
                description={t('سيُحذف تصميم هذا المنتج ويعود لتصميم الإعدادات العامة.')}
                okText={t('نعم، أعد')}
                cancelText={t('إلغاء')}
                onConfirm={() => void clearCustom()}
                disabled={!productId || saving}
              >
                <Button icon={<ReloadOutlined />} loading={clearing} disabled={!productId || saving}>
                  {t('إعادة للقالب العام')}
                </Button>
              </Popconfirm>,
            ]
          : []),
        <Button key="cancel" onClick={onClose}>{t('إلغاء')}</Button>,
        <Button key="save" type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void save()} style={{ background: ROYAL, borderColor: ROYAL }}>
          {t('حفظ قالب المنتج')}
        </Button>,
      ]}
    >
      <div style={{ maxHeight: '70vh', overflowY: 'auto', paddingInlineEnd: 4 }}>
        {!productId && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 12 }}
            message={t('احفظ المنتج أولاً')}
            description={t('تخصيص الملصق يخصّ منتجاً محفوظاً؛ احفظ بطاقة المنتج أو اضغط «طباعة ملصق الباركود» ثم أعد فتح النافذة.')}
          />
        )}

        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message={t('قالب خاص بهذا المنتج')}
          description={t('صمّم ملصق هذا المنتج كما تريد. المقاس وعدد النسخ وصيغة الباركود تتبع إعدادات الملصقات العامة، وتعديلك هنا لا يمس المنتجات الأخرى.')}
        />

        <LabelDesigner
          template={template}
          onChange={setTemplate}
          size={size}
          data={labelData}
          locale={locale}
          currency={currency}
          formatPref={formatPref}
        />
      </div>
    </Modal>
  )
}

export default ProductLabelDesignerModal
