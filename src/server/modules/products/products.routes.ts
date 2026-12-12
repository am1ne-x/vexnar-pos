import { Router } from 'express'
import { validate } from '../../middleware/validate'
import { asyncHandler } from '../../utils/asyncHandler'
import {
  createProductSchema,
  updateProductSchema,
  productParamsSchema,
  listProductsQuerySchema,
  barcodeParamsSchema,
  setProductLabelConfigSchema,
  labelConfigsQuerySchema,
} from './products.validation'
import * as ctrl from './products.controller'

const router = Router()

// تنبيهات قبل :id
router.get('/alerts/low-stock', asyncHandler(ctrl.lowStock))
router.get('/alerts/expiry', asyncHandler(ctrl.expiryAlerts))

// فهرس خفيف للبحث الفوري في شاشة المبيعات (قبل :id)
router.get('/index', asyncHandler(ctrl.index))

// صور مجموعة منتجات (قبل :id)
router.get('/images', asyncHandler(ctrl.images))

// إعدادات ملصقات مجموعة منتجات (قبل :id)
router.get('/label-configs', validate({ query: labelConfigsQuerySchema }), asyncHandler(ctrl.labelConfigs))

// بحث باركود
router.get('/barcode/:barcode', validate({ params: barcodeParamsSchema }), asyncHandler(ctrl.getByBarcode))

// CRUD
router.get('/', validate({ query: listProductsQuerySchema }), asyncHandler(ctrl.list))
router.post('/', validate({ body: createProductSchema }), asyncHandler(ctrl.create))
router.get('/:id/label-config', validate({ params: productParamsSchema }), asyncHandler(ctrl.getLabelConfig))
router.put('/:id/label-config', validate({ params: productParamsSchema, body: setProductLabelConfigSchema }), asyncHandler(ctrl.setLabelConfig))
router.get('/:id', validate({ params: productParamsSchema }), asyncHandler(ctrl.getById))
router.put('/:id', validate({ params: productParamsSchema, body: updateProductSchema }), asyncHandler(ctrl.update))
router.delete('/:id', validate({ params: productParamsSchema }), asyncHandler(ctrl.softDelete))
router.delete('/:id/permanent', validate({ params: productParamsSchema }), asyncHandler(ctrl.hardDelete))
router.post('/:id/restore', validate({ params: productParamsSchema }), asyncHandler(ctrl.restore))

export default router
