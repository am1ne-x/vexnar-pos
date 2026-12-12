import type { Request, Response, NextFunction, RequestHandler } from 'express'

/**
 * Wrap async route handlers لالتقاط الأخطاء تلقائياً
 * @example
 * router.get('/', asyncHandler(async (req,res)=>{ ... }))
 */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next)
  }
}
