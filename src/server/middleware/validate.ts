import type { Request, Response, NextFunction } from 'express'
import type { ZodSchema, ZodError } from 'zod'
import { describeValidationIssues } from '../../common/utils/fieldLabels'

/**
 * Middleware التحقق عبر Zod
 * @example validate({ body: schema })
 * @example validate({ query: schema, params: schema })
 */

type Schemas = {
  body?: ZodSchema
  query?: ZodSchema
  params?: ZodSchema
}

export function validate(schemas: Schemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (schemas.body) {
        req.body = schemas.body.parse(req.body)
      }
      if (schemas.query) {
        // req.query يُعاد تعيينه بعد التحقق (تحويل أنواع)
        const parsed = schemas.query.parse(req.query)
        // نحتفظ بالأصل لكن نضيف الحقول المحولة
        ;(req as unknown as { validatedQuery: unknown }).validatedQuery = parsed
        // لا نستبدل req.query مباشرة لأنه getter في Express، نستخدم validatedQuery
        // لكن للسهولة ننسخ القيم
        Object.assign(req.query as object, parsed as object)
      }
      if (schemas.params) {
        req.params = schemas.params.parse(req.params) as typeof req.params
      }
      next()
    } catch (err) {
      const zErr = err as ZodError
      const details = zErr.errors?.map((e) => ({
        path: e.path.join('.'),
        message: e.message,
        field: describeValidationIssues([{ path: e.path, message: e.message }]),
      }))
      // نمرر خطأ منسق لـ errorHandler
      const error = new Error('Validation failed') as Error & { status?: number; details?: unknown; messageAr?: string }
      error.status = 400
      const detailText = describeValidationIssues(zErr.errors)
      ;(error as unknown as { messageAr: string }).messageAr = detailText
        ? `بيانات غير صحيحة — ${detailText}`
        : 'بيانات غير صحيحة - تحقق من الحقول'
      ;(error as unknown as { details: unknown }).details = details
      // نضع name ليُتعرف عليه في errorHandler
      ;(error as unknown as { name: string }).name = 'ZodError'
      ;(error as unknown as { errors: unknown }).errors = details
      next(error)
    }
  }
}

/**
 * Helper للحصول على query بعد التحقق
 */
export function getValidatedQuery<T>(req: Request): T {
  return ((req as unknown as { validatedQuery: T }).validatedQuery || req.query) as T
}
