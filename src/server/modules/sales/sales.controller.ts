import type { Request, Response } from 'express'
import * as service from './sales.service'
import type { ListSalesQuery } from './sales.validation'

export async function list(req: Request, res: Response) {
  const result = await service.listSales(req.query as unknown as ListSalesQuery)
  res.json({ success: true, ...result })
}
export async function getById(req: Request, res: Response) {
  const data = await service.getSaleById(Number(req.params.id))
  res.json({ success: true, data })
}
export async function create(req: Request, res: Response) {
  const data = await service.createSale(req.body)
  res.status(201).json({ success: true, data, messageAr: 'تم إنشاء فاتورة البيع بنجاح' })
}
export async function update(req: Request, res: Response) {
  const data = await service.updateSale(Number(req.params.id), req.body)
  res.json({ success: true, data, messageAr: 'تم تعديل فاتورة البيع بنجاح' })
}
export async function returnSale(req: Request, res: Response) {
  const data = await service.returnSale(Number(req.params.id), req.body)
  res.status(201).json({ success: true, data, messageAr: 'تم تسجيل المرتجع' })
}
/** مرتجع سريع بلا فاتورة: يكفي اسم المنتج + الكمية */
export async function returnQuick(req: Request, res: Response) {
  const data = await service.returnSaleQuick(req.body)
  const n = Array.isArray(data?.restored) ? data.restored.length : 0
  res.status(201).json({ success: true, data, messageAr: `تم إرجاع ${n} منتج إلى المخزون` })
}
export async function hold(req: Request, res: Response) {
  const data = await service.holdSale(req.body)
  res.status(201).json({ success: true, data, messageAr: 'تم تعليق الفاتورة' })
}
export async function listHeld(req: Request, res: Response) {
  const data = await service.listHeldSales()
  res.json({ success: true, data })
}
export async function resume(req: Request, res: Response) {
  const heldId = Number(req.params.id)
  const paidAmount = Number(req.body.paid_amount ?? 0)
  const data = await service.resumeHeldSale(heldId, paidAmount)
  res.json({ success: true, data, messageAr: 'تم استرجاع الفاتورة المعلقة' })
}
export async function deleteHeld(req: Request, res: Response) {
  await service.deleteHeldSale(Number(req.params.id))
  res.json({ success: true, messageAr: 'تم حذف الفاتورة المعلقة' })
}
