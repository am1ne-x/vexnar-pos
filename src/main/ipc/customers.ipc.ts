import { ipcMain } from 'electron'
import * as customersService from '../../server/modules/customers/customers.service'

export function registerCustomersIpc(): void {
  ipcMain.handle('customers:list', async (_e, q) => customersService.listCustomers(q || {}))
  ipcMain.handle('customers:get', async (_e, id: number) => customersService.getCustomerById(id))
  ipcMain.handle('customers:create', async (_e, data) => customersService.createCustomer(data))
  ipcMain.handle('customers:update', async (_e, id: number, data) => customersService.updateCustomer(id, data))
  ipcMain.handle('customers:delete', async (_e, id: number) => customersService.deleteCustomer(id))
  ipcMain.handle('customers:statement', async (_e, id: number) => customersService.getStatement(id))
  ipcMain.handle('customers:pay', async (_e, id: number, data) => customersService.addPayment(id, data))
}
