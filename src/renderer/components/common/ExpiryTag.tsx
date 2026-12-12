import React from 'react'
import { Tag } from 'antd'
import { isExpired, isNearExpiry } from '../../utils/format'
import { t } from '../../../common/i18n'

export const ExpiryTag: React.FC<{ expiry?: string | null }> = ({ expiry }) => {
  if (!expiry) return <Tag color="default">{t('بدون صلاحية')}</Tag>
  if (isExpired(expiry)) return <Tag color="error">{t('منتهي')}</Tag>
  if (isNearExpiry(expiry, 7)) return <Tag color="warning">{t('ينتهي قريباً')}</Tag>
  return <Tag color="success">{new Date(expiry).toLocaleDateString('ar-DZ')}</Tag>
}
