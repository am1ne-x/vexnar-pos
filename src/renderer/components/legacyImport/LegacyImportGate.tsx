import React, { useEffect, useRef, useState } from 'react'
import { Alert, Button, Input, Spin } from 'antd'
import { t } from '../../../common/i18n'
import type { LegacyImportState } from '../../../common/legacyImport'
import './legacyImport.css'

interface LegacyImportBridge {
  status: () => Promise<LegacyImportState>
  onStatus?: (cb: (state: LegacyImportState) => void) => () => void
  submitPassword: (password: string) => Promise<{ ok: boolean; error?: string }>
  importFromFile: () => Promise<{ ok: boolean; canceled?: boolean; error?: string }>
  retry: () => Promise<boolean>
  skip: () => Promise<boolean>
}

function getBridge(): LegacyImportBridge | null {
  try {
    const w = window as unknown as { api?: { legacyImport?: LegacyImportBridge } }
    return w.api?.legacyImport ?? null
  } catch {
    return null
  }
}

const Brand: React.FC = () => (
  <div className="legacy-import-brand">
    <div className="legacy-import-logo">Vexnar</div>
  </div>
)

const ProgressScreen: React.FC<{ state: LegacyImportState }> = ({ state }) => (
  <div className="legacy-import-screen" dir="rtl">
    <Brand />
    <div className="legacy-import-card legacy-import-card--center">
      {state.phase === 'importing' ? (
        <div className="legacy-import-check">✓</div>
      ) : (
        <Spin size="large" />
      )}
      <div className="legacy-import-title">
        {state.phase === 'importing' ? t('جارٍ نقل بيانات المحل') : t('البحث عن بيانات المحل')}
      </div>
      <div className="legacy-import-step">{state.step || t('جارٍ تجهيز بيانات المحل...')}</div>
      <div className="legacy-import-hint">
        {t('يتم نسخ المنتجات والمخزون فقط دون تعديل برنامجك القديم. لا تغلق البرنامج.')}
      </div>
    </div>
  </div>
)

const ActionScreen: React.FC<{
  state: LegacyImportState
  api: LegacyImportBridge
}> = ({ state, api }) => {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<'' | 'password' | 'file' | 'skip' | 'retry'>('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const needsPassword = state.phase === 'needs-password'
  const failed = state.phase === 'failed'

  const submitPassword = async (): Promise<void> => {
    if (!password.trim()) {
      setError(t('أدخل كلمة السر أولًا'))
      return
    }
    setBusy('password')
    setError('')
    setInfo('')
    try {
      const res = await api.submitPassword(password)
      if (!res.ok) setError(res.error || t('تعذّر فتح القاعدة بهذه الكلمة'))
      else setPassword('')
    } catch (e) {
      setError(e instanceof Error ? e.message : t('تعذّر فتح القاعدة'))
    } finally {
      setBusy('')
    }
  }

  const chooseFile = async (): Promise<void> => {
    setBusy('file')
    setError('')
    setInfo('')
    try {
      const res = await api.importFromFile()
      if (res?.canceled) return
      if (!res?.ok) setError(res?.error || t('تعذر استيراد الملف'))
    } catch (e) {
      setError(e instanceof Error ? e.message : t('تعذر استيراد الملف'))
    } finally {
      setBusy('')
    }
  }

  const retry = async (): Promise<void> => {
    setBusy('retry')
    setError('')
    setInfo('')
    try {
      const ok = await api.retry()
      if (!ok) {
        setError(t('الاستيراد قيد التشغيل بالفعل، انتظر قليلًا'))
        setBusy('')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t('تعذرت إعادة المحاولة'))
      setBusy('')
    }
  }

  const skip = async (): Promise<void> => {
    setBusy('skip')
    setError('')
    try {
      await api.skip()
    } catch (e) {
      setError(e instanceof Error ? e.message : t('تعذر التخطي'))
      setBusy('')
    }
  }

  return (
    <div className="legacy-import-screen" dir="rtl">
      <Brand />
      <div className="legacy-import-card">
        <div className="legacy-import-title">
          {failed
            ? t('تعذّر نقل بيانات المحل القديم')
            : needsPassword
              ? t('قاعدة بيانات البرنامج القديم محمية')
              : t('استيراد المنتجات من ملف')}
        </div>
        <div className="legacy-import-step">
          {state.step ||
            (failed
              ? state.error || t('تعذّر نقل البيانات تلقائيًا. أعد المحاولة أو استورد ملف Excel/CSV.')
              : needsPassword
                ? t('وُجدت قاعدة بيانات مشفّرة. يمكنك تجربة كلمة سرها، أو تصدير المنتجات من البرنامج القديم واستيرادها من ملف.')
                : t('وُجدت قاعدة بيانات لا تُقرأ تلقائيًا. صدّر المنتجات من البرنامج القديم إلى Excel أو CSV ثم اختر الملف هنا.'))}
        </div>
        {state.sourceName ? (
          <div className="legacy-import-source">
            <span>{t('المصدر')}:</span> <bdi>{state.sourceName}</bdi>
          </div>
        ) : null}

        {needsPassword ? (
          <>
            <div className="legacy-import-field">
              <label htmlFor="legacy-import-password">{t('كلمة سر قاعدة البيانات القديمة')}</label>
              <Input.Password
                id="legacy-import-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onPressEnter={() => void submitPassword()}
                placeholder={t('كلمة السر')}
                autoComplete="off"
                disabled={busy !== ''}
              />
            </div>
            <Button
              type="primary"
              block
              loading={busy === 'password'}
              disabled={busy !== ''}
              onClick={() => void submitPassword()}
            >
              {t('محاولة الفتح')}
            </Button>
          </>
        ) : null}

        {failed ? (
          <Button
            type="primary"
            block
            loading={busy === 'retry'}
            disabled={busy !== ''}
            onClick={() => void retry()}
          >
            {t('إعادة المحاولة')}
          </Button>
        ) : null}

        <div className="legacy-import-divider">
          <span>{needsPassword ? t('أو') : ''}</span>
        </div>

        <Button
          type={needsPassword || failed ? 'default' : 'primary'}
          block
          loading={busy === 'file'}
          disabled={busy !== ''}
          onClick={() => void chooseFile()}
        >
          {t('استيراد من ملف Excel / CSV')}
        </Button>
        <div className="legacy-import-hint legacy-import-hint--small">
          {failed
            ? t('يمكنك إعادة المحاولة، أو استيراد المنتجات من ملف Excel/CSV، أو تخطي الآن وفتح البرنامج.')
            : t('من البرنامج القديم: صدّر قائمة المنتجات إلى Excel أو CSV ثم اختر الملف (.xlsx أو .csv).')}
        </div>

        {error ? <Alert type="error" showIcon message={error} className="legacy-import-alert" /> : null}
        {info ? <Alert type="info" showIcon message={info} className="legacy-import-alert" /> : null}

        <div className="legacy-import-actions">
          <Button type="link" loading={busy === 'skip'} disabled={busy !== ''} onClick={() => void skip()}>
            {t('تخطي الآن وفتح البرنامج')}
          </Button>
        </div>
      </div>
    </div>
  )
}

const DoneScreen: React.FC<{ state: LegacyImportState; onOpen: () => void }> = ({ state, onOpen }) => {
  const counts = state.counts
  if (!counts) return null
  return (
    <div className="legacy-import-screen" dir="rtl">
      <Brand />
      <div className="legacy-import-card">
        <div className="legacy-import-check">✓</div>
        <div className="legacy-import-title">{t('تم نقل بيانات المحل بنجاح')}</div>
        {state.sourceName ? (
          <div className="legacy-import-source">
            <span>{t('المصدر')}:</span> <bdi>{state.sourceName}</bdi>
          </div>
        ) : null}
        <div className="legacy-import-stats">
          <div className="legacy-import-stat">
            <span>{t('المنتجات المنقولة')}</span>
            <b>{counts.products}</b>
          </div>
          <div className="legacy-import-stat legacy-import-stat--stock">
            <span>{t('إجمالي كميات المخزون')}</span>
            <b>{counts.stockUnits}</b>
          </div>
          <div className="legacy-import-stat">
            <span>{t('الفئات')}</span>
            <b>{counts.categories}</b>
          </div>
          {counts.skipped > 0 ? (
            <div className="legacy-import-stat">
              <span>{t('صفوف متجاهلة')}</span>
              <b>{counts.skipped}</b>
            </div>
          ) : null}
        </div>
        <div className="legacy-import-hint">{t('نُقلت المنتجات مع كميات المخزون إلى Vexnar. راجع صفحة المخزون للتأكد من الأصناف.')}</div>
        <Button type="primary" block onClick={onOpen}>
          {t('فتح البرنامج')}
        </Button>
      </div>
    </div>
  )
}

/**
 * بوابة أول تشغيل: تمنع الدخول إلى البرنامج أثناء البحث/الاستيراد التلقائي من
 * قاعدة بيانات المحل القديم، وتعرض التقدّم. بعد الانتهاء (أو في كل تشغيل لاحق)
 * تعرض التطبيق مباشرة. في الويب أو عند غياب الجسر تعرض التطبيق دون أي تأخير.
 */
export const LegacyImportGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const apiRef = useRef<LegacyImportBridge | null>(getBridge())
  const [checked, setChecked] = useState(() => !apiRef.current)
  const [state, setState] = useState<LegacyImportState | null>(null)
  const [acknowledged, setAcknowledged] = useState(false)

  useEffect(() => {
    const api = apiRef.current
    if (!api) {
      setChecked(true)
      return
    }
    let cancelled = false
    const unsubscribe = api.onStatus?.((next) => {
      if (!cancelled) setState(next)
    })
    void api
      .status()
      .then((next) => {
        if (!cancelled) {
          setState(next)
          setChecked(true)
        }
      })
      .catch(() => {
        if (!cancelled) setChecked(true)
      })
    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }, [])

  if (!checked) {
    return (
      <div className="legacy-import-screen" dir="rtl">
        <Brand />
        <div className="legacy-import-card legacy-import-card--center">
          <Spin size="large" />
        </div>
      </div>
    )
  }

  const phase = state?.phase ?? 'idle'
  if (phase === 'scanning' || phase === 'importing') {
    return <ProgressScreen state={state!} />
  }
  if (phase === 'needs-password' || phase === 'needs-file' || phase === 'failed') {
    if (apiRef.current) return <ActionScreen state={state!} api={apiRef.current} />
  }
  if (phase === 'done' && state?.counts && !acknowledged) {
    return <DoneScreen state={state} onOpen={() => setAcknowledged(true)} />
  }
  return <>{children}</>
}
