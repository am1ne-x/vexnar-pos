/**
 * طبقة API موحدة - IPC (ديسكتوب) و HTTP (ويب)
 * @see docs/architecture.md:3.1
 * - داخل Electron: يستخدم window.api عبر IPC (الأداء الأفضل)
 * - في المتصفح (ويب): يستخدم fetch نحو خادم Express مباشرة
 *   عنوان الخادم: VITE_API_URL أو localStorage[api_base] أو نفس المضيف:3001
 */
import { generateInvoiceHtml } from '../../server/utils/printing'
import { parseInvoiceHeaderFields } from '../../common/utils/invoiceFields'
import { getI18nLocale, normalizeLocale, t, translate } from '../../common/i18n'

type ApiResult<T> = { success: boolean; data?: T; messageAr?: string; code?: string; details?: unknown }

const TOKEN_KEY = 'auth_token'

/** هل نعمل داخل Electron؟ */
export function isElectron(): boolean {
  try {
    const w = window as unknown as { api?: { products?: unknown } }
    return !!w.api?.products
  } catch {
    return false
  }
}

/** هل نعمل في المتصفح (وضع الويب)؟ */
export function isWebMode(): boolean {
  return !isElectron()
}

/** عنوان الـ API للوضع الويب (بدون /api في النهاية) */
export function getApiBase(): string {
  try {
    const pageIsHttps = window.location.protocol === 'https:'
    const isHttpUrl = (value: string): boolean => /^http:\/\//i.test(value)
    const envBase = (import.meta as unknown as { env?: Record<string, string> })?.env?.VITE_API_URL
    if (envBase && !(pageIsHttps && isHttpUrl(envBase))) return envBase.replace(/\/$/, '')
    const stored = localStorage.getItem('api_base')
    if (stored && !(pageIsHttps && isHttpUrl(stored))) return stored.replace(/\/$/, '')
    // توافق قديم: api_port/api_host
    const port = localStorage.getItem('api_port')
    if (port && !pageIsHttps) {
      const host = window.location.hostname || '127.0.0.1'
      return `http://${host}:${port}`
    }
    // الافتراضي: نفس المصدر (يعمل مع vite proxy وأي استضافة موحدة)
    // عند HTTPS نتجاهل أي عنوان HTTP قديم لتجنب Mixed Content.
    return ''
  } catch {
    return ''
  }
}

function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function saveToken(t: unknown): void {
  if (typeof t !== 'string' || !t) return
  try {
    localStorage.setItem(TOKEN_KEY, t)
  } catch { /* ignore */ }
}

/** مسح التوكن عند تسجيل الخروج */
export function clearAuthToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY)
    sessionStorage.removeItem(TOKEN_KEY)
  } catch { /* ignore */ }
}

/** حفظ توكن JWT بعد تسجيل الدخول (يستخدمه HTTP client تلقائياً) */
export function saveAuthToken(token: string): void {
  saveToken(token)
}

/** قراءة التوكن المحفوظ — يستخدمه فحص الإقلاع في وضع المتصفح/الهاتف */
export function getAuthToken(): string | null {
  return getToken()
}

/**
 * هل انتهت صلاحية التوكن؟
 * نفكّ حقل exp من JWT يدوياً (بدون مكتبات). التوكن غير القابل للقراءة
 * لا يُعدّ منتهياً حتى لا نطرد المستخدم بلا داعٍ.
 */
export function isAuthTokenExpired(token: string | null = getToken()): boolean {
  if (!token) return true
  try {
    const payload = token.split('.')[1]
    if (!payload) return true
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const json = JSON.parse(atob(padded)) as { exp?: unknown }
    if (typeof json.exp !== 'number') return false
    return Date.now() >= json.exp * 1000
  } catch {
    return false
  }
}

/**
 * مسح جلسة المصادقة بالكامل (التوكن + حالة zustand المحفوظة).
 * يُستدعى تلقائياً عند رفض الخادم للتوكن (401 INVALID_TOKEN) حتى لا يبقى
 * المتصفح محبوساً على توكن منتهٍ - خصوصاً على الهاتف.
 */
export function clearAuthSession(): void {
  clearAuthToken()
  try {
    localStorage.removeItem('cosmetic-auth')
    sessionStorage.removeItem('cosmetic-auth')
  } catch { /* ignore */ }
}

function toQuery(params?: unknown): string {
  if (!params || typeof params !== 'object') return ''
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params as Record<string, unknown>)) {
    if (v === undefined || v === null || v === '') continue
    sp.append(k, String(v))
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

/** طلب HTTP نحو Express — يفك غلاف {success, data} مثل IPC */
async function http<T>(method: string, path: string, body?: unknown, query?: unknown, allowRetry = true): Promise<T> {
  const token = getToken()
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'x-app-language': getI18nLocale() }
  if (token) headers['Authorization'] = `Bearer ${token}`
  const base = getApiBase()
  const shownBase = base || t('(نفس مصدر الصفحة)')
  let res: Response
  try {
    res = await fetch(`${base}/api${path}${toQuery(query)}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error(t('تعذر الاتصال بالخادم {base} - تأكد من تشغيله (npm run dev:server)', { base: shownBase }))
  }
  const ct = res.headers.get('content-type') || ''
  if (!ct.includes('application/json')) {
    if (!res.ok) throw new Error(t('خطأ من الخادم ({status})', { status: res.status }))
    return (await res.text()) as unknown as T
  }
  const json = (await res.json()) as ApiResult<T> & Record<string, unknown>
  // توكن منتهٍ/غير صالح: ننظّف الجلسة ونعيد المحاولة مرة واحدة كزائر.
  // يمنع بقاء الهاتف معطلاً بسبب توكن قديم في localStorage (صلاحيته 12 ساعة).
  if (res.status === 401 && token && allowRetry) {
    const code = String((json as { code?: unknown }).code || '')
    if (!code || code === 'INVALID_TOKEN' || code === 'UNAUTHORIZED') {
      clearAuthSession()
      return http<T>(method, path, body, query, false)
    }
  }
  if (!res.ok || json.success === false) {
    const message = (json.messageAr as string) || t('خطأ من الخادم ({status})', { status: res.status })
    throw new Error(translate(getI18nLocale(), message))
  }
  // القوائم ترجع { data, pagination } — نحافظ على pagination حتى لا يُفقد total
  if (json.pagination && json.data !== undefined) {
    const pagination = json.pagination as { total?: number }
    return { data: json.data, pagination, total: pagination?.total } as unknown as T
  }
  return (json.data as T) ?? (json as unknown as T)
}

// helper لاستدعاء IPC بأمان مع fallback رسالة عربية
async function safeInvoke<T>(fn: () => Promise<T>, fallbackMsg = t('حدث خطأ غير متوقع')): Promise<T> {
  try {
    const res = await fn()
    // إن كان Response من Express {success, data}
    if (res && typeof res === 'object' && 'success' in (res as Record<string, unknown>)) {
      const r = res as unknown as ApiResult<T>
      if (r.success === false) throw new Error(translate(getI18nLocale(), r.messageAr || fallbackMsg))
      return (r.data as T) ?? (res as T)
    }
    return res as T
  } catch (e: unknown) {
    throw mapError(e, fallbackMsg)
  }
}

// helper لاستدعاء HTTP بنفس رسائل الخطأ العربية
async function safeHttp<T>(fn: () => Promise<T>, fallbackMsg = t('حدث خطأ غير متوقع')): Promise<T> {
  try {
    return await fn()
  } catch (e: unknown) {
    throw mapError(e, fallbackMsg)
  }
}

function mapError(e: unknown, fallbackMsg: string): Error {
  const msg = e instanceof Error ? e.message : String(e)
  // أخطاء IPC تُرجع messageAr في details
  const errObj = e as { messageAr?: string; code?: string }
  if (errObj.messageAr) return new Error(translate(getI18nLocale(), errObj.messageAr))
  // MySQL / شبكة
  if (msg.includes('ECONNREFUSED') || msg.includes('ENOTFOUND') || msg.includes('Failed to fetch'))
    return new Error(t('تعذر الاتصال بالخادم {base} - تأكد من تشغيله (npm run dev:server)', { base: getApiBase() || t('(نفس مصدر الصفحة)') }))
  // Electron يضيف بادئة تقنية قبل رسالة الخطأ الحقيقية — نعرض النص العربي فقط
  const clean = msg.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
  return new Error(translate(getI18nLocale(), clean) || fallbackMsg)
}

// كشف window.api (ديسكتوب فقط)
function getApi(): Window['api'] {
  const w = window as unknown as { api?: Window['api'] }
  if (!w.api) throw new Error(t('واجهة API غير متاحة - تأكد من تشغيل التطبيق عبر Electron'))
  return w.api!
}

/** طباعة فاتورة في المتصفح: نفس قالب الفاتورة المحفوظ في الإعدادات، عبر نافذة طباعة */
async function webPrintInvoice(data: unknown): Promise<unknown> {
  const d = (data || {}) as {
    action?: string
    storeName?: string
    storeAddress?: string
    storePhone?: string
    invoiceNumber?: string
    createdAt?: string
    customerName?: string
    items?: Array<{ name: string; quantity: number; unitName?: string; unitPrice?: number; discountAmount?: number; total?: number }>
    totalAmount?: number
    discountAmount?: number
    finalAmount?: number
    paidAmount?: number
    remainingAmount?: number
    changeAmount?: number
    width?: '58mm' | '80mm'
    locale?: string
  }
  // فتح الدرج غير مدعوم من المتصفح
  if (d.action === 'open_drawer') return { printed: false, messageAr: t('فتح الدرج متاح في نسخة الديسكتوب') }
  // نافذة الطباعة تُفتح قبل أي await حتى لا يحجبها مانع النوافذ المنبثقة
  const w = window.open('', '_blank', 'width=400,height=600')
  if (!w) throw new Error(t('تعذر فتح نافذة الطباعة - اسمح بالنوافذ المنبثقة'))
  try {
    const s = await http<Record<string, unknown>>('GET', '/settings/public')
    const m = (s || {}) as Record<string, unknown>
    const headerFields = parseInvoiceHeaderFields(m.invoice_fields)
    for (const field of [
      { label: 'NIF', value: String(m.store_tax_id ?? '') },
      { label: 'RC', value: String(m.store_commercial_reg ?? '') },
    ]) {
      if (field.value && !headerFields.some((f) => f.label === field.label)) headerFields.push(field)
    }
    const html = generateInvoiceHtml({
      storeName: d.storeName || String(m.store_name ?? ''),
      storeAddress: d.storeAddress || String(m.store_address ?? ''),
      storePhone: d.storePhone || String(m.store_phone ?? ''),
      headerFields,
      invoiceNumber: d.invoiceNumber || '',
      createdAt: d.createdAt || new Date().toISOString(),
      customerName: d.customerName,
      items: (d.items || []).map((it) => ({
        name: it.name,
        quantity: Number(it.quantity) || 0,
        unitName: it.unitName,
        unitPrice: Number(it.unitPrice) || 0,
        discountAmount: it.discountAmount,
        total: it.total ?? (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0),
      })),
      totalAmount: d.totalAmount ?? 0,
      discountAmount: d.discountAmount ?? 0,
      finalAmount: d.finalAmount ?? 0,
      paidAmount: d.paidAmount ?? 0,
      remainingAmount: d.remainingAmount ?? 0,
      changeAmount: d.changeAmount,
      tax: {
        enabled: m.invoice_tax_enabled === true,
        rate: Number(m.invoice_tax_rate) || 0,
        label: String(m.invoice_tax_label || 'TVA'),
      },
      width: d.width === '58mm' || d.width === '80mm' ? d.width : m.printer_width === '58mm' ? '58mm' : '80mm',
      template: m.invoice_template,
      locale: normalizeLocale(d.locale ?? m.language ?? m.app_language ?? getI18nLocale()),
    })
    w.document.write(html.replace('</body>', '<script>window.onload=()=>{window.print()}</script></body>'))
    w.document.close()
    return { printed: true }
  } catch (err) {
    w.close()
    throw err
  }
}

/** طباعة ملصقات في المتصفح عبر نافذة طباعة النظام */
function webPrintLabels(html: unknown): Promise<unknown> {
  if (typeof html !== 'string' || !html) throw new Error(t('مستند الطباعة غير صالح'))
  const w = window.open('', '_blank', 'width=500,height=600')
  if (!w) throw new Error(t('تعذر فتح نافذة الطباعة - اسمح بالنوافذ المنبثقة'))
  w.document.write(html)
  w.document.close()
  w.focus()
  // في المتصفح لا بد من استدعاء print() صراحةً — كانت النافذة تُفتح دون طباعة
  setTimeout(() => {
    try { w.print() } catch { /* تجاهل */ }
  }, 350)
  return Promise.resolve({ printed: true })
}

/** يحفظ Blob كملف على القرص */
function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

/** تصدير تقرير PDF — Electron: Chromium في العملية الرئيسية · الويب: نافذة الطباعة */
async function downloadReportPdf(q: unknown): Promise<{ filePath: string }> {
  const params = (q || {}) as Record<string, unknown>
  const report = String(params.report ?? params.type ?? 'report')
  const query = { ...params, report, type: undefined, format: 'pdf', locale: getI18nLocale() }

  if (isElectron()) {
    const res = (await safeInvoke(() => getApi().reports.exportPdf(query))) as
      | { filename?: string; base64?: string; mime?: string }
      | undefined
    if (!res?.base64) throw new Error(t('لم يُرجع التطبيق بيانات الملف'))
    const bin = atob(res.base64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    saveBlob(new Blob([bytes], { type: 'application/pdf' }), res.filename || `report-${report}.pdf`)
    return { filePath: res.filename || `report-${report}.pdf` }
  }

  /* الويب: نطلب مستند HTML ونطبعه عبر المتصفح (يدعم العربية بشكل صحيح) */
  const token = getToken()
  const headers: Record<string, string> = {}
  if (token) headers['Authorization'] = `Bearer ${token}`
  let res: Response
  try {
    res = await fetch(`${getApiBase()}/api/reports/export${toQuery(query)}`, { headers })
  } catch {
    throw new Error(t('تعذر الاتصال بالخادم - تحقق من تشغيل الـ API'))
  }
  if (!res.ok) throw new Error(t('خطأ من الخادم ({status})', { status: res.status }))
  const payload = (await res.json()) as { html?: string }
  if (!payload.html) throw new Error(t('تعذّر تجهيز مستند التقرير'))

  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;left:-9999px;top:0;width:800px;height:1120px;border:0'
  frame.srcdoc = payload.html
  document.body.appendChild(frame)
  await new Promise<void>((resolve) => {
    frame.onload = () => resolve()
    setTimeout(resolve, 4000)
  })
  frame.contentWindow?.focus()
  frame.contentWindow?.print()
  setTimeout(() => frame.remove(), 60000)
  return { filePath: `report-${report}.pdf` }
}

/** تصدير Excel: يجلب الملف ثم يبدأ التنزيل — موحّد بين Electron والويب */
async function downloadReport(q: unknown): Promise<{ filePath: string }> {
  const params = (q || {}) as Record<string, unknown>
  /* الخادم يتوقّع `report` لا `type` — نوحّد الاسم هنا حتى لا يختلف السلوك بين الوضعين */
  const report = String(params.report ?? params.type ?? 'report')
  const format = String(params.format || 'excel')
  const query = { ...params, report, type: undefined, format, locale: getI18nLocale() }

  let blob: Blob
  let filename = `report-${report}.xlsx`

  if (isElectron()) {
    const res = (await safeInvoke(() => getApi().reports.export(query))) as
      | { filename?: string; base64?: string; mime?: string }
      | undefined
    if (!res?.base64) throw new Error(t('لم يُرجع التطبيق بيانات الملف'))
    const bin = atob(res.base64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    blob = new Blob([bytes], { type: res.mime || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    filename = res.filename || filename
  } else {
    const token = getToken()
    const headers: Record<string, string> = {}
    if (token) headers['Authorization'] = `Bearer ${token}`
    let res: Response
    try {
      res = await fetch(`${getApiBase()}/api/reports/export${toQuery(query)}`, { headers })
    } catch {
      throw new Error(t('تعذر الاتصال بالخادم - تحقق من تشغيل الـ API'))
    }
    if (!res.ok) {
      let msg = t('خطأ من الخادم ({status})', { status: res.status })
      try {
        const j = (await res.json()) as ApiResult<unknown>
        if (j?.messageAr) msg = j.messageAr
      } catch { /* الرد ليس JSON */ }
      throw new Error(msg)
    }
    const cd = res.headers.get('Content-Disposition') || ''
    const m = /filename="?([^";]+)"?/i.exec(cd)
    if (m && m[1]) filename = m[1]
    blob = await res.blob()
  }

  saveBlob(blob, filename)
  return { filePath: filename }
}

export const api = {
  // products
  products: {
    list: (params?: unknown) =>
      isElectron() ? safeInvoke(() => getApi().products.list(params)) : safeHttp(() => http('GET', '/products', undefined, params)),
    index: () =>
      isElectron() ? safeInvoke(() => getApi().products.index()) : safeHttp(() => http('GET', '/products/index')),
    images: (ids: number[]) =>
      isElectron()
        ? safeInvoke(() => getApi().products.images(ids))
        : safeHttp(() => http('GET', '/products/images', undefined, { ids: ids.join(',') })),
    labelConfigs: (ids: number[]) =>
      isElectron()
        ? safeInvoke(() => getApi().products.labelConfigs(ids))
        : safeHttp(() => http('GET', '/products/label-configs', undefined, { ids: ids.join(',') })),
    getLabelConfig: (id: number) =>
      isElectron()
        ? safeInvoke(() => getApi().products.getLabelConfig(id))
        : safeHttp(() => http('GET', `/products/${id}/label-config`)),
    setLabelConfig: (id: number, config: unknown) =>
      isElectron()
        ? safeInvoke(() => getApi().products.setLabelConfig(id, config))
        : safeHttp(() => http('PUT', `/products/${id}/label-config`, { config })),
    get: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().products.get(id)) : safeHttp(() => http('GET', `/products/${id}`)),
    getByBarcode: (barcode: string) =>
      isElectron()
        ? safeInvoke(() => getApi().products.getByBarcode(barcode))
        : safeHttp(() => http('GET', `/products/barcode/${encodeURIComponent(barcode)}`)),
    create: (data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().products.create(data)) : safeHttp(() => http('POST', '/products', data)),
    update: (id: number, data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().products.update(id, data)) : safeHttp(() => http('PUT', `/products/${id}`, data)),
    delete: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().products.delete(id)) : safeHttp(() => http('DELETE', `/products/${id}`)),
    hardDelete: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().products.hardDelete(id)) : safeHttp(() => http('DELETE', `/products/${id}/permanent`)),
    restore: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().products.restore(id)) : safeHttp(() => http('POST', `/products/${id}/restore`)),
    lowStock: () =>
      isElectron() ? safeInvoke(() => getApi().products.lowStock()) : safeHttp(() => http('GET', '/products/alerts/low-stock')),
    expiryAlerts: (days?: number) =>
      isElectron()
        ? safeInvoke(() => getApi().products.expiryAlerts(days))
        : safeHttp(() => http('GET', '/products/alerts/expiry', undefined, days ? { days } : undefined)),
  },
  categories: {
    list: () =>
      isElectron() ? safeInvoke(() => getApi().categories.list()) : safeHttp(() => http('GET', '/categories')),
    create: (data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().categories.create(data)) : safeHttp(() => http('POST', '/categories', data)),
    update: (id: number, data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().categories.update(id, data)) : safeHttp(() => http('PUT', `/categories/${id}`, data)),
    delete: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().categories.delete(id)) : safeHttp(() => http('DELETE', `/categories/${id}`)),
  },
  suppliers: {
    list: (params?: unknown) =>
      isElectron() ? safeInvoke(() => getApi().suppliers.list(params)) : safeHttp(() => http('GET', '/suppliers', undefined, params)),
    get: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().suppliers.get(id)) : safeHttp(() => http('GET', `/suppliers/${id}`)),
    create: (data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().suppliers.create(data)) : safeHttp(() => http('POST', '/suppliers', data)),
    update: (id: number, data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().suppliers.update(id, data)) : safeHttp(() => http('PUT', `/suppliers/${id}`, data)),
    delete: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().suppliers.delete(id)) : safeHttp(() => http('DELETE', `/suppliers/${id}`)),
    statement: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().suppliers.statement(id)) : safeHttp(() => http('GET', `/suppliers/${id}/statement`)),
    pay: (id: number, data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().suppliers.pay(id, data)) : safeHttp(() => http('POST', `/suppliers/${id}/pay`, data)),
  },
  customers: {
    list: (params?: unknown) =>
      isElectron() ? safeInvoke(() => getApi().customers.list(params)) : safeHttp(() => http('GET', '/customers', undefined, params)),
    get: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().customers.get(id)) : safeHttp(() => http('GET', `/customers/${id}`)),
    create: (data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().customers.create(data)) : safeHttp(() => http('POST', '/customers', data)),
    update: (id: number, data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().customers.update(id, data)) : safeHttp(() => http('PUT', `/customers/${id}`, data)),
    delete: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().customers.delete(id)) : safeHttp(() => http('DELETE', `/customers/${id}`)),
    statement: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().customers.statement(id)) : safeHttp(() => http('GET', `/customers/${id}/statement`)),
    pay: (id: number, data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().customers.pay(id, data)) : safeHttp(() => http('POST', `/customers/${id}/pay`, data)),
  },
  purchases: {
    list: (params?: unknown) =>
      isElectron() ? safeInvoke(() => getApi().purchases.list(params)) : safeHttp(() => http('GET', '/purchases', undefined, params)),
    get: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().purchases.get(id)) : safeHttp(() => http('GET', `/purchases/${id}`)),
    create: (data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().purchases.create(data)) : safeHttp(() => http('POST', '/purchases', data)),
    delete: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().purchases.delete(id)) : safeHttp(() => http('DELETE', `/purchases/${id}`)),
  },
  sales: {
    list: (params?: unknown) =>
      isElectron() ? safeInvoke(() => getApi().sales.list(params)) : safeHttp(() => http('GET', '/sales', undefined, params)),
    get: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().sales.get(id)) : safeHttp(() => http('GET', `/sales/${id}`)),
    create: (data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().sales.create(data)) : safeHttp(() => http('POST', '/sales', data)),
    update: (id: number, data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().sales.update(id, data)) : safeHttp(() => http('PUT', `/sales/${id}`, data)),
    return: (saleId: number, data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().sales.return(saleId, data)) : safeHttp(() => http('POST', `/sales/${saleId}/return`, data)),
    returnQuick: (data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().sales.returnQuick(data)) : safeHttp(() => http('POST', '/sales/return-quick', data)),
    hold: (data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().sales.hold(data)) : safeHttp(() => http('POST', '/sales/held', data)),
    heldList: () =>
      isElectron() ? safeInvoke(() => getApi().sales.heldList()) : safeHttp(() => http('GET', '/sales/held')),
    heldResume: (heldId: number, paidAmount: number) =>
      isElectron()
        ? safeInvoke(() => getApi().sales.heldResume(heldId, paidAmount))
        : safeHttp(() => http('POST', `/sales/held/${heldId}/resume`, { paid_amount: paidAmount })),
    heldDelete: (heldId: number) =>
      isElectron() ? safeInvoke(() => getApi().sales.heldDelete(heldId)) : safeHttp(() => http('DELETE', `/sales/held/${heldId}`)),
  },
  inventory: {
    movements: (params?: unknown) =>
      isElectron()
        ? safeInvoke(() => getApi().inventory.movements(params))
        : safeHttp(() => http('GET', '/inventory/movements', undefined, params)),
    adjust: (data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().inventory.adjust(data)) : safeHttp(() => http('POST', '/inventory/adjustments', data)),
    alerts: () =>
      isElectron() ? safeInvoke(() => getApi().inventory.alerts()) : safeHttp(() => http('GET', '/inventory/alerts')),
    batches: (productId: number) =>
      isElectron()
        ? safeInvoke(() => getApi().inventory.batches(productId))
        : safeHttp(() => http('GET', `/inventory/batches/${productId}`)),
    countsList: () =>
      isElectron() ? safeInvoke(() => getApi().inventory.countsList()) : safeHttp(() => http('GET', '/inventory/counts')),
    countsGet: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().inventory.countsGet(id)) : safeHttp(() => http('GET', `/inventory/counts/${id}`)),
    countsCreate: (data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().inventory.countsCreate(data)) : safeHttp(() => http('POST', '/inventory/counts', data)),
    countsComplete: (id: number) =>
      isElectron()
        ? safeInvoke(() => getApi().inventory.countsComplete(id))
        : safeHttp(() => http('POST', `/inventory/counts/${id}/complete`)),
  },
  expenses: {
    list: (params?: unknown) =>
      isElectron() ? safeInvoke(() => getApi().expenses.list(params)) : safeHttp(() => http('GET', '/expenses', undefined, params)),
    create: (data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().expenses.create(data)) : safeHttp(() => http('POST', '/expenses', data)),
    update: (id: number, data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().expenses.update(id, data)) : safeHttp(() => http('PUT', `/expenses/${id}`, data)),
    delete: (id: number) =>
      isElectron() ? safeInvoke(() => getApi().expenses.delete(id)) : safeHttp(() => http('DELETE', `/expenses/${id}`)),
    categories: () =>
      isElectron() ? safeInvoke(() => getApi().expenses.categories()) : safeHttp(() => http('GET', '/expenses/categories')),
    createCategory: (data: { name: string; description?: string | null }) =>
      isElectron()
        ? safeInvoke(() => getApi().expenses.categoriesCreate(data))
        : safeHttp(() => http('POST', '/expenses/categories', data)),
    deleteCategory: (id: number) =>
      isElectron()
        ? safeInvoke(() => getApi().expenses.categoriesDelete(id))
        : safeHttp(() => http('DELETE', `/expenses/categories/${id}`)),
  },
  reports: {
    /** فتح قسم التقارير بكلمة المرور (خاصة أو كلمة مرور المدير) */
    unlock: (password: string) =>
      isElectron()
        ? safeInvoke(() => getApi().reports.unlock(password))
        : safeHttp(() => http('POST', '/reports/unlock', { password })),
    /** اشتراك في حدث إعادة القفل عند إخفاء نافذة التقارير (Electron فقط) */
    onLock: (cb: () => void) => {
      if (!isElectron()) return () => {}
      try {
        return getApi().reports.onLock(cb)
      } catch {
        return () => {}
      }
    },
    sales: (q?: unknown) =>
      isElectron() ? safeInvoke(() => getApi().reports.sales(q)) : safeHttp(() => http('GET', '/reports/sales', undefined, q)),
    purchases: (q?: unknown) =>
      isElectron() ? safeInvoke(() => getApi().reports.purchases(q)) : safeHttp(() => http('GET', '/reports/purchases', undefined, q)),
    inventory: (q?: unknown) =>
      isElectron() ? safeInvoke(() => getApi().reports.inventory(q)) : safeHttp(() => http('GET', '/reports/inventory', undefined, q)),
    profit: (q?: unknown) =>
      isElectron() ? safeInvoke(() => getApi().reports.profit(q)) : safeHttp(() => http('GET', '/reports/profit', undefined, q)),
    productProfit: (q?: unknown) =>
      isElectron()
        ? safeInvoke(() => getApi().reports.productProfit(q))
        : safeHttp(() => http('GET', '/reports/product-profit', undefined, q)),
    expenses: (q?: unknown) =>
      isElectron() ? safeInvoke(() => getApi().reports.expenses(q)) : safeHttp(() => http('GET', '/reports/expenses', undefined, q)),
    debts: (q?: unknown) =>
      isElectron() ? safeInvoke(() => getApi().reports.debts(q)) : safeHttp(() => http('GET', '/reports/debts', undefined, q)),
    returns: (q?: unknown) =>
      isElectron() ? safeInvoke(() => getApi().reports.returns(q)) : safeHttp(() => http('GET', '/reports/returns', undefined, q)),
    export: (q?: unknown) => downloadReport(q),
    exportPdf: (q?: unknown) => downloadReportPdf(q),
  },
  settings: {
    getPublic: () =>
      isElectron()
        ? safeInvoke(() => getApi().settings.getPublic())
        : safeHttp(() => http('GET', '/settings/public')),
    /** فتح قسم الإعدادات بكلمة المرور (خاصة أو كلمة مرور المدير) */
    unlock: (password: string) =>
      isElectron()
        ? safeInvoke(() => getApi().settings.unlock(password))
        : safeHttp(() => http('POST', '/settings/unlock', { password })),
    /** اشتراك في حدث إعادة القفل عند إخفاء نافذة الإعدادات (Electron فقط) */
    onLock: (cb: () => void) => {
      if (!isElectron()) return () => {}
      try {
        return getApi().settings.onLock(cb)
      } catch {
        return () => {}
      }
    },
    get: () =>
      isElectron() ? safeInvoke(() => getApi().settings.get(getToken() || undefined)) : safeHttp(() => http('GET', '/settings')),
    update: (data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().settings.update(data, getToken() || undefined)) : safeHttp(() => http('PUT', '/settings', data)),
    testConnection: (params: unknown) =>
      isElectron()
        ? safeInvoke(() => getApi().settings.testConnection(params, getToken() || undefined))
        : safeHttp(() => http('POST', '/settings/test-connection', params)),
    exportAll: () =>
      isElectron()
        ? safeInvoke(() => getApi().settings.exportAll(getToken() || undefined))
        : safeHttp(() => http('GET', '/settings/export')),
    importAll: (payload: unknown) =>
      isElectron()
        ? safeInvoke(() => getApi().settings.importAll(payload, getToken() || undefined))
        : safeHttp(() => http('POST', '/settings/import', { settings: payload })),
    resetAll: () =>
      isElectron()
        ? safeInvoke(() => getApi().settings.reset(getToken() || undefined))
        : safeHttp(() => http('POST', '/settings/reset')),
    cleanupLogs: () =>
      isElectron()
        ? safeInvoke(() => getApi().settings.cleanupLogs(getToken() || undefined))
        : safeHttp(() => http('POST', '/settings/maintenance/cleanup-logs')),
  },
  phone: {
    status: () => safeInvoke(() => getApi().phone.status(getToken() || undefined)),
    refresh: () => safeInvoke(() => getApi().phone.refresh(getToken() || undefined)),
    setEnabled: (enabled: boolean) =>
      safeInvoke(() => getApi().phone.setEnabled(enabled, getToken() || undefined)),
    allowFirewall: () => safeInvoke(() => getApi().phone.allowFirewall(getToken() || undefined)),
    isEnabled: () => safeInvoke(() => getApi().phone.isEnabled()) as Promise<boolean>,
    introSeen: () => safeInvoke(() => getApi().phone.introSeen(getToken() || undefined)) as Promise<boolean>,
    markIntroDone: () => safeInvoke(() => getApi().phone.markIntroDone(getToken() || undefined)) as Promise<boolean>,
    onChange: (cb: () => void) => {
      if (!isElectron()) return () => {}
      try {
        return getApi().phone.onChange(cb)
      } catch {
        return () => {}
      }
    },
  },
  auth: {
    login: async (data: unknown) => {
      const res = isElectron()
        ? await safeInvoke(() => getApi().auth.login(data))
        : await safeHttp(() => http('POST', '/auth/login', data))
      saveToken((res as { token?: string } | undefined)?.token)
      return res
    },
    me: (username: string) =>
      isElectron() ? safeInvoke(() => getApi().auth.me(username)) : safeHttp(() => http('GET', '/auth/me')),
    changePassword: (u: string, o: string, n: string) =>
      isElectron()
        ? safeInvoke(() => getApi().auth.changePassword(u, o, n))
        : safeHttp(() => http('POST', '/auth/change-password', { username: u, oldPassword: o, newPassword: n })),
    /** تحديث اسم المستخدم/كلمة مرور الدخول إلى البرنامج */
    updateAccount: async (data: unknown) => {
      const res = isElectron()
        ? await safeInvoke(() => getApi().auth.updateAccount(data, getToken() || undefined))
        : await safeHttp(() => http('PUT', '/auth/account', data))
      saveToken((res as { token?: string } | undefined)?.token)
      return res
    },
  },
  system: {
    health: () => {
      if (isElectron()) return safeInvoke(() => getApi().system.health())
      return safeHttp(async () => {
        const started = Date.now()
        await http('GET', '/health')
        return { ok: true, isConnected: true, latencyMs: Date.now() - started } as unknown as never
      })
    },
  },
  printer: {
    print: (data: unknown) =>
      isElectron() ? safeInvoke(() => getApi().printer.print(data)) : safeHttp(() => webPrintInvoice(data)),
    listPrinters: (force?: boolean) =>
      isElectron()
        ? safeInvoke(() => getApi().printer.list(force === true))
        : Promise.resolve([] as Array<{ name: string; isDefault: boolean }>),
    config: () =>
      isElectron()
        ? safeInvoke(() => getApi().printer.config())
        : Promise.resolve({ invoiceName: '', labelName: '', width: '80mm', mode: 'escpos', labelMode: 'html', labelDpi: 203, labelGapMm: 2 }),
    /** كشف طابعات هذا الجهاز مع نوع كل واحدة (Electron فقط) */
    discoverPrinters: () =>
      isElectron()
        ? safeInvoke(() => getApi().printer.discover())
        : Promise.resolve({ printers: [], suggestion: null, config: null }),
    /** اعتماد إعداد الطابعات على هذا الجهاز (Electron فقط) */
    savePrinterSetup: (data: unknown) =>
      isElectron()
        ? safeInvoke(() => getApi().printer.saveSetup(data))
        : Promise.reject(new Error(t('إعداد الطابعات غير متاح في وضع المتصفح'))),
    /** تجهيز طابعة USB موصولة بلا طابور ويندوز (Electron فقط) */
    provisionPrinter: (deviceId: string) =>
      isElectron()
        ? safeInvoke(() => getApi().printer.provision(deviceId))
        : Promise.reject(new Error(t('تجهيز الطابعات غير متاح في وضع المتصفح'))),
    /** فتح إعدادات الطابعات في ويندوز — ملاذ أخير بعد فشل التجهيز (Electron فقط) */
    openWindowsPrinterSettings: () =>
      isElectron()
        ? safeInvoke(() => getApi().printer.openWindowsSettings())
        : Promise.reject(new Error(t('إعدادات الطابعات غير متاحة في وضع المتصفح'))),
    /** تقرير تشخيص الطابعات إلى ملف نصي (Electron فقط) */
    diagnosePrinters: () =>
      isElectron()
        ? safeInvoke(() => getApi().printer.diagnose())
        : Promise.reject(new Error(t('تشخيص الطابعات غير متاح في وضع المتصفح'))),
    /** طباعة تجريبية مباشرة على طابعة محدّدة (Electron فقط) */
    testPrint: (printerName: string, kind: 'receipt' | 'label') =>
      isElectron()
        ? safeInvoke(() => getApi().printer.testPrint(printerName, kind))
        : Promise.reject(new Error(t('الطباعة التجريبية غير متاحة في وضع المتصفح'))),
    /** الاشتراك في وصل/فصل طابعة USB (Electron فقط) */
    onPrintersChanged: (cb: () => void) => {
      if (!isElectron()) return () => undefined
      return getApi().printer.onDevicesChanged(cb)
    },
    openDrawer: () =>
      isElectron()
        ? safeInvoke(() => getApi().printer.openDrawer())
        : Promise.reject(new Error(t('فتح درج النقود غير متاح في وضع المتصفح'))),
    printLabel: (payload: unknown) =>
      isElectron()
        ? safeInvoke(() => getApi().printer.printLabel(payload))
        : safeHttp(() => webPrintLabels((payload as { html?: unknown })?.html)),
  },
  window: {
    openPos: () => {
      if (isElectron()) return safeInvoke(() => getApi().window.openPos())
      // في المتصفح: إشارة لفتح تبويب مستقل بدل نافذة Electron
      throw new Error('WEB_MODE_POPUP')
    },
    openReports: () => {
      if (isElectron()) return safeInvoke(() => getApi().window.openReports())
      // في المتصفح: إشارة لفتح تبويب مستقل بدل نافذة Electron
      throw new Error('WEB_MODE_POPUP')
    },
    openSettings: () => {
      if (isElectron()) return safeInvoke(() => getApi().window.openSettings())
      throw new Error('WEB_MODE_POPUP')
    },
    closeReports: () => {
      if (isElectron()) return safeInvoke(() => getApi().window.closeReports())
      return Promise.resolve(false)
    },
    closeSettings: () => {
      if (isElectron()) return safeInvoke(() => getApi().window.closeSettings())
      return Promise.resolve(false)
    },
    toggleFullscreen: async () => {
      if (isElectron()) {
        try {
          return await safeInvoke(() => getApi().window.toggleFullscreen())
        } catch {
          // سقط إلى Fullscreen API الخاص بالمتصفح
        }
      }
      if (typeof document !== 'undefined') {
        if (document.fullscreenElement) await document.exitFullscreen()
        else await document.documentElement.requestFullscreen()
        return !!document.fullscreenElement
      }
      return false
    },
  },
  images: {
    fetch: (url: string) =>
      isElectron()
        ? safeInvoke(() => getApi().images.fetch(url))
        : safeHttp(() => http('POST', '/images/fetch', { url })),
  },
}

// LAN fallback - مع إرسال التوثيق (CWE-306)
export async function lanFetch<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const base = getApiBase()
  // إرسال توثيق إن وجد
  const token = getToken()
  const authHeaders: Record<string, string> = {}
  if (token) authHeaders['Authorization'] = `Bearer ${token}`
  let res: Response
  try {
    res = await fetch(`${base}/api${path}`, {
      headers: { 'Content-Type': 'application/json', ...authHeaders, ...(opts.headers || {}) },
      ...opts,
    })
  } catch {
    throw new Error(t('تعذر الاتصال بالخادم {base} - تحقق من تشغيل الـ API', { base }))
  }
  const json = (await res.json()) as ApiResult<T>
  if (!res.ok || !json.success) throw new Error(json.messageAr || t('فشل الطلب'))
  return json.data as T
}
