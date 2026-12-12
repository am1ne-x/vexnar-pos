import { Router } from 'express'
import { validate } from '../../middleware/validate'
import { asyncHandler } from '../../utils/asyncHandler'
import { createSupplierSchema, updateSupplierSchema, supplierParamsSchema, paymentSchema, listQuerySchema } from './suppliers.validation'
import * as ctrl from './suppliers.controller'

const router = Router()

router.get('/', validate({ query: listQuerySchema }), asyncHandler(ctrl.list))
router.post('/', validate({ body: createSupplierSchema }), asyncHandler(ctrl.create))
router.get('/:id', validate({ params: supplierParamsSchema }), asyncHandler(ctrl.getById))
router.put('/:id', validate({ params: supplierParamsSchema, body: updateSupplierSchema }), asyncHandler(ctrl.update))
router.delete('/:id', validate({ params: supplierParamsSchema }), asyncHandler(ctrl.remove))

// كشف حساب ودفعات
router.get('/:id/statement', validate({ params: supplierParamsSchema }), asyncHandler(ctrl.statement))
router.get('/:id/payments', validate({ params: supplierParamsSchema }), asyncHandler(ctrl.payments))
router.post('/:id/pay', validate({ params: supplierParamsSchema, body: paymentSchema }), asyncHandler(ctrl.pay))

export default router
