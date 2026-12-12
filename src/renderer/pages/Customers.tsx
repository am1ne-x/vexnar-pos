import React, { useEffect, useMemo, useState } from 'react'
import { currencySymbol } from '../stores/settingsStore'
import { Table, Button, Modal, Form, Input, Space, Typography, Drawer, Tag, InputNumber, message, Popconfirm } from 'antd'
import { lettersOnly, digitsOnly } from '../utils/inputFilter'
import { PlusOutlined, EditOutlined, DeleteOutlined, EyeOutlined, AppstoreOutlined, WarningOutlined, CheckCircleOutlined, SearchOutlined, ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { Money } from '../components/common/Money'
import { formatDate } from '../utils/format'
import { playSuccessSound } from '../utils/sound'
import { getI18nLocale, localeTag, t } from '../../common/i18n'
const { Title, Text } = Typography

type TabKey = 'all' | 'debt' | 'paid'

const num = (v: unknown): number => Number(v ?? 0)
const fmtInt = (v: unknown): string =>
  new Intl.NumberFormat(localeTag(getI18nLocale()), { maximumFractionDigits: 0 }).format(num(v))
const fmtDate = (v: unknown): string => {
  if (!v) return '-'
  try { return formatDate(String(v)) } catch { return String(v) }
}

const asArr = (r: unknown): Record<string, unknown>[] => {
  if (Array.isArray(r)) return r as Record<string, unknown>[]
  const d = (r as { data?: unknown })?.data
  return Array.isArray(d) ? (d as Record<string, unknown>[]) : []
}

export const Customers: React.FC = () => {
  const [data, setData] = useState<Record<string, unknown>[]>([])
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null)
  const [form] = Form.useForm()
  const [drawer, setDrawer] = useState<Record<string, unknown> | null>(null)
  const [statement, setStatement] = useState<Record<string, unknown> | null>(null)
  const [payOpen, setPayOpen] = useState(false)
  const [payForm] = Form.useForm()
  const [paySaleId, setPaySaleId] = useState<number | null>(null)
  const [tab, setTab] = useState<TabKey>('all')
  const [search, setSearch] = useState('')
  const load = async () => {
    setLoading(true)
    try {
      // الـ API يقبل حد أقصى 100 — نجلب كل الصفحات لتصحيح عدادات التبويبات
      const all: Record<string, unknown>[] = []
      let pg = 1
      for (;;) {
        const r = await api.customers.list({ limit: 100, page: pg })
        const arr = asArr(r)
        all.push(...arr)
        if (arr.length < 100 || all.length >= 1000) break
        pg += 1
      }
      setData(all)
    } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل')) }
    setLoading(false)
  }
  useEffect(() => { load() }, [])
  const save = async () => {
    const v = await form.validateFields()
    const base = { name: v.name, phone: v.phone, address: v.address }
    try {
      if (editing) await api.customers.update(Number(editing.id), base)
      else await api.customers.create({ ...base, opening_debt: Number(v.opening_debt ?? 0) })
      playSuccessSound(); message.success(t('تم الحفظ')); setOpen(false); setEditing(null); form.resetFields(); void load()
    } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل')) }
  }
  const openStatement = async (r: Record<string, unknown>) => { setDrawer(r); setStatement(null); try { const s = await api.customers.statement(Number(r.id)) as Record<string, unknown>; setStatement(s) } catch { setStatement(null) } }
  const openPay = (saleId?: number, presetAmount?: number) => {
    setPaySaleId(saleId ?? null)
    payForm.setFieldsValue({ amount: presetAmount ?? undefined, notes: saleId ? t('دفعة للفاتورة #{id}', { id: saleId }) : undefined })
    setPayOpen(true)
  }
  const closePay = () => { setPayOpen(false); setPaySaleId(null); payForm.resetFields() }
  const doPay = async () => {
    const v = await payForm.validateFields()
    try {
      await api.customers.pay(Number(drawer?.id), { ...v, sale_id: paySaleId ?? undefined })
      playSuccessSound()
      message.success(t('تم تسجيل الدفعة'))
      closePay(); openStatement(drawer!); load()
    } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل')) }
  }

  const kpis = useMemo(() => {
    const total = data.length
    const debtRows = data.filter((r) => num(r.debt) > 0)
    const paidRows = data.filter((r) => num(r.debt) <= 0)
    const totalDebt = data.reduce((s, r) => s + num(r.debt), 0)
    return { total, debtCount: debtRows.length, paidCount: paidRows.length, totalDebt }
  }, [data])

  const filtered = useMemo(() => {
    const q = search.trim()
    let rows = [...data]
    if (tab === 'debt') rows = rows.filter((r) => num(r.debt) > 0)
    else if (tab === 'paid') rows = rows.filter((r) => num(r.debt) <= 0)
    if (q) rows = rows.filter((r) => String(r.name || '').includes(q) || String(r.phone || '').includes(q) || String(r.address || '').includes(q))
    return rows
  }, [data, tab, search])

  const stmt = (statement || {}) as { sales?: Record<string, unknown>[]; payments?: Record<string, unknown>[]; summary?: { totalSales?: number } }
  const stmtSales = stmt.sales || []
  const stmtPayments = stmt.payments || []
  const stmtLastDeal = drawer?.last_deal as string | undefined
  const getSaleItems = (r: Record<string, unknown>): Record<string, unknown>[] =>
    Array.isArray(r.items) ? (r.items as Record<string, unknown>[]) : []
  const itemsPreview = (r: Record<string, unknown>): string => {
    const items = getSaleItems(r)
    if (!items.length) return '-'
    const names = items.slice(0, 2).map((it) => String(it.product_name ?? `#${it.product_id}`))
    const extra = items.length > 2 ? ` +${items.length - 2}` : ''
    return t('{n} أصناف: {items}', { n: items.length, items: `${names.join(t('، '))}${extra}` })
  }

  return <div className="page customers-page" style={{ padding: 16 }}>
    <div className="page-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
      <div>
        <Title level={4} style={{ margin: 0 }}>{t('الزبائن')}</Title>
        <Text type="secondary" style={{ fontSize: 12 }}>{t('إدارة الزبائن ومتابعة الديون والمستحقات')}</Text>
      </div>
      <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditing(null); form.resetFields(); setOpen(true) }} style={{ background: '#4169e1', borderColor: '#4169e1' }}>{t('إضافة زبون')}</Button>
    </div>

    {/* تبويبات الزبائن — نفس ستايل تبويبات الموردين */}
    <div className="stock-tabs">
      {([
        { key: 'all', title: t('جميع الزبائن'), value: fmtInt(kpis.total), color: '#1976d2', bg: '#e8f1fd', icon: <AppstoreOutlined /> },
        { key: 'debt', title: t('عليه دين'), value: fmtInt(kpis.debtCount), color: '#e53935', bg: '#fdecec', icon: <WarningOutlined /> },
        { key: 'paid', title: t('خالص الدفع'), value: fmtInt(kpis.paidCount), color: '#2e9e5b', bg: '#e6f6ec', icon: <CheckCircleOutlined /> },
      ] as const).map((t) => (
        <button
          key={t.key}
          className={`stock-tab${tab === t.key ? ' active' : ''}`}
          style={{ '--tc': t.color, '--tbg': t.bg } as React.CSSProperties}
          onClick={() => setTab(t.key as TabKey)}
        >
          <span className="stock-tab-bg">{t.icon}</span>
          <span className="stock-tab-row">
            <span className="stock-tab-badge">{t.icon}</span>
            <span>
              <span className="stock-tab-num">{t.value}</span>
              <span className="stock-tab-lbl">{t.title}</span>
            </span>
          </span>
          {tab === t.key && <span className="stock-tab-dot" />}
        </button>
      ))}
    </div>

    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
      <Space wrap className="filter-row">
        <Input placeholder={t('ابحث بالاسم أو الهاتف أو العنوان...')} value={search} onChange={(e) => setSearch(e.target.value)} prefix={<SearchOutlined />} allowClear style={{ width: 260 }} />
      </Space>
      <Space>
        <Text type="secondary" style={{ fontSize: 12 }}>{t('العدد: {n}', { n: filtered.length })}</Text>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={load}>{t('تحديث')}</Button>
      </Space>
    </div>

    <Table rowKey="id" loading={loading} dataSource={filtered} locale={{ emptyText: t('لا يوجد زبائن في هذا التبويب') }} scroll={{ x: 1150 }} columns={[
      { title: t('اسم الزبون'), dataIndex: 'name', fixed: 'right' as never, render: (v: string, r: Record<string, unknown>) => <>{v} {Number(r.id) === 1 && <Tag>{t('عام')}</Tag>}</> },
      { title: t('الهاتف'), dataIndex: 'phone', render: (v: string) => v || '-' },
      { title: t('العنوان'), dataIndex: 'address', render: (v: string) => v || '-' },
      { title: t('الدين المتبقي'), sorter: (a: Record<string, unknown>, b: Record<string, unknown>) => num(a.debt) - num(b.debt), render: (_: unknown, r: Record<string, unknown>) => <Tag color={Number(r.debt) > 0 ? 'red' : 'green'}><Money value={r.debt as number} /></Tag> },
      { title: t('آخر تعامل'), sorter: (a: Record<string, unknown>, b: Record<string, unknown>) => String(a.last_deal || '').localeCompare(String(b.last_deal || '')), render: (_: unknown, r: Record<string, unknown>) => <span style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{fmtDate(r.last_deal)}</span> },
      { title: t('إجراءات'), width: 220, fixed: 'left' as never, render: (_: unknown, r: Record<string, unknown>) => <Space><Button size="small" icon={<EyeOutlined />} onClick={() => openStatement(r)}>{t('كشف')}</Button><Button size="small" icon={<EditOutlined />} onClick={() => { setEditing(r); form.setFieldsValue(r); setOpen(true) }} />{Number(r.id) !== 1 && <Popconfirm title={t('حذف؟')} description={t('سيتم حذف الزبون ونقل فواتيره للزبون العام')} okButtonProps={{ style: { background: '#4169e1', borderColor: '#4169e1' } }} onConfirm={async () => { try { await api.customers.delete(Number(r.id)); message.success(t('تم حذف الزبون')); load() } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('تعذر الحذف')) } }}><Button size="small" danger icon={<DeleteOutlined />} /></Popconfirm>}</Space> },
    ] as never} />
    <Modal title={editing ? t('تعديل زبون') : t('إضافة زبون')} open={open} onOk={save} onCancel={() => { setOpen(false); setEditing(null) }} okText={t('حفظ')} cancelText={t('إلغاء')} okButtonProps={{ style: { background: '#4169e1', borderColor: '#4169e1' } }}><Form form={form} layout="vertical"><Form.Item name="name" label={t('الاسم')} rules={[{ required: true }]} normalize={lettersOnly}><Input /></Form.Item><Form.Item name="phone" label={t('الهاتف')} normalize={digitsOnly}><Input /></Form.Item><Form.Item name="address" label={t('العنوان')}><Input /></Form.Item>{!editing && <Form.Item name="opening_debt" label={t('رصيد دين ابتدائي')} tooltip={t('المبلغ السابق على الزبون قبل استعمال البرنامج (اختياري)')} initialValue={0}><InputNumber min={0} max={9999999999.99} precision={2} style={{ width: '100%' }} /></Form.Item>}</Form></Modal>
    <Drawer title={t('كشف حساب: {name}', { name: String(drawer?.name ?? '') })} open={!!drawer} onClose={() => { setDrawer(null); setStatement(null) }} width={720} extra={<Button type="primary" onClick={() => openPay()} style={{ background: '#4169e1', borderColor: '#4169e1' }}>+ {t('دفعة')}</Button>}>
      <Space direction="vertical" style={{ width: '100%' }} size={12}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div style={{ background: '#f5f3ff', borderRadius: 8, padding: 8 }}><div style={{ fontSize: 11, color: '#6b7280' }}>{t('الدين المتبقي')}</div><Money value={drawer?.debt as number} strong /></div>
          <div style={{ background: '#f5f3ff', borderRadius: 8, padding: 8 }}><div style={{ fontSize: 11, color: '#6b7280' }}>{t('تاريخ آخر تعامل')}</div><Text type="secondary">{fmtDate(stmtLastDeal)}</Text></div>
        </div>
        <div>
          <div style={{ fontWeight: 800, marginBottom: 6 }}>{t('قائمة المشتريات ({n})', { n: stmtSales.length })}</div>
          <Table rowKey="id" size="small" pagination={false} dataSource={stmtSales} locale={{ emptyText: t('لا فواتير') }}
            expandable={{
              expandedRowRender: (r: Record<string, unknown>) => {
                const items = getSaleItems(r)
                if (!items.length) return <Text type="secondary" style={{ fontSize: 12 }}>{t('لا أصناف مسجلة لهذه الفاتورة')}</Text>
                return <Space wrap size={[4, 4]}>{items.map((it, i) => <Tag key={i}>{String(it.product_name ?? `#${it.product_id}`)}</Tag>)}</Space>
              },
              rowExpandable: (r: Record<string, unknown>) => getSaleItems(r).length > 0,
              expandRowByClick: true,
            }}
            columns={[
            { title: t('الفاتورة'), dataIndex: 'invoice_number' },
            { title: t('الأصناف'), render: (_: unknown, r: Record<string, unknown>) => <span style={{ fontSize: 11, color: '#6b7280' }}>{itemsPreview(r)}</span> },
            { title: t('الإجمالي'), render: (_: unknown, r: Record<string, unknown>) => <Money value={r.final_amount as number} /> },
            { title: t('المدفوع'), render: (_: unknown, r: Record<string, unknown>) => <Money value={r.paid_amount as number} /> },
            { title: t('المتبقي'), render: (_: unknown, r: Record<string, unknown>) => <Money value={r.remaining_amount as number} /> },
            { title: t('التاريخ'), dataIndex: 'created_at', render: (v: string) => fmtDate(v) },
          ] as never} />
        </div>
        <div>
          <div style={{ fontWeight: 800, marginBottom: 6 }}>{t('الدفعات ({n})', { n: stmtPayments.length })}</div>
          <Table rowKey="id" size="small" pagination={false} dataSource={stmtPayments} locale={{ emptyText: t('لا دفعات') }} columns={[
            { title: t('المبلغ'), render: (_: unknown, r: Record<string, unknown>) => <Money value={r.amount as number} /> },
            { title: t('التاريخ'), dataIndex: 'payment_date', render: (v: string) => fmtDate(v) },
            { title: t('ملاحظات'), dataIndex: 'notes', render: (v: string) => v || '-' },
          ] as never} />
        </div>
      </Space>
    </Drawer>
    <Modal title={paySaleId ? t('دفعة للفاتورة #{id}', { id: paySaleId }) : t('دفعة من زبون')} open={payOpen} onOk={doPay} onCancel={closePay} okText={t('حفظ')} cancelText={t('إلغاء')} okButtonProps={{ style: { background: '#4169e1', borderColor: '#4169e1' } }}><Form form={payForm} layout="vertical"><Form.Item name="amount" label={t('المبلغ')} rules={[{ required: true }]}><InputNumber min={0.01} style={{ width: '100%' }} addonAfter={currencySymbol()} /></Form.Item><Form.Item name="notes" label={t('ملاحظات')}><Input.TextArea rows={2} /></Form.Item></Form></Modal>
  </div>
}
export default Customers
