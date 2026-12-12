import React, { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Spin, Switch, Tag, message } from 'antd'
import {
  CheckCircleFilled,
  CopyOutlined,
  ExclamationCircleFilled,
  MobileOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  WifiOutlined,
} from '@ant-design/icons'
import { api } from '../../api/client'
import { t } from '../../../common/i18n'
import { phoneErrorText, type PhoneStatus } from '../phone/phoneTypes'

/**
 * بطاقة «الهاتف» في الإعدادات.
 *
 * تعرض حالة خادم الهاتف، رابط الفتح، رمز QR، وحالة جدار الحماية،
 * وتشرح خطوات تثبيت شهادة الهاتف مرة واحدة لتعمل الكاميرا.
 * تظهر في نسخة الحاسوب فقط (قسم الإعدادات محجوب عن الهاتف).
 */

export const PhoneSettingsTab: React.FC = () => {
  const [status, setStatus] = useState<PhoneStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<'' | 'toggle' | 'refresh' | 'firewall'>('')
  const [error, setError] = useState('')

  // الجسر متاح في Electron فقط — الحماية تمنع انهيار الاختبارات/الوضع الويب
  const available = !!api.phone

  const load = useCallback(async () => {
    if (!api.phone) {
      setLoading(false)
      return
    }
    try {
      const next = (await api.phone.status()) as PhoneStatus
      setStatus(next)
      setError('')
    } catch (err) {
      setError(phoneErrorText(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!available) {
      setLoading(false)
      return
    }
    void load()
    const off = api.phone.onChange(() => void load())
    return off
  }, [available, load])

  const toggle = async (enabled: boolean) => {
    setBusy('toggle')
    try {
      const next = (await api.phone.setEnabled(enabled)) as PhoneStatus
      setStatus(next)
      setError('')
    } catch (err) {
      message.error(phoneErrorText(err))
    } finally {
      setBusy('')
    }
  }

  const refresh = async () => {
    setBusy('refresh')
    try {
      const next = (await api.phone.refresh()) as PhoneStatus
      setStatus(next)
      setError('')
    } catch (err) {
      message.error(phoneErrorText(err))
    } finally {
      setBusy('')
    }
  }

  const allowFirewall = async () => {
    setBusy('firewall')
    try {
      const next = (await api.phone.allowFirewall()) as PhoneStatus
      setStatus(next)
      if (!next.firewall) {
        message.warning(t('لم يُمنح الإذن. جرّب مرة أخرى واختر «نعم» في نافذة ويندوز.'))
      } else {
        message.success(t('تم السماح بالاتصال من الهاتف.'))
      }
    } catch (err) {
      message.error(phoneErrorText(err))
    } finally {
      setBusy('')
    }
  }

  const copyLink = async () => {
    const value = status?.link || status?.info?.url
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      message.success(t('تم نسخ الرابط.'))
    } catch {
      message.warning(t('تعذر النسخ — انسخ الرابط يدويًا.'))
    }
  }

  if (!available) return null

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 30 }}>
        <Spin />
      </div>
    )
  }

  if (error && !status) {
    return (
      <Alert
        type="error"
        showIcon
        message={t('تعذر قراءة حالة الهاتف')}
        description={error}
        action={<Button onClick={() => void load()}>{t('إعادة المحاولة')}</Button>}
      />
    )
  }

  const enabled = status?.enabled !== false
  const info = status?.info || null
  const running = !!info
  const firewall = !!status?.firewall
  const ready = running && firewall

  return (
    <div className="phone-tab">
      <section className="settings-group">
        <div className="settings-group-title">{t('تشغيل البرنامج على الهاتف')}</div>
        <div className="settings-row">
          <div className="settings-row-text">
            <div className="settings-row-label">
              <MobileOutlined style={{ marginInlineEnd: 8 }} />
              {t('خادم الهاتف')}
            </div>
            <div className="settings-row-desc">
              {t('يفتح صاحب المحل البرنامج من متصفح الهاتف على نفس شبكة Wi-Fi، بلا تثبيت تطبيق.')}
            </div>
          </div>
          <div className="settings-row-control">
            <Switch
              checked={enabled}
              loading={busy === 'toggle'}
              onChange={(value) => void toggle(value)}
              disabled={!!busy && busy !== 'toggle'}
            />
          </div>
        </div>

        {enabled ? (
          <div className="settings-row">
            <div className="settings-row-text">
              <div className="settings-row-label">{t('الحالة')}</div>
              <div className="settings-row-desc">
                {running ? t('الخادم يعمل على هذا الحاسوب.') : t('الخادم متوقف — أعد المحاولة أو تحقق من السجل.')}
              </div>
            </div>
            <div className="settings-row-control" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Tag
                color={running ? (ready ? 'green' : 'orange') : 'red'}
                icon={running ? <CheckCircleFilled /> : <ExclamationCircleFilled />}
              >
                {running ? (ready ? t('جاهز للهاتف') : t('يعمل — ينقص إذن الجدار')) : t('متوقف')}
              </Tag>
              <Button size="small" icon={<ReloadOutlined />} loading={busy === 'refresh'} onClick={() => void refresh()}>
                {t('تحديث')}
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      {enabled && running ? (
        <>
          <section className="settings-group">
            <div className="settings-group-title">{t('رابط الهاتف')}</div>
            <div className="phone-link-row">
              <code dir="ltr" className="phone-link">
                {status?.link || info?.url}
              </code>
              <Button size="small" icon={<CopyOutlined />} onClick={() => void copyLink()}>
                {t('نسخ')}
              </Button>
            </div>
            <div className="phone-hint">
              {info?.protocol === 'https'
                ? t('افتح الرابط من متصفح الهاتف بعد وصله بنفس الشبكة. رابط الإعداد يشرح تثبيت الشهادة.')
                : t('يعمل الهاتف بدون HTTPS الآن: كل الوظائف تعمل إلا كاميرا مسح الباركود.')}
            </div>

            {status?.qr ? (
              <div className="phone-qr-wrap">
                <img className="phone-qr" src={status.qr} alt={t('رمز QR لفتح البرنامج على الهاتف')} />
                <div className="phone-qr-text">
                  <b>{t('امسح الرمز بكاميرا الهاتف')}</b>
                  <span>{t('يفتح صفحة الإعداد أولًا، ثم البرنامج. احفظ الصفحة على الشاشة الرئيسية للوصول السريع.')}</span>
                </div>
              </div>
            ) : null}
          </section>

          <section className="settings-group">
            <div className="settings-group-title">
              <WifiOutlined style={{ marginInlineEnd: 6 }} />
              {t('جدار الحماية')}
            </div>
            <div className="settings-row">
              <div className="settings-row-text">
                <div className="settings-row-label">
                  {firewall ? t('مسموح من الشبكة المحلية') : t('ممنوع من الشبكة المحلية')}
                </div>
                <div className="settings-row-desc">
                  {firewall
                    ? t('ويندوز يسمح للهاتف بالوصول إلى البرنامج على هذه الشبكة.')
                    : t('ويندوز يمنع اتصال الهاتف حاليًا. يحتاج السماح موافقة مدير مرة واحدة فقط.')}
                </div>
              </div>
              <div className="settings-row-control">
                <Button
                  type={firewall ? 'default' : 'primary'}
                  loading={busy === 'firewall'}
                  onClick={() => void allowFirewall()}
                  disabled={firewall}
                >
                  {firewall ? t('مسموح') : t('السماح من جدار الحماية')}
                </Button>
              </div>
            </div>
          </section>

          <section className="settings-group">
            <div className="settings-group-title">
              <SafetyCertificateOutlined style={{ marginInlineEnd: 6 }} />
              {t('شهادة الهاتف (للكاميرا)')}
            </div>
            <div className="phone-hint" style={{ marginBottom: 10 }}>
              {t('تُثبَّت مرة واحدة على كل هاتف من صفحة الإعداد، وتبقى صالحة حتى لو تغيّر عنوان الشبكة.')}
            </div>
            <ol className="phone-steps">
              <li>{t('امسح رمز QR أو اكتب الرابط في متصفح الهاتف.')}</li>
              <li>{t('اضغط «تحميل شهادة الهاتف» ثم اتبع خطوات أندرويد أو آيفون في الصفحة.')}</li>
              <li>{t('ارجع إلى صفحة الإعداد واضغط «فتح Vexnar»، ثم سجّل الدخول.')}</li>
            </ol>
            {!status?.certReady ? (
              <Alert
                type="warning"
                showIcon
                message={t('الشهادة غير جاهزة')}
                description={t('تعذر توليد شهادة HTTPS على هذا الجهاز. بقية الوظائف تعمل، لكن مسح الباركود بالكاميرا لن يعمل.')}
              />
            ) : null}
          </section>

          <section className="settings-group">
            <div className="settings-group-title">{t('عنوان الحاسوب على الشبكة')}</div>
            {status?.ips?.length ? (
              <div className="phone-ips">
                {status.ips.map((item) => (
                  <span key={item.address} className="phone-ip">
                    <b dir="ltr">{item.address}</b>
                    <em>{item.name}</em>
                    {item.preferred ? <em style={{ color: '#0f766e', fontWeight: 700 }}>{t('المستخدم')}</em> : null}
                  </span>
                ))}
              </div>
            ) : (
              <div className="phone-hint">{t('لا توجد شبكة محلية موصولة. وصّل الحاسوب بالواي فاي أو الكابل.')}</div>
            )}
            <div className="phone-hint">
              {t('للحصول على رابط ثابت لا يتغيّر، ثبّت عنوان الجهاز من إعدادات الراوتر (DHCP Reservation).')}
            </div>
          </section>

          {error ? <Alert type="error" showIcon message={error} /> : null}

          <div className="settings-hint">
            {t('يجب أن يبقى البرنامج مفتوحًا على الحاسوب ليعمل الهاتف. قسم الإعدادات يظهر على الحاسوب فقط.')}
          </div>
        </>
      ) : null}
    </div>
  )
}

export default PhoneSettingsTab

