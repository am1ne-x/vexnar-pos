import { clearAuthSession, getAuthToken, isAuthTokenExpired } from '../api/client'
import { useAuthStore } from '../stores/authStore'

/** مفتاح يخزّن معرّف آخر تشغيل فُتحت فيه الجلسة الحالية */
const LAUNCH_KEY = 'app-launch-id'

/**
 * علامة في sessionStorage تعني أن التطبيق مفتوح حالياً في هذا التبويب.
 * تبقى عند تحديث الصفحة (F5) وتُمسح تلقائياً عند إغلاق التبويب/المتصفح،
 * فبها نعرف أن الفتح الجديد على الهاتف يجب أن يطلب كلمة السر.
 */
const WEB_SESSION_KEY = 'app-web-session-open'

type DesktopBridge = {
  app?: { launchId?: () => Promise<string> }
}

/** هل هذه نافذة قسم مستقلة؟ (المبيعات/التقارير) — لا تُعتبر فتحاً جديداً */
function isStandaloneWindow(): boolean {
  try {
    return new URLSearchParams(window.location.search).has('standalone')
  } catch {
    return false
  }
}

/** إنهاء الجلسة الحالية (الحالة + التوكن) قبل رسم الواجهة */
function endSession(): void {
  // الترتيب مهم: logout أولاً حتى لا تعيد الكتابة إلى localStorage بعد المسح
  useAuthStore.getState().logout()
  clearAuthSession()
}

function readWebSession(): string | null {
  try {
    return sessionStorage.getItem(WEB_SESSION_KEY)
  } catch {
    return null
  }
}

function markWebSessionOpen(): void {
  try {
    sessionStorage.setItem(WEB_SESSION_KEY, '1')
  } catch {
    /* التخزين غير متاح — لا نمنع فتح البرنامج */
  }
}

/**
 * وضع الهاتف/المتصفح: نطلب الدخول عند كل فتح جديد للتطبيق.
 *
 * - كل فتح جديد (إغلاق المتصفح/التبويب ثم إعادته): لا توجد العلامة ⇒ مسح الجلسة.
 * - تحديث الصفحة أو التنقل الداخلي: العلامة موجودة ⇒ إبقاء الجلسة.
 * - إن انتهت صلاحية التوكن (12 ساعة) يُطلب الدخول حتى داخل نفس الفتح.
 * - نوافذ الأقسام المستقلة (?standalone=pos|reports) لا تمسح الجلسة.
 */
function ensureWebLoginRequired(): void {
  if (isStandaloneWindow()) return

  if (!readWebSession()) {
    // فتح جديد للتطبيق: امسح أي جلسة محفوظة من فتح سابق
    endSession()
    markWebSessionOpen()
    return
  }

  // نفس الفتح: نُبقي الجلسة ما دام التوكن صالحاً
  if (isAuthTokenExpired(getAuthToken())) endSession()
}

/**
 * فرض صفحة تسجيل الدخول في بداية كل تشغيل للبرنامج.
 *
 * داخل Electron: العملية الرئيسية تولّد معرّفاً جديداً عند كل تشغيل
 * (app:launch-id). إن اختلف عن المعرّف المحفوظ من التشغيل السابق فهذا يعني
 * أن البرنامج أُعيد تشغيله، فتُمسح الجلسة والتوكن قبل رسم الواجهة.
 *
 * - إعادة تحميل الصفحة داخل نفس التشغيل (F5) لا تسجّل الخروج.
 * - نوافذ الأقسام المستقلة (المبيعات/التقارير) تتشارك نفس المعرّف فلا تُخرج المستخدم.
 * - في وضع المتصفح/الهاتف يُطبَّق نفس المبدأ عبر علامة sessionStorage.
 */
export async function ensureLoginRequired(): Promise<void> {
  try {
    const bridge = (window as unknown as { api?: DesktopBridge }).api
    if (!bridge?.app?.launchId) {
      // وضع الهاتف/المتصفح (لا يوجد جسر Electron)
      ensureWebLoginRequired()
      return
    }

    const launchId = await bridge.app.launchId()
    if (!launchId) return

    const storedId = localStorage.getItem(LAUNCH_KEY)
    if (storedId === launchId) return

    // تشغيل جديد: أنهِ أي جلسة محفوظة من التشغيل السابق
    endSession()
    localStorage.setItem(LAUNCH_KEY, launchId)
  } catch {
    // لا نمنع فتح البرنامج أبداً بسبب فشل هذا الفحص
  }
}
