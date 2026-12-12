import { z } from 'zod'

export const unitEnum = z.enum(['pcs', 'pack', 'kg', 'mL'])
export const productTypeEnum = z.enum(['simple', 'weighted'])

/** الحد الأقصى لعدد الباركودات الإضافية لكل منتج (لا يشمل الباركود الأساسي) */
export const MAX_EXTRA_BARCODES = 10

/** تنظيف قائمة الباركودات الإضافية: trim + تجاهل الفراغ + حذف المكرر + الحد الأقصى */
export function sanitizeExtraBarcodes(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const out: string[] = []
  for (const raw of values) {
    const code = String(raw ?? '').trim()
    if (!code || out.includes(code)) continue
    out.push(code)
    if (out.length >= MAX_EXTRA_BARCODES) break
  }
  return out
}

export const extraBarcodesSchema = z
  .array(z.string().max(50))
  .max(MAX_EXTRA_BARCODES)
  .optional()
  .transform((v) => (v === undefined ? undefined : sanitizeExtraBarcodes(v)))

/**
 * MySQL يعيد أعمدة DECIMAL كنصوص (mysql2 بلا decimalNumbers)، فيصل سعر المنتج
 * من بطاقة التعديل نصاً مثل "200.00". z.coerce.number() يقبل النص ويحوّله رقماً
 * قبل تطبيق min/positive، ويُبقي نوع TypeScript رقماً فلا تتأثر بقية الخدمة.
 */
const coerceNumber = () => z.coerce.number()

/**
 * رقم اختياري يقبل النص ويُبقي null كما هي (بخلاف coerce الذي يحوّل null إلى 0)،
 * حتى لا يتحول «سعر قديم فارغ» أو «سعر حبة غير محدد» إلى صفر.
 */
const nullableNumber = z.preprocess(
  (v) => (v === '' ? null : typeof v === 'string' && v.trim() !== '' ? Number(v) : v),
  z.number().min(0).nullable().optional()
)

export const createProductSchema = z.object({
  name: z.string().min(1, 'اسم المنتج مطلوب').max(200).trim(),
  brand: z.string().max(100).optional().nullable().transform((v) => (v === '' ? null : v?.trim() || null)),
  model: z.string().max(100).optional().nullable().transform((v) => (v === '' ? null : v?.trim() || null)),
  description: z.string().max(5000).optional().nullable().transform((v) => (v === '' ? null : v?.trim() || null)),
  notes: z.string().max(5000).optional().nullable().transform((v) => (v === '' ? null : v?.trim() || null)),
  location: z.string().max(100).optional().nullable().transform((v) => (v === '' ? null : v?.trim() || null)),
  storage_location: z.string().max(100).optional().nullable().transform((v) => (v === '' ? null : v?.trim() || null)),
  // رابط/مسار قصير أو صورة base64 (data URL) بعد ضغطها — MEDIUMTEXT حتى ~16MB
  image_path: z.string().max(16_777_215).optional().nullable().refine(
    (v) => !v || v.startsWith('data:image/') || v.length <= 2000,
    'صيغة الصورة غير صالحة'
  ),
  barcode: z.string().max(50).optional().nullable().transform((v) => (v === '' ? null : v?.trim() || null)),
  extra_barcodes: extraBarcodesSchema,
  internal_code: z.string().max(50).optional().nullable().transform((v) => (v === '' ? null : v?.trim() || null)),
  category_id: z.number().int().positive().optional().nullable(),
  unit: unitEnum.default('pcs'),
  product_type: productTypeEnum.optional(),
  purchase_price: coerceNumber().min(0, 'سعر الشراء لا يمكن أن يكون سالباً').default(0),
  sale_price: coerceNumber().positive('سعر البيع يجب أن يكون أكبر من صفر'),
  // منتج «علبة/حبة» (مثل السجائر): عدد الحبات داخل العلبة وسعر بيع الحبة
  pack_size: coerceNumber().int().min(1).max(10000).optional().default(1),
  piece_price: nullableNumber,
  quantity: coerceNumber().min(0).optional().default(0), // للعرض فقط - المخزون الفعلي عبر batches
  min_quantity: coerceNumber().min(0).default(0),
  expiry_date: z.string().optional().nullable().refine((v) => !v || !isNaN(Date.parse(v)), 'تاريخ الصلاحية غير صحيح'),
  batch_number: z.string().max(50).optional().nullable().transform((v) => (v === '' ? null : v?.trim() || null)),
  old_price: nullableNumber,
  supplier_id: z.number().int().positive().optional().nullable(),
})

export const updateProductSchema = createProductSchema.partial()

export const productParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
})

export const listProductsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().optional(),
  barcode: z.string().optional(),
  category_id: z.coerce.number().int().positive().optional(),
  includeDeleted: z.coerce.boolean().optional().default(false),
  // صور المنتجات Base64 كبيرة — لا تُرجع إلا عند طلبها صراحةً (صفحة المنتجات)
  includeImages: z.coerce.boolean().optional(),
  lowStock: z.coerce.boolean().optional(),
  expiringInDays: z.coerce.number().int().min(1).optional(),
  sortBy: z.enum(['name', 'created_at', 'sale_price', 'quantity']).optional().default('created_at'),
  sortDir: z.enum(['asc', 'desc']).optional().default('desc'),
})

export const barcodeParamsSchema = z.object({
  barcode: z.string().min(1),
})

/** حفظ إعدادات ملصق خاص بالمنتج — null يعني العودة لإعدادات الملصق العامة */
export const setProductLabelConfigSchema = z.object({
  // يُطبَّع ويُقاس حجمه في الخدمة عبر normalizeProductLabelConfig
  config: z.unknown(),
}).refine((v) => Object.prototype.hasOwnProperty.call(v, 'config'), {
  message: 'إعدادات الملصق مطلوبة',
})

/** قراءة إعدادات ملصقات مجموعة منتجات — ids=1,2,3 */
export const labelConfigsQuerySchema = z.object({
  ids: z.string().optional(),
})

// نستخدم z.input للسماح للمستدعين (واختبارات التكامل) بتمرير الحقول الاختيارية
// قبل تطبيق القيم الافتراضية؛ الخدمة تتعامل مع undefined بأمان.
export type CreateProductDTO = z.input<typeof createProductSchema>
export type UpdateProductDTO = z.input<typeof updateProductSchema>
export type ListProductsQuery = z.input<typeof listProductsQuerySchema>
