import { ipcMain } from 'electron'
import * as salesService from '../../server/modules/sales/sales.service'
import { createSaleSchema, updateSaleSchema, heldSaleSchema, returnSaleSchema, returnQuickSchema, listSalesQuerySchema } from '../../server/modules/sales/sales.validation'
import { validateIpc, idSchema } from './validateIpc'
import { z } from 'zod'

export function registerSalesIpc(): void {
  ipcMain.handle('sales:list', async (_e, query) => {
    const q = query ? validateIpc(listSalesQuerySchema, query) : {}
    return salesService.listSales(q as never)
  })
  ipcMain.handle('sales:get', async (_e, id: number) => {
    validateIpc(idSchema, id)
    return salesService.getSaleById(id)
  })
  ipcMain.handle('sales:create', async (_e, data) => {
    const parsed = validateIpc(createSaleSchema, data)
    return salesService.createSale(parsed as never)
  })
  ipcMain.handle('sales:update', async (_e, id: number, data) => {
    validateIpc(idSchema, id)
    const parsed = validateIpc(updateSaleSchema, data)
    return salesService.updateSale(id, parsed as never)
  })
  ipcMain.handle('sales:return', async (_e, saleId: number, data) => {
    validateIpc(idSchema, saleId)
    const parsed = validateIpc(returnSaleSchema, data)
    return salesService.returnSale(saleId, parsed as never)
  })
  /** مرتجع سريع بلا فاتورة */
  ipcMain.handle('sales:return-quick', async (_e, data) => {
    const parsed = validateIpc(returnQuickSchema, data)
    return salesService.returnSaleQuick(parsed as never)
  })
  ipcMain.handle('sales:hold', async (_e, data) => {
    const parsed = validateIpc(heldSaleSchema, data)
    return salesService.holdSale(parsed as never)
  })
  ipcMain.handle('sales:held:list', async () => salesService.listHeldSales())
  ipcMain.handle('sales:held:resume', async (_e, heldId: number, paidAmount: number) => {
    validateIpc(idSchema, heldId)
    validateIpc(z.number().min(0), paidAmount)
    return salesService.resumeHeldSale(heldId, paidAmount)
  })
  ipcMain.handle('sales:held:delete', async (_e, heldId: number) => {
    validateIpc(idSchema, heldId)
    return salesService.deleteHeldSale(heldId)
  })
}
