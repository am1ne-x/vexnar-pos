import React, { Suspense, lazy, useCallback, useState } from 'react'
import { CameraOutlined } from '@ant-design/icons'
import { isWebMode } from '../../api/client'
import { primeScanAudio } from '../../utils/scanFeedback'
import { t } from '../../../common/i18n'

const Scanner = lazy(() => import('./BarcodeCameraScanner'))

interface Props {
  onDetected: (code: string) => boolean | Promise<boolean>
  continuous?: boolean
  label?: string
  title?: string
  variant?: 'card' | 'button'
}

/**
 * زر فتح كاميرا الهاتف الخلفية لمسح الباركود.
 * لا يُعرض أبداً في تطبيق سطح المكتب (Electron) — فقط في نسخة الويب.
 *
 * يفتح مربع المسح (إطار الكاميرا) ويشغّل البث المباشر بالكاميرا الخلفية.
 */
export const CameraScanCard: React.FC<Props> = ({
  onDetected,
  continuous,
  label = t('مسح بالكاميرا'),
  title,
  variant = 'card',
}) => {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const handleTrigger = useCallback(() => {
    primeScanAudio()
    setOpen(true)
  }, [])

  if (!isWebMode()) return null

  return (
    <>
      <button
        type="button"
        className={`camera-scan-trigger ${variant}`}
        onClick={handleTrigger}
        title={title || label}
        aria-label={label}
      >
        <CameraOutlined className="camera-scan-trigger-icon" />
        <span className="camera-scan-trigger-label">{label}</span>
      </button>

      {open && (
        <Suspense fallback={null}>
          <Scanner
            open={open}
            onClose={close}
            onDetected={onDetected}
            continuous={continuous}
            title={title || t('مسح الباركود بالكاميرا')}
          />
        </Suspense>
      )}
    </>
  )
}

export default CameraScanCard
