import { BrowserWindow } from 'electron'
import { renderReportDocument, reportFilename, type ReportMeta } from '@common/utils/reportTable'

/**
 * تحويل مستند HTML إلى PDF عبر Chromium (printToPDF).
 * السبب: pdfkit لا يدعم تشكيل الحروف العربية ولا الاتصال ولا الاتجاه RTL — النتيجة حروف منفصلة ومعكوسة.
 * Chromium (المحرك نفسه الذي يعرض الواجهة) يطبع العربية بشكل صحيح تماماً.
 */
export async function renderHtmlToPdf(html: string, landscape = false): Promise<Buffer> {
  if (typeof html !== 'string' || html.length < 20) throw new Error('مستند التقرير غير صالح')
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: false, javascript: false } })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    await new Promise<void>((resolve) => {
      win.webContents.once('did-finish-load', () => resolve())
      setTimeout(resolve, 2500)
    })
    const buf = await win.webContents.printToPDF({
      printBackground: true,
      landscape,
      pageSize: 'A4',
      margins: { marginType: 'custom', top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
    })
    return Buffer.from(buf)
  } finally {
    if (!win.isDestroyed()) win.close()
  }
}

/** يبني مستند تقرير HTML ثم يحوّله إلى PDF جاهز للتنزيل */
export async function buildReportPdf(
  report: string,
  data: unknown,
  meta: ReportMeta = {}
): Promise<{ filename: string; buffer: Buffer }> {
  const doc = renderReportDocument(report, data, meta)
  const buffer = await renderHtmlToPdf(doc.html, doc.landscape)
  return { filename: reportFilename(report, meta, 'pdf'), buffer }
}
