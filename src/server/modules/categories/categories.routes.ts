import { Router } from 'express'
import { validate } from '../../middleware/validate'
import { asyncHandler } from '../../utils/asyncHandler'
import { createCategorySchema, updateCategorySchema, categoryParamsSchema } from './categories.validation'
import * as ctrl from './categories.controller'

const router = Router()

// GET /api/categories
router.get('/', asyncHandler(ctrl.list))

// POST /api/categories
router.post('/', validate({ body: createCategorySchema }), asyncHandler(ctrl.create))

// GET /api/categories/:id
router.get('/:id', validate({ params: categoryParamsSchema }), asyncHandler(ctrl.getById))

// PUT /api/categories/:id
router.put('/:id', validate({ params: categoryParamsSchema, body: updateCategorySchema }), asyncHandler(ctrl.update))

// DELETE /api/categories/:id
router.delete('/:id', validate({ params: categoryParamsSchema }), asyncHandler(ctrl.remove))

export default router
