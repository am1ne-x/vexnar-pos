import { z } from 'zod'

export const fetchImageSchema = z.object({
  url: z.string().min(1, 'رابط الصورة مطلوب').max(2000, 'الرابط طويل جداً'),
})

export type FetchImageDTO = z.infer<typeof fetchImageSchema>
