import { z } from 'zod'

export const purchaseItemSchema = z.object({
  product_id: z.number().int().positive('معرف المنتج مطلوب'),
  quantity: z.number().positive('الكمية يجب أن تكون أكبر من صفر'),
  purchase_price: z.number().min(0, 'سعر الشراء لا يمكن أن يكون سالباً'),
  // وحدة الشراء: علبة (factor = عدد الحبات) → تُحوَّل للوحدة الصغرى
  unit_factor: z.number().positive().optional(),
  unit_name: z.string().max(50).optional().nullable(),
  expiry_date: z.string().optional().nullable().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ الصلاحية غير صحيح'),
})

export const createPurchaseSchema = z.object({
  supplier_id: z.number().int().positive('المورد مطلوب'),
  items: z.array(purchaseItemSchema).min(1, 'يجب إضافة منتج واحد على الأقل'),
  paid_amount: z.number().min(0).default(0),
  notes: z.string().max(1000).optional().nullable(),
  // تاريخ ووقت الفاتورة يُسجَّلان تلقائياً من ساعة جهاز التطبيق لحظة الحفظ
})

export const listPurchasesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  supplier_id: z.coerce.number().int().positive().optional(),
  from: z.string().optional().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ من غير صحيح'),
  to: z.string().optional().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ إلى غير صحيح'),
  search: z.string().optional(), // invoice_number
})

export const purchaseParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export type CreatePurchaseDTO = z.infer<typeof createPurchaseSchema>
export type ListPurchasesQuery = z.infer<typeof listPurchasesQuerySchema>
