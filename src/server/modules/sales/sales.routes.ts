import { Router } from 'express'
import { validate } from '../../middleware/validate'
import { asyncHandler } from '../../utils/asyncHandler'
import { createSaleSchema, updateSaleSchema, listSalesQuerySchema, saleParamsSchema, heldSaleSchema, returnSaleSchema, returnQuickSchema } from './sales.validation'
import * as ctrl from './sales.controller'

const router = Router()

// held sales - قبل :id العام
router.post('/held', validate({ body: heldSaleSchema }), asyncHandler(ctrl.hold))
router.get('/held', asyncHandler(ctrl.listHeld))
router.post('/held/:id/resume', validate({ params: saleParamsSchema }), asyncHandler(ctrl.resume))
router.delete('/held/:id', validate({ params: saleParamsSchema }), asyncHandler(ctrl.deleteHeld))

// مرتجع سريع بلا فاتورة — قبل المسارات ذات :id حتى لا يبتلعه
router.post('/return-quick', validate({ body: returnQuickSchema }), asyncHandler(ctrl.returnQuick))

// main sales
router.get('/', validate({ query: listSalesQuerySchema }), asyncHandler(ctrl.list))
router.post('/', validate({ body: createSaleSchema }), asyncHandler(ctrl.create))
router.get('/:id', validate({ params: saleParamsSchema }), asyncHandler(ctrl.getById))
router.put('/:id', validate({ params: saleParamsSchema, body: updateSaleSchema }), asyncHandler(ctrl.update))
router.post('/:id/return', validate({ params: saleParamsSchema, body: returnSaleSchema }), asyncHandler(ctrl.returnSale))

export default router
