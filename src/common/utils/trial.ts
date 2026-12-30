/**
 * ثوابت ونصوص النسخة التجريبية المشتركة بين العملية الرئيسية والواجهة.
 * (لا تعتمد على Node أو Electron حتى تُستورد في الـrenderer بأمان.)
 */
export const TRIAL_DAYS = 1
export const TRIAL_HOURS = TRIAL_DAYS * 24
export const TRIAL_DAY_MS = 24 * 60 * 60 * 1000
export const TRIAL_DURATION_MS = TRIAL_DAYS * TRIAL_DAY_MS
/** آخر 6 ساعات: يظهر «أقل من يوم» ويتحول الشريط العلوي إلى الأحمر. */
export const TRIAL_WARNING_MS = 6 * 60 * 60 * 1000
export const TRIAL_ORDER_URL = 'https://vexnar.pages.dev'
export const TRIAL_ACCOUNT_URL = 'https://www.instagram.com/vexnarr/'
/** رقم الطلب الهاتفي (مكالمة فقط). */
export const TRIAL_CONTACT_PHONE = '0675129446'
/** يعرض الرقم الجزائري المكوّن من 10 أرقام بوضوح: 0675 12 94 46. */
export function formatTrialPhone(raw: string = TRIAL_CONTACT_PHONE): string {
  const digits = raw.replace(/\D/g, '')
  if (digits.length !== 10) return raw
  return `${digits.slice(0, 4)} ${digits.slice(4, 6)} ${digits.slice(6, 8)} ${digits.slice(8, 10)}`
}
export const TRIAL_CONTACT_PHONE_DISPLAY = formatTrialPhone()
export const TRIAL_LOGIN_USERNAME = 'amine'
export const TRIAL_LOGIN_PASSWORD = 'amine9999'

export type TrialProblem =
  | 'expired'
  | 'tampered'
  | 'clock_rollback'
  | 'binding_mismatch'
  | 'needs_internet'
  | 'revoked'
  | 'device_unavailable'

/** وصف مدة التجربة بالعربية (للترحيب والدليل). */
export function trialDurationLabel(): string {
  if (TRIAL_DAYS === 1) return 'يوم واحد'
  if (TRIAL_DAYS === 2) return 'يومان'
  return `${TRIAL_DAYS} أيام`
}

/** عدد الأيام المتبقية مكتوبًا بالعربية (للشريط العلوي). تدعم السجلات القديمة 3 أيام. */
export function formatTrialRemaining(remainingMs: number): string {
  if (remainingMs > 2 * TRIAL_DAY_MS) return '3 أيام'
  if (remainingMs > TRIAL_DAY_MS) return 'يومان'
  if (remainingMs > TRIAL_WARNING_MS) return 'يوم واحد'
  return 'أقل من يوم'
}

/** نص واضح لكل حالة رفض للنسخة التجريبية. */
export function trialProblemMessage(problem: TrialProblem | null): string {
  switch (problem) {
    case 'expired':
      return 'انتهت مدة النسخة التجريبية (يوم واحد).'
    case 'clock_rollback':
      return 'تم تغيير تاريخ ويندوز إلى الوراء.\nأعد ضبط التاريخ الصحيح ثم أعد تشغيل البرنامج.'
    case 'binding_mismatch':
      return 'هذه النسخة التجريبية مربوطة بحاسوب آخر.'
    case 'needs_internet':
      return 'يلزم اتصال بالإنترنت لتسجيل النسخة التجريبية عند أول تشغيل.\nاتصل بالإنترنت ثم أعد المحاولة.'
    case 'revoked':
      return 'أُلغيت صلاحية هذه النسخة التجريبية.'
    case 'device_unavailable':
      return 'تعذّر التعرف على هذا الحاسوب لتسجيل النسخة التجريبية.\nتواصل مع دعم Vexnar.'
    case 'tampered':
    default:
      return 'تعذّر التحقق من مدة النسخة التجريبية.\nأعد التثبيت أو تواصل مع دعم Vexnar.'
  }
}
