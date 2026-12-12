import React from 'react'
import { Input } from 'antd'
import { SearchOutlined, BarcodeOutlined } from '@ant-design/icons'
import { t } from '../../../common/i18n'

interface Props {
  value: string
  onChange: (v: string) => void
  onSearch: (v: string) => void
  placeholder?: string
  autoFocus?: boolean
  showBarcodeBtn?: boolean
  onBarcodeClick?: () => void
}

export const SearchBar: React.FC<Props> = ({ value, onChange, onSearch, placeholder = t('بحث بالاسم أو الباركود...'), autoFocus, showBarcodeBtn, onBarcodeClick }) => {
  return (
    <Input.Search
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onSearch={onSearch}
      placeholder={placeholder}
      allowClear
      autoFocus={autoFocus}
      enterButton={<><SearchOutlined /> {t('بحث')}</>}
      addonBefore={showBarcodeBtn ? <BarcodeOutlined onClick={onBarcodeClick} style={{ cursor: 'pointer' }} /> : undefined}
      size="large"
      style={{ borderRadius: 8 }}
    />
  )
}
