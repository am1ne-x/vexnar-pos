import { screen } from 'electron'
import { fitWindowSizeToWorkArea, type WindowSize } from '../../common/utils/windowFit'

/**
 * يُرجع حجم نافذة يدخل كاملًا في مساحة عمل الشاشة الأساسية.
 * تُستدعى عند إنشاء النوافذ بعد جهوزية التطبيق (screen متاح بعد ready).
 */
export function fitWindowSize(base: WindowSize): WindowSize {
  try {
    const workArea = screen.getPrimaryDisplay().workAreaSize
    return fitWindowSizeToWorkArea(base, workArea)
  } catch {
    // في حال تعذّرت قراءة الشاشة نُبقي الأحجام الافتراضية بدل إفشال فتح النافذة
    return base
  }
}
