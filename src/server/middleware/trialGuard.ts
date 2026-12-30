/**
 * بوابة النسخة التجريبية على واجهات HTTP (الحاسوب/الهاتف): بعد انتهاء التجربة تُرفض
 * كل طلبات /api حتى لا تعمل نسخة الهاتف أو أي عميل آخر من البرنامج المنتهي.
 */
import type { Request, Response, NextFunction } from 'express'
import { trialHttpBlocked, trialProblemMessage } from '../../main/trial'

export function trialGuard(_req: Request, res: Response, next: NextFunction): void {
  if (!_req.path.startsWith('/api/')) return next()
  const { blocked, reason } = trialHttpBlocked()
  if (!blocked) return next()
  res.status(403).json({
    success: false,
    code: 'TRIAL_EXPIRED',
    messageAr: trialProblemMessage(reason),
  })
}
