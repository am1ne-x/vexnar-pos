import type { Request, Response } from 'express'
import * as service from './reports.cached'
import { verifyReportsPassword } from './reports.lock'
import type { ReportQuery, ExportQuery } from './reports.validation'

/** فتح قسم التقارير — يتحقق من كلمة المرور الخاصة أو كلمة مرور المدير */
export async function unlock(req: Request, res: Response) {
  const password = String((req.body as { password?: unknown })?.password ?? '')
  await verifyReportsPassword(password, req.ip || 'http')
  res.json({ success: true, data: { unlocked: true } })
}

export async function sales(req: Request, res: Response) {
  const data = await service.salesReport(req.query as unknown as ReportQuery)
  res.json({ success: true, data })
}
export async function purchases(req: Request, res: Response) {
  const data = await service.purchasesReport(req.query as unknown as ReportQuery)
  res.json({ success: true, data })
}
export async function inventory(req: Request, res: Response) {
  const data = await service.inventoryReport(req.query as unknown as ReportQuery)
  res.json({ success: true, data })
}
export async function profit(req: Request, res: Response) {
  const data = await service.profitReport(req.query as unknown as ReportQuery)
  res.json({ success: true, data })
}
export async function productProfit(req: Request, res: Response) {
  const data = await service.productProfitReport(req.query as unknown as ReportQuery)
  res.json({ success: true, data })
}
export async function expenses(req: Request, res: Response) {
  const data = await service.expensesReport(req.query as unknown as ReportQuery)
  res.json({ success: true, data })
}
export async function debts(req: Request, res: Response) {
  const data = await service.debtsReport(req.query as unknown as ReportQuery)
  res.json({ success: true, data })
}
export async function returns(req: Request, res: Response) {
  const data = await service.returnsReport(req.query as unknown as ReportQuery)
  res.json({ success: true, data })
}

/**
 * تصدير تقرير.
 * - json  : بيانات خام
 * - excel : ملف xlsx حقيقي (RTL + أرقام كأرقام) عبر reports.exporter
 * - pdf   : يتطلّب Chromium للطباعة؛ في وضع الويب نرجع رسالة واضحة بدل ملف مكسور
 */
export async function exportReport(req: Request, res: Response) {
  const query = req.query as unknown as ExportQuery
  const result = await service.exportReport(query)

  if (query.format === 'json') {
    res.json({ success: true, ...result })
    return
  }

  if (query.format === 'excel') {
    const { buildExcelFile } = await import('./reports.exporter')
    const { getSettingsMap } = await import('../settings/settings.service')
    // نفس عملة PDF: من إعدادات المتجر (وإلا (دج)) حتى لا يختلف Excel عن PDF
    const settings = await getSettingsMap().catch(() => ({}) as Record<string, unknown>)
    const { filename, buffer } = await buildExcelFile(result.report, result.data, {
      from: query.from as string | undefined,
      to: query.to as string | undefined,
      locale: query.locale ?? query.language,
      currency: String(settings.currency || '') || undefined,
    })
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.setHeader('Content-Length', String(buffer.length))
    res.end(buffer)
    return
  }

  /* PDF: نرجع مستند HTML ليتولّى المتصفح/Chromium الطباعة — pdfkit لا يدعم تشكيل العربية */
  if (query.format === 'pdf') {
    const { html, landscape } = await service.exportReportHtml(query)
    res.json({ success: true, report: result.report, html, landscape })
    return
  }

  res.status(400).json({
    success: false,
    messageAr: 'صيغة التصدير غير مدعومة',
  })
}

