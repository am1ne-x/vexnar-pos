import { z } from 'zod'
import { describeValidationIssues } from '../../common/utils/fieldLabels'

/**
 * Helper لتوحيد validation في IPC handlers (C4)
 * يرمي AppError-like برسالة عربية عند الفشل.
 * الرسالة تتضمن اسم الحقل وسببه — لا رسالة عامة تُخفي مكان الخطأ.
 */
export function validateIpc<T>(schema: z.ZodSchema<T>, data: unknown): T {
  const res = schema.safeParse(data)
  if (!res.success) {
    const issues = res.error.issues ?? res.error.errors ?? []
    const details = describeValidationIssues(issues)
    const msg = details
      ? `بيانات غير صحيحة — ${details}`
      : `بيانات غير صحيحة — ${res.error.message || 'تعذر التحقق من البيانات'}`
    const err = new Error(msg) as Error & { status?: number; messageAr?: string; details?: unknown }
    err.status = 400
    err.messageAr = msg
    err.details = issues
    throw err
  }
  return res.data
}

export const idSchema = z.number().int().positive()
export const idCoercedSchema = z.coerce.number().int().positive()
