import { ipcMain } from 'electron'
import * as inventoryService from '../../server/modules/inventory/inventory.service'
import { movementQuerySchema, adjustmentSchema, countCreateSchema } from '../../server/modules/inventory/inventory.validation'
import { validateIpc, idSchema } from './validateIpc'

export function registerInventoryIpc(): void {
  ipcMain.handle('inventory:movements', async (_e, query) => {
    const q = query ? validateIpc(movementQuerySchema, query) : {}
    return inventoryService.listMovements(q as never)
  })
  ipcMain.handle('inventory:adjust', async (_e, data) => {
    const parsed = validateIpc(adjustmentSchema, data)
    return inventoryService.createAdjustment(parsed as never)
  })
  ipcMain.handle('inventory:alerts', async () => inventoryService.getAlerts())
  ipcMain.handle('inventory:batches', async (_e, productId: number) => {
    validateIpc(idSchema, productId)
    return inventoryService.listBatches(productId)
  })
  ipcMain.handle('inventory:counts:list', async () => inventoryService.listCounts())
  ipcMain.handle('inventory:counts:get', async (_e, id: number) => {
    validateIpc(idSchema, id)
    return inventoryService.getCountById(id)
  })
  ipcMain.handle('inventory:counts:create', async (_e, data) => {
    const parsed = validateIpc(countCreateSchema, data)
    return inventoryService.createCount(parsed as never)
  })
  ipcMain.handle('inventory:counts:complete', async (_e, id: number) => {
    validateIpc(idSchema, id)
    return inventoryService.completeCount(id)
  })
}
