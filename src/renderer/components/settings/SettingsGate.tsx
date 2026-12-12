import React, { useEffect, useRef, useState } from 'react'
import type { InputRef } from 'antd'
import { Input } from 'antd'
import {
  ArrowLeftOutlined,
  CloseOutlined,
  InfoCircleOutlined,
  LoadingOutlined,
  LockOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  ShopOutlined,
  UserOutlined,
} from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { api } from '../../api/client'
import { isStandaloneSettings } from '../../utils/posWindow'
import { t } from '../../../common/i18n'
import logoMark from '../../assets/logo-mark.png'
import '../../styles/settings-gate.css'

interface SettingsGateProps {
  /** يُستدعى بعد نجاح التحقق — تُفتح صفحة الإعدادات */
  onUnlock: () => void
}

const MODULES = [
  { key: 'store', label: 'المتجر', icon: <ShopOutlined /> },
  { key: 'security', label: 'الأمان', icon: <SafetyCertificateOutlined /> },
  { key: 'account', label: 'الحساب', icon: <UserOutlined /> },
]

/**
 * صفحة قفل قسم الإعدادات — هوية «غرفة التحكم» الخاصة بالإعدادات.
 * - تظهر قبل تحميل أي إعدادات أو بيانات.
 * - تتحقق من كلمة مرور الإعدادات الخاصة، أو كلمة مرور حساب المدير إن لم تُضبط.
 * - لا تحفظ الجلسة: تُطلب الكلمة في كل مرة يدخل المستخدم القسم.
 * - تصميم مستقل تماماً عن صفحة قفل التقارير (فحمي/كهرماني/زمردي، بطاقة مركزية).
 */
export const SettingsGate: React.FC<SettingsGateProps> = ({ onUnlock }) => {
  const navigate = useNavigate()
  const standalone = isStandaloneSettings()
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [shaking, setShaking] = useState(false)
  const inputRef = useRef<InputRef>(null)
  const shakeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (shakeTimer.current) clearTimeout(shakeTimer.current)
    }
  }, [])

  const fail = (message: string) => {
    setError(message)
    setShaking(true)
    if (shakeTimer.current) clearTimeout(shakeTimer.current)
    shakeTimer.current = setTimeout(() => setShaking(false), 460)
    setTimeout(() => inputRef.current?.focus(), 40)
  }

  const submit = async () => {
    if (loading) return
    const value = password.trim()
    if (!value) {
      fail(t('أدخل كلمة المرور'))
      return
    }
    setLoading(true)
    setError(null)
    try {
      await api.settings.unlock(value)
      onUnlock()
    } catch (e: unknown) {
      fail(e instanceof Error ? e.message : t('كلمة المرور غير صحيحة'))
    } finally {
      setLoading(false)
    }
  }

  const close = () => {
    if (standalone) {
      // إغلاق نافذة الإعدادات (تُخفى وتبقى جاهزة)، ويُعاد قفلها عند الفتح التالي.
      void api.window
        .closeSettings()
        .then((closed) => {
          if (closed) return
          try {
            window.close()
          } catch {
            /* تجاهل */
          }
        })
        .catch(() => {
          try {
            window.close()
          } catch {
            /* تجاهل */
          }
        })
      return
    }
    navigate('/')
  }

  return (
    <div className={`set-gate ${standalone ? 'is-standalone' : 'is-embedded'}`}>
      <div className="set-gate-grid" aria-hidden="true" />

      <header className="set-gate-topbar">
        <div className="set-gate-brand">
          <span className="set-gate-brand-logo">
            <img src={logoMark} alt={t('شعار محل تجاري')} />
          </span>
          <span className="set-gate-brand-text">
            <b>{t('Vexnar')}</b>
            <small>{t('نظام إدارة المتجر')}</small>
          </span>
        </div>
        <div className="set-gate-top-pill">
          <SafetyCertificateOutlined />
          <span>{t('بوابة الإعدادات الآمنة')}</span>
          <i className="set-gate-led is-amber" />
        </div>
      </header>

      <main className="set-gate-stage">
        <span className="set-gate-ruler is-left" aria-hidden="true" />
        <span className="set-gate-ruler is-right" aria-hidden="true" />

        <section className={`set-gate-console ${shaking ? 'is-shaking' : ''}`}>
          <div className="set-gate-rail">
            <div className="set-gate-rail-title">
              <span className="set-gate-rail-ico">
                <SettingOutlined />
              </span>
              <b>{t('مركز التحكم بالإعدادات')}</b>
              <span className="set-gate-rail-code">SETTINGS · 01</span>
            </div>
            <div className="set-gate-rail-side">
              <span className="set-gate-rail-state">
                <i className="set-gate-led is-amber" />
                {t('مقفل')}
              </span>
              <button type="button" className="set-gate-close" onClick={close} aria-label={t('رجوع')}>
                <CloseOutlined />
              </button>
            </div>
          </div>

          <div className="set-gate-body">
            <div className="set-gate-lock" aria-hidden="true">
              <span className="set-gate-lock-ring is-a" />
              <span className="set-gate-lock-ring is-b" />
              <span className="set-gate-lock-core">
                <LockOutlined />
              </span>
            </div>

            <span className="set-gate-kicker">
              <SafetyCertificateOutlined />
              {t('منطقة محمية')}
            </span>

            <h1 className="set-gate-title">{t('قسم الإعدادات')}</h1>
            <p className="set-gate-lead">{t('أدخل كلمة مرور الإعدادات للوصول إلى إعدادات متجرك وحساب الدخول.')}</p>

            <div className="set-gate-modules">
              {MODULES.map((module) => (
                <div className="set-gate-module" key={module.key}>
                  <div className="set-gate-m-top">
                    <span className="set-gate-m-ico">{module.icon}</span>
                    <b>{t(module.label)}</b>
                  </div>
                  <div className="set-gate-m-bot">
                    <i className="set-gate-led is-amber is-dim" />
                    {t('مقفل')}
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                void submit()
              }}
              autoComplete="off"
            >
              <label className="set-gate-label" htmlFor="settings-gate-password">
                {t('كلمة المرور')}
              </label>
              <div
                className={`set-gate-field-wrap ${shaking ? 'is-shaking' : ''} ${error ? 'is-invalid' : ''}`}
              >
                <Input.Password
                  id="settings-gate-password"
                  ref={inputRef}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    if (error) setError(null)
                  }}
                  placeholder={t('أدخل كلمة المرور')}
                  prefix={<LockOutlined />}
                  className="set-gate-field"
                  size="large"
                  autoFocus
                  autoComplete="current-password"
                  disabled={loading}
                  aria-label={t('كلمة المرور')}
                />
              </div>

              <div className={`set-gate-note ${error ? 'is-error' : ''}`} role={error ? 'alert' : undefined}>
                {error ? <InfoCircleOutlined /> : <LockOutlined />}
                <span>{error || t('ستُطلب كلمة المرور في كل مرة تدخل فيها قسم الإعدادات.')}</span>
              </div>

              <button type="submit" className="set-gate-submit" disabled={loading}>
                {loading ? <LoadingOutlined spin /> : <LockOutlined />}
                <span>{t('دخول إلى الإعدادات')}</span>
                <ArrowLeftOutlined />
              </button>
            </form>
          </div>

          <div className="set-gate-console-foot">
            <span>{t('الإصدار')} 1.0.0</span>
            <span className="set-gate-foot-state">
              {t('اتصال محلي مشفّر')}
              <i className="set-gate-led is-green" />
              <i className="set-gate-led is-green" />
              <i className="set-gate-led is-amber is-dim" />
            </span>
          </div>
        </section>
      </main>

      <footer className="set-gate-page-foot">
        <span>
          <i className="set-gate-led is-green" />
          {t('بياناتك محمية ومشفّرة محلياً')}
        </span>
        <span>{t('Vexnar · الإصدار 1.0.0')}</span>
      </footer>
    </div>
  )
}

export default SettingsGate
