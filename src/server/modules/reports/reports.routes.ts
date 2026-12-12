import { Router } from 'express'
import { validate } from '../../middleware/validate'
import { asyncHandler } from '../../utils/asyncHandler'
import { reportQuerySchema, exportQuerySchema, unlockReportsSchema } from './reports.validation'
import * as ctrl from './reports.controller'

const router = Router()

// فتح القسم بكلمة المرور (قبل بقية المسارات)
router.post('/unlock', validate({ body: unlockReportsSchema }), asyncHandler(ctrl.unlock))

router.get('/sales', validate({ query: reportQuerySchema }), asyncHandler(ctrl.sales))
router.get('/purchases', validate({ query: reportQuerySchema }), asyncHandler(ctrl.purchases))
router.get('/inventory', validate({ query: reportQuerySchema }), asyncHandler(ctrl.inventory))
router.get('/profit', validate({ query: reportQuerySchema }), asyncHandler(ctrl.profit))
router.get('/product-profit', validate({ query: reportQuerySchema }), asyncHandler(ctrl.productProfit))
router.get('/expenses', validate({ query: reportQuerySchema }), asyncHandler(ctrl.expenses))
router.get('/debts', validate({ query: reportQuerySchema }), asyncHandler(ctrl.debts))
router.get('/returns', validate({ query: reportQuerySchema }), asyncHandler(ctrl.returns))

// تصدير
router.get('/export', validate({ query: exportQuerySchema }), asyncHandler(ctrl.exportReport))

export default router
