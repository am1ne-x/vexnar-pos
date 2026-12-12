import React, { useEffect, useRef, useState } from 'react'
import { currencySymbol } from '../stores/settingsStore'
import { Table, Button, Modal, Form, Input, InputNumber, Select, DatePicker, Space, Typography, Tag, message, Popconfirm, Divider } from 'antd'
import { PlusOutlined, DeleteOutlined, ReloadOutlined, CalendarOutlined, HistoryOutlined, FundOutlined, AppstoreOutlined, TagsOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { Money } from '../components/common/Money'
import { formatDateOnly, formatTime } from '../utils/format'
import { t } from '../../common/i18n'
import dayjs from 'dayjs'
import type { Dayjs } from 'dayjs'
const { Title } = Typography

/** فترات تصفية المصاريف — نفس تبويبات قسم المشتريات */
type ExpensePeriod = 'today' | 'yesterday' | 'month' | 'year' | 'day' | 'all'

const expensePeriodRange = (period: ExpensePeriod, day?: Dayjs | null): { from?: string; to?: string } => {
  if (period === 'all') return {}
  const now = dayjs()
  if (period === 'day') {
    const d = day && day.isValid() ? day : now
    return { from: d.startOf('day').toISOString(), to: d.endOf('day').toISOString() }
  }
  if (period === 'yesterday') {
    const d = now.subtract(1, 'day')
    return { from: d.startOf('day').toISOString(), to: d.endOf('day').toISOString() }
  }
  const start = period === 'today' ? now.startOf('day') : period === 'month' ? now.startOf('month') : now.startOf('year')
  const end = period === 'today' ? now.endOf('day') : period === 'month' ? now.endOf('month') : now.endOf('year')
  return { from: start.toISOString(), to: end.toISOString() }
}

const asArr = (r: unknown): Record<string, unknown>[] => {
  if (Array.isArray(r)) return r as Record<string, unknown>[]
  const data = (r as { data?: unknown })?.data
  return Array.isArray(data) ? (data as Record<string, unknown>[]) : []
}

/** عدد العناصر الكلي من استجابة الخادم (pagination.total) مع احتياط للحالة المصفوفة */
const totalOf = (r: unknown): number => {
  const total = Number((r as { pagination?: { total?: unknown } })?.pagination?.total)
  return Number.isFinite(total) ? total : asArr(r).length
}

export const Expenses: React.FC = () => {
  const [data, setData] = useState<Record<string, unknown>[]>([])
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const [form] = Form.useForm()
  const [cats, setCats] = useState<Array<{ id: number; name: string }>>([])
  // إضافة فئة جديدة مباشرة من بطاقة المصروف
  const [catSearch, setCatSearch] = useState('')
  const [addingCat, setAddingCat] = useState(false)
  const [filterCat, setFilterCat] = useState<number | undefined>()
  // تصفية المصاريف: اليوم / أمس / الشهر / السنة / يوم محدد / كل الفترات
  const [period, setPeriod] = useState<ExpensePeriod>('all')
  const [filterDay, setFilterDay] = useState<Dayjs | null>(null)
  // عدّاد المصاريف لكل فترة (يظهر داخل بطاقات التبويبات)
  const [periodCounts, setPeriodCounts] = useState<Record<ExpensePeriod, number>>({
    today: 0, yesterday: 0, month: 0, year: 0, day: 0, all: 0,
  })
  const loadSeq = useRef(0)

  /** يجلب كل صفحات المصاريف المطابقة (حد 100 للطلب الواحد) حتى تكون العدادات والأرقام دقيقة */
  const load = async () => {
    const seq = ++loadSeq.current
    setLoading(true)
    const query = {
      ...expensePeriodRange(period, filterDay),
      ...(filterCat ? { category_id: filterCat } : {}),
    }
    try {
      const all: Record<string, unknown>[] = []
      let pg = 1
      for (;;) {
        const r = await api.expenses.list({ limit: 100, page: pg, ...query }) as unknown
        const arr = asArr(r)
        all.push(...arr)
        if (arr.length < 100 || all.length >= 500) break
        pg += 1
      }
      if (seq === loadSeq.current) setData(all)
    } catch (e: unknown) {
      if (seq === loadSeq.current) message.error(e instanceof Error ? e.message : t('فشل'))
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }

  const loadCats = async () => {
    try {
      const r = await api.expenses.categories()
      // الخادم يرجع كائنات {id, name} — نطبّعها دفاعيًا (الكائن الخام كان يكسر قائمة الفئة)
      const arr = Array.isArray(r) ? r : ((r as { data?: unknown[] })?.data || [])
      setCats(arr
        .map((c) => (c && typeof c === 'object'
          ? { id: Number((c as { id?: unknown }).id), name: String((c as { name?: unknown }).name ?? '') }
          : { id: 0, name: '' }))
        .filter((c) => c.id > 0 && c.name))
    } catch { /* تجاهل — تبقى الفئات السابقة */ }
  }

  /** إضافة فئة جديدة من داخل بطاقة المصروف واختيارها تلقائياً */
  const addCategory = async () => {
    const name = catSearch.trim()
    if (!name) return
    const existing = cats.find((c) => c.name.trim() === name)
    if (existing) {
      form.setFieldValue('category_id', existing.id)
      setCatSearch('')
      return
    }
    setAddingCat(true)
    try {
      const created = await api.expenses.createCategory({ name }) as { id?: number } | undefined
      await loadCats()
      if (created?.id) form.setFieldValue('category_id', Number(created.id))
      setCatSearch('')
      message.success(t('تمت إضافة الفئة'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل'))
    } finally {
      setAddingCat(false)
    }
  }

  /** عدّاد المصاريف لكل فترة — يظهر داخل بطاقات التبويبات (يحترم فلتر الفئة) */
  const loadPeriodCounts = async () => {
    const periods: ExpensePeriod[] = ['today', 'yesterday', 'month', 'year', 'day', 'all']
    const filters = filterCat ? { category_id: filterCat } : {}
    try {
      const entries = await Promise.all(periods.map(async (p) => {
        const r = await api.expenses.list({ limit: 1, page: 1, ...expensePeriodRange(p, filterDay), ...filters }) as unknown
        return [p, totalOf(r)] as const
      }))
      setPeriodCounts(Object.fromEntries(entries) as Record<ExpensePeriod, number>)
    } catch { /* لا نعطّل الصفحة إن فشل عدّ الفترات */ }
  }

  /** زر «تحديث»: يعيد جلب المصاريف وقائمة الفئات وعدادات الفترات معاً */
  const refreshAll = async () => { await Promise.all([load(), loadPeriodCounts(), loadCats()]) }

  useEffect(() => {
    void loadCats()
  }, [])
  // إعادة تحميل المصاريف عند تغيير الفترة أو اليوم أو الفئة
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [period, filterDay, filterCat])
  // إعادة حساب عدّادات الفترات عند تغيير اليوم أو الفئة
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void loadPeriodCounts() }, [filterDay, filterCat])

  /** مسح كل عوامل تصفية المصاريف */
  const clearFilters = () => {
    setPeriod('all')
    setFilterDay(null)
    setFilterCat(undefined)
  }

  const save = async () => {
    const v = await form.validateFields()
    try {
      await api.expenses.create({
        category_id: v.category_id ?? null,
        amount: v.amount,
        description: String(v.description || '').trim(),
        expense_date: v.date ? v.date.format('YYYY-MM-DD') : dayjs().format('YYYY-MM-DD'),
        notes: v.notes,
      })
      message.success(t('تمت الإضافة')); setOpen(false); form.resetFields(); setCatSearch(''); void load(); void loadPeriodCounts()
    } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل')) }
  }
  return <div className="page expenses-page" style={{ padding: 16 }}>
    <div className="page-head" style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}><Title level={4} style={{ margin: 0 }}>{t('المصاريف')}</Title><Space><Button icon={<ReloadOutlined />} loading={loading} onClick={() => void refreshAll()}>{t('تحديث')}</Button><Button type="primary" icon={<PlusOutlined />} onClick={() => { setCatSearch(''); form.setFieldValue('date', dayjs()); setOpen(true) }} style={{ background: '#4169e1', borderColor: '#4169e1' }}>{t('إضافة مصروف')}</Button></Space></div>

    {/* ── تبويبات فترات التصفية — نفس تبويبات قسم المشتريات ── */}
    <div className="stock-tabs pur-period-tabs">
      {([
        { key: 'today', title: t('اليوم'), sub: t('مصاريف اليوم'), color: '#1976d2', bg: '#e8f1fd', icon: <CalendarOutlined /> },
        { key: 'yesterday', title: t('أمس'), sub: t('مصاريف اليوم السابق'), color: '#6d28d9', bg: '#f1e8fd', icon: <HistoryOutlined /> },
        { key: 'month', title: t('هذا الشهر'), sub: t('مصاريف الشهر الحالي'), color: '#2e9e5b', bg: '#e6f6ec', icon: <FundOutlined /> },
        { key: 'year', title: t('هذه السنة'), sub: t('مصاريف السنة الحالية'), color: '#e8721d', bg: '#fdf1e7', icon: <CalendarOutlined /> },
        { key: 'day', title: t('يوم محدد'), sub: filterDay ? filterDay.format('YYYY-MM-DD') : t('اختر السنة/الشهر/اليوم'), color: '#0891b2', bg: '#e0f2fe', icon: <CalendarOutlined /> },
        { key: 'all', title: t('كل الفترات'), sub: t('بدون تصفية تاريخية'), color: '#475569', bg: '#eef2f7', icon: <AppstoreOutlined /> },
      ] as const).map((t) => (
        <button
          key={t.key}
          type="button"
          className={`stock-tab${period === t.key ? ' active' : ''}`}
          style={{ '--tc': t.color, '--tbg': t.bg } as React.CSSProperties}
          onClick={() => {
            const next = t.key as ExpensePeriod
            setPeriod(next)
            if (next === 'day' && !filterDay) setFilterDay(dayjs())
          }}
        >
          <span className="stock-tab-bg">{t.icon}</span>
          <span className="stock-tab-row">
            <span className="stock-tab-badge">{t.icon}</span>
            <span>
              <span className="stock-tab-num">
                {t.key === 'day' && !filterDay ? '—' : periodCounts[t.key].toLocaleString('en-US')}
              </span>
              <span className="stock-tab-lbl">{t.title}</span>
            </span>
          </span>
          <span className="stock-tab-sub">{t.sub}</span>
          {period === t.key && <span className="stock-tab-dot" />}
        </button>
      ))}
    </div>

    {/* ── شريط التصفية: التاريخ + الفئة ── */}
    <div className="pur-filter-bar">
      {period === 'day' && (
        <Space size={6}>
          <span className="pur-filter-lbl"><CalendarOutlined /> {t('التاريخ')}</span>
          <DatePicker
            value={filterDay}
            onChange={(d) => { setFilterDay(d); setPeriod('day') }}
            format="YYYY-MM-DD"
            placeholder={t('السنة-الشهر-اليوم')}
            allowClear={false}
            style={{ width: 165 }}
          />
        </Space>
      )}
      <span className="pur-filter-lbl"><TagsOutlined /> {t('الفئة')}</span>
      <Select placeholder={t('كل الفئات')} allowClear value={filterCat} onChange={(v) => setFilterCat(v ?? undefined)} style={{ width: 200 }} options={cats.map((c) => ({ value: c.id, label: c.name }))} />
      {(period !== 'all' || filterCat != null) && (
        <Button size="small" onClick={clearFilters}>{t('مسح التصفية')}</Button>
      )}
      <span className="pur-filter-count">
        {loading ? t('جارٍ تحميل المصاريف…') : t('عدد المصاريف المعروضة: {n}', { n: data.length })}
        {period === 'day' && filterDay ? t(' — يوم {date}', { date: filterDay.format('YYYY-MM-DD') }) : ''}
      </span>
    </div>

    <Table rowKey="id" loading={loading} dataSource={data} columns={[
      { title: t('التاريخ والوقت'), render: (_: unknown, r: Record<string, unknown>) => {
        const dateVal = String(r.expense_date || r.date || r.created_at || '')
        if (!dateVal) return '—'
        // الوقت الحقيقي للإدخال محفوظ في created_at (عمود expense_date تاريخ مجرد)
        const timeVal = r.created_at ? String(r.created_at) : ''
        const timeText = timeVal ? formatTime(timeVal) : ''
        return timeText ? `${formatDateOnly(dateVal)} — ${timeText}` : formatDateOnly(dateVal)
      } },
      { title: t('الفئة'), render: (_: unknown, r: Record<string, unknown>) => <Tag>{String(r.category_name ?? r.category ?? '—')}</Tag> },
      { title: t('الوصف'), dataIndex: 'description' },
      { title: t('المبلغ'), render: (_: unknown, r: Record<string, unknown>) => <Money value={r.amount as number} /> },
      { title: '', width: 80, render: (_: unknown, r: Record<string, unknown>) => <Popconfirm title={t('حذف؟')} onConfirm={async () => { await api.expenses.delete(Number(r.id)); message.success(t('حذف')); void load(); void loadPeriodCounts() }}><Button size="small" danger icon={<DeleteOutlined />} /></Popconfirm> },
    ] as never} />
    <Modal
      title={t('إضافة مصروف')}
      open={open}
      onOk={save}
      onCancel={() => { setOpen(false); setCatSearch('') }}
      okText={t('حفظ')}
      cancelText={t('إلغاء')}
      okButtonProps={{ style: { background: '#4169e1', borderColor: '#4169e1' } }}
    >
      <Form form={form} layout="vertical" initialValues={{ date: dayjs() }}>
        <Form.Item name="category_id" label={t('الفئة')} rules={[{ required: true, message: t('اختر الفئة') }]}>
          <Select
            placeholder={t('اختر الفئة أو أضف فئة جديدة')}
            showSearch
            optionFilterProp="label"
            searchValue={catSearch}
            onSearch={setCatSearch}
            onChange={() => setCatSearch('')}
            options={cats.map((c) => ({ value: c.id, label: c.name }))}
            dropdownRender={(menu) => (
              <>
                {menu}
                <Divider style={{ margin: '8px 0' }} />
                <div style={{ display: 'flex', gap: 6, padding: '0 8px 8px' }}>
                  <Input
                    value={catSearch}
                    onChange={(e) => setCatSearch(e.target.value)}
                    placeholder={t('اسم الفئة الجديدة')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        e.stopPropagation()
                        void addCategory()
                      }
                    }}
                  />
                  <Button type="primary" icon={<PlusOutlined />} loading={addingCat} onClick={() => void addCategory()}>
                    {t('إضافة')}
                  </Button>
                </div>
              </>
            )}
          />
        </Form.Item>
        <Form.Item name="amount" label={t('المبلغ')} rules={[{ required: true }]}><InputNumber min={0.01} style={{ width: '100%' }} addonAfter={currencySymbol()} /></Form.Item>
        <Form.Item name="description" label={t('الوصف')} rules={[{ required: true, message: t('الوصف مطلوب') }]}><Input.TextArea rows={2} /></Form.Item>
        <Form.Item name="date" label={t('التاريخ')}><DatePicker style={{ width: '100%' }} /></Form.Item>
      </Form>
    </Modal>
  </div>
}
export default Expenses
