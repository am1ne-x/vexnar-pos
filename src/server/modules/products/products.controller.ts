import type { Request, Response } from 'express'
import * as service from './products.service'
import { getExpiryAlertDays } from '../settings/settings.service'
import type { ListProductsQuery } from './products.validation'

export async function list(req: Request, res: Response) {
  const query = req.query as unknown as ListProductsQuery
  const result = await service.listProducts(query)
  res.json({ success: true, ...result })
}

export async function index(_req: Request, res: Response) {
  const data = await service.listProductIndex()
  res.json({ success: true, data })
}

export async function getById(req: Request, res: Response) {
  const id = Number(req.params.id)
  const includeDeleted = req.query.includeDeleted === 'true'
  const data = await service.getProductById(id, includeDeleted)
  res.json({ success: true, data })
}

export async function getByBarcode(req: Request, res: Response) {
  const { barcode } = req.params
  const data = await service.getByBarcode(barcode)
  res.json({ success: true, data })
}

/** صور مجموعة منتجات — ids=1,2,3 */
export async function images(req: Request, res: Response) {
  const raw = String(req.query.ids || '')
  const ids = raw.split(',').map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0)
  const data = await service.getProductImages(ids)
  res.json({ success: true, data })
}

/** إعدادات ملصقات مجموعة منتجات — تُستخدم عند الطباعة الجماعية فقط */
export async function labelConfigs(req: Request, res: Response) {
  const raw = String(req.query.ids || '')
  const ids = raw.split(',').map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0)
  const data = await service.getProductLabelConfigs(ids)
  res.json({ success: true, data })
}

/** إعدادات ملصق منتج واحد — null يعني استخدام إعدادات الملصق العامة */
export async function getLabelConfig(req: Request, res: Response) {
  const id = Number(req.params.id)
  const data = await service.getProductLabelConfig(id)
  res.json({ success: true, data })
}

/** حفظ إعدادات ملصق المنتج أو مسحها (null) للعودة للإعدادات العامة */
export async function setLabelConfig(req: Request, res: Response) {
  const id = Number(req.params.id)
  const data = await service.setProductLabelConfig(id, req.body?.config)
  res.json({
    success: true,
    data,
    messageAr: data ? 'تم حفظ إعدادات ملصق المنتج' : 'عاد المنتج إلى إعدادات الملصق العامة',
  })
}

export async function create(req: Request, res: Response) {
  const data = await service.createProduct(req.body)
  res.status(201).json({ success: true, data, messageAr: 'تم إنشاء المنتج بنجاح' })
}

export async function update(req: Request, res: Response) {
  const id = Number(req.params.id)
  const data = await service.updateProduct(id, req.body)
  res.json({ success: true, data, messageAr: 'تم تحديث المنتج' })
}

export async function softDelete(req: Request, res: Response) {
  const id = Number(req.params.id)
  await service.softDeleteProduct(id)
  res.json({ success: true, messageAr: 'تم حذف المنتج (حذف ناعم)' })
}

export async function hardDelete(req: Request, res: Response) {
  const id = Number(req.params.id)
  await service.hardDeleteProduct(id)
  res.json({ success: true, messageAr: 'تم حذف المنتج نهائياً' })
}

export async function restore(req: Request, res: Response) {
  const id = Number(req.params.id)
  const data = await service.restoreProduct(id)
  res.json({ success: true, data, messageAr: 'تمت استعادة المنتج' })
}

export async function lowStock(req: Request, res: Response) {
  const data = await service.getLowStock()
  res.json({ success: true, data })
}

export async function expiryAlerts(req: Request, res: Response) {
  const days = Number(req.query.days || (await getExpiryAlertDays()))
  const data = await service.getExpiryAlerts(days)
  res.json({ success: true, data })
}
