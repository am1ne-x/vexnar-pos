export interface InvoiceHeaderField {
  label: string
  value: string
}

export const INVOICE_HEADER_FIELDS_MAX = 20

/** تطبيع الحقول الإضافية لرأس الفاتورة (نص JSON من الإعدادات أو مصفوفة من الواجهة) */
export function parseInvoiceHeaderFields(raw: unknown): InvoiceHeaderField[] {
  let list: unknown = raw
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!Array.isArray(list)) return []
  const out: InvoiceHeaderField[] = []
  for (const item of list) {
    const it = (item || {}) as { label?: unknown; value?: unknown }
    const label = typeof it.label === 'string' ? it.label.trim().slice(0, 40) : ''
    const value = typeof it.value === 'string' ? it.value.trim().slice(0, 200) : ''
    if (!label || !value) continue
    out.push({ label, value })
    if (out.length >= INVOICE_HEADER_FIELDS_MAX) break
  }
  return out
}
