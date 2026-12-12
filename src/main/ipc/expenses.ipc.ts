import { ipcMain } from 'electron'
import * as expensesService from '../../server/modules/expenses/expenses.service'

export function registerExpensesIpc(): void {
  ipcMain.handle('expenses:list', async (_e, q) => expensesService.listExpenses(q || {}))
  ipcMain.handle('expenses:create', async (_e, data) => expensesService.createExpense(data))
  ipcMain.handle('expenses:update', async (_e, id: number, data) => expensesService.updateExpense(id, data))
  ipcMain.handle('expenses:delete', async (_e, id: number) => expensesService.deleteExpense(id))
  ipcMain.handle('expenses:categories', async () => expensesService.listCategories())
  ipcMain.handle('expenses:categories:create', async (_e, data: { name?: string; description?: string | null }) =>
    expensesService.createCategory(String(data?.name ?? ''), data?.description ?? null))
  ipcMain.handle('expenses:categories:delete', async (_e, id: number) => expensesService.deleteCategory(id))
}
