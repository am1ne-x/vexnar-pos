/**
 * منطق تكبير/تصغير واجهة البرنامج.
 *
 * التكبير يغيّر محتوى الصفحة فقط (CSS pixels) ولا يغيّر حجم النافذة نفسها،
 * لذلك لا يُستخدم وحده لملاءمة النوافذ مع الشاشة — انظر windowFit.ts.
 */

export const ZOOM_MIN = 0.7
export const ZOOM_MAX = 1.5
export const ZOOM_STEP = 0.1
export const ZOOM_DEFAULT = 1

/**
 * يقرّب القيمة إلى أقرب خطوة داخل المدى المسموح.
 * القيم غير الصالحة (NaN أو غير الرقمية) تعود إلى 100%.
 */
export function normalizeZoom(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ZOOM_DEFAULT
  const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value))
  const stepped = Math.round(clamped / ZOOM_STEP) * ZOOM_STEP
  const bounded = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, stepped))
  return Math.round(bounded * 100) / 100
}

export function zoomIn(value: number): number {
  return normalizeZoom(value + ZOOM_STEP)
}

export function zoomOut(value: number): number {
  return normalizeZoom(value - ZOOM_STEP)
}
