import { ipcMain } from 'electron'
import * as authService from '../../server/modules/auth/auth.service'
import { loginSchema, changePasswordSchema, updateAccountSchema } from '../../server/modules/auth/auth.validation'
import { verifyToken } from '../../server/middleware/auth'
import { validateIpc } from './validateIpc'
import { z } from 'zod'

// Throttling بسيط لمنع brute force على auth:login (داخل Main process)
const loginAttempts = new Map<string, { count: number; firstAttempt: number; blockedUntil?: number }>()
let MAX_ATTEMPTS = 5
let WINDOW_MS = 15 * 60 * 1000 // 15 دقيقة
let BLOCK_MS = 15 * 60 * 1000

/** يقرأ سياسة الدخول من الإعدادات قبل كل محاولة (كاش الإعدادات يخفّض التكلفة). */
async function loadSecurityPolicy(): Promise<void> {
  try {
    const { getSettingsMap } = await import('../../server/modules/settings/settings.service')
    const s = await getSettingsMap()
    const attempts = Number(s.security_max_login_attempts)
    const lockMinutes = Number(s.security_lock_minutes)
    if (Number.isFinite(attempts) && attempts >= 3 && attempts <= 20) MAX_ATTEMPTS = Math.round(attempts)
    if (Number.isFinite(lockMinutes) && lockMinutes >= 1 && lockMinutes <= 60) {
      BLOCK_MS = Math.round(lockMinutes) * 60 * 1000
      WINDOW_MS = BLOCK_MS
    }
  } catch {
    /* القيم الافتراضية آمنة */
  }
}

function checkLoginThrottle(key: string): void {
  const now = Date.now()
  const entry = loginAttempts.get(key)
  if (entry) {
    if (entry.blockedUntil && now < entry.blockedUntil) {
      const secs = Math.ceil((entry.blockedUntil - now) / 1000)
      const err = new Error(`محاولات كثيرة - حاول مرة أخرى بعد ${secs} ثانية`) as Error & { status?: number; messageAr?: string; code?: string }
      err.status = 429
      err.messageAr = `محاولات تسجيل دخول كثيرة - حاول مرة أخرى بعد ${secs} ثانية`
      err.code = 'RATE_LIMITED'
      throw err
    }
    // نافذة انتهت -> إعادة الضبط
    if (now - entry.firstAttempt > WINDOW_MS) {
      loginAttempts.delete(key)
    }
  }
}

function recordLoginAttempt(key: string, success: boolean): void {
  if (success) {
    loginAttempts.delete(key)
    return
  }
  const now = Date.now()
  const entry = loginAttempts.get(key)
  if (!entry || now - entry.firstAttempt > WINDOW_MS) {
    loginAttempts.set(key, { count: 1, firstAttempt: now })
  } else {
    entry.count += 1
    if (entry.count >= MAX_ATTEMPTS) {
      entry.blockedUntil = now + BLOCK_MS
    }
  }
}

function mapDbError(err: unknown): never {
  const msg = err instanceof Error ? err.message : String(err)
  const lower = msg.toLowerCase()
  if (
    msg.includes('KnexTimeoutError') ||
    msg.includes('TimeoutError') ||
    msg.includes('Knex: Timeout') ||
    lower.includes('pool is full') ||
    lower.includes('acquiretimout') ||
    msg.includes('acquireTimeoutMillis') ||
    msg.includes('Unable to acquire a connection')
  ) {
    const e = new Error('قاعدة البيانات مشغولة حالياً - حاول مرة أخرى بعد لحظات') as Error & { status?: number; messageAr?: string; code?: string }
    e.status = 503
    e.messageAr = 'قاعدة البيانات مشغولة حالياً - حاول مرة أخرى بعد لحظات'
    e.code = 'DB_POOL_TIMEOUT'
    throw e
  }
  throw err as Error
}

export function registerAuthIpc(): void {
  ipcMain.handle('auth:login', async (_e, data) => {
    const key = (data?.username as string) || 'unknown'
    await loadSecurityPolicy()
    checkLoginThrottle(key)
    try {
      const parsed = validateIpc(loginSchema, data)
      const result = await authService.login(parsed)
      recordLoginAttempt(key, true)
      return result
    } catch (err) {
      // سجل محاولة فاشلة فقط عند خطأ بيانات الاعتماد أو validation، لا عند timeout؟
      // نسجل فشل فقط إذا لم يكن timeout
      const msg = err instanceof Error ? err.message : String(err)
      const isTimeout = msg.includes('KnexTimeoutError') || msg.includes('TimeoutError') || msg.toLowerCase().includes('pool is full')
      if (!isTimeout) recordLoginAttempt(key, false)
      // حول أخطاء pool/timeout لرسالة عربية 503
      try {
        if (isTimeout) mapDbError(err)
      } catch (mapped) {
        throw mapped
      }
      // إن كان الخطأ timeout لكن لم يُلتقط أعلاه، نحاول أيضاً
      const lower = msg.toLowerCase()
      if (lower.includes('timeout') || lower.includes('pool')) {
        try { mapDbError(err) } catch (m) { throw m }
      }
      throw err
    }
  })

  ipcMain.handle('auth:me', async (_e, username: string) => {
    try {
      validateIpc(z.string().min(1, 'اسم المستخدم مطلوب'), username)
      return await authService.me(username)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.toLowerCase().includes('timeout') || msg.toLowerCase().includes('pool')) {
        try { mapDbError(err) } catch (m) { throw m }
      }
      throw err
    }
  })

  ipcMain.handle('auth:changePassword', async (_e, username: string, oldPass: string, newPass: string) => {
    try {
      const parsed = validateIpc(changePasswordSchema, { username, oldPassword: oldPass, newPassword: newPass })
      return await authService.changePassword(parsed.username || username, parsed.oldPassword, parsed.newPassword)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.toLowerCase().includes('timeout') || msg.toLowerCase().includes('pool')) {
        try { mapDbError(err) } catch (m) { throw m }
      }
      throw err
    }
  })

  ipcMain.handle('auth:users', async () => {
    try {
      return await authService.listUsers()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.toLowerCase().includes('timeout') || msg.toLowerCase().includes('pool')) {
        try { mapDbError(err) } catch (m) { throw m }
      }
      throw err
    }
  })

  /** تحديث بيانات الدخول (اسم المستخدم/كلمة المرور) — للمدير المسجّل فقط */
  ipcMain.handle('auth:updateAccount', async (_e, data, authToken?: string) => {
    const user = authToken ? verifyToken(authToken) : null
    if (!user) {
      const err = new Error('انتهت الجلسة - سجّل الدخول مجدداً') as Error & { status?: number; code?: string; messageAr?: string }
      err.status = 401
      err.code = 'UNAUTHORIZED'
      err.messageAr = 'انتهت الجلسة - سجّل الدخول مجدداً'
      throw err
    }
    if (user.role !== 'admin') {
      const err = new Error('هذه العملية تتطلب صلاحيات مدير') as Error & { status?: number; code?: string; messageAr?: string }
      err.status = 403
      err.code = 'FORBIDDEN'
      err.messageAr = 'هذه العملية تتطلب صلاحيات مدير'
      throw err
    }
    try {
      const parsed = validateIpc(updateAccountSchema, data)
      return await authService.updateAccount(user.username, parsed)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.toLowerCase().includes('timeout') || msg.toLowerCase().includes('pool')) {
        try { mapDbError(err) } catch (m) { throw m }
      }
      throw err
    }
  })
}
