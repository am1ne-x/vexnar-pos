import React, { useEffect, useRef, useState } from 'react'
import type { InputRef } from 'antd'
import { Input } from 'antd'
import {
  ArrowLeftOutlined,
  BarChartOutlined,
  CloseOutlined,
  DatabaseOutlined,
  InfoCircleOutlined,
  LoadingOutlined,
  LockOutlined,
  RiseOutlined,
  SafetyCertificateOutlined,
  ShoppingCartOutlined,
  TeamOutlined,
} from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { api } from '../../api/client'
import { isStandaloneReports } from '../../utils/posWindow'
import { t } from '../../../common/i18n'
import logoMark from '../../assets/logo-mark.png'
import '../../styles/reports-gate.css'

const WEEK_DAYS = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة']
const BARS = [52, 64, 58, 78, 70, 92, 82]

interface ReportsGateProps {
  /** يُستدعى بعد نجاح التحقق — تفتح لوحة التقارير */
  onUnlock: () => void
}

/**
 * صفحة قفل قسم التقارير.
 * - تظهر قبل تحميل أي بيانات تقارير.
 * - تتحقق من كلمة مرور التقارير الخاصة، أو كلمة مرور حساب المدير إن لم تُضبط.
 * - لا تحفظ الجلسة: تُطلب الكلمة في كل مرة يدخل المستخدم القسم.
 */
export const ReportsGate: React.FC<ReportsGateProps> = ({ onUnlock }) => {
  const navigate = useNavigate()
  const standalone = isStandaloneReports()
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
      await api.reports.unlock(value)
      onUnlock()
    } catch (e: unknown) {
      fail(e instanceof Error ? e.message : t('كلمة المرور غير صحيحة'))
    } finally {
      setLoading(false)
    }
  }

  const close = () => {
    if (standalone) {
      // إغلاق نافذة التقارير (تُخفى وتبقى جاهزة)، ويُعاد قفلها عند الفتح التالي.
      // في وضع المتصفح تُغلق نافذة التبويب مباشرة.
      void api.window
        .closeReports()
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
    <div className={`rep-gate ${standalone ? 'is-standalone' : 'is-embedded'}`}>
      <div className="rep-gate-orb rep-gate-orb-a" />
      <div className="rep-gate-orb rep-gate-orb-b" />

      <header className="rep-gate-topbar">
        <div className="rep-gate-brand">
          <span className="rep-gate-brand-logo">
            <img src={logoMark} alt={t('شعار محل تجاري')} />
          </span>
          <span className="rep-gate-brand-text">
            <b>{t('Vexnar')}</b>
            <small>{t('نظام إدارة المتجر')}</small>
          </span>
        </div>
        <div className="rep-gate-top-pill">
          <SafetyCertificateOutlined />
          <span>{t('بوابة التقارير الآمنة')}</span>
          <i className="rep-gate-live" />
        </div>
      </header>

      <main className="rep-gate-grid">
        <section className={`rep-gate-card ${shaking ? 'is-shaking' : ''}`}>
          <button type="button" className="rep-gate-close" onClick={close} aria-label={t('رجوع')}>
            <CloseOutlined />
          </button>

          <div className="rep-gate-badge">
            <span className="rep-gate-ring rep-gate-ring-1" />
            <span className="rep-gate-ring rep-gate-ring-2" />
            <LockOutlined />
          </div>

          <span className="rep-gate-kicker">
            <SafetyCertificateOutlined />
            {t('منطقة محمية')}
          </span>

          <h1 className="rep-gate-title">{t('قسم التقارير')}</h1>
          <p className="rep-gate-lead">{t('أدخل كلمة المرور للوصول إلى تقارير متجرك وأرقامك التفصيلية.')}</p>

          <div className="rep-gate-chips">
            <span><ShoppingCartOutlined />{t('المبيعات')}</span>
            <span><RiseOutlined />{t('الأرباح')}</span>
            <span><DatabaseOutlined />{t('المخزون')}</span>
            <span><TeamOutlined />{t('الديون')}</span>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
            autoComplete="off"
          >
            <label className="rep-gate-label" htmlFor="rep-gate-password">{t('كلمة المرور')}</label>
            <div className={`rep-gate-field-wrap ${shaking ? 'is-shaking' : ''} ${error ? 'is-invalid' : ''}`}>
              <Input.Password
                id="rep-gate-password"
                ref={inputRef}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  if (error) setError(null)
                }}
                placeholder={t('أدخل كلمة المرور')}
                prefix={<LockOutlined />}
                className="rep-gate-field"
                size="large"
                autoFocus
                autoComplete="current-password"
                disabled={loading}
                aria-label={t('كلمة المرور')}
              />
            </div>

            <div className="rep-gate-error" role="alert">
              {error ? (
                <>
                  <InfoCircleOutlined />
                  <span>{error}</span>
                </>
              ) : null}
            </div>

            <div className="rep-gate-hint">
              <LockOutlined />
              {t('ستُطلب كلمة المرور في كل مرة تدخل فيها قسم التقارير.')}
            </div>

            <button type="submit" className="rep-gate-submit" disabled={loading}>
              {loading ? <LoadingOutlined spin /> : <LockOutlined />}
              <span>{t('دخول إلى التقارير')}</span>
              <ArrowLeftOutlined />
            </button>
          </form>
        </section>

        {/* لوحة توضيحية — تُشعر المستخدم أنه داخل قسم التقارير، وليست بيانات حقيقية */}
        <section className="rep-gate-visual" aria-hidden="true">
          <div className="rep-gate-visual-glow" />
          <div className="rep-gate-ring-ghost" />

          <div className="rep-gate-float rep-gate-float-sales">
            <span className="rep-gate-float-ico"><ShoppingCartOutlined /></span>
            <span className="rep-gate-float-text">
              <b>{t('المبيعات')}</b>
              <small>{t('تقرير يومي وأسبوعي')}</small>
            </span>
          </div>

          <div className="rep-gate-preview">
            <div className="rep-gate-dp-head">
              <div>
                <div className="rep-gate-dp-title">{t('نظرة عامة على الأداء')}</div>
                <div className="rep-gate-dp-sub">{t('حركة المبيعات')} · {t('هذا الشهر')}</div>
              </div>
              <span className="rep-gate-dp-tag">{t('معاينة توضيحية')}</span>
            </div>

            <div className="rep-gate-stats">
              <div className="rep-gate-stat">
                <span><i className="rep-gate-dot blue" />{t('المبيعات')}</span>
                <small>{t('يومي · أسبوعي · شهري')}</small>
              </div>
              <div className="rep-gate-stat">
                <span><i className="rep-gate-dot green" />{t('الأرباح')}</span>
                <small>{t('هامش الربح والتكلفة')}</small>
              </div>
              <div className="rep-gate-stat">
                <span><i className="rep-gate-dot cyan" />{t('المخزون')}</span>
                <small>{t('القيمة والتوفر')}</small>
              </div>
            </div>

            <div className="rep-gate-chart">
              <div className="rep-gate-chart-head">
                <span>{t('حركة المبيعات')}</span>
                <span className="rep-gate-legend">
                  <i />{t('هذا الشهر')}
                  <i className="is-muted" />{t('الفترة السابقة')}
                </span>
              </div>
              <div className="rep-gate-bars">
                {BARS.map((height, index) => (
                  <div className="rep-gate-bar-col" key={WEEK_DAYS[index]}>
                    <div className="rep-gate-pair">
                      <i className="is-prev" style={{ height: `${Math.round(height * 0.7)}%` }} />
                      <i style={{ height: `${height}%` }} />
                    </div>
                    <span>{t(WEEK_DAYS[index])}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rep-gate-dp-bottom">
              <div className="rep-gate-donut">
                <div className="rep-gate-donut-hole">
                  <BarChartOutlined />
                  <b>{t('8 تقارير')}</b>
                </div>
              </div>
              <div className="rep-gate-list">
                <div className="rep-gate-list-row"><span><i className="rep-gate-dot blue" />{t('المبيعات')}</span></div>
                <div className="rep-gate-track"><i style={{ width: '78%' }} /></div>
                <div className="rep-gate-list-row"><span><i className="rep-gate-dot green" />{t('المشتريات')}</span></div>
                <div className="rep-gate-track"><i className="is-green" style={{ width: '56%' }} /></div>
                <div className="rep-gate-list-row"><span><i className="rep-gate-dot pink" />{t('الديون')}</span></div>
                <div className="rep-gate-track"><i className="is-pink" style={{ width: '34%' }} /></div>
              </div>
            </div>
          </div>

          <div className="rep-gate-float rep-gate-float-profit">
            <span className="rep-gate-float-ico is-green"><RiseOutlined /></span>
            <span className="rep-gate-float-text">
              <b>{t('صافي الربح')}</b>
              <small>{t('مقارنة بالفترة السابقة')}</small>
            </span>
          </div>
        </section>
      </main>

      <footer className="rep-gate-page-foot">
        <span><i className="rep-gate-live" />{t('بياناتك محمية ومشفّرة محلياً')}</span>
        <span>{t('Vexnar · الإصدار 1.0.0')}</span>
      </footer>
    </div>
  )
}

export default ReportsGate
