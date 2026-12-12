import { ipcMain } from 'electron'
import { z } from 'zod'
import * as reportsService from '../../server/modules/reports/reports.cached'
import { verifyReportsPassword } from '../../server/modules/reports/reports.lock'
import { buildReportPdf } from '../services/reportPdf.service'
import { validateIpc } from './validateIpc'
import type { ExportQuery } from '../../server/modules/reports/reports.validation'

/** يستخرج تقريراً صالحاً من معطيات الواجهة (تدعم `report` و`type` للتوافق) */
function normalizeExportQuery(raw: unknown, format: 'excel' | 'pdf'): ExportQuery {
  const q = (raw || {}) as Record<string, unknown>
  const report = String(q.report ?? q.type ?? '') as ExportQuery['report']
  if (!report) throw new Error('لم يُحدَّد التقرير المطلوب تصديره')
  if (report === ('overview' as ExportQuery['report'])) throw new Error('اختر تبويباً محدداً للتصدير')
  return {
    from: q.from as string | undefined,
    to: q.to as string | undefined,
    report,
    format,
    groupBy: 'day',
    supplier_id: q.supplier_id != null ? Number(q.supplier_id) : undefined,
    customer_id: q.customer_id != null ? Number(q.customer_id) : undefined,
    product_id: q.product_id != null ? Number(q.product_id) : undefined,
    category_id: q.category_id != null ? Number(q.category_id) : undefined,
    locale: (q.locale ?? q.language) === 'fr' ? 'fr' : (q.locale ?? q.language) === 'ar' ? 'ar' : undefined,
  }
}

export function registerReportsIpc(): void {
  /** فتح قسم التقارير — تحقق من كلمة المرور الخاصة أو كلمة مرور المدير */
  ipcMain.handle('reports:unlock', async (_e, password) => {
    const parsed = validateIpc(z.string().min(1, 'كلمة المرور مطلوبة').max(200), password)
    await verifyReportsPassword(parsed, 'desktop')
    return { unlocked: true }
  })

  ipcMain.handle('reports:sales', async (_e, q) => reportsService.salesReport(q || {}))
  ipcMain.handle('reports:purchases', async (_e, q) => reportsService.purchasesReport(q || {}))
  ipcMain.handle('reports:inventory', async (_e, q) => reportsService.inventoryReport(q || {}))
  ipcMain.handle('reports:profit', async (_e, q) => reportsService.profitReport(q || {}))
  ipcMain.handle('reports:product-profit', async (_e, q) => reportsService.productProfitReport(q || {}))
  ipcMain.handle('reports:expenses', async (_e, q) => reportsService.expensesReport(q || {}))
  ipcMain.handle('reports:debts', async (_e, q) => reportsService.debtsReport(q || {}))
  ipcMain.handle('reports:returns', async (_e, q) => reportsService.returnsReport(q || {}))

  /** تصدير Excel — يُرجع base64 لأن عملية الكتابة على القرص تتم من الواجهة */
  ipcMain.handle('reports:export', async (_e, q) => {
    const query = normalizeExportQuery(q, 'excel')
    return reportsService.exportReportFile(query)
  })

  /** تصدير PDF — Chromium يطبع العربية بشكل صحيح، فنحصل على Buffer جاهز للتنزيل */
  ipcMain.handle('reports:exportPdf', async (_e, q) => {
    const query = normalizeExportQuery(q, 'pdf')
    const { report, data } = await reportsService.exportReport(query)
    const settings = await import('../../server/modules/settings/settings.service')
      .then((m) => m.getSettingsMap())
      .catch(() => ({}) as Record<string, unknown>)
    const { filename, buffer } = await buildReportPdf(report, data, {
      from: query.from,
      to: query.to,
      locale: query.locale ?? query.language,
      currency: String(settings.currency || '') || undefined,
      store: String(settings.store_name || '') || undefined,
    })
    return { filename, base64: buffer.toString('base64'), mime: 'application/pdf' }
  })
}
