import { api } from '../api/client'
import { t } from '../../common/i18n'

/** صيغ الباركود الشائعة موجودة داخل BarcodeCameraScanner (حزمة الكاميرا المتأخرة). */

/** تنظيف النص المقروء من الكاميرا قبل البحث */
export function sanitizeScannedCode(raw: string): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * بعض القارئات تعيد UPC-A (12 رقماً) بدل EAN-13 (13 رقماً) أو العكس.
 * نجرّب الصيغتين حتى يجد المنتج في قاعدة البيانات.
 */
export function barcodeVariants(raw: string): string[] {
  const base = sanitizeScannedCode(raw)
  if (!base) return []
  const out = new Set<string>([base])
  if (/^\d{13}$/.test(base) && base.startsWith('0')) out.add(base.slice(1))
  if (/^\d{12}$/.test(base)) out.add(`0${base}`)
  return Array.from(out)
}

export interface ResolvedBarcode {
  product: Record<string, unknown>
  code: string
}

/**
 * يبحث عن المنتج بكل صيغ الباركود المحتملة.
 * يعيد أول منتج موجود مع الباركود الذي نجح البحث به.
 */
export async function resolveProductByBarcode(raw: string): Promise<ResolvedBarcode | null> {
  for (const code of barcodeVariants(raw)) {
    try {
      const product = (await api.products.getByBarcode(code)) as Record<string, unknown> | null
      if (product && product.id) return { product, code }
    } catch {
      // جرّب الصيغة التالية
    }
  }
  return null
}

/** وصف مختصر للمنتج بعد المسح */
export function productLabel(product: Record<string, unknown>): string {
  const name = String(product.name ?? '').trim()
  return name || t('المنتج')
}
