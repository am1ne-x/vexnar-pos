import { Router } from 'express'
import { validate } from '../../middleware/validate'
import { asyncHandler } from '../../utils/asyncHandler'
import { createExpenseSchema, updateExpenseSchema, expenseParamsSchema, listExpensesQuerySchema, createCategorySchema } from './expenses.validation'
import * as ctrl from './expenses.controller'

const router = Router()

// categories
router.get('/categories', asyncHandler(ctrl.listCategories))
router.post('/categories', validate({ body: createCategorySchema }), asyncHandler(ctrl.createCategory))
router.delete('/categories/:id', validate({ params: expenseParamsSchema }), asyncHandler(ctrl.deleteCategory))

// summary before :id
router.get('/summary', asyncHandler(ctrl.summary))

router.get('/', validate({ query: listExpensesQuerySchema }), asyncHandler(ctrl.list))
router.post('/', validate({ body: createExpenseSchema }), asyncHandler(ctrl.create))
router.get('/:id', validate({ params: expenseParamsSchema }), asyncHandler(ctrl.getById))
router.put('/:id', validate({ params: expenseParamsSchema, body: updateExpenseSchema }), asyncHandler(ctrl.update))
router.delete('/:id', validate({ params: expenseParamsSchema }), asyncHandler(ctrl.remove))

export default router
