import { Router } from 'express'
import { validate } from '../../middleware/validate'
import { asyncHandler } from '../../utils/asyncHandler'
import { updateSettingsSchema, testConnectionSchema, unlockSettingsSchema } from './settings.validation'
import { requireAuth, requireAdmin } from '../../middleware/auth'
import * as ctrl from './settings.controller'

const router = Router()

// قراءة عامة آمنة (لغة، عملة، مظهر، سلوك المبيعات) — لا تكشف اتصال القاعدة أو الأسرار
router.get('/public', asyncHandler(ctrl.getPublicSettings))

// فتح قسم الإعدادات بكلمة المرور (كلمة خاصة أو كلمة مرور المدير)
router.post('/unlock', validate({ body: unlockSettingsSchema }), asyncHandler(ctrl.unlock))

// قراءة الإعدادات الكاملة (تشمل اتصال القاعدة) للمدير فقط. الواجهة العامة تستخدم /public.
router.get('/', requireAuth, requireAdmin, asyncHandler(ctrl.getSettings))
router.put('/', requireAuth, requireAdmin, validate({ body: updateSettingsSchema }), asyncHandler(ctrl.updateSettings))

router.post('/test-connection', requireAuth, requireAdmin, validate({ body: testConnectionSchema }), asyncHandler(ctrl.testConnection))
router.get('/health', asyncHandler(ctrl.health))

// صيانة الإعدادات — للمدير فقط
router.get('/export', requireAuth, requireAdmin, asyncHandler(ctrl.exportSettings))
router.post('/import', requireAuth, requireAdmin, asyncHandler(ctrl.importSettings))
router.post('/reset', requireAuth, requireAdmin, asyncHandler(ctrl.resetSettings))
router.post('/maintenance/cleanup-logs', requireAuth, requireAdmin, asyncHandler(ctrl.cleanupLogs))

export default router
