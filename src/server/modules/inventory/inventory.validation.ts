import { z } from 'zod'

export const movementQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  product_id: z.coerce.number().int().positive().optional(),
  type: z.enum(['purchase', 'sale', 'return_sale', 'return_purchase', 'damage', 'breakage', 'expiry', 'adjustment', 'inventory']).optional(),
  from: z.string().optional().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ من غير صحيح'),
  to: z.string().optional().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ إلى غير صحيح'),
})

export const adjustmentSchema = z.object({
  product_id: z.number().int().positive('المنتج مطلوب'),
  type: z.enum(['damage', 'breakage', 'expiry', 'adjustment', 'inventory', 'correction']),
  quantity: z.number().positive('الكمية يجب أن تكون أكبر من صفر'),
  direction: z.enum(['in', 'out']).default('out'),
  reason: z.string().max(255).optional().nullable(),
  notes: z.string().max(255).optional().nullable(),
})

export const countCreateSchema = z.object({
  count_date: z.string().optional().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ غير صحيح'),
  notes: z.string().max(1000).optional().nullable(),
  items: z
    .array(
      z.object({
        product_id: z.number().int().positive(),
        // الكمية الدفترية يعيد الخادم حسابها من قاعدة البيانات، وقد تكون سالبة
        // عند تفعيل «السماح بالبيع مع مخزون غير كافٍ» — القيمة المرسلة للتوافق فقط.
        system_quantity: z.number(),
        counted_quantity: z.number().min(0),
        notes: z.string().max(255).optional().nullable(),
      })
    )
    .optional(),
})

export const countParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const batchParamsSchema = z.object({
  productId: z.coerce.number().int().positive(),
})

export const countUpdateSchema = z.object({
  notes: z.string().max(1000).optional().nullable(),
  status: z.enum(['draft', 'completed']).optional(),
  items: z
    .array(
      z.object({
        product_id: z.number().int().positive(),
        // يعيد الخادم حسابها دائماً؛ قد تكون سالبة مع المخزون السالب المسموح.
        system_quantity: z.number(),
        counted_quantity: z.number().min(0),
        notes: z.string().max(255).optional().nullable(),
      })
    )
    .optional(),
})

export type MovementQuery = z.infer<typeof movementQuerySchema>
export type AdjustmentDTO = z.infer<typeof adjustmentSchema>
export type CountCreateDTO = z.infer<typeof countCreateSchema>
