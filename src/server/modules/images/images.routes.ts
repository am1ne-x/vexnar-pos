import { Router } from 'express'
import { validate } from '../../middleware/validate'
import { asyncHandler } from '../../utils/asyncHandler'
import { fetchImageSchema } from './images.validation'
import * as ctrl from './images.controller'

const router = Router()

// تنزيل صورة منتج من الإنترنت (للبطاقة السحرية) — التحقق الأمني داخل الـ service
router.post('/fetch', validate({ body: fetchImageSchema }), asyncHandler(ctrl.fetchImage))

export default router
