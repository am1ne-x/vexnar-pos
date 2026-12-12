import { Router } from 'express'
import { validate } from '../../middleware/validate'
import { asyncHandler } from '../../utils/asyncHandler'
import { loginSchema, changePasswordSchema, createUserSchema, updateAccountSchema } from './auth.validation'
import { requireAuth, requireAdmin } from '../../middleware/auth'
import * as ctrl from './auth.controller'

const router = Router()

router.post('/login', validate({ body: loginSchema }), asyncHandler(ctrl.login))
router.get('/me', requireAuth, asyncHandler(ctrl.me))
router.post('/change-password', requireAuth, validate({ body: changePasswordSchema }), asyncHandler(ctrl.changePassword))

// تحديث اسم مستخدم/كلمة مرور الحساب الحالي (المدير فقط)
router.put('/account', requireAuth, requireAdmin, validate({ body: updateAccountSchema }), asyncHandler(ctrl.updateAccount))

// إدارة المستخدمين - تتطلب admin
router.get('/users', requireAuth, requireAdmin, asyncHandler(ctrl.listUsers))
router.post('/users', requireAuth, requireAdmin, validate({ body: createUserSchema }), asyncHandler(ctrl.createUser))

export default router
