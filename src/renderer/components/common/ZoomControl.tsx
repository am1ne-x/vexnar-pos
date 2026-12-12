import React, { useCallback, useEffect, useRef, useState } from 'react'
import { MinusOutlined, PlusOutlined } from '@ant-design/icons'
import { isWebMode } from '../../api/client'
import { t } from '../../../common/i18n'
import {
  normalizeZoom,
  ZOOM_DEFAULT,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
} from '../../../common/utils/zoom'

interface ZoomControlProps {
  /** خلفية داكنة (الشريط الأزرق وشريط المبيعات) أو فاتحة (التقارير والإعدادات) */
  tone?: 'dark' | 'light'
  className?: string
}

/**
 * زر تكبير/تصغير واجهة البرنامج.
 * يظهر في نوافذ Electron فقط. التكبير قيمة واحدة لكل البرنامج لأن Chromium
 * يشارك تكبير الأصل الواحد بين كل النوافذ، ويُحفظ في ملف واجهة محلي.
 * الاختصارات: Ctrl+= / Ctrl+- / Ctrl+0
 */
export const ZoomControl: React.FC<ZoomControlProps> = ({ tone = 'dark', className }) => {
  const webMode = isWebMode()
  const [factor, setFactor] = useState(ZOOM_DEFAULT)
  const factorRef = useRef(ZOOM_DEFAULT)

  useEffect(() => {
    factorRef.current = factor
  }, [factor])

  // قراءة التكبير المحفوظ لهذه النافذة (طبّقته العملية الرئيسية بعد التحميل)
  useEffect(() => {
    if (webMode) return
    let alive = true
    try {
      window.api?.uiZoom
        ?.get()
        .then((result) => {
          if (!alive || !result) return
          const value = normalizeZoom(result.factor)
          factorRef.current = value
          setFactor(value)
        })
        .catch(() => {
          /* يبقى 100% */
        })
    } catch {
      /* بيئة بلا IPC */
    }
    return () => {
      alive = false
    }
  }, [webMode])

  // متابعة تغيير التكبير من نافذة أخرى (القيمة مشتركة بين كل النوافذ)
  useEffect(() => {
    if (webMode) return
    let unsubscribe: (() => void) | undefined
    try {
      unsubscribe = window.api?.uiZoom?.onChange((next) => {
        const value = normalizeZoom(next)
        factorRef.current = value
        setFactor(value)
      })
    } catch {
      /* بيئة بلا IPC */
    }
    return () => unsubscribe?.()
  }, [webMode])

  const commit = useCallback((next: number) => {
    const value = normalizeZoom(next)
    factorRef.current = value
    setFactor(value)
    try {
      void window.api?.uiZoom?.set(value).catch(() => {})
    } catch {
      /* بيئة بلا IPC */
    }
  }, [])

  useEffect(() => {
    if (webMode) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      if (event.key === '=' || event.key === '+') {
        event.preventDefault()
        commit(factorRef.current + ZOOM_STEP)
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault()
        commit(factorRef.current - ZOOM_STEP)
      } else if (event.key === '0') {
        event.preventDefault()
        commit(ZOOM_DEFAULT)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [webMode, commit])

  if (webMode) return null

  const percent = Math.round(factor * 100)

  return (
    <div
      className={`zoom-ctl zoom-ctl--${tone}${className ? ` ${className}` : ''}`}
      role="group"
      aria-label={t('تكبير الواجهة')}
      dir="ltr"
    >
      <button
        type="button"
        className="zoom-ctl-btn"
        onClick={() => commit(factor - ZOOM_STEP)}
        disabled={factor <= ZOOM_MIN}
        title={t('تصغير الواجهة')}
        aria-label={t('تصغير الواجهة')}
      >
        <MinusOutlined />
      </button>
      <button
        type="button"
        className="zoom-ctl-val"
        onClick={() => commit(ZOOM_DEFAULT)}
        title={t('إعادة التكبير إلى 100%')}
        aria-label={t('إعادة التكبير إلى 100%')}
      >
        {percent}%
      </button>
      <button
        type="button"
        className="zoom-ctl-btn"
        onClick={() => commit(factor + ZOOM_STEP)}
        disabled={factor >= ZOOM_MAX}
        title={t('تكبير الواجهة')}
        aria-label={t('تكبير الواجهة')}
      >
        <PlusOutlined />
      </button>
    </div>
  )
}

export default ZoomControl
