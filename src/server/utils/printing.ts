/**
 * قالب الطباعة الحرارية 58/80mm
 * @see docs/architecture.md:7
 * يولّد HTML جاهز للطباعة عبر electron-pos-printer أو BrowserWindow.print()
 * القالب نفسه يُدار من إعدادات الفاتورة (common/utils/invoiceTemplate.ts) ويُرسم بمحرك واحد (common/utils/invoiceRender.ts)
 */
import { renderInvoiceHtml, type PrintInvoiceData } from '../../common/utils/invoiceRender'

export type { PrintInvoiceData } from '../../common/utils/invoiceRender'

/**
 * توليد HTML للفاتورة
 */
export function generateInvoiceHtml(data: PrintInvoiceData): string {
  return renderInvoiceHtml(data)
}

export interface ThermalPrintOptions {
  printerName?: string
  width?: '58mm' | '80mm'
  copies?: number
}

/**
 * بيانات جاهزة للإرسال إلى printer service في Main
 */
export function buildPrintPayload(data: PrintInvoiceData, opts?: ThermalPrintOptions) {
  return {
    html: generateInvoiceHtml({ ...data, width: opts?.width || data.width }),
    printerName: opts?.printerName,
    width: opts?.width || data.width || '80mm',
    copies: opts?.copies || 1,
  }
}
