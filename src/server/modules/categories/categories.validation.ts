import { z } from 'zod'

export const createCategorySchema = z.object({
  name: z.string().min(1, 'اسم القسم مطلوب').max(100, 'الاسم طويل جداً').trim(),
  description: z.string().max(255).optional().nullable(),
})

export const updateCategorySchema = z.object({
  name: z.string().min(1).max(100).trim().optional(),
  description: z.string().max(255).optional().nullable(),
})

export const categoryParamsSchema = z.object({
  id: z.coerce.number().int().positive('معرف القسم غير صحيح'),
})

export type CreateCategoryDTO = z.infer<typeof createCategorySchema>
export type UpdateCategoryDTO = z.infer<typeof updateCategorySchema>
