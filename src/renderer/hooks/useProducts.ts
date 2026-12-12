import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import { message } from 'antd'
import { t } from '../../common/i18n'

/**
 * استعلامات القوائم — مصدر واحد للـ queryKey والـ queryFn.
 *
 * مهم: `App.tsx` يجلب نفس المفاتيح مسبقاً (prefetch). لو اختلف الـ queryFn
 * بين التحميل المسبق والـ hook مع تساوي الـ queryKey، يقرأ الـ hook البيانات
 * المخزّنة مسبقاً بدون تشغيل الـ queryFn الخاصة به، فيستهلك شكلاً مختلفاً
 * وينهار العرض (شاشة بيضاء). لذلك يُستخدم نفس المصنع في الحالتين.
 */

export type Row = Record<string, unknown>

export interface ListResult<T = Row> {
  rows: T[]
  total: number
}

/**
 * توحيد شكل استجابة القوائم إلى { rows, total }.
 * الأشكال المدعومة: مصفوفة مباشرة | { data } | { rows } | { data, pagination }
 */
export function toListResult<T = Row>(res: unknown): ListResult<T> {
  if (Array.isArray(res)) return { rows: res as T[], total: res.length }
  if (!res || typeof res !== 'object') return { rows: [], total: 0 }
  const obj = res as { data?: unknown; rows?: unknown; total?: unknown; count?: unknown; pagination?: { total?: unknown } }
  const raw = Array.isArray(obj.data) ? obj.data : Array.isArray(obj.rows) ? obj.rows : []
  const rows = raw as T[]
  const n = Number(obj.total ?? obj.count ?? obj.pagination?.total ?? rows.length)
  return { rows, total: Number.isFinite(n) && n >= 0 ? n : rows.length }
}

/** استبدال قيمة الاستعلام بالقيمة السابقة أثناء الترقيم (بدون وميض) */
const keepPrevious = <T,>(previous: ListResult<T> | undefined): ListResult<T> | undefined => previous

/** معاملات افتراضية مشتركة بين التحميل المسبق في App.tsx وصفحة المنتجات */
export const DEFAULT_PRODUCTS_PARAMS: Record<string, unknown> = { page: 1, limit: 60 }
export const SUPPLIERS_PARAMS: Record<string, unknown> = { limit: 100 }
export const CUSTOMERS_PARAMS: Record<string, unknown> = { limit: 100 }

export function productsQueryOptions(params: Record<string, unknown> = DEFAULT_PRODUCTS_PARAMS) {
  return {
    queryKey: ['products', params] as const,
    queryFn: async (): Promise<ListResult> => toListResult(await api.products.list(params)),
    placeholderData: keepPrevious,
    staleTime: 5 * 60 * 1000,
    retry: 2,
  }
}

/** مفتاح قائمة كل المنتجات — منفصل عن مفاتيح الصفحات حتى لا يتعارض مع التحميل المسبق */
export const ALL_PRODUCTS_QUERY_KEY = ['products', 'all'] as const

/** حد الصفحة الأقصى الذي يقبله الخادم في طلب القائمة الواحد */
const ALL_PRODUCTS_PAGE_LIMIT = 100

/**
 * جلب كل المنتجات النشطة على صفحات متتابعة — بلا سقف لعدد الأصناف.
 * لا تُطلب الصور هنا (includeImages غير مفعّل) لتبقى القائمة خفيفة؛
 * الصور تُجلب للصفوف المعروضة فقط عبر api.products.images.
 */
export async function fetchAllProductRows(): Promise<ListResult> {
  const out: Row[] = []
  const seen = new Set<number>()
  let total = 0

  // الحلقة تتوقف عند آخر صفحة فعلية؛ الحد 10000 مجرد حماية من استجابة خاطئة للخادم.
  for (let page = 1; page <= 10_000; page++) {
    const { rows, total: pageTotal } = toListResult(await api.products.list({ page, limit: ALL_PRODUCTS_PAGE_LIMIT }))
    total = Math.max(total, pageTotal)
    for (const row of rows) {
      const id = Number((row as { id?: unknown }).id)
      if (Number.isFinite(id) && id > 0) {
        if (seen.has(id)) continue
        seen.add(id)
      }
      out.push(row)
    }
    if (rows.length < ALL_PRODUCTS_PAGE_LIMIT) break
    if (total > 0 && out.length >= total) break
  }

  return { rows: out, total: Math.max(total, out.length) }
}

export function allProductsQueryOptions() {
  return {
    queryKey: ALL_PRODUCTS_QUERY_KEY,
    queryFn: fetchAllProductRows,
    staleTime: 5 * 60 * 1000,
    retry: 2,
  }
}

/** كل المنتجات النشطة — لصفحة المخزون وبطاقة الجرد */
export function useAllProducts() {
  const query = useQuery(allProductsQueryOptions())
  return { ...query, rows: query.data?.rows ?? [], total: query.data?.total ?? 0 }
}

export function categoriesQueryOptions() {
  return {
    queryKey: ['categories'] as const,
    queryFn: async (): Promise<ListResult> => toListResult(await api.categories.list()),
  }
}

export function suppliersQueryOptions(params: Record<string, unknown> = SUPPLIERS_PARAMS) {
  return {
    queryKey: ['suppliers', params] as const,
    queryFn: async (): Promise<ListResult> => toListResult(await api.suppliers.list(params)),
  }
}

export function customersQueryOptions(params: Record<string, unknown> = CUSTOMERS_PARAMS) {
  return {
    queryKey: ['customers', params] as const,
    queryFn: async (): Promise<ListResult> => toListResult(await api.customers.list(params)),
  }
}

export function useProducts(params: Record<string, unknown> = DEFAULT_PRODUCTS_PARAMS) {
  const query = useQuery(productsQueryOptions(params))
  return { ...query, rows: query.data?.rows ?? [], total: query.data?.total ?? 0 }
}

export function useCategories() {
  const query = useQuery(categoriesQueryOptions())
  return { ...query, rows: query.data?.rows ?? [], total: query.data?.total ?? 0 }
}

export function useSuppliers(params: Record<string, unknown> = SUPPLIERS_PARAMS) {
  const query = useQuery(suppliersQueryOptions(params))
  return { ...query, rows: query.data?.rows ?? [], total: query.data?.total ?? 0 }
}

export function useCustomers(params: Record<string, unknown> = CUSTOMERS_PARAMS) {
  const query = useQuery(customersQueryOptions(params))
  return { ...query, rows: query.data?.rows ?? [], total: query.data?.total ?? 0 }
}

export function useCreateProduct() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: unknown) => api.products.create(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['products'] })
      message.success(t('تم إنشاء المنتج بنجاح'))
    },
    onError: (e: Error) => message.error(e.message),
  })
}

export function useUpdateProduct() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: unknown }) => api.products.update(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['products'] })
      message.success(t('تم تحديث المنتج'))
    },
    onError: (e: Error) => message.error(e.message),
  })
}

export function useDeleteProduct() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api.products.delete(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['products'] })
      message.success(t('تم حذف المنتج (نقل للأرشيف)'))
    },
    onError: (e: Error) => message.error(e.message),
  })
}
