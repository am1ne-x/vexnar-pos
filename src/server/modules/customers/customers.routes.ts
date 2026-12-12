import { Router } from 'express'
import { validate } from '../../middleware/validate'
import { asyncHandler } from '../../utils/asyncHandler'
import { createCustomerSchema, updateCustomerSchema, customerParamsSchema, paymentSchema, listQuerySchema } from './customers.validation'
import * as ctrl from './customers.controller'

const router = Router()

router.get('/', validate({ query: listQuerySchema }), asyncHandler(ctrl.list))
router.post('/', validate({ body: createCustomerSchema }), asyncHandler(ctrl.create))
router.get('/:id', validate({ params: customerParamsSchema }), asyncHandler(ctrl.getById))
router.put('/:id', validate({ params: customerParamsSchema, body: updateCustomerSchema }), asyncHandler(ctrl.update))
router.delete('/:id', validate({ params: customerParamsSchema }), asyncHandler(ctrl.remove))

router.get('/:id/statement', validate({ params: customerParamsSchema }), asyncHandler(ctrl.statement))
router.get('/:id/payments', validate({ params: customerParamsSchema }), asyncHandler(ctrl.payments))
router.post('/:id/pay', validate({ params: customerParamsSchema, body: paymentSchema }), asyncHandler(ctrl.pay))

export default router
