import type { Request, Response } from 'express'
import * as service from './inventory.service'
import type { MovementQuery } from './inventory.validation'

export async function movements(req: Request, res: Response) {
  const result = await service.listMovements(req.query as unknown as MovementQuery)
  res.json({ success: true, ...result })
}
export async function adjustment(req: Request, res: Response) {
  const data = await service.createAdjustment(req.body)
  res.status(201).json({ success: true, data, messageAr: 'تمت التسوية' })
}
export async function alerts(req: Request, res: Response) {
  const data = await service.getAlerts()
  res.json({ success: true, data })
}
export async function batches(req: Request, res: Response) {
  const data = await service.listBatches(Number(req.params.productId))
  res.json({ success: true, data })
}
export async function createCount(req: Request, res: Response) {
  const data = await service.createCount(req.body)
  res.status(201).json({ success: true, data, messageAr: 'تم إنشاء الجرد' })
}
export async function listCounts(req: Request, res: Response) {
  const data = await service.listCounts()
  res.json({ success: true, data })
}
export async function getCount(req: Request, res: Response) {
  const data = await service.getCountById(Number(req.params.id))
  res.json({ success: true, data })
}
export async function updateCount(req: Request, res: Response) {
  const data = await service.updateCount(Number(req.params.id), req.body)
  res.json({ success: true, data, messageAr: 'تم التحديث' })
}
export async function completeCount(req: Request, res: Response) {
  const data = await service.completeCount(Number(req.params.id))
  res.json({ success: true, data, messageAr: 'تم إكمال الجرد وتسوية المخزون' })
}
