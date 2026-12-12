import { z } from 'zod'

export const loginSchema = z.object({
  username: z.string().min(1, 'اسم المستخدم مطلوب').max(50),
  password: z.string().min(1, 'كلمة المرور مطلوبة').max(100),
})

export const changePasswordSchema = z.object({
  username: z.string().min(1).optional(), // إن لم يُرسل نستخدم المستخدم الحالي
  oldPassword: z.string().min(1, 'كلمة المرور القديمة مطلوبة'),
  newPassword: z.string().min(6, 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل').max(100),
})

export const createUserSchema = z.object({
  username: z.string().min(3).max(50),
  password: z.string().min(6).max(100),
  display_name: z.string().max(100).optional().nullable(),
  role: z.enum(['admin', 'cashier', 'manager']).default('cashier'),
})

/** تحديث بيانات الدخول إلى البرنامج (اسم المستخدم و/أو كلمة المرور). */
export const updateAccountSchema = z.object({
  username: z.string().min(3, 'اسم المستخدم يجب أن يكون 3 أحرف على الأقل').max(50).optional(),
  currentPassword: z.string().min(1, 'كلمة المرور الحالية مطلوبة').max(100),
  newPassword: z.string().min(6, 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل').max(100).optional(),
})

export type LoginDTO = z.infer<typeof loginSchema>
