import React, { useState } from 'react'
import { Button, Input, Tag, message } from 'antd'
import { BarcodeOutlined, PlusOutlined } from '@ant-design/icons'
import { t } from '../../../common/i18n'

/** الحد الأقصى للباركودات الإضافية — يجب أن يطابق MAX_EXTRA_BARCODES في الخادم */
export const MAX_EXTRA_BARCODES = 10

interface ExtraBarcodesProps {
  value?: string[]
  onChange?: (next: string[]) => void
  /** الباركود الأساسي — لا يُسمح بتكراره في القائمة */
  primary?: string
  /** يتحقق من ملكية الباركود لمنتج آخر؛ يعيد اسم المالك أو null */
  checkCode?: (code: string) => Promise<string | null>
  disabled?: boolean
}

/**
 * قائمة باركودات إضافية للمنتج (باركود المورد، المصنع، الدفعة...).
 * الباركود الأساسي يبقى في الحقل الرئيسي، وكل هذه الباركودات تُعرّف نفس المنتج عند المسح.
 */
export const ExtraBarcodes: React.FC<ExtraBarcodesProps> = ({
  value,
  onChange,
  primary,
  checkCode,
  disabled,
}) => {
  const list = Array.isArray(value) ? value : []
  const [input, setInput] = useState('')
  const [checking, setChecking] = useState(false)

  const commit = (raw?: string) => {
    const code = String(raw ?? input ?? '').trim()
    if (!code) {
      message.warning(t('أدخل باركوداً أولاً'))
      return
    }
    if (code.length > 50) {
      message.warning(t('الباركود طويل جداً'))
      return
    }
    if (String(primary || '').trim() === code) {
      message.warning(t('هذا هو الباركود الأساسي'))
      return
    }
    if (list.includes(code)) {
      message.warning(t('هذا الباركود مضاف مسبقاً'))
      return
    }
    if (list.length >= MAX_EXTRA_BARCODES) {
      message.warning(t('الحد الأقصى {max} باركودات إضافية', { max: MAX_EXTRA_BARCODES }))
      return
    }

    const run = async () => {
      if (checkCode) {
        setChecking(true)
        try {
          const holder = await checkCode(code)
          if (holder) {
            message.error(t('هذا الباركود مستخدم بالفعل: {holder}', { holder }))
            return
          }
        } finally {
          setChecking(false)
        }
      }
      onChange?.([...list, code])
      setInput('')
      message.success(t('تمت إضافة الباركود: {code}', { code }))
    }
    void run()
  }

  const remove = (code: string) => {
    onChange?.(list.filter((c) => c !== code))
  }

  return (
    <div className="pf-extra-barcodes">
      <div className="pf-extra-head">
        <BarcodeOutlined />
        <span>{t('باركودات إضافية')}</span>
        <small>{list.length}/{MAX_EXTRA_BARCODES}</small>
      </div>

      <div className="pf-extra-list">
        {list.length === 0 && <span className="pf-extra-empty">{t('لا توجد باركودات إضافية')}</span>}
        {list.map((code) => (
          <Tag
            key={code}
            className="pf-extra-tag"
            dir="ltr"
            closable={!disabled}
            onClose={(e) => { e.preventDefault(); remove(code) }}
          >
            {code}
          </Tag>
        ))}
      </div>

      <div className="pf-extra-add">
        <Input
          dir="ltr"
          size="small"
          className="pf-extra-input"
          placeholder={t('أضف باركوداً آخر')}
          value={input}
          maxLength={50}
          disabled={disabled || list.length >= MAX_EXTRA_BARCODES}
          onChange={(e) => setInput(String(e.target.value || '').replace(/[^\d]/g, ''))}
          onPressEnter={() => commit()}
        />
        <Button
          size="small"
          icon={<PlusOutlined />}
          loading={checking}
          disabled={disabled || !input.trim() || list.length >= MAX_EXTRA_BARCODES}
          onClick={() => commit()}
        >
          {t('إضافة')}
        </Button>
      </div>
    </div>
  )
}

export default ExtraBarcodes
