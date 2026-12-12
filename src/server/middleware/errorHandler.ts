import type { Request, Response, NextFunction } from 'express'

/**
 * بنية الخطأ الموحدة
 */
export class AppError extends Error {
  status: number
  messageAr: string
  details?: unknown
  code?: string

  constructor(
    messageAr: string,
    status = 400,
    opts?: { details?: unknown; code?: string; messageEn?: string }
  ) {
    super(opts?.messageEn || messageAr)
    this.status = status
    this.messageAr = messageAr
    this.details = opts?.details
    this.code = opts?.code
  }
}

/**
 * Middleware معالجة الأخطاء النهائي
 * @see docs/architecture.md:9.2
 * يعيد { success:false, messageAr, details }
 */
export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  // eslint-disable-next-line no-console
  console.error('[ErrorHandler]', err)

  const isProdEarly = process.env.NODE_ENV === 'production'
  if (err instanceof AppError) {
    res.status(err.status).json({
      success: false,
      messageAr: err.messageAr,
      code: err.code,
      // إخفاء details في production للأخطاء الحرجة
      ...(isProdEarly && err.status >= 500 ? {} : { details: err.details }),
    })
    return
  }

  // Zod error يُعالج في validate middleware لكن fallback هنا.
  // نُبقي الرسالة المفصّلة التي بناها validate بدل استبدالها برسالة عامة.
  if (isZodError(err)) {
    const detailed = (err as { messageAr?: string }).messageAr
    res.status(400).json({
      success: false,
      messageAr: detailed || 'بيانات غير صحيحة',
      details: (err as { errors: unknown }).errors,
    })
    return
  }

  // MySQL duplicate entry
  const msg = err instanceof Error ? err.message : String(err)
  if (msg.includes('ER_DUP_ENTRY') || msg.includes('Duplicate entry')) {
    // محاولة استخراج الحقل المكرر
    const field = msg.includes('barcode') ? 'الباركود' : msg.includes('internal_code') ? 'الكود الداخلي' : msg.includes('name') ? 'الاسم' : 'القيمة'
    res.status(409).json({
      success: false,
      messageAr: `${field} مكرر - موجود مسبقاً`,
      ...(isProdEarly ? {} : { details: msg }),
    })
    return
  }

  // أخطاء اتصال DB
  if (msg.includes('ECONNREFUSED') || msg.includes('ENOTFOUND') || msg.includes('ER_ACCESS_DENIED')) {
    res.status(503).json({
      success: false,
      messageAr: 'تعذر الاتصال بقاعدة البيانات - تحقق من إعدادات الشبكة',
      code: 'DB_CONNECTION_FAILED',
    })
    return
  }

  // أخطاء FIFO محددة
  if (msg === 'INSUFFICIENT_STOCK' || msg === 'INSUFFICIENT_BATCH_STOCK') {
    res.status(400).json({
      success: false,
      messageAr: 'الكمية المطلوبة غير متوفرة في المخزون',
      code: 'INSUFFICIENT_STOCK',
    })
    return
  }
  if (msg === 'EXPIRED_PRODUCT') {
    res.status(400).json({
      success: false,
      messageAr: 'المنتج منتهي الصلاحية - لا يمكن بيعه',
      code: 'EXPIRED_PRODUCT',
    })
    return
  }

  // Generic 500 - لا تسريب stack traces في production (CWE-209)
  const status = (err as { status?: number })?.status || 500
  const isProd = process.env.NODE_ENV === 'production'
  const messageAr = status >= 500
    ? 'حدث خطأ غير متوقع في الخادم'
    : (isProd && status >= 500 ? 'حدث خطأ غير متوقع' : (msg || 'حدث خطأ غير متوقع'))
  res.status(status).json({
    success: false,
    messageAr,
    code: (err as { code?: string })?.code,
    ...(isProd ? {} : { stack: (err as Error)?.stack, details: (err as { details?: unknown })?.details }),
  })
}

function isZodError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: string }).name === 'ZodError'
  )
}

/**
 * 404 handler
 */
export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({ success: false, messageAr: 'المسار غير موجود' })
}
