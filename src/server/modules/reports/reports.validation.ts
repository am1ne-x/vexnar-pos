import { z } from 'zod'

export const reportQuerySchema = z.object({
  from: z.string().optional().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ من غير صحيح'),
  to: z.string().optional().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ إلى غير صحيح'),
  groupBy: z.enum(['day', 'month', 'year']).optional().default('day'),
  supplier_id: z.coerce.number().int().positive().optional(),
  customer_id: z.coerce.number().int().positive().optional(),
  category_id: z.coerce.number().int().positive().optional(),
  product_id: z.coerce.number().int().positive().optional(),
  /** 1 = تجاوز كاش التقارير (زر «تحديث») */
  refresh: z.coerce.number().int().optional(),
})

export const exportQuerySchema = reportQuerySchema.extend({
  report: z.enum(['sales', 'purchases', 'inventory', 'profit', 'expenses', 'debts', 'returns', 'expiryAlert']),
  format: z.enum(['pdf', 'excel', 'json']).default('json'),
  locale: z.enum(['ar', 'fr']).optional(),
  language: z.enum(['ar', 'fr']).optional(),
})

/** فتح قسم التقارير بكلمة المرور */
export const unlockReportsSchema = z.object({
  password: z.string().min(1, 'كلمة المرور مطلوبة').max(200),
})

// z.input يسمح باستدعاء الخدمة بدون الحقول ذات القيم الافتراضية (مثل groupBy/format)
// بينما يبقى التحقق في الـ controller عبر parse هو المصدر الموثوق.
export type ReportQuery = z.input<typeof reportQuerySchema>
export type ExportQuery = z.input<typeof exportQuerySchema>
