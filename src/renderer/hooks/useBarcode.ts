import { useEffect, useRef } from 'react'

interface UseBarcodeOptions {
  onScan: (barcode: string) => void
  enabled?: boolean
  minLength?: number
  maxLength?: number
  timeoutMs?: number
}

/**
 * يلتقط إدخال Barcode scanner الذي يعمل كـ keyboard wedge
 * يكتب أرقام بسرعة + Enter
 */
export function useBarcode({ onScan, enabled = true, minLength = 4, maxLength = 20, timeoutMs = 80 }: UseBarcodeOptions) {
  const buffer = useRef('')
  const lastTime = useRef<number>(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!enabled) return

    const handler = (e: KeyboardEvent) => {
      const now = Date.now()
      const delta = now - lastTime.current
      lastTime.current = now

      // إن كان يكتب بسرعة (< timeoutMs) نعتبره scanner
      // لكن أيضاً نسمح بتراكم حتى Enter
      if (e.key === 'Enter') {
        const val = buffer.current.trim()
        if (val.length >= minLength && val.length <= maxLength) {
          // إن كان أرقام فقط أو أرقام+حروف
          onScan(val)
        }
        buffer.current = ''
        if (timer.current) clearTimeout(timer.current)
        return
      }

      // فقط أحرف قابلة للطباعة
      if (e.key.length === 1) {
        // m5: استخدم timeoutMs للتمييز بين كتابة يدوية و scanner
        // إن كان delta > timeoutMs*6 نعتبره كتابة يدوية
        const manualThreshold = Math.max(500, timeoutMs * 6)
        if (delta > manualThreshold && buffer.current.length > 0) {
          buffer.current = ''
        }
        buffer.current += e.key

        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => {
          buffer.current = ''
        }, timeoutMs * 12)
      } else if (e.key === 'Backspace') {
        buffer.current = buffer.current.slice(0, -1)
      } else if (e.key === 'Escape') {
        buffer.current = ''
      }
    }

    window.addEventListener('keydown', handler)
    return () => {
      window.removeEventListener('keydown', handler)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [onScan, enabled, minLength, maxLength, timeoutMs])
}
