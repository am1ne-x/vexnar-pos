import React from 'react'
import { Modal } from 'antd'
import { ExclamationCircleOutlined } from '@ant-design/icons'
import { getI18nLocale, t } from '../../../common/i18n'

export function confirmDelete(title: string, content: string, onOk: () => void) {
  Modal.confirm({
    title,
    content,
    icon: <ExclamationCircleOutlined style={{ color: '#ef4444' }} />,
    okText: t('تأكيد'),
    cancelText: t('إلغاء'),
    okButtonProps: { danger: true },
    onOk,
    direction: getI18nLocale() === 'ar' ? 'rtl' : 'ltr',
  })
}
export const ConfirmModal = Modal
