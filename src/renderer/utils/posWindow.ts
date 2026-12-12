import { api, isWebMode } from '../api/client'

/** الهاتف لا يدعم النوافذ المنبثقة بشكل مريح — ننتقل داخل نفس التبويب */
function isMobileWeb(): boolean {
  try {
    return isWebMode() && window.matchMedia('(max-width: 900px)').matches
  } catch {
    return false
  }
}

/**
 * وضع النافذة المستقلة للمبيعات — تُكتشف عبر ?standalone=pos في عنوان النافذة
 * النافذة المنبثقة تعرض قسم المبيعات فقط (بدون الشريط العلوي للتنقل)
 */
export function isStandalonePos(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('standalone') === 'pos'
  } catch {
    return false
  }
}

/**
 * فتح قسم التقارير في نافذة خارجية مستقلة.
 * داخل Electron: نافذة BrowserWindow منفصلة عبر IPC.
 * في المتصفح: تبويب جديد بنفس التطبيق بوضع التقارير فقط (?standalone=reports).
 * @returns true إذا فُتحت نافذة/تبويب خارجي، false إذا تم التنقل داخلياً
 */
export async function openReportsWindow(fallbackNavigate: (path: string) => void): Promise<boolean> {
  if (isMobileWeb()) {
    fallbackNavigate('/reports')
    return false
  }
  try {
    await api.window.openReports()
    return true
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : ''
    if (msg === 'WEB_MODE_POPUP') {
      try {
        const url = `${window.location.pathname}?standalone=reports`
        const w = window.open(url, '_blank')
        if (w) return true
      } catch { /* ignore - fallback below */ }
    }
    fallbackNavigate('/reports')
    return false
  }
}

/**
 * وضع النافذة المستقلة للتقارير — تُكتشف عبر ?standalone=reports في عنوان النافذة
 * النافذة المنبثقة تعرض قسم التقارير فقط (بدون الشريط العلوي للتنقل)
 */
export function isStandaloneReports(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('standalone') === 'reports'
  } catch {
    return false
  }
}

/**
 * وضع النافذة المستقلة للإعدادات — تُكتشف عبر ?standalone=settings في عنوان النافذة
 * النافذة المنبثقة تعرض قسم الإعدادات فقط (بدون الشريط العلوي للتنقل)
 */
export function isStandaloneSettings(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('standalone') === 'settings'
  } catch {
    return false
  }
}
/**
 * فتح قسم المبيعات في نافذة خارجية مستقلة.
 * داخل Electron: نافذة BrowserWindow منفصلة عبر IPC.
 * في المتصفح: تبويب جديد بنفس التطبيق بوضع المبيعات فقط (?standalone=pos).
 * @returns true إذا فُتحت نافذة/تبويب خارجي، false إذا تم التنقل داخلياً
 */
export async function openSalesWindow(fallbackNavigate: (path: string) => void): Promise<boolean> {
  if (isMobileWeb()) {
    fallbackNavigate('/pos')
    return false
  }
  try {
    await api.window.openPos()
    return true
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : ''
    if (msg === 'WEB_MODE_POPUP') {
      try {
        const url = `${window.location.pathname}?standalone=pos`
        const w = window.open(url, '_blank')
        if (w) return true
      } catch { /* ignore - fallback below */ }
    }
    fallbackNavigate('/pos')
    return false
  }
}

/**
 * فتح قسم الإعدادات في نافذة خارجية مستقلة.
 * الإعدادات متاحة في نسخة سطح المكتب فقط، لذا في المتصفح نعود للتنقل الداخلي
 * (رغم أن التبويب مخفي أصلاً في وضع الويب).
 */
export async function openSettingsWindow(fallbackNavigate: (path: string) => void): Promise<boolean> {
  if (isWebMode()) {
    // الإعدادات غير متاحة في نسخة الويب أصلاً — لا ننتقل إلى مسار غير موجود
    return false
  }
  try {
    await api.window.openSettings()
    return true
  } catch {
    fallbackNavigate('/settings')
    return false
  }
}
