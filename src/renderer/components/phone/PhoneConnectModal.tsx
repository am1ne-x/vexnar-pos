import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Button, Modal, Spin, Tag, message } from 'antd'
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
import { phoneErrorText, type PhoneStatus } from './phoneTypes'
import '../../styles/phone.css'

/**
 * شاشة «Vexnar على هاتفك»: تُستخدم في أول تشغيل وفي بطاقة الصفحة الرئيسية.
 * تجمع كل ما يحتاجه صاحب المحل: حالة الخادم، إذن الجدار، QR، والخطوات.
 */

interface Props {
  open: boolean
  /** إغلاق دون أي إجراء إضافي */
  onCancel: () => void
  /** بعد الضغط على «تم» (أو إغلاق الشاشة الأولى) */
  onDone?: () => void
  /** نص الزر الأساسي */
  doneLabel?: string
}

export const PhoneConnectModal: React.FC<Props> = ({ open, onCancel, onDone, doneLabel }) => {
  const [status, setStatus] = useState<PhoneStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<'' | 'firewall' | 'refresh' | 'enable'>('')
  const [error, setError] = useState('')
  const attempts = useRef(0)
  const timer = useRef<number | null>(null)

  const clearTimer = () => {
    if (timer.current) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }

  const fetchStatus = useCallback(async (silent = false) => {
    if (!api.phone) return null
    if (!silent) setLoading(true)
    try {
      const next = (await api.phone.status()) as PhoneStatus
      setStatus(next)
      setError('')
      return next
    } catch (err) {
      setError(phoneErrorText(err))
      return null
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  // عند الفتح: اجلب الحالة، وأعد المحاولة بهدوء حتى يجهز الخادم (يقلع بعد ثوانٍ من البرنامج)
  useEffect(() => {
    if (!open) {
      attempts.current = 0
      clearTimer()
      return
    }
    let cancelled = false
    const run = async () => {
      const next = await fetchStatus(attempts.current === 0)
      if (cancelled) return
      attempts.current += 1
      const ready = !!next?.info
      if (!ready && attempts.current < 15) {
        timer.current = window.setTimeout(run, 2000)
      }
    }
    void run()
    return () => {
      cancelled = true
      clearTimer()
    }
  }, [open, fetchStatus])

  useEffect(() => () => clearTimer(), [])

  const allowFirewall = async () => {
    if (!api.phone) return
    setBusy('firewall')
    try {
      const next = (await api.phone.allowFirewall()) as PhoneStatus
      setStatus(next)
      if (!next.firewall) {
        message.warning(t('لم يُمنح الإذن. أعد المحاولة واختر «نعم» في نافذة ويندوز.'))
      } else {
        message.success(t('تم السماح بالاتصال من الهاتف.'))
      }
    } catch (err) {
      message.error(phoneErrorText(err))
    } finally {
      setBusy('')
    }
  }

  const enableServer = async () => {
    if (!api.phone) return
    setBusy('enable')
    try {
      const next = (await api.phone.setEnabled(true)) as PhoneStatus
      setStatus(next)
      attempts.current = 0
      if (!next.info) {
        message.info(t('جارٍ تشغيل الخادم…'))
        window.setTimeout(() => void fetchStatus(true), 2500)
      }
    } catch (err) {
      message.error(phoneErrorText(err))
    } finally {
      setBusy('')
    }
  }

  const refresh = async () => {
    if (!api.phone) return
    setBusy('refresh')
    try {
      const next = (await api.phone.refresh()) as PhoneStatus
      setStatus(next)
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

  const finish = () => {
    onDone?.()
    onCancel()
  }

  const enabled = status?.enabled !== false
  const info = status?.info || null
  const running = !!info
  const firewall = !!status?.firewall
  const ready = running && firewall

  return (
    <Modal
      open={open}
      onCancel={() => {
        onDone?.()
        onCancel()
      }}
      footer={null}
      centered
      width={580}
      title={
        <span className="phone-modal-title">
          <MobileOutlined /> {t('شغّل Vexnar على هاتفك')}
        </span>
      }
    >
      <div className="phone-modal">
        <p className="phone-modal-lead">
          {t('نفس البرنامج من متصفح الهاتف، داخل شبكة المحل. لا يحتاج إنترنت ولا تثبيت تطبيق.')}
        </p>

        {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} /> : null}

        {!enabled ? (
          <Alert
            type="warning"
            showIcon
            message={t('خادم الهاتف متوقف')}
            description={t('شغّله ليعمل البرنامج على الهاتف بنفس بيانات الحاسوب.')}
            action={
              <Button type="primary" loading={busy === 'enable'} onClick={() => void enableServer()}>
                {t('تشغيل')}
              </Button>
            }
          />
        ) : loading && !status ? (
          <div className="phone-modal-center">
            <Spin />
            <span>{t('جارٍ تجهيز خادم الهاتف…')}</span>
          </div>
        ) : !running ? (
          <div className="phone-modal-center">
            <Spin />
            <span>{t('جارٍ تجهيز خادم الهاتف…')}</span>
            <Button size="small" icon={<ReloadOutlined />} loading={busy === 'refresh'} onClick={() => void refresh()}>
              {t('تحديث')}
            </Button>
          </div>
        ) : (
          <>
            <div className="phone-modal-status">
              <Tag
                color={ready ? 'green' : 'orange'}
                icon={ready ? <CheckCircleFilled /> : <ExclamationCircleFilled />}
              >
                {ready ? t('جاهز للاتصال من الهاتف') : t('يعمل — ينقص إذن جدار الحماية')}
              </Tag>
              <Button size="small" icon={<ReloadOutlined />} loading={busy === 'refresh'} onClick={() => void refresh()}>
                {t('تحديث')}
              </Button>
            </div>

            {!firewall ? (
              <Alert
                type="warning"
                showIcon
                className="phone-modal-alert"
                message={t('السماح من جدار الحماية')}
                description={t('بدون هذا الإذن لن يستطيع الهاتف الوصول إلى البرنامج. موافقة مدير مرة واحدة فقط.')}
                action={
                  <Button type="primary" loading={busy === 'firewall'} onClick={() => void allowFirewall()}>
                    {t('السماح')}
                  </Button>
                }
              />
            ) : null}

            <div className="phone-modal-qrbox">
              {status?.qr ? (
                <img className="phone-modal-qr" src={status.qr} alt={t('رمز QR لفتح البرنامج على الهاتف')} />
              ) : (
                <div className="phone-modal-qr phone-modal-qr-empty">{t('QR غير متاح')}</div>
              )}
              <ol className="phone-modal-steps">
                <li>{t('وصّل الهاتف بنفس شبكة Wi-Fi الخاصة بالحاسوب.')}</li>
                <li>{t('امسح رمز QR بكاميرا الهاتف، أو اكتب الرابط في المتصفح.')}</li>
                <li>{t('من صفحة الإعداد: ثبّت شهادة الهاتف (للكاميرا) ثم افتح Vexnar.')}</li>
                <li>{t('سجّل الدخول باسم المستخدم وكلمة المرور نفسيهما.')}</li>
              </ol>
            </div>

            <div className="phone-modal-linkrow">
              <code dir="ltr">{status?.link || info?.url}</code>
              <Button size="small" icon={<CopyOutlined />} onClick={() => void copyLink()}>
                {t('نسخ')}
              </Button>
            </div>

            {status?.certReady === false ? (
              <Alert
                type="info"
                showIcon
                icon={<SafetyCertificateOutlined />}
                message={t('الكاميرا تحتاج تثبيت شهادة الهاتف')}
                description={t('بقية الوظائف تعمل بدونها، لكن مسح الباركود بالكاميرا يتطلب تثبيت الشهادة مرة واحدة.')}
              />
            ) : null}

            <div className="phone-modal-note">
              <WifiOutlined /> {t('أبقِ البرنامج مفتوحًا على هذا الحاسوب حتى يعمل الهاتف.')}
            </div>
          </>
        )}

        <div className="phone-modal-footer">
          {running ? (
            <Button icon={<CopyOutlined />} onClick={() => void copyLink()}>
              {t('نسخ الرابط')}
            </Button>
          ) : null}
          <Button type="primary" onClick={finish}>
            {doneLabel || t('تم')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

export default PhoneConnectModal
