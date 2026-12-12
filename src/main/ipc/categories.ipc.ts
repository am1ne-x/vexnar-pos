import { ipcMain } from 'electron'
import * as categoriesService from '../../server/modules/categories/categories.service'

export function registerCategoriesIpc(): void {
  ipcMain.handle('categories:list', async () => categoriesService.listCategories())
  ipcMain.handle('categories:create', async (_e, data) => categoriesService.createCategory(data))
  ipcMain.handle('categories:update', async (_e, id: number, data) => categoriesService.updateCategory(id, data))
  ipcMain.handle('categories:delete', async (_e, id: number) => categoriesService.deleteCategory(id))
}
