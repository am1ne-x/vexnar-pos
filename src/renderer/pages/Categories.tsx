import React, { useEffect, useState } from 'react'
import { Table, Button, Modal, Form, Input, Space, Typography, message, Popconfirm } from 'antd'
import { lettersOnly, digitsOnly } from '../utils/inputFilter'
import { PlusOutlined, EditOutlined, DeleteOutlined, ReloadOutlined } from '@ant-design/icons'
import { api } from '../api/client'
import { t } from '../../common/i18n'
const { Title } = Typography
export const Categories: React.FC = () => {
  const [data, setData] = useState<Record<string, unknown>[]>([])
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null)
  const [form] = Form.useForm()
  const load = async () => { setLoading(true); try { const r = await api.categories.list() as unknown[] | { data: unknown[] }; setData(Array.isArray(r) ? r as never : ((r as { data: unknown[] }).data as never) || []) } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل')) } setLoading(false) }
  useEffect(() => { load() }, [])
  const save = async () => { const v = await form.validateFields(); try { if (editing) await api.categories.update(Number(editing.id), v); else await api.categories.create(v); message.success(t('تم الحفظ')); setOpen(false); setEditing(null); form.resetFields(); load() } catch (e: unknown) { message.error(e instanceof Error ? e.message : t('فشل')) } }
  return <div style={{ padding: 16 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}><Title level={4} style={{ margin: 0 }}>{t('الأقسام')}</Title><Space><Button icon={<ReloadOutlined />} loading={loading} onClick={load}>{t('تحديث')}</Button><Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditing(null); form.resetFields(); setOpen(true) }} style={{ background: '#4169e1', borderColor: '#4169e1' }}>{t('إضافة قسم')}</Button></Space></div>
    <Table rowKey="id" loading={loading} dataSource={data} columns={[
      { title: t('الاسم'), dataIndex: 'name' },
      { title: t('الوصف'), dataIndex: 'description', render: (v: string) => v || '-' },
      { title: t('إجراءات'), width: 160, render: (_: unknown, r: Record<string, unknown>) => <Space><Button size="small" icon={<EditOutlined />} onClick={() => { setEditing(r); form.setFieldsValue(r); setOpen(true) }} /><Popconfirm title={t('حذف؟')} onConfirm={async () => { await api.categories.delete(Number(r.id)); message.success(t('تم الحذف')); load() }}><Button size="small" danger icon={<DeleteOutlined />} /></Popconfirm></Space> },
    ] as never} />
    <Modal title={editing ? t('تعديل قسم') : t('إضافة قسم')} open={open} onOk={save} onCancel={() => { setOpen(false); setEditing(null) }} okText={t('حفظ')} cancelText={t('إلغاء')} okButtonProps={{ style: { background: '#4169e1', borderColor: '#4169e1' } }}><Form form={form} layout="vertical"><Form.Item name="name" label={t('الاسم')} rules={[{ required: true, message: t('مطلوب') }]} normalize={lettersOnly}><Input /></Form.Item><Form.Item name="description" label={t('الوصف')}><Input.TextArea rows={2} /></Form.Item></Form></Modal>
  </div>
}
export default Categories
