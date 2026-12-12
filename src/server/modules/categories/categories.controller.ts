import type { Request, Response } from 'express'
import * as service from './categories.service'

export async function list(req: Request, res: Response) {
  const data = await service.listCategories()
  res.json({ success: true, data })
}

export async function getById(req: Request, res: Response) {
  const id = Number(req.params.id)
  const data = await service.getCategoryById(id)
  res.json({ success: true, data })
}

export async function create(req: Request, res: Response) {
  const data = await service.createCategory(req.body)
  res.status(201).json({ success: true, data, messageAr: 'تم إنشاء القسم بنجاح' })
}

export async function update(req: Request, res: Response) {
  const id = Number(req.params.id)
  const data = await service.updateCategory(id, req.body)
  res.json({ success: true, data, messageAr: 'تم تحديث القسم' })
}

export async function remove(req: Request, res: Response) {
  const id = Number(req.params.id)
  await service.deleteCategory(id)
  res.json({ success: true, messageAr: 'تم حذف القسم' })
}
