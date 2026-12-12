import { ipcMain } from 'electron'
import * as purchasesService from '../../server/modules/purchases/purchases.service'
import { createPurchaseSchema, listPurchasesQuerySchema } from '../../server/modules/purchases/purchases.validation'
import { validateIpc, idSchema } from './validateIpc'

export function registerPurchasesIpc(): void {
  ipcMain.handle('purchases:list', async (_e, query) => {
    const q = query ? validateIpc(listPurchasesQuerySchema, query) : {}
    return purchasesService.listPurchases(q as never)
  })
  ipcMain.handle('purchases:get', async (_e, id: number) => {
    validateIpc(idSchema, id)
    return purchasesService.getPurchaseById(id)
  })
  ipcMain.handle('purchases:create', async (_e, data) => {
    const parsed = validateIpc(createPurchaseSchema, data)
    return purchasesService.createPurchase(parsed as never)
  })
  ipcMain.handle('purchases:delete', async (_e, id: number) => {
    validateIpc(idSchema, id)
    return purchasesService.deletePurchase(id)
  })
}
