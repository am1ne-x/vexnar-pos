import React from 'react'
import { Card, Tag } from 'antd'
import { Money } from './Money'
import { ExpiryTag } from './ExpiryTag'
import { t } from '../../../common/i18n'

interface Props {
  id?: number // m6: اختياري - غير مستخدم للعرض
  name: string
  imagePath?: string
  salePrice: number
  quantity: number
  minQuantity?: number
  barcode?: string
  expiryDate?: string
  onClick?: () => void
}

export const ProductCard: React.FC<Props> = ({ name, imagePath, salePrice, quantity, minQuantity, barcode, expiryDate, onClick }) => {
  const low = minQuantity != null && minQuantity > 0 && quantity <= minQuantity
  return (
    <Card
      hoverable
      onClick={onClick}
      size="small"
      style={{ borderRadius: 10, overflow: 'hidden', borderColor: low ? '#fecaca' : '#ede9fe', background: low ? '#fff5f5' : '#fff' }}
      styles={{ body: { padding: 10 } }}
      cover={
        <div style={{ height: 88, background: '#f5f3ff', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
          {imagePath ? <img src={imagePath} alt={name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span style={{ fontSize: 28 }}>📦</span>}
        </div>
      }
    >
      <div style={{ fontWeight: 700, fontSize: 13, lineHeight: 1.35, minHeight: 32, maxHeight: 36, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere', wordBreak: 'break-word' }}>{name}</div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 6, minWidth: 0 }}>
        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '1 1 auto' }}><Money value={salePrice} strong color="#7c3aed" /></span>
        <Tag color={quantity === 0 ? 'error' : low ? 'warning' : 'success'} style={{ margin: 0, fontSize: 11, flexShrink: 0, maxWidth: '100%' }}>{t('{count} متوفر', { count: quantity })}</Tag>
      </div>
      {barcode && <div style={{ fontSize: 11, color: '#6b7280', marginTop: 4, direction: 'ltr', textAlign: 'right', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>{barcode}</div>}
      {expiryDate && <div style={{ marginTop: 4 }}><ExpiryTag expiry={expiryDate} /></div>}
    </Card>
  )
}
