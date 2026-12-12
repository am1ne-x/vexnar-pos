import { z } from 'zod'

export const saleItemSchema = z.object({
  product_id: z.number().int().positive('معرف المنتج مطلوب'),
  quantity: z.number().positive('الكمية يجب أن تكون أكبر من صفر'),
  unit_price: z.number().positive('سعر البيع مطلوب').optional(), // إن لم يُرسل نأخذه من products.sale_price
  // وحدة الإدخال: factor يحوّل الكمية المدخلة إلى الوحدة الأساسية (علبة → حبة)
  // اختياري بلا default حتى تبقى أنواع الطلبات الجزئية مقبولة؛ الخدمة تستخدم `|| 1`.
  unit_factor: z.number().positive().optional(),
  unit_name: z.string().max(50).optional().nullable(),
  discount_type: z.enum(['percent', 'amount']).optional().nullable(),
  discount_value: z.number().min(0).optional().nullable(),
})

/**
 * فاتورة البيع.
 * ملاحظة: يُسمح بإفراغ الأصناف ما دام هناك «مبلغ إضافي» (توصيل/خدمات/عمل نقدي)
 * — لأن حساب الإجمالي (buildInvoiceTotals) يجمع الإضافي فوق صفر الأصناف بشكل صحيح.
 */
const salePayloadSchema = z.object({
  customer_id: z.number().int().positive().optional().default(1),
  items: z.array(saleItemSchema).max(500, 'عدد الأصناف كبير جداً'),
  discount_type: z.enum(['percent', 'amount']).optional().nullable(),
  discount_value: z.number().min(0).optional().nullable(),
  extra_label: z.string().max(255).optional().nullable(),
  extra_amount: z.number().min(0).optional().nullable().default(0),
  paid_amount: z.number().min(0, 'المبلغ المدفوع لا يمكن أن يكون سالباً'),
  notes: z.string().max(1000).optional().nullable(),
})

export const createSaleSchema = salePayloadSchema.superRefine((v, ctx) => {
  // لا فاتورة فارغة تماماً: إمّا أصناف، وإمّا مبلغ إضافي
  if (v.items.length === 0 && !(Number(v.extra_amount ?? 0) > 0)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['items'],
      message: 'أضف منتجاً واحداً على الأقل، أو حدّد مبلغاً إضافياً',
    })
  }
})

/**
 * تعديل فاتورة: يُسمح بإفراغ كل الأصناف (إرجاع الفاتورة بالكامل/إلغاؤها)،
 * لذلك لا نطبّق شرط «فاتورة غير فارغة» هنا.
 */
export const updateSaleSchema = salePayloadSchema

export const listSalesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  customer_id: z.coerce.number().int().positive().optional(),
  from: z.string().optional().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ من غير صحيح'),
  to: z.string().optional().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ إلى غير صحيح'),
  search: z.string().optional(), // invoice_number
})

export const saleParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const heldSaleSchema = z.object({
  customer_id: z.number().int().positive().optional().nullable(),
  items: z.array(saleItemSchema).min(1),
  discount_type: z.enum(['percent', 'amount']).optional().nullable(),
  discount_value: z.number().min(0).optional().nullable(),
  extra_label: z.string().max(255).optional().nullable(),
  extra_amount: z.number().min(0).optional().nullable().default(0),
  notes: z.string().max(500).optional().nullable(),
})

export const returnSaleSchema = z.object({
  items: z.array(z.object({
    product_id: z.number().int().positive(),
    sale_item_id: z.number().int().positive().optional().nullable(),
    quantity: z.number().positive(),
    reason: z.string().max(255).optional().nullable(),
  })).min(1, 'يجب تحديد منتج واحد على الأقل للمرتجع'),
  reason: z.string().max(255).optional().nullable(),
})

/**
 * مرتجع سريع بلا فاتورة — يكفي اسم المنتج + الكمية.
 * `returns.reference_id` يصبح NULL (انظر migration 009).
 */
export const returnQuickSchema = z.object({
  items: z.array(z.object({
    product_id: z.number().int().positive(),
    quantity: z.number().positive().max(1_000_000),
    reason: z.string().max(255).optional().nullable(),
  })).min(1, 'اختر منتجاً واحداً على الأقل للمرتجع'),
  reason: z.string().max(255).optional().nullable(),
})

export type CreateSaleDTO = z.input<typeof createSaleSchema>
export type UpdateSaleDTO = z.input<typeof updateSaleSchema>
export type ListSalesQuery = z.input<typeof listSalesQuerySchema>
export type HeldSaleDTO = z.input<typeof heldSaleSchema>
export type ReturnSaleDTO = z.infer<typeof returnSaleSchema>
export type ReturnQuickDTO = z.infer<typeof returnQuickSchema>
