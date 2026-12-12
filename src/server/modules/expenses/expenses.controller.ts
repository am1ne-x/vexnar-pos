import type { Request, Response } from 'express'
import * as service from './expenses.service'

export async function list(req: Request, res: Response) {
  const result = await service.listExpenses(req.query as Record<string, unknown>)
  res.json({ success: true, ...result })
}
export async function getById(req: Request, res: Response) {
  const data = await service.getExpenseById(Number(req.params.id))
  res.json({ success: true, data })
}
export async function create(req: Request, res: Response) {
  const data = await service.createExpense(req.body)
  res.status(201).json({ success: true, data, messageAr: 'تم إنشاء المصروف' })
}
export async function update(req: Request, res: Response) {
  const data = await service.updateExpense(Number(req.params.id), req.body)
  res.json({ success: true, data, messageAr: 'تم التحديث' })
}
export async function remove(req: Request, res: Response) {
  await service.deleteExpense(Number(req.params.id))
  res.json({ success: true, messageAr: 'تم الحذف' })
}
export async function summary(req: Request, res: Response) {
  const data = await service.getSummary(req.query.from as string, req.query.to as string)
  res.json({ success: true, data })
}
export async function listCategories(req: Request, res: Response) {
  const data = await service.listCategories()
  res.json({ success: true, data })
}
export async function createCategory(req: Request, res: Response) {
  const data = await service.createCategory(req.body.name, req.body.description)
  res.status(201).json({ success: true, data, messageAr: 'تم إنشاء الفئة' })
}
export async function deleteCategory(req: Request, res: Response) {
  await service.deleteCategory(Number(req.params.id))
  res.json({ success: true, messageAr: 'تم حذف الفئة' })
}
