import type { Request, Response, NextFunction } from 'express'
import { AppError } from './errorHandler'
import jwt from 'jsonwebtoken'

/**
 * Auth middleware - آمن مع JWT
 * @see docs/plan.md:4.5
 * - في production يجب حماية كل المسارات عبر requireAuth
 * - authStub القديم تم إصلاحه: لا يقبل x-role بدون تحقق، الدور الافتراضي cashier
 */

export interface AuthUser {
  id: number
  username: string
  role: 'admin' | 'cashier' | 'manager'
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser
    }
  }
}

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET || process.env.AUTH_SECRET
  if (!secret || secret.length < 32) {
    if (process.env.NODE_ENV === 'production') {
      console.warn('[Auth] تحذير: JWT_SECRET غير مضبوط أو قصير - استخدم متغير بيئة قوي (32+ حرف)')
    }
    // fallback for LAN desktop: use deterministic but warn
    return secret || 'cosmetic-dev-secret-change-in-production-32chars!'
  }
  return secret
}

export function signToken(user: AuthUser): string {
  const secret = getJwtSecret()
  return jwt.sign({ id: user.id, username: user.username, role: user.role }, secret, { expiresIn: '12h' })
}

export function verifyToken(token: string): AuthUser | null {
  try {
    const secret = getJwtSecret()
    const payload = jwt.verify(token, secret) as AuthUser & { iat: number; exp: number }
    if (!payload.username || !payload.role) return null
    return { id: payload.id, username: payload.username, role: payload.role }
  } catch {
    return null
  }
}

/**
 * authenticate - يتحقق من JWT في Authorization header
 * يدعم: Authorization: Bearer <token> أو x-auth-token
 * إذا لم يوجد token، لا يضع user (يتطلب requireAuth لاحقاً)
 * لا يقبل x-username/x-role بدون token
 */
export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = (req.headers['authorization'] as string) || ''
  const tokenFromHeader = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null
  const token = tokenFromHeader || (req.headers['x-auth-token'] as string) || (req.query.token as string) || null

  if (token) {
    const user = verifyToken(token)
    if (user) {
      req.user = user
    } else if (process.env.REQUIRE_AUTH === 'true') {
      // المصادقة مفروضة: نرفض التوكن غير الصالح/المنتهي
      throw new AppError('رمز التحقق غير صالح أو منتهي - يرجى تسجيل الدخول مجدداً', 401, { code: 'INVALID_TOKEN' })
    }
    // المصادقة غير مفروضة (REQUIRE_AUTH!=true): التوكن المنتهي يُعامل كزائر.
    // كان الرفض هنا يحجب كل طلبات أي متصفح يحتفظ بتوكن قديم (مثلاً الهاتف بعد 12 ساعة)
    // رغم أن الخادم لا يفرض تسجيل الدخول أصلاً - راجع docs/network-setup.md:4.3
  }
  // لا نضع مستخدم افتراضي هنا - يبقى undefined حتى يمرر requireAuth لاحقاً إن لزم
  next()
}

/**
 * authStub محصن (legacy) - يحافظ على التوافق لكن بتحصين
 * - لا يقبل x-role بدون JWT في production
 * - الدور الافتراضي cashier وليس admin (إصلاح Medium CWE-280)
 * - في production يجب تعطيله والاعتماد على authenticate + requireAuth
 */
export function authStub(req: Request, _res: Response, next: NextFunction): void {
  // حاول JWT أولاً
  const authHeader = (req.headers['authorization'] as string) || ''
  const tokenFromHeader = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null
  const token = tokenFromHeader || (req.headers['x-auth-token'] as string) || null
  if (token) {
    const user = verifyToken(token)
    if (user) {
      req.user = user
      return next()
    }
    // token present but invalid -> deny فقط عند فرض المصادقة
    if (process.env.REQUIRE_AUTH === 'true') {
      throw new AppError('رمز التحقق غير صالح', 401, { code: 'INVALID_TOKEN' })
    }
    // غير مفروضة: نُكمل كزائر بدل حجب الطلب
  }

  // بدون token: تحقق هل نحن في بيئة LAN موثوقة مع السماح المؤقت؟
  // في التطوير نسمح بـ x-username لكن الدور cashier فقط، وليس admin
  const allowLegacy = process.env.AUTH_LEGACY_ALLOW === 'true' || process.env.NODE_ENV !== 'production'
  if (allowLegacy) {
    const username = (req.headers['x-username'] as string) || undefined
    if (username) {
      // sanitize username
      if (!/^[a-zA-Z0-9_\-@.]{1,64}$/.test(username)) {
        throw new AppError('اسم المستخدم غير صالح', 400)
      }
      // الدور دائماً cashier ما لم يكن هناك JWT admin
      req.user = { id: 1, username, role: 'cashier' }
    } else {
      // لا نضع admin افتراضي - نترك undefined ليتعامل معه المسار أو نضع cashier محدود
      // للتوافق مع النظام الأحادي المستخدم: إن لم يمرر شيء ولم يكن هناك auth مطلوب، نضع cashier
      // لكن هذا يمنع تصعيد admin
      req.user = { id: 1, username: 'cashier', role: 'cashier' }
    }
    return next()
  }

  // في production بدون legacy وبدون token -> لا يوجد user
  next()
}

/**
 * يفرض وجود مستخدم مسجل
 */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    throw new AppError('غير مصرح - يجب تسجيل الدخول', 401, { code: 'UNAUTHORIZED' })
  }
  next()
}

/**
 * تحقق دور admin
 */
export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'admin') {
    throw new AppError('هذه العملية تتطلب صلاحيات مدير', 403, { code: 'FORBIDDEN' })
  }
  next()
}
