import React, { useCallback, useEffect, useState } from 'react'
import { Button, Tag } from 'antd'
import { MobileOutlined, QrcodeOutlined } from '@ant-design/icons'
import { api, isWebMode } from '../../api/client'
import { isAdminUser, useAuthStore } from '../../stores/authStore'
import { t } from '../../../common/i18n'
import { PhoneConnectModal } from './PhoneConnectModal'
import type { PhoneStatus } from './phoneTypes'
import '../../styles/phone.css'

/**
 * بطاقة دائمة في الصفحة الرئيسية: الرابط موجود دائمًا بعد إغلاق شاشة الترحيب.
 * تظهر لمدير المحل على نسخة الحاسوب فقط.
 */
export const PhoneHomeCard: React.FC = () => {
  const user = useAuthStore((s) => s.user)
  const [status, setStatus] = useState<PhoneStatus | null>(null)
  const [open, setOpen] = useState(false)

  const enabled = !isWebMode() && isAdminUser(user) && !!api.phone

  const load = useCallback(async () => {
    if (!enabled) return
    try {
      setStatus((await api.phone.status()) as PhoneStatus)
    } catch {
      // الخادم قد يكون قيد التشغيل
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    void load()
    const off = api.phone.onChange(() => void load())
    return off
  }, [enabled, load])

  if (!enabled) return null

  const info = status?.info || null
  const ready = !!info && !!status?.firewall
  const link = status?.link || info?.url || ''

  return (
    <>
      <section className="phone-home-card">
        <div className="phone-home-main">
          <span className="phone-home-icon">
            <MobileOutlined />
          </span>
          <div className="phone-home-text">
            <div className="phone-home-title">{t('Vexnar على هاتفك')}</div>
            <div className="phone-home-sub">
              {status && !status.enabled ? (
                t('خادم الهاتف متوقف — افتح البطاقة لتشغيله')
              ) : info ? (
                <span dir="ltr" className="phone-home-link">
                  {link}
                </span>
              ) : (
                t('جارٍ تجهيز رابط الهاتف…')
              )}
            </div>
          </div>
        </div>
        <div className="phone-home-side">
          {status ? (
            <Tag color={!status.enabled ? 'red' : !info ? 'blue' : ready ? 'green' : 'orange'}>
              {!status.enabled
                ? t('متوقف')
                : !info
                  ? t('جارٍ التجهيز')
                  : ready
                    ? t('جاهز')
                    : t('ينقص إذن جدار الحماية')}
            </Tag>
          ) : null}
          <Button type="primary" icon={<QrcodeOutlined />} onClick={() => setOpen(true)}>
            {t('عرض QR')}
          </Button>
        </div>
      </section>

      <PhoneConnectModal open={open} onCancel={() => setOpen(false)} doneLabel={t('إغلاق')} />
    </>
  )
}

export default PhoneHomeCard
