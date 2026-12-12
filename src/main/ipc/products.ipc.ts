import { ipcMain } from 'electron'
import * as productsService from '../../server/modules/products/products.service'
import { createProductSchema, updateProductSchema, listProductsQuerySchema, barcodeParamsSchema, setProductLabelConfigSchema } from '../../server/modules/products/products.validation'
import { validateIpc, idSchema } from './validateIpc'
import { z } from 'zod'

export function registerProductsIpc(): void {
  ipcMain.handle('products:list', async (_e, query) => {
    const q = query ? validateIpc(listProductsQuerySchema, query) : {}
    return productsService.listProducts(q as never)
  })
  ipcMain.handle('products:index', async () => productsService.listProductIndex())
  ipcMain.handle('products:images', async (_e, ids: unknown) => {
    const list = Array.isArray(ids) ? ids.map(Number).filter((n) => Number.isFinite(n) && n > 0) : []
    return productsService.getProductImages(list)
  })
  ipcMain.handle('products:labelConfigs', async (_e, ids: unknown) => {
    const list = Array.isArray(ids) ? ids.map(Number).filter((n) => Number.isFinite(n) && n > 0) : []
    return productsService.getProductLabelConfigs(list)
  })
  ipcMain.handle('products:getLabelConfig', async (_e, id: number) => {
    validateIpc(idSchema, id)
    return productsService.getProductLabelConfig(id)
  })
  ipcMain.handle('products:setLabelConfig', async (_e, id: number, config: unknown) => {
    validateIpc(idSchema, id)
    validateIpc(setProductLabelConfigSchema, { config })
    return productsService.setProductLabelConfig(id, config)
  })
  ipcMain.handle('products:get', async (_e, id: number) => {
    validateIpc(idSchema, id)
    return productsService.getProductById(id)
  })
  ipcMain.handle('products:getByBarcode', async (_e, barcode: string) => {
    validateIpc(z.string().min(1), barcode)
    validateIpc(barcodeParamsSchema, { barcode })
    return productsService.getByBarcode(barcode)
  })
  ipcMain.handle('products:create', async (_e, data) => {
    const parsed = validateIpc(createProductSchema, data)
    return productsService.createProduct(parsed as never)
  })
  ipcMain.handle('products:update', async (_e, id: number, data) => {
    validateIpc(idSchema, id)
    const parsed = validateIpc(updateProductSchema, data)
    return productsService.updateProduct(id, parsed as never)
  })
  ipcMain.handle('products:delete', async (_e, id: number) => {
    validateIpc(idSchema, id)
    return productsService.softDeleteProduct(id)
  })
  ipcMain.handle('products:hardDelete', async (_e, id: number) => {
    validateIpc(idSchema, id)
    return productsService.hardDeleteProduct(id)
  })
  ipcMain.handle('products:restore', async (_e, id: number) => {
    validateIpc(idSchema, id)
    return productsService.restoreProduct(id)
  })
  ipcMain.handle('products:lowStock', async () => productsService.getLowStock())
  ipcMain.handle('products:expiryAlerts', async (_e, days?: number) => {
    if (days != null) validateIpc(z.number().int().min(1).max(365), days)
    return productsService.getExpiryAlerts(days || 7)
  })
}
