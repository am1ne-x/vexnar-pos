import React, { useRef, useEffect } from 'react'
import { Input, Button, Space } from 'antd'
import { BarcodeOutlined } from '@ant-design/icons'
import { t } from '../../../common/i18n'

interface Props {
  value: string
  onChange: (v: string) => void
  onScan: (v: string) => void
  placeholder?: string
  autoFocus?: boolean
}

export const BarcodeInput: React.FC<Props> = ({ value, onChange, onScan, placeholder = t('امسح الباركود أو اكتب الاسم...'), autoFocus }) => {
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])

  return (
    <Space.Compact style={{ width: '100%' }}>
      <Input
        ref={ref as never}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onPressEnter={() => onScan(value.trim())}
        placeholder={placeholder}
        size="large"
        allowClear
        prefix={<BarcodeOutlined style={{ color: '#7c3aed' }} />}
        style={{ flex: 1 }}
      />
      <Button size="large" type="primary" onClick={() => onScan(value.trim())} icon={<BarcodeOutlined />}>
        {t('بحث')}
      </Button>
    </Space.Compact>
  )
}
