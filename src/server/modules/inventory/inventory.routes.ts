import { Router } from 'express'
import { validate } from '../../middleware/validate'
import { asyncHandler } from '../../utils/asyncHandler'
import { movementQuerySchema, adjustmentSchema, countCreateSchema, countParamsSchema, countUpdateSchema, batchParamsSchema } from './inventory.validation'
import * as ctrl from './inventory.controller'

const router = Router()

router.get('/movements', validate({ query: movementQuerySchema }), asyncHandler(ctrl.movements))
router.post('/adjustments', validate({ body: adjustmentSchema }), asyncHandler(ctrl.adjustment))
router.get('/alerts', asyncHandler(ctrl.alerts))
router.get('/batches/:productId', validate({ params: batchParamsSchema }), asyncHandler(ctrl.batches))

// جرد
router.post('/counts', validate({ body: countCreateSchema }), asyncHandler(ctrl.createCount))
router.get('/counts', asyncHandler(ctrl.listCounts))
router.get('/counts/:id', validate({ params: countParamsSchema }), asyncHandler(ctrl.getCount))
router.put('/counts/:id', validate({ params: countParamsSchema, body: countUpdateSchema }), asyncHandler(ctrl.updateCount))
router.post('/counts/:id/complete', validate({ params: countParamsSchema }), asyncHandler(ctrl.completeCount))

export default router
