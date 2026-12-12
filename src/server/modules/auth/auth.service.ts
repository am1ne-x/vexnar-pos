import { getDb } from '../../db/connection'
import { AppError } from '../../middleware/errorHandler'
import * as bcrypt from 'bcryptjs'
import type { LoginDTO } from './auth.validation'

const EASTERN_DIGITS = '٠١٢٣٤٥٦٧٨٩'
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
const INVISIBLE_CHARS = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g

/**
 * توحيد الأرقام العربية/الفارسية إلى لاتينية.
 * لوحات مفاتيح الهاتف العربية قد تُدخل ١٢٣ بدل 123 في كلمة المرور،
 * فيرفض الخادم بيانات صحيحة. نعالج ذلك هنا احتياطياً حتى لو لم يصلحها المتصفح.
 */
function toLatinDigits(value: string): string {
  let out = ''
  for (const ch of value) {
    const eastern = EASTERN_DIGITS.indexOf(ch)
    if (eastern >= 0) {
      out += String(eastern)
      continue
    }
    const persian = PERSIAN_DIGITS.indexOf(ch)
    if (persian >= 0) {
      out += String(persian)
      continue
    }
    if (ch === '٫') {
      out += '.'
      continue
    }
    if (ch === '٬') continue
    out += ch
  }
  return out
}

function stripInvisible(value: string): string {
  return value.replace(INVISIBLE_CHARS, '')
}

export function normalizeCredential(value: string): string {
  return toLatinDigits(stripInvisible(String(value ?? ''))).trim()
}

function toArabicDigits(value: string): string {
  return value.replace(/[0-9]/g, (digit) => EASTERN_DIGITS[Number(digit)])
}

function toPersianDigits(value: string): string {
  return value.replace(/[0-9]/g, (digit) => PERSIAN_DIGITS[Number(digit)])
}

/** وصف آمن للإدخال في السجل — لا يسجّل كلمة المرور نفسها أبداً */
function credentialHint(value: string): Record<string, unknown> {
  const text = String(value ?? '')
  return {
    length: text.length,
    arabicDigits: /[٠-٩۰-۹]/.test(text),
    arabicLetters: /[\u0600-\u06FF]/.test(text),
    startsWithUppercase: /^[A-Z]/.test(text),
    surroundingSpaces: text !== text.trim(),
    invisibleChars: stripInvisible(text) !== text,
  }
}

function logLoginFailure(data: LoginDTO): void {
  try {
    console.warn(
      '[Auth] فشل تسجيل الدخول:',
      JSON.stringify({
        username: data.username,
        usernameHint: credentialHint(data.username),
        passwordHint: credentialHint(data.password),
      })
    )
  } catch {
    // السجل ليس حرجاً
  }
}

/**
 * بدائل آمنة للمقارنة: النص كما أُدخل أولاً، ثم نسخة منظفة.
 * هذا يحل مشكلة لوحة مفاتيح الهاتف (أرقام عربية/فارسية، مسافات، محارف مخفية)
 * دون تغيير كلمات المرور القديمة أو رفضها.
 */
export function credentialVariants(value: string): string[] {
  const exact = String(value ?? '')
  const stripped = stripInvisible(exact)
  const normalized = normalizeCredential(exact)
  const arabicDigits = toArabicDigits(normalized)
  const persianDigits = toPersianDigits(normalized)
  return [
    ...new Set(
      [exact, stripped, normalized, arabicDigits, persianDigits, exact.trim()].filter((v) => v.length > 0)
    ),
  ]
}

type DbUser = Record<string, unknown> & {
  id: number
  username: string
  password_hash: string
  is_active: number | boolean
  role: string
}

function mapDbError(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err)
  const lower = msg.toLowerCase()
  if (
    msg.includes('KnexTimeoutError') ||
    msg.includes('TimeoutError') ||
    lower.includes('pool is full') ||
    msg.includes('acquireTimeout') ||
    msg.includes('Unable to acquire a connection') ||
    lower.includes('timeout acquiring a connection')
  ) {
    throw new AppError('قاعدة البيانات مشغولة حالياً - حاول مرة أخرى بعد لحظات', 503, { code: 'DB_POOL_TIMEOUT' })
  }
  if (msg.includes('ECONNREFUSED') || msg.includes('ENOTFOUND') || msg.includes('ER_ACCESS_DENIED')) {
    throw new AppError('تعذر الاتصال بقاعدة البيانات - تحقق من إعدادات الشبكة', 503, { code: 'DB_CONNECTION_FAILED' })
  }
  throw err as Error
}

export async function login(data: LoginDTO) {
  const db = getDb()
  let user: DbUser | undefined
  try {
    // نجرّب اسم المستخدم كما أُدخل ثم النسخة المنظفة (مسافات/أرقام عربية)
    for (const username of credentialVariants(data.username)) {
      const found = await db('users').where({ username }).first()
      if (found) {
        user = found as DbUser
        break
      }
    }
    if (!user) {
      logLoginFailure(data)
      throw new AppError('اسم المستخدم أو كلمة المرور غير صحيحة', 401, { code: 'INVALID_CREDENTIALS' })
    }
  } catch (err) {
    if (err instanceof AppError) throw err
    mapDbError(err)
  }

  if (!user.is_active) throw new AppError('الحساب معطل', 403)

  // المقارنة exact أولاً (كلمات المرور الحالية تبقى كما هي)،
  // ثم بدائل لإصلاح إدخال الهاتف فقط عند فشل المقارنة الأولى.
  let ok = false
  for (const candidate of credentialVariants(data.password)) {
    if (await bcrypt.compare(candidate, user.password_hash)) {
      ok = true
      break
    }
  }
  if (!ok) {
    logLoginFailure(data)
    throw new AppError('اسم المستخدم أو كلمة المرور غير صحيحة', 401, { code: 'INVALID_CREDENTIALS' })
  }

  // تحسين: تقليل الاستعلامات المتتالية -> تشغيل update + settings بالتوازي، وتجاوز فشلهم دون تعطيل تسجيل الدخول
  let mustChange = false
  const isAdmin = user.role === 'admin'
  try {
    const promises: Promise<unknown>[] = []
    // تحديث last_login لا يجب أن يفشل تسجيل الدخول إذا فشل
    promises.push(
      db('users').where({ id: user.id }).update({ last_login: db.fn.now() }).catch(() => null)
    )
    if (isAdmin) {
      promises.push(
        db('settings').where({ key: 'admin_must_change_password' }).first().catch(() => null).then((row: { value?: string } | null) => {
          mustChange = row?.value === 'true'
        })
      )
    }
    await Promise.all(promises)
  } catch {
    // تجاهل أخطاء settings/last_login - تسجيل الدخول نجح
  }

  const { password_hash, ...safe } = user
  // إصدار JWT للـ LAN API (آمن)
  let token: string | undefined
  try {
    const { signToken } = await import('../../middleware/auth')
    token = signToken({ id: user!.id, username: user!.username, role: user!.role as 'admin' | 'cashier' | 'manager' })
  } catch {}
  return { user: safe, token, mustChangePassword: mustChange, messageAr: 'تم تسجيل الدخول بنجاح' }
}

export async function me(username: string) {
  const db = getDb()
  try {
    const user = await db('users').where({ username }).first()
    if (!user) throw new AppError('المستخدم غير موجود', 404)
    const { password_hash, ...safe } = user as Record<string, unknown> & { password_hash: string }
    return safe
  } catch (err) {
    if (err instanceof AppError) throw err
    mapDbError(err)
  }
}

/** يفرض أدنى طول لكلمة المرور من إعدادات الأمان. */
async function assertPasswordPolicy(password: string): Promise<void> {
  let min = 8
  try {
    // قراءة مفتاح واحد مباشرة (أخف من تحميل كل الإعدادات داخل مسار المصادقة)
    const { getDb } = await import('../../db/connection')
    const row = await getDb()('settings').where({ key: 'security_password_min_length' }).first()
    const value = Number((row as { value?: unknown } | undefined)?.value)
    if (Number.isFinite(value) && value >= 4 && value <= 32) min = Math.round(value)
  } catch {
    min = 8
  }
  const length = String(password ?? '').length
  if (length < min) {
    throw new AppError(`كلمة المرور يجب أن تكون ${min} أحرف على الأقل`, 400, { code: 'PASSWORD_TOO_SHORT' })
  }
}

export async function changePassword(username: string, oldPassword: string, newPassword: string) {
  const db = getDb()
  try {
    let user: (Record<string, unknown> & { id: number; username: string; password_hash: string }) | undefined
    for (const candidate of credentialVariants(username)) {
      const found = await db('users').where({ username: candidate }).first()
      if (found) {
        user = found as typeof user
        break
      }
    }
    if (!user) throw new AppError('المستخدم غير موجود', 404)

    let ok = false
    for (const candidate of credentialVariants(oldPassword)) {
      if (await bcrypt.compare(candidate, user.password_hash)) {
        ok = true
        break
      }
    }
    if (!ok) throw new AppError('كلمة المرور القديمة غير صحيحة', 401)

    await assertPasswordPolicy(newPassword)
    // توحيد الأرقام العربية في الكلمة الجديدة حتى تعمل من أي لوحة مفاتيح لاحقاً
    const hash = await bcrypt.hash(normalizeCredential(newPassword) || newPassword, 10)
    await db('users').where({ id: user.id }).update({ password_hash: hash })
    // بعد أن يغير المدير كلمة السر: أوقف إلزام التغيير حتى لا يُطلب كل مرة
    if (user.role === 'admin') {
      try {
        await db('settings')
          .where({ key: 'admin_must_change_password' })
          .update({ value: 'false' })
      } catch { /* غير حرج */ }
    }
    return { messageAr: 'تم تغيير كلمة المرور' }
  } catch (err) {
    if (err instanceof AppError) throw err
    mapDbError(err)
  }
}

export async function updateAccount(
  currentUsername: string,
  data: { username?: string; currentPassword: string; newPassword?: string }
) {
  const db = getDb()
  try {
    let user: (Record<string, unknown> & { id: number; username: string; password_hash: string; role: string }) | undefined
    for (const candidate of credentialVariants(currentUsername)) {
      const found = await db('users').where({ username: candidate }).first()
      if (found) {
        user = found as typeof user
        break
      }
    }
    if (!user) throw new AppError('المستخدم غير موجود', 404)

    // تأكيد الهوية بكلمة المرور الحالية قبل أي تغيير
    let ok = false
    for (const candidate of credentialVariants(data.currentPassword)) {
      if (await bcrypt.compare(candidate, user.password_hash)) {
        ok = true
        break
      }
    }
    if (!ok) throw new AppError('كلمة المرور الحالية غير صحيحة', 401, { code: 'INVALID_CURRENT_PASSWORD' })

    const updates: Record<string, unknown> = {}

    // اسم المستخدم الجديد (اختياري) — يُطبَّع ويُقارن دون حساسية للأرقام العربية
    if (data.username !== undefined) {
      const desired = normalizeCredential(data.username)
      if (!desired || !/^[\p{L}\p{N}._@-]{3,50}$/u.test(desired)) {
        throw new AppError('اسم المستخدم غير صالح — استخدم 3 إلى 50 حرفاً بدون مسافات', 400, {
          code: 'INVALID_USERNAME',
        })
      }
      if (desired !== user.username) {
        for (const candidate of credentialVariants(desired)) {
          const exists = await db('users').where({ username: candidate }).first()
          if (exists && Number((exists as { id?: number }).id) !== user.id) {
            throw new AppError('اسم المستخدم موجود مسبقاً', 409, { code: 'USERNAME_TAKEN' })
          }
        }
        updates.username = desired
      }
    }

    // كلمة المرور الجديدة (اختيارية)
    if (data.newPassword) {
      await assertPasswordPolicy(data.newPassword)
      updates.password_hash = await bcrypt.hash(normalizeCredential(data.newPassword) || data.newPassword, 10)
    }

    if (!Object.keys(updates).length) {
      const { password_hash, ...safe } = user
      const { signToken } = await import('../../middleware/auth')
      const token = signToken({ id: user.id, username: user.username, role: user.role as 'admin' | 'cashier' | 'manager' })
      return { user: safe, token, messageAr: 'لا توجد تغييرات جديدة' }
    }

    await db('users').where({ id: user.id }).update(updates)

    // بعد تغيير بيانات المدير: أوقف إلزام تغيير كلمة السر الافتراضية
    if (user.role === 'admin') {
      try {
        await db('settings').where({ key: 'admin_must_change_password' }).update({ value: 'false' })
      } catch { /* غير حرج */ }
    }

    const next = { ...user, ...updates } as typeof user
    const { password_hash, ...safe } = next
    const { signToken } = await import('../../middleware/auth')
    const token = signToken({
      id: next.id,
      username: String(next.username),
      role: next.role as 'admin' | 'cashier' | 'manager',
    })
    return { user: safe, token, messageAr: 'تم تحديث بيانات الدخول' }
  } catch (err) {
    if (err instanceof AppError) throw err
    mapDbError(err)
  }
}

export async function listUsers() {
  const db = getDb()
  try {
    const rows = await db('users').select('id', 'username', 'display_name', 'role', 'is_active', 'last_login', 'created_at').orderBy('created_at', 'asc')
    return rows
  } catch (err) {
    mapDbError(err)
  }
}

export async function createUser(data: { username: string; password: string; display_name?: string | null; role?: string }) {
  const db = getDb()
  try {
    const username = normalizeCredential(data.username)
    const exists = await db('users').where({ username }).first()
    if (exists) throw new AppError('اسم المستخدم موجود مسبقاً', 409)
    await assertPasswordPolicy(data.password)
    const hash = await bcrypt.hash(normalizeCredential(data.password) || data.password, 10)
    const [id] = await db('users').insert({
      username,
      password_hash: hash,
      display_name: data.display_name || null,
      role: data.role || 'cashier',
      is_active: true,
    })
    return db('users').where({ id }).select('id', 'username', 'display_name', 'role', 'is_active', 'created_at').first()
  } catch (err) {
    if (err instanceof AppError) throw err
    mapDbError(err)
  }
}
