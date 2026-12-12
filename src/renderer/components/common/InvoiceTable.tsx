import React from 'react'
import { Table, InputNumber, Button, Popconfirm } from 'antd'
import { DeleteOutlined, PlusOutlined, MinusOutlined } from '@ant-design/icons'
import { Money } from './Money'
import type { CartItem } from '../../stores/cartStore'
import { t } from '../../../common/i18n'

interface Props {
  items: CartItem[]
  onQtyChange: (lineKey: string, qty: number) => void
  onRemove: (lineKey: string) => void
}

export const InvoiceTable: React.FC<Props> = ({ items, onQtyChange, onRemove }) => {
  const columns = [
    { title: '#', width: 40, render: (_: unknown, __: unknown, idx: number) => idx + 1 },
    {
      title: t('المنتج'),
      key: 'name',
      render: (_: unknown, r: CartItem) => (
        <div>
          <div style={{ fontWeight: 600 }}>{r.name}</div>
          {r.barcode && <div style={{ fontSize: 11, color: '#6b7280', direction: 'ltr' }}>{r.barcode}</div>}
        </div>
      ),
    },
    {
      title: t('الكمية'),
      width: 150,
      render: (_: unknown, r: CartItem) => (
        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <Button size="small" icon={<MinusOutlined />} onClick={() => onQtyChange(r.lineKey, Math.max(1, r.quantity - 1))} />
          <InputNumber min={1} max={r.available} value={r.quantity} onChange={(v) => onQtyChange(r.lineKey, Number(v) || 1)} size="small" style={{ width: 64 }} />
          <Button size="small" icon={<PlusOutlined />} onClick={() => onQtyChange(r.lineKey, Math.min(r.available, r.quantity + 1))} />
        </div>
      ),
    },
    { title: t('السعر'), width: 110, render: (_: unknown, r: CartItem) => <Money value={r.unitPrice} /> },
    {
      title: t('الإجمالي'),
      width: 120,
      render: (_: unknown, r: CartItem) => {
        const base = r.quantity * r.unitPrice
        const disc = r.discountType && r.discountValue ? (r.discountType === 'percent' ? (base * r.discountValue) / 100 : r.discountValue) : 0
        return <Money value={base - disc} strong />
      },
    },
    {
      title: '',
      width: 50,
      render: (_: unknown, r: CartItem) => (
        <Popconfirm title={t('حذف المنتج من الفاتورة؟')} onConfirm={() => onRemove(r.lineKey)} okText={t('حذف')} cancelText={t('إلغاء')}>
          <Button danger size="small" icon={<DeleteOutlined />} />
        </Popconfirm>
      ),
    },
  ]

  return <Table columns={columns as never} dataSource={items.map((x) => ({ ...x, key: x.lineKey }))} pagination={false} size="small" locale={{ emptyText: t('الفاتورة فارغة - ابدأ بإضافة منتجات') }} scroll={{ y: 340 }} />
}

