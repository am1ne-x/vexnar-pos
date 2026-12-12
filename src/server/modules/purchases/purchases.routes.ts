import { Router } from 'express'
import { validate } from '../../middleware/validate'
import { asyncHandler } from '../../utils/asyncHandler'
import { createPurchaseSchema, listPurchasesQuerySchema, purchaseParamsSchema } from './purchases.validation'
import * as ctrl from './purchases.controller'

const router = Router()

router.get('/', validate({ query: listPurchasesQuerySchema }), asyncHandler(ctrl.list))
router.post('/', validate({ body: createPurchaseSchema }), asyncHandler(ctrl.create))
router.get('/:id', validate({ params: purchaseParamsSchema }), asyncHandler(ctrl.getById))
router.delete('/:id', validate({ params: purchaseParamsSchema }), asyncHandler(ctrl.remove))

export default router
