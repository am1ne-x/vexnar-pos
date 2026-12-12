import * as bcrypt from 'bcryptjs'
import { getDb } from '../../db/connection'
import { AppError } from '../../middleware/errorHandler'
import { credentialVariants, normalizeCredential } from '../auth/auth.service'

/**
 * حماية قسم التقارير بكلمة مرور مستقلة.
 *
 * - تُخزَّن كلمة المرور كـ bcrypt hash في جدول settings بالمفتاح
 *   `reports_password_hash`، ولا تُعاد أبداً إلى الواجهة.
 * - إن لم تُضبط كلمة مرور خاصة بعد، يتم التحقق من كلمة مرور حساب المدير
 *   (وهذا هو السلوك الافتراضي المطلوب).
 * - حماية من التخمين: 5 محاولات فاشلة خلال 15 دقيقة توقف المحاولات 15 دقيقة.
 *
 * ملاحظة: هذا الملف يُستخدم من عملية Electron الرئيسية (IPC) ومن خادم
 * Express (وضع الويب) معاً، لذلك يبقى العدّاد في ذاكرة العملية.
 */

const MAX_ATTEMPTS = 5
const WINDOW_MS = 15 * 60 * 1000
const BLOCK_MS = 15 * 60 * 1000

interface AttemptEntry {
  count: number
  firstAttempt: number
  blockedUntil?: number
}

const attempts = new Map<string, AttemptEntry>()

function checkThrottle(key: string): void {
  const now = Date.now()
  const entry = attempts.get(key)
  if (!entry) return

  if (entry.blockedUntil && now < entry.blockedUntil) {
    const secs = Math.ceil((entry.blockedUntil - now) / 1000)
    throw new AppError(`محاولات كثيرة — حاول مرة أخرى بعد ${secs} ثانية`, 429, {
      code: 'REPORTS_RATE_LIMITED',
    })
  }

  if (now - entry.firstAttempt > WINDOW_MS) {
    attempts.delete(key)
  }
}

function recordAttempt(key: string, success: boolean): void {
  if (success) {
    attempts.delete(key)
    return
  }

  const now = Date.now()
  const entry = attempts.get(key)
  if (!entry || now - entry.firstAttempt > WINDOW_MS) {
    attempts.set(key, { count: 1, firstAttempt: now })
    return
  }

  entry.count += 1
  if (entry.count >= MAX_ATTEMPTS) {
    entry.blockedUntil = now + BLOCK_MS
  }
}

/** توليد hash متوافق مع كلمات مرور التطبيق (تطبيع الأرقام العربية/المحارف المخفية). */
export function hashReportsPassword(plain: string): Promise<string> {
  return bcrypt.hash(normalizeCredential(plain) || plain, 10)
}

/** مقارنة كلمة المرور بكل بدائل الإدخال (الأرقام العربية، المسافات، المحارف المخفية). */
async function compareAgainst(hash: string, plain: string): Promise<boolean> {
  for (const candidate of credentialVariants(plain)) {
    if (await bcrypt.compare(candidate, hash)) return true
  }
  return false
}

/**
 * التحقق من كلمة مرور قسم التقارير.
 * يرمي AppError برسالة عربية واضحة عند الفشل أو الحظر.
 */
export async function verifyReportsPassword(plain: string, key = 'local'): Promise<void> {
  checkThrottle(key)

  const db = getDb()
  const row = (await db('settings')
    .where({ key: 'reports_password_hash' })
    .first()) as { value?: string } | undefined

  let ok = false
  if (row?.value) {
    ok = await compareAgainst(row.value, plain)
  } else {
    // الاحتياطي: كلمة مرور حساب المدير حتى تُضبط كلمة مرور خاصة للتقارير.
    // نبحث بالدور لا بالاسم حتى يبقى يعمل بعد تغيير اسم المستخدم.
    const admin = (await db('users').where({ role: 'admin' }).first()) as
      | { password_hash?: string; is_active?: number | boolean }
      | undefined
    if (!admin?.password_hash) {
      throw new AppError('لا يوجد حساب مدير لاستخدام كلمة مروره الافتراضية', 500)
    }
    if (!admin.is_active) {
      throw new AppError('حساب المدير غير نشط', 403)
    }
    ok = await compareAgainst(admin.password_hash, plain)
  }

  recordAttempt(key, ok)
  if (!ok) {
    throw new AppError('كلمة المرور غير صحيحة', 401, { code: 'INVALID_REPORTS_PASSWORD' })
  }
}

/** تنظيف العدّاد — مفيد عند تغيير كلمة المرور حتى لا يبقى حظر قديم. */
export function clearReportsPasswordAttempts(): void {
  attempts.clear()
}
