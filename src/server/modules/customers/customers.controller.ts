import type { Request, Response } from 'express'
import * as service from './customers.service'

export async function list(req: Request, res: Response) {
  const result = await service.listCustomers(req.query as Record<string, unknown>)
  res.json({ success: true, ...result })
}
export async function getById(req: Request, res: Response) {
  const data = await service.getCustomerById(Number(req.params.id))
  res.json({ success: true, data })
}
export async function create(req: Request, res: Response) {
  const data = await service.createCustomer(req.body)
  res.status(201).json({ success: true, data, messageAr: 'تم إنشاء الزبون' })
}
export async function update(req: Request, res: Response) {
  const data = await service.updateCustomer(Number(req.params.id), req.body)
  res.json({ success: true, data, messageAr: 'تم التحديث' })
}
export async function remove(req: Request, res: Response) {
  await service.deleteCustomer(Number(req.params.id))
  res.json({ success: true, messageAr: 'تم الحذف' })
}
export async function statement(req: Request, res: Response) {
  const data = await service.getStatement(Number(req.params.id))
  res.json({ success: true, data })
}
export async function pay(req: Request, res: Response) {
  const data = await service.addPayment(Number(req.params.id), req.body)
  res.status(201).json({ success: true, data, messageAr: 'تم تسجيل الدفعة' })
}
export async function payments(req: Request, res: Response) {
  const data = await service.listPayments(Number(req.params.id))
  res.json({ success: true, data })
}
