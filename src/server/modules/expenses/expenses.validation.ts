import { z } from 'zod'

export const createExpenseSchema = z.object({
  category_id: z.number().int().positive().optional().nullable(),
  amount: z.number().positive('المبلغ يجب أن يكون أكبر من صفر'),
  description: z.string().min(1, 'الوصف مطلوب').max(255),
  expense_date: z.string().refine((v) => !isNaN(Date.parse(v)), 'تاريخ غير صحيح'),
  notes: z.string().max(1000).optional().nullable(),
})

export const updateExpenseSchema = createExpenseSchema.partial()

export const expenseParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const listExpensesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  category_id: z.coerce.number().int().positive().optional(),
  from: z.string().optional().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ من غير صحيح'),
  to: z.string().optional().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ إلى غير صحيح'),
})

export const createCategorySchema = z.object({
  name: z.string().min(1, 'اسم الفئة مطلوب').max(100).trim(),
  description: z.string().max(255).optional().nullable(),
})

export type CreateExpenseDTO = z.infer<typeof createExpenseSchema>
export type UpdateExpenseDTO = z.infer<typeof updateExpenseSchema>
