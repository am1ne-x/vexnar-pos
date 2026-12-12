import { z } from 'zod'

export const createSupplierSchema = z.object({
  name: z.string().min(1, 'اسم المورد مطلوب').max(150).trim(),
  phone: z.string().max(20).optional().nullable(),
  address: z.string().max(255).optional().nullable(),
  // رصيد دين ابتدائي: مبلغ سابق مستحق للمورد على المحل
  opening_debt: z.number().min(0, 'الرصيد الابتدائي لا يمكن أن يكون سالباً').max(9999999999.99).optional(),
})

export const updateSupplierSchema = createSupplierSchema.omit({ opening_debt: true }).partial()

export const supplierParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const paymentSchema = z.object({
  amount: z.number().positive('المبلغ يجب أن يكون أكبر من صفر'),
  purchase_id: z.number().int().positive().optional().nullable(),
  payment_date: z.string().optional().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ غير صحيح'),
  notes: z.string().max(255).optional().nullable(),
})

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().optional(),
})

export type CreateSupplierDTO = z.infer<typeof createSupplierSchema>
export type UpdateSupplierDTO = z.infer<typeof updateSupplierSchema>
export type PaymentDTO = z.infer<typeof paymentSchema>
