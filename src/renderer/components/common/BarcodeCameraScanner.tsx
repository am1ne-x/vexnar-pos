import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Button, Modal, Spin } from 'antd'
import { CheckCircleOutlined, CloseOutlined, ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { BrowserMultiFormatReader } from '@zxing/browser'
import type { IScannerControls } from '@zxing/browser'
import { BarcodeFormat, DecodeHintType } from '@zxing/library'
import { sanitizeScannedCode } from '../../utils/barcodeScan'
import { playScanSuccessBell } from '../../utils/scanFeedback'
import { t } from '../../../common/i18n'

const SCAN_FORMATS: BarcodeFormat[] = [
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_128,
  BarcodeFormat.CODE_39,
  BarcodeFormat.CODE_93,
  BarcodeFormat.ITF,
  BarcodeFormat.CODABAR,
  BarcodeFormat.QR_CODE,
]

interface Props {
  open: boolean
  onClose: () => void
  /** يعيد true إذا نجحت الإضافة/البحث — عندها تُغلق الكاميرا في الوضع غير المستمر */
  onDetected: (code: string) => boolean | Promise<boolean>
  continuous?: boolean
  title?: string
}

const HINTS = new Map<DecodeHintType, unknown>([[DecodeHintType.POSSIBLE_FORMATS, SCAN_FORMATS]])

/**
 * محرّك المسح السريع في المتصفح (Chrome/Android) — أسرع بكثير من فك الترميز بـ JS.
 * إن لم يدعمه المتصفح نعود تلقائياً إلى ZXing.
 */
const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code']

interface NativeDetectedBarcode {
  rawValue: string
}

interface NativeBarcodeDetector {
  detect: (source: CanvasImageSource) => Promise<NativeDetectedBarcode[]>
}

interface NativeBarcodeDetectorCtor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector
  getSupportedFormats?: () => Promise<string[]>
}

const NATIVE_SCAN_INTERVAL_MS = 30
const ZXING_SCAN_INTERVAL_MS = 40
const DUPLICATE_WINDOW_MS = 1200

async function createNativeDetector(): Promise<NativeBarcodeDetector | null> {
  const Ctor = (window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }).BarcodeDetector
  if (typeof Ctor !== 'function') return null
  try {
    let formats = NATIVE_FORMATS
    if (typeof Ctor.getSupportedFormats === 'function') {
      const supported = await Ctor.getSupportedFormats()
      formats = NATIVE_FORMATS.filter((f) => supported.includes(f))
    }
    return new Ctor(formats.length > 0 ? { formats } : undefined)
  } catch {
    return null
  }
}

/**
 * قارئ باركود بالكاميرا — نسخة الويب فقط.
 * بث مباشر بالكاميرا الخلفية عبر HTTPS (إلزامي من المتصفح).
 */
export const BarcodeCameraScanner: React.FC<Props> = ({ open, onClose, onDetected, continuous, title }) => {
  const videoRef = useRef<HTMLVideoElement>(null)
  const controlsRef = useRef<IScannerControls | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const nativeStopRef = useRef<(() => void) | null>(null)
  const lastCodeRef = useRef<{ code: string; at: number }>({ code: '', at: 0 })
  const busyRef = useRef(false)
  const mountedRef = useRef(true)
  const onDetectedRef = useRef(onDetected)
  const continuousRef = useRef(!!continuous)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onDetectedRef.current = onDetected
    continuousRef.current = !!continuous
    onCloseRef.current = onClose
  }, [onDetected, continuous, onClose])

  const [mode, setMode] = useState<'starting' | 'live' | 'failed'>('starting')
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [torchAvailable, setTorchAvailable] = useState(false)
  const [torchOn, setTorchOn] = useState(false)

  const stopLive = useCallback(() => {
    nativeStopRef.current?.()
    nativeStopRef.current = null
    try {
      controlsRef.current?.stop()
    } catch {
      // تجاهل
    }
    controlsRef.current = null
    try {
      streamRef.current?.getTracks().forEach((track) => track.stop())
    } catch {
      // تجاهل
    }
    streamRef.current = null
    const video = videoRef.current
    if (video) {
      try {
        video.srcObject = null
      } catch {
        // تجاهل
      }
    }
    setTorchAvailable(false)
    setTorchOn(false)
  }, [])

  const handleDecoded = useCallback(
    async (raw: string): Promise<boolean> => {
      const code = sanitizeScannedCode(raw)
      if (!code || busyRef.current) return false

      const now = Date.now()
      if (lastCodeRef.current.code === code && now - lastCodeRef.current.at < DUPLICATE_WINDOW_MS) {
        return false
      }
      lastCodeRef.current = { code, at: now }
      busyRef.current = true

      try {
        const ok = await onDetectedRef.current(code)
        if (!mountedRef.current) return false
        if (ok) {
          setFeedback(t('تمت قراءة الباركود: {code}', { code }))
          playScanSuccessBell()
          try {
            navigator.vibrate?.(80)
          } catch {
            // تجاهل
          }
          if (!continuousRef.current) {
            stopLive()
            onCloseRef.current()
          }
        } else {
          lastCodeRef.current = { code: '', at: 0 }
          setFeedback('')
        }
        return ok
      } finally {
        busyRef.current = false
      }
    },
    [stopLive]
  )

  const startNativeLoop = useCallback(
    (detector: NativeBarcodeDetector) => {
      let stopped = false
      let timer: number | undefined

      const tick = async (): Promise<void> => {
        if (stopped || !mountedRef.current) return
        const video = videoRef.current
        if (video && video.readyState >= 2 && video.videoWidth > 0) {
          try {
            const results = await detector.detect(video)
            if (stopped) return
            const hit = results.find((r) => r?.rawValue)
            if (hit) void handleDecoded(hit.rawValue)
          } catch {
            // إطار غير صالح — نكمل المحاولة
          }
        }
        if (!stopped && mountedRef.current) {
          timer = window.setTimeout(() => void tick(), NATIVE_SCAN_INTERVAL_MS)
        }
      }

      nativeStopRef.current = () => {
        stopped = true
        if (timer !== undefined) window.clearTimeout(timer)
      }
      void tick()
    },
    [handleDecoded]
  )

  const startLive = useCallback(async () => {
    stopLive()
    setError('')
    setFeedback('')
    setMode('starting')

    if (!window.isSecureContext) {
      setError(t('الكاميرا المباشرة تتطلب اتصالاً آمناً (HTTPS). أعد فتح الواجهة عبر رابط https.'))
      setMode('failed')
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(t('هذا المتصفح لا يدعم الكاميرا المباشرة. جرّب متصفحاً آخر.'))
      setMode('failed')
      return
    }
    const video = videoRef.current
    if (!video) {
      setMode('failed')
      return
    }

    const constraints = {
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 },
        // تركيز مستمر ⇒ قراءة أسرع للباركود عن قرب
        advanced: [{ focusMode: 'continuous' }],
      },
    } as unknown as MediaStreamConstraints

    const failWith = (e: unknown): void => {
      if (!mountedRef.current) return
      stopLive()
      const name = e instanceof DOMException ? e.name : ''
      const msg =
        name === 'NotAllowedError'
          ? t('تم رفض إذن الكاميرا. اسمح للمتصفح باستخدام الكاميرا ثم أعد المحاولة.')
          : name === 'NotFoundError'
            ? t('لم يتم العثور على كاميرا في هذا الجهاز.')
            : name === 'NotReadableError'
              ? t('الكاميرا مشغولة بتطبيق آخر.')
              : t('تعذّر تشغيل الكاميرا المباشرة. تأكد من فتح الواجهة عبر HTTPS ومن السماح بالكاميرا.')
      setError(msg)
      setMode('failed')
    }

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints)
    } catch (e) {
      failWith(e)
      return
    }
    if (!mountedRef.current) {
      stream.getTracks().forEach((track) => track.stop())
      return
    }
    streamRef.current = stream

    try {
      const track = stream.getVideoTracks()[0]
      const caps = track?.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined
      setTorchAvailable(!!caps?.torch)
    } catch {
      setTorchAvailable(false)
    }

    const detector = await createNativeDetector()
    if (!mountedRef.current) {
      stream.getTracks().forEach((track) => track.stop())
      return
    }

    if (detector) {
      try {
        video.srcObject = stream
        try {
          await video.play()
        } catch {
          // التشغيل التلقائي مكفول عبر muted + playsInline
        }
        if (!mountedRef.current) return
        setMode('live')
        startNativeLoop(detector)
      } catch (e) {
        failWith(e)
      }
    } else {
      const reader = new BrowserMultiFormatReader(HINTS, {
        delayBetweenScanAttempts: ZXING_SCAN_INTERVAL_MS,
        delayBetweenScanSuccess: 0,
      })
      try {
        const onResult = (result: { getText: () => string } | null | undefined): void => {
          if (result) void handleDecoded(result.getText())
        }
        const controls = await reader.decodeFromStream(stream, video, onResult)
        if (!mountedRef.current) {
          controls.stop()
          return
        }
        controlsRef.current = controls
        setTorchAvailable(typeof controls.switchTorch === 'function')
        setMode('live')
      } catch (e) {
        failWith(e)
      }
    }

    window.setTimeout(() => {
      if (!mountedRef.current) return
      if (video.readyState < 2 || video.videoWidth === 0) {
        setError(t('لم تظهر صورة الكاميرا. أغلق النافذة وأعد فتحها، وتأكد من السماح بالكاميرا من إعدادات المتصفح.'))
      }
    }, 4000)
  }, [handleDecoded, startNativeLoop, stopLive])

  const toggleTorch = useCallback(async () => {
    const next = !torchOn
    try {
      const track = streamRef.current?.getVideoTracks()[0]
      if (track) {
        await track.applyConstraints({ advanced: [{ torch: next }] } as unknown as MediaTrackConstraints)
        setTorchOn(next)
        return
      }
      const controls = controlsRef.current
      if (!controls?.switchTorch) return
      await controls.switchTorch(next)
      setTorchOn(next)
    } catch {
      setTorchOn(false)
    }
  }, [torchOn])

  useEffect(() => {
    mountedRef.current = true
    void startLive()
    return () => {
      mountedRef.current = false
      stopLive()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!open) stopLive()
  }, [open, stopLive])

  const isLive = mode === 'live'

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      closable={false}
      width={520}
      centered
      destroyOnClose
      className="camera-scan-modal"
      styles={{ body: { padding: 0 } }}
    >
      <div
        className={`camera-scan-shell${isLive || mode === 'starting' ? '' : ' is-failed'}`}
        aria-label={title || t('مسح الباركود بالكاميرا')}
      >
        <video ref={videoRef} className="camera-scan-video" muted playsInline autoPlay />

        <div className="camera-scan-overlay" aria-hidden="true">
          <div className="camera-scan-frame">
            <i className="camera-scan-corner tl" />
            <i className="camera-scan-corner tr" />
            <i className="camera-scan-corner bl" />
            <i className="camera-scan-corner br" />
            <i className="camera-scan-line" />
          </div>
        </div>

        <div className="camera-scan-topbar">
          <button type="button" className="camera-scan-icon-btn" onClick={onClose} aria-label={t('إغلاق')}>
            <CloseOutlined />
          </button>
          <div className="camera-scan-top-actions">
            {torchAvailable && (
              <button
                type="button"
                className={`camera-scan-icon-btn${torchOn ? ' is-on' : ''}`}
                onClick={() => void toggleTorch()}
                aria-label={t('الفلاش')}
              >
                <ThunderboltOutlined />
              </button>
            )}
          </div>
        </div>

        {mode === 'starting' && (
          <div className="camera-scan-loading">
            <Spin />
            <span>{t('جارٍ تشغيل الكاميرا…')}</span>
          </div>
        )}

        {error && <Alert className="camera-scan-alert" type="warning" showIcon message={error} />}

        {feedback && (
          <div className="camera-scan-feedback">
            <CheckCircleOutlined />
            <span>{feedback}</span>
          </div>
        )}

        {isLive && (
          <div className="camera-scan-statusbar" aria-live="polite">
            <span>{t('جارٍ المسح...')}</span>
          </div>
        )}

        {!isLive && mode === 'failed' && (
          <div className="camera-scan-statusbar is-actions">
            <Button icon={<ReloadOutlined />} type="primary" onClick={() => void startLive()}>
              {t('إعادة المحاولة')}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  )
}

export default BarcodeCameraScanner
