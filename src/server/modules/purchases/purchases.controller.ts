import type { Request, Response } from 'express'
import * as service from './purchases.service'
import type { ListPurchasesQuery } from './purchases.validation'

export async function list(req: Request, res: Response) {
  const result = await service.listPurchases(req.query as unknown as ListPurchasesQuery)
  res.json({ success: true, ...result })
}
export async function getById(req: Request, res: Response) {
  const data = await service.getPurchaseById(Number(req.params.id))
  res.json({ success: true, data })
}
export async function create(req: Request, res: Response) {
  const data = await service.createPurchase(req.body)
  res.status(201).json({ success: true, data, messageAr: 'تم إنشاء فاتورة الشراء' })
}
export async function remove(req: Request, res: Response) {
  await service.deletePurchase(Number(req.params.id))
  res.json({ success: true, messageAr: 'تم حذف الفاتورة' })
}
