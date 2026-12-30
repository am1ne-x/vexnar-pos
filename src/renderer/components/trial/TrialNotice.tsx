import React, { useEffect, useState } from 'react'
import { Button, Modal } from 'antd'
import {
  formatTrialRemaining,
  trialDurationLabel,
  trialProblemMessage,
  TRIAL_CONTACT_PHONE,
  TRIAL_CONTACT_PHONE_DISPLAY,
  TRIAL_HOURS,
  TRIAL_LOGIN_PASSWORD,
  TRIAL_LOGIN_USERNAME,
  TRIAL_ORDER_URL,
  TRIAL_WARNING_MS,
} from '../../../common/utils/trial'
import type { TrialProblem } from '../../../common/utils/trial'
import '../../styles/trial.css'

/**
 * الشريط العلوي ونوافذ النسخة التجريبية (يوم واحد):
 *  - شريط رفيع: «نسخة تجريبية — بقي يوم واحد» أو «أقل من يوم» + أزرار الفيديو والطلب.
 *  - نافذة ترحيب عند أول تشغيل فيها بيانات الدخول الأولى وفيديو التدريب.
 *  - نافذة مانعة عند انتهاء المدة (أو عند انتهائها أثناء الاستخدام).
 * في النسخة الكاملة (edition=full) لا يعرض شيئًا.
 */
interface TrialStatusInfo {
  edition: 'trial' | 'full'
  active: boolean
  problem: TrialProblem | null
  remainingMs: number
  startedAt: string
  expiresAt: string
  lastSeen: string
}

interface TrialAppBridge {
  trialStatus?: () => Promise<TrialStatusInfo | null>
  onTrialStatus?: (cb: (status: TrialStatusInfo) => void) => () => void
  openTrialOrder?: () => Promise<void>
  openTrialVideo?: () => Promise<void>
  quitTrial?: () => Promise<void>
}

const WELCOME_KEY = 'vexnar.trial.welcome.seen'

function appBridge(): TrialAppBridge | null {
  try {
    const w = window as unknown as { api?: { app?: TrialAppBridge } }
    return w.api?.app ?? null
  } catch {
    return null
  }
}

function welcomeSeen(): boolean {
  try {
    return window.localStorage.getItem(WELCOME_KEY) === '1'
  } catch {
    return false
  }
}

export const TrialNotice: React.FC = () => {
  const [status, setStatus] = useState<TrialStatusInfo | null>(null)
  const [welcomeOpen, setWelcomeOpen] = useState<boolean>(() => !welcomeSeen())
  const [phoneCopied, setPhoneCopied] = useState(false)

  useEffect(() => {
    const app = appBridge()
    if (!app?.trialStatus) return
    let cancelled = false
    const unsubscribe = app.onTrialStatus?.((next) => {
      if (!cancelled) setStatus(next)
    })
    void app
      .trialStatus()
      .then((next) => {
        if (!cancelled) setStatus(next)
      })
      .catch(() => {})
    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }, [])

  if (!status || status.edition !== 'trial') return null

  const copyPhone = () => {
    const markCopied = () => {
      setPhoneCopied(true)
      window.setTimeout(() => setPhoneCopied(false), 1800)
    }
    const fallback = () => {
      try {
        const field = document.createElement('textarea')
        field.value = TRIAL_CONTACT_PHONE
        field.setAttribute('readonly', '')
        field.style.position = 'fixed'
        field.style.opacity = '0'
        document.body.appendChild(field)
        field.select()
        document.execCommand('copy')
        document.body.removeChild(field)
        markCopied()
      } catch {
        /* تجاهل */
      }
    }
    try {
      if (navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(TRIAL_CONTACT_PHONE).then(markCopied).catch(fallback)
      } else {
        fallback()
      }
    } catch {
      fallback()
    }
  }

  const closeWelcome = () => {
    try {
      window.localStorage.setItem(WELCOME_KEY, '1')
    } catch {
      /* تجاهل */
    }
    setWelcomeOpen(false)
  }

  if (!status.active) {
    const expired = status.problem === 'expired'
    return (
      <Modal
        open
        centered
        width={520}
        title={expired ? 'انتهت مدة النسخة التجريبية' : 'تعذّر تشغيل النسخة التجريبية'}
        closable={false}
        maskClosable={false}
        keyboard={false}
        footer={[
          <Button key="order" type="primary" onClick={() => void appBridge()?.openTrialOrder?.()}>
            اطلب النسخة الكاملة
          </Button>,
          <Button key="quit" onClick={() => void appBridge()?.quitTrial?.()}>
            إغلاق البرنامج
          </Button>,
        ]}
      >
        <div className="trial-modal-body">
          <p className="trial-modal-lead">{trialProblemMessage(status.problem)}</p>
          <p className="trial-phone-line">
            للطلب هاتفيًا: <bdi className="trial-ltr trial-phone-big">{TRIAL_CONTACT_PHONE_DISPLAY}</bdi>
          </p>
          <p>
            أو عبر الموقع: <bdi className="trial-ltr">{TRIAL_ORDER_URL.replace(/^https?:\/\//, '')}</bdi> — إنستقرام:{' '}
            <bdi className="trial-ltr">@vexnarr</bdi>
          </p>
        </div>
      </Modal>
    )
  }

  const endingSoon = status.remainingMs <= TRIAL_WARNING_MS

  return (
    <>
      <div className={`trial-bar ${endingSoon ? 'trial-bar-lastday' : ''}`} role="status">
        <span className="trial-bar-text">
          <span className="trial-bar-dot" aria-hidden="true" />
          نسخة تجريبية — بقي {formatTrialRemaining(status.remainingMs)}
        </span>
        <span className="trial-bar-actions">
          <button
            type="button"
            className="trial-bar-btn"
            onClick={() => void appBridge()?.openTrialVideo?.()}
          >
            فيديو التدريب
          </button>
          <button
            type="button"
            className="trial-bar-phone"
            onClick={copyPhone}
            title="انقر لنسخ الرقم"
            aria-label={`رقم الطلب الهاتفي ${TRIAL_CONTACT_PHONE_DISPLAY} — انقر لنسخ الرقم`}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M7 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3l-5-2-2 2c-3.5-1.5-5.5-3.5-7-7l2-2-2-5Z" />
            </svg>
            <span className="trial-bar-phone-label">{phoneCopied ? 'تم نسخ الرقم ✓' : 'للطلب هاتفيًا:'}</span>
            <span className="trial-bar-phone-number trial-ltr">{TRIAL_CONTACT_PHONE_DISPLAY}</span>
          </button>
          <button
            type="button"
            className="trial-bar-btn primary"
            onClick={() => void appBridge()?.openTrialOrder?.()}
          >
            اطلب النسخة الكاملة
          </button>
        </span>
      </div>

      <Modal
        open={welcomeOpen}
        centered
        width={560}
        title="أهلًا بك في النسخة التجريبية من Vexnar"
        closable={false}
        maskClosable={false}
        keyboard={false}
        footer={[
          <Button key="video" onClick={() => void appBridge()?.openTrialVideo?.()}>
            شاهد فيديو التدريب الكامل
          </Button>,
          <Button key="start" type="primary" onClick={closeWelcome}>
            ابدأ الاستخدام
          </Button>,
        ]}
      >
        <div className="trial-modal-body">
          <p className="trial-modal-lead">
            تجربتك المجانية {trialDurationLabel()} ({TRIAL_HOURS} ساعة) تبدأ الآن. كل ميزات Vexnar متاحة على هذا الحاسوب.
          </p>
          <div className="trial-login-box">
            <div>
              <span>المستخدم:</span> <bdi className="trial-ltr">{TRIAL_LOGIN_USERNAME}</bdi>
            </div>
            <div>
              <span>كلمة المرور:</span> <bdi className="trial-ltr">{TRIAL_LOGIN_PASSWORD}</bdi>
            </div>
            <small>يمكنك تغيير كلمة المرور من الإعدادات بعد الدخول.</small>
          </div>
          <p>
            فيديو التدريب الكامل (10 دقائق) موجود مع البرنامج؛ افتحه من الزر أدناه أو من اختصار «فيديو تدريب
            Vexnar» على سطح المكتب.
          </p>
          <p className="trial-phone-line">
            للطلب هاتفيًا: <bdi className="trial-ltr trial-phone-big">{TRIAL_CONTACT_PHONE_DISPLAY}</bdi>
          </p>
          <p className="trial-modal-note">
            عند انتهاء المدة تتوقف النسخة تلقائيًا. أو اطلب عبر:{' '}
            <bdi className="trial-ltr">{TRIAL_ORDER_URL.replace(/^https?:\/\//, '')}</bdi> — إنستقرام:{' '}
            <bdi className="trial-ltr">@vexnarr</bdi>
          </p>
        </div>
      </Modal>
    </>
  )
}

export default TrialNotice
