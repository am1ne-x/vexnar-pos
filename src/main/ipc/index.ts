/**
 * تسجيل كل IPC handlers - يُستدعى من src/main/index.ts
 * @see docs/architecture.md:2.4
 */
import { registerProductsIpc } from './products.ipc'
import { registerSalesIpc } from './sales.ipc'
import { registerPurchasesIpc } from './purchases.ipc'
import { registerCategoriesIpc } from './categories.ipc'
import { registerInventoryIpc } from './inventory.ipc'
import { registerReportsIpc } from './reports.ipc'
import { registerSettingsIpc } from './settings.ipc'
import { registerAuthIpc } from './auth.ipc'
import { registerSuppliersIpc } from './suppliers.ipc'
import { registerCustomersIpc } from './customers.ipc'
import { registerExpensesIpc } from './expenses.ipc'
import { registerImagesIpc } from './images.ipc'
import { registerPrinterIpc } from './printer.ipc'
import { registerWindowIpc } from './window.ipc'
import { registerAppIpc } from './app.ipc'
import { registerPhoneIpc } from './phone.ipc'
import { registerZoomIpc } from './zoom.ipc'

export function registerAllIpc(): void {
  registerAppIpc()
  registerProductsIpc()
  registerSalesIpc()
  registerPurchasesIpc()
  registerCategoriesIpc()
  registerInventoryIpc()
  registerReportsIpc()
  registerSettingsIpc()
  registerAuthIpc()
  registerSuppliersIpc()
  registerCustomersIpc()
  registerExpensesIpc()
  registerImagesIpc()
  registerPrinterIpc()
  registerWindowIpc()
  registerPhoneIpc()
  registerZoomIpc()
}
