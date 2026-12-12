import { ipcMain } from 'electron'
import * as suppliersService from '../../server/modules/suppliers/suppliers.service'

export function registerSuppliersIpc(): void {
  ipcMain.handle('suppliers:list', async (_e, q) => suppliersService.listSuppliers(q || {}))
  ipcMain.handle('suppliers:get', async (_e, id: number) => suppliersService.getSupplierById(id))
  ipcMain.handle('suppliers:create', async (_e, data) => suppliersService.createSupplier(data))
  ipcMain.handle('suppliers:update', async (_e, id: number, data) => suppliersService.updateSupplier(id, data))
  ipcMain.handle('suppliers:delete', async (_e, id: number) => suppliersService.deleteSupplier(id))
  ipcMain.handle('suppliers:statement', async (_e, id: number) => suppliersService.getStatement(id))
  ipcMain.handle('suppliers:pay', async (_e, id: number, data) => suppliersService.addPayment(id, data))
}
