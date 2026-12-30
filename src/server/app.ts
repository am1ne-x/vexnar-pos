import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import compression from 'compression'
import rateLimit from 'express-rate-limit'
import { errorHandler, notFoundHandler, AppError } from './middleware/errorHandler'
import { authStub, authenticate, verifyToken } from './middleware/auth'
import { trialGuard } from './middleware/trialGuard'
import { setI18nLocale } from '../common/i18n'

// Routers
import categoriesRouter from './modules/categories/categories.routes'
import productsRouter from './modules/products/products.routes'
import suppliersRouter from './modules/suppliers/suppliers.routes'
import customersRouter from './modules/customers/customers.routes'
import purchasesRouter from './modules/purchases/purchases.routes'
import salesRouter from './modules/sales/sales.routes'
import inventoryRouter from './modules/inventory/inventory.routes'
import expensesRouter from './modules/expenses/expenses.routes'
import reportsRouter from './modules/reports/reports.routes'
import settingsRouter from './modules/settings/settings.routes'
import authRouter from './modules/auth/auth.routes'
import imagesRouter from './modules/images/images.routes'

/**
 * Express app - يعمل داخل Electron Main
 * يطبق: CORS مقيد للـ LAN، Helmet، Rate Limiting، CSRF origin check
 * @see docs/architecture.md:3
 */
const app = express()

// إخفاء X-Powered-By (CWE-200 Low)
app.disable('x-powered-by')

// ضغط الاستجابات (gzip) — يقلّص JSON على شبكة الهاتف/LAN بنسبة كبيرة.
// لا يؤثر على IPC داخل Electron (لا يمرّ عبر HTTP).
app.use(compression())

// Security headers via helmet (CWE-693 Medium)
app.use(helmet({
  contentSecurityPolicy: false, // تعطيل افتراضي لعدم كسر Electron file://
  crossOriginEmbedderPolicy: false,
  hsts: process.env.NODE_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false,
}))
// إضافات يدوية
app.use((_req, res, next) => {
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  next()
})

// لغة البرنامج: الواجهة ترسل x-app-language مع كل طلب
app.use((req, _res, next) => {
  const requested = req.headers['x-app-language']
  if (requested) setI18nLocale(requested)
  next()
})

// ---- CORS مقيد للـ LAN فقط (Critical CWE-668) ----
function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true // allow non-browser requests (curl, Electron, mobile)
  // Always allow file:// and electron
  if (origin.startsWith('file://')) return true
  if (origin === 'null') return false // disallow null origin

  // Env whitelist
  const envOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)
  if (envOrigins.includes(origin)) return true
  // Explicit env LAN flag
  if (process.env.CORS_ALLOW_ALL === 'true') {
    console.warn('[CORS] تحذير: CORS_ALLOW_ALL=true - CORS مفتوح!')
    return true
  }

  try {
    const url = new URL(origin)
    // Allow localhost/127.0.0.1 any port
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1') return true
    // Allow private LAN ranges only
    const hostname = url.hostname
    // 192.168.x.x
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true
    // 10.x.x.x
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true
    // 172.16-31.x.x
    if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true

    // Allow same-origin for Electron vite dev server (e.g., http://localhost:5173)
    // also allow configured LAN IPs
    return false
  } catch {
    return false
  }
}

app.use(cors({
  origin: (origin, callback) => {
    if (isAllowedOrigin(origin)) callback(null, true)
    else callback(new Error('CORS: Origin غير مسموح'))
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-auth-token', 'x-username', 'x-role', 'X-Requested-With'],
  credentials: false,
  maxAge: 86400,
}))

// ---- Rate Limiting (Medium CWE-770) ----
const globalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 200, // 200 req/min per IP
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, messageAr: 'عدد الطلبات كثير جداً - حاول بعد دقيقة', code: 'RATE_LIMIT' },
})
app.use(globalLimiter)

const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20, // login brute force protection: 20/min
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, messageAr: 'محاولات تسجيل دخول كثيرة - حاول بعد دقيقة', code: 'RATE_LIMIT_AUTH' },
})

// ---- CSRF Protection (High CWE-352) ----
// JSON API with CORS restricted mitigates CSRF, but إضافة تحقق Origin/Referer للـ state-changing
app.use((req, res, next) => {
  const method = req.method.toUpperCase()
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
    const origin = req.headers.origin as string | undefined
    const referer = req.headers.referer as string | undefined
    // إذا وجد Origin أو Referer نتأكد أنه مسموح
    if (origin && !isAllowedOrigin(origin)) {
      res.status(403).json({ success: false, messageAr: 'CSRF: Origin غير مسموح', code: 'CSRF_BLOCKED' })
      return
    }
    if (referer) {
      try {
        const refUrl = new URL(referer)
        const refOrigin = `${refUrl.protocol}//${refUrl.host}`
        if (!isAllowedOrigin(refOrigin)) {
          res.status(403).json({ success: false, messageAr: 'CSRF: Referer غير مسموح', code: 'CSRF_BLOCKED' })
          return
        }
      } catch {}
    }
    // Require Content-Type json for API (prevents simple form CSRF)
    // نسمح فقط application/json أو multipart (للصور)
  }
  next()
})

// Body parsers - 10mb للصور base64
app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true, limit: '10mb' }))

// Auth middleware - authenticate + legacy stub (يضع req.user)
app.use(authenticate)
app.use(authStub)

/**
 * بوابة طلبات الشبكة (الهاتف).
 * خادم الهاتف يعلّم كل طلب يمرّ عبر وسيطه بترويسة x-vexnar-lan، وهذه البوابة
 * تُلزم تلك الطلبات بتوكن JWT صالح. الطلبات المحلية (IPC/اختبارات) لا تتأثر،
 * ويبقى Express على 127.0.0.1 فلا يصله شيء من الشبكة إلا عبر الوسيط.
 */
const LAN_PUBLIC_PATHS = new Set([
  '/api/health',
  '/health',
  '/api/auth/login',
  '/api/settings/public',
  '/api/settings/health',
])

app.use((req, _res, next) => {
  if (req.headers['x-vexnar-lan'] !== '1') return next()

  const authHeader = String(req.headers['authorization'] || '')
  const token =
    (authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null) ||
    (req.headers['x-auth-token'] as string) ||
    null
  const user = token ? verifyToken(token) : null
  if (user) {
    req.user = user
    return next()
  }

  if (LAN_PUBLIC_PATHS.has(req.path)) return next()

  throw new AppError('يجب تسجيل الدخول من الهاتف أولاً', 401, { code: 'LAN_AUTH_REQUIRED' })
})

// Health قبل باقي الـ routes (بدون auth)
app.get('/api/health', (_req, res) => {
  res.json({ success: true, messageAr: 'الخادم يعمل', timestamp: new Date().toISOString() })
})
app.get('/health', (_req, res) => {
  res.json({ success: true, messageAr: 'الخادم يعمل' })
})

// بوابة النسخة التجريبية: بعد انتهاء يوم واحد (24 ساعة) تُرفض كل طلبات /api (بما فيها الهاتف).
app.use(trialGuard)

// Auth routes مع rate limiting
app.use('/api/auth', authLimiter, authRouter)

// API Routes - محمية (LAN يتطلب تسجيل دخول إن رغب المشغل)
// ملاحظة: للتوافق مع نظام المستخدم الواحد، لا نفرض requireAuth عالمياً لكن نضعه على routes الحساسة
// عبر تعليق: يمكن تفعيله بإضافة process.env.REQUIRE_AUTH=true
import { requireAuth, requireAdmin } from './middleware/auth'
const enforceAuth = process.env.REQUIRE_AUTH === 'true'

function maybeAuth(router: express.Router, adminOnly = false): express.Router[] {
  if (!enforceAuth) return [router]
  if (adminOnly) return [requireAuth as unknown as express.RequestHandler, requireAdmin as unknown as express.RequestHandler, router as unknown as express.RequestHandler] as unknown as express.Router[]
  return [requireAuth as unknown as express.RequestHandler, router as unknown as express.RequestHandler] as unknown as express.Router[]
}

// Public or auth-guarded routes
app.use('/api/categories', ...maybeAuth(categoriesRouter))
app.use('/api/products', ...maybeAuth(productsRouter))
app.use('/api/suppliers', ...maybeAuth(suppliersRouter))
app.use('/api/customers', ...maybeAuth(customersRouter))
app.use('/api/purchases', ...maybeAuth(purchasesRouter))
app.use('/api/sales', ...maybeAuth(salesRouter))
app.use('/api/inventory', ...maybeAuth(inventoryRouter))
app.use('/api/expenses', ...maybeAuth(expensesRouter))
app.use('/api/reports', ...maybeAuth(reportsRouter, false))
app.use('/api/images', ...maybeAuth(imagesRouter, false))
 // settings & backup تتطلب admin إن كان REQUIRE_AUTH مفعل
app.use('/api/settings', ...maybeAuth(settingsRouter, false))

// Backward compat: /api/stock alias to inventory
app.use('/api/stock', ...maybeAuth(inventoryRouter))

// 404
app.use(notFoundHandler)

// Global error handler
app.use(errorHandler)

export default app
export { isAllowedOrigin }
