/**
 * ملاءمة حجم النافذة مع مساحة عمل الشاشة.
 *
 * المشكلة: الأحجام الافتراضية للنوافذ (1280×800 و1360×850...) أكبر من مساحة
 * العمل على شاشات 1366×768، أو بعد تكبير Windows بنسبة 125%، فتظهر النافذة
 * مقطوعة من الأسفل أو خارج الشاشة. هذا الحساب يضمن أن تدخل النافذة كاملة
 * دون المساس بالحد الأدنى المطلوب للواجهة إلا إذا كانت الشاشة أصغر منه.
 */

export interface WindowSize {
  width: number
  height: number
  minWidth: number
  minHeight: number
}

export interface WorkAreaSize {
  width: number
  height: number
}

/** هامش صغير حتى لا تلتصق النافذة بحواف الشاشة */
export const WINDOW_FIT_MARGIN = 8

/** حد أدنى مطلق حتى لا نصغّر النافذة أكثر من اللازم على شاشات غير معتادة */
export const WINDOW_ABS_MIN_WIDTH = 320
export const WINDOW_ABS_MIN_HEIGHT = 240

export function fitWindowSizeToWorkArea(
  base: WindowSize,
  workArea: WorkAreaSize,
  margin = WINDOW_FIT_MARGIN
): WindowSize {
  const usableWidth = Math.max(WINDOW_ABS_MIN_WIDTH, Math.floor(workArea.width - margin))
  const usableHeight = Math.max(WINDOW_ABS_MIN_HEIGHT, Math.floor(workArea.height - margin))

  return {
    width: Math.min(base.width, usableWidth),
    height: Math.min(base.height, usableHeight),
    // لا يمكن أن يكون الحد الأدنى أكبر من مساحة الشاشة، وإلا استحال إدخال النافذة
    minWidth: Math.min(base.minWidth, usableWidth),
    minHeight: Math.min(base.minHeight, usableHeight),
  }
}
