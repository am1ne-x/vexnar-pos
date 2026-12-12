// @vitest-environment jsdom
/**
 * اختبار صفحة المنتجات (المُصرِّف) — التأكد من عدم ظهور شاشة بيضاء
 * 1) فشل جلب البيانات → تظهر رسالة خطأ (بدلاً من انهيار React)
 * 2) نجاح جلب البيانات → تظهر بطاقات المنتجات
 */
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider, hashKey } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Products } from '../../src/renderer/pages/Products'
import { api } from '../../src/renderer/api/client'
import { DEFAULT_PRODUCTS_PARAMS, productsQueryOptions } from '../../src/renderer/hooks/useProducts'

vi.mock('../../src/renderer/api/client', () => ({
  api: {
    products: {
      list: vi.fn(), get: vi.fn(), images: vi.fn(), getByBarcode: vi.fn(),
      labelConfigs: vi.fn().mockResolvedValue({}),
      getLabelConfig: vi.fn().mockResolvedValue(null),
      setLabelConfig: vi.fn().mockResolvedValue(null),
      update: vi.fn(), create: vi.fn(), delete: vi.fn(), restore: vi.fn(),
    },
    categories: { list: vi.fn() },
    suppliers: { list: vi.fn() },
    printer: { listPrinters: vi.fn() },
  },
  isElectron: () => false,
  isWebMode: () => true,
  getApiBase: () => '',
  clearAuthToken: vi.fn(),
}))

// مواءمات jsdom لantd
if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  })
}
if (!('ResizeObserver' in window)) {
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  ;(window as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver = ResizeObserverStub
}
window.scrollTo = vi.fn() as unknown as typeof window.scrollTo

const renderProducts = (client?: QueryClient) => {
  const queryClient = client ?? new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  })
  return render(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(Products)),
    )
  )
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('صفحة المنتجات', () => {
  it('R1: فشل جلب المنتجات يعرض رسالة خطأ مع زر إعادة المحاولة بدل الشاشة البيضاء', async () => {
    vi.mocked(api.products.list).mockRejectedValue(new Error('تعذر الاتصال بالخادم'))
    vi.mocked(api.categories.list).mockResolvedValue([])
    vi.mocked(api.suppliers.list).mockResolvedValue([])

    renderProducts()

    // retry: 2 في useProducts ⇒ الخطأ النهائي بعد ~3 ثوانٍ
    expect(await screen.findByText('فشل تحميل المنتجات', {}, { timeout: 15000 })).toBeTruthy()
    expect(screen.getByText('إعادة المحاولة')).toBeTruthy()
  }, 30000)

  it('R2: نجاح جلب المنتجات يعرض بطاقات المنتجات', async () => {
    vi.mocked(api.products.list).mockResolvedValue({
      data: [{ id: 1, name: 'منتج تجريبي', barcode: '1111111111111' }],
      total: 1,
    })
    vi.mocked(api.categories.list).mockResolvedValue([{ id: 1, name: 'عطور' }])
    vi.mocked(api.suppliers.list).mockResolvedValue([])

    renderProducts()

    expect(await screen.findByText('منتج تجريبي', {}, { timeout: 15000 })).toBeTruthy()
  }, 30000)

  // ── انحدار: التحميل المسبق في App.tsx كان يخزّن استجابة الخدمة الخام
  // { data, pagination } تحت نفس queryKey الذي تستخدمه الصفحة، فيقرأ hook
  // بيانات خاطئة الشكل ويفشل عند data.map ← شاشة بيضاء لكل التطبيق.
  it('R3: شكل استجابة IPC { data, pagination } يعرض البطاقات بدل انهيار data.map', async () => {
    vi.mocked(api.products.list).mockResolvedValue({
      data: [{ id: 1, name: 'منتج IPC', barcode: '2222222222222' }],
      pagination: { page: 1, limit: 60, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
    } as never)
    vi.mocked(api.categories.list).mockResolvedValue([])
    vi.mocked(api.suppliers.list).mockResolvedValue({ data: [] } as never)

    renderProducts()

    expect(await screen.findByText('منتج IPC', {}, { timeout: 15000 })).toBeTruthy()
  }, 30000)

  it('R4: التحميل المسبق والتخزين المؤقت يشتركان في نفس queryKey', () => {
    // معاملات الصفحة عند فتحها (category/includeDeleted غير معرّفة) يجب أن تُنتج نفس المفتاح
    const pageKey = hashKey(productsQueryOptions({ page: 1, limit: 60, category_id: undefined, includeDeleted: undefined }).queryKey)
    const prefetchKey = hashKey(productsQueryOptions(DEFAULT_PRODUCTS_PARAMS).queryKey)
    expect(pageKey).toBe(prefetchKey)
  })

  it('R5: كاش ملوّث بالاستجابة الخام لا يُسقط الصفحة (شاشة بيضاء)', async () => {
    vi.mocked(api.products.list).mockResolvedValue({ data: [{ id: 1, name: 'منتج كاش' }], pagination: { total: 1 } } as never)
    vi.mocked(api.categories.list).mockResolvedValue([])
    vi.mocked(api.suppliers.list).mockResolvedValue([])

    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } } })
    // محاكاة السلوك القديم: تخزين الاستجابة الخام (كائن) تحت نفس المفتاح
    client.setQueryData(productsQueryOptions(DEFAULT_PRODUCTS_PARAMS).queryKey, {
      data: [{ id: 1, name: 'منتج كاش' }],
      pagination: { total: 1 },
    })

    renderProducts(client)

    // الصفحة تُعرض (وليس انهيار) — يظهر عنوان المنتجات或其 رسالة "لا توجد منتجات"
    await screen.findByText('المنتجات', {}, { timeout: 15000 })
    expect(screen.queryByText('منتج كاش') ?? screen.queryByText('لا توجد منتجات')).toBeTruthy()
  }, 30000)

  // ── تبويب «تعديل الأسعار»: منتجات العلبة تُباع بالحبة أيضاً فيجب تعديل سعر الحبة
  it('R6: تبويب تعديل الأسعار يتيح تعديل سعر بيع الحبة لمنتج العلبة ويحفظه', async () => {
    vi.mocked(api.products.list).mockResolvedValue({
      data: [{
        id: 7, name: 'سجائر علبة', unit: 'pack', pack_size: 20,
        purchase_price: 200, sale_price: 300, piece_price: 18, quantity: 100,
      }],
      total: 1,
    } as never)
    vi.mocked(api.categories.list).mockResolvedValue([])
    vi.mocked(api.suppliers.list).mockResolvedValue([])
    vi.mocked(api.products.update).mockResolvedValue({} as never)

    renderProducts()

    fireEvent.click(await screen.findByText('تعديل الأسعار', {}, { timeout: 15000 }))

    // حقل سعر الحبة يعرض القيمة الحالية 18 (وليس شرطة «—»)
    const pieceInput = await screen.findByDisplayValue('18', {}, { timeout: 15000 })
    fireEvent.change(pieceInput, { target: { value: '19' } })

    const saveBtn = screen.getAllByRole('button').find((b) => (b.textContent || '').trim() === 'حفظ')
    expect(saveBtn).toBeTruthy()
    fireEvent.click(saveBtn as HTMLElement)

    await waitFor(() => {
      expect(api.products.update).toHaveBeenCalledWith(7, {
        purchase_price: 200,
        sale_price: 300,
        piece_price: 19,
      })
    })
  }, 30000)

  // ── صورة المنتج: صف القائمة لا يحمل الصورة، فتُجلب من المنتج الكامل عند فتح البطاقة
  const editableRow = {
    id: 5,
    name: 'شامبو موجود',
    barcode: '555555',
    category_id: 1,
    unit: 'pcs',
    product_type: 'simple',
    purchase_price: 100,
    sale_price: 150,
    quantity: 5,
    min_quantity: 0,
  }

  it('R7: فتح بطاقة منتج موجود يعرض صورته الحالية من المنتج الكامل', async () => {
    vi.mocked(api.products.list).mockResolvedValue({ data: [editableRow], total: 1 } as never)
    vi.mocked(api.products.get).mockResolvedValue({
      ...editableRow,
      image_path: 'data:image/png;base64,AAAA',
    } as never)
    vi.mocked(api.products.images).mockResolvedValue({} as never)
    vi.mocked(api.categories.list).mockResolvedValue([{ id: 1, name: 'عطور' }])
    vi.mocked(api.suppliers.list).mockResolvedValue([])

    renderProducts()

    fireEvent.click(await screen.findByText('شامبو موجود', {}, { timeout: 15000 }))

    await waitFor(() => {
      const preview = document.querySelector('img.pf-img-preview') as HTMLImageElement | null
      expect(preview).toBeTruthy()
      expect(preview?.getAttribute('src')).toContain('AAAA')
    }, { timeout: 15000 })
    expect(api.products.get).toHaveBeenCalledWith(5)
  }, 30000)

  it('R8: إزالة صورة المنتج تُرسل null فيمسحها الخادم', async () => {
    vi.mocked(api.products.list).mockResolvedValue({ data: [editableRow], total: 1 } as never)
    vi.mocked(api.products.get).mockResolvedValue({
      ...editableRow,
      image_path: 'data:image/png;base64,AAAA',
    } as never)
    vi.mocked(api.products.images).mockResolvedValue({} as never)
    vi.mocked(api.categories.list).mockResolvedValue([{ id: 1, name: 'عطور' }])
    vi.mocked(api.suppliers.list).mockResolvedValue([])
    vi.mocked(api.products.getByBarcode).mockRejectedValue(new Error('غير موجود'))
    vi.mocked(api.products.update).mockResolvedValue({} as never)

    renderProducts()

    fireEvent.click(await screen.findByText('شامبو موجود', {}, { timeout: 15000 }))
    await waitFor(() => {
      expect(document.querySelector('img.pf-img-preview')).toBeTruthy()
    }, { timeout: 15000 })

    const removeBtn = document.querySelector('.pf-img-remove') as HTMLElement | null
    expect(removeBtn).toBeTruthy()
    fireEvent.click(removeBtn as HTMLElement)

    // يعود المربع لحالته الفارغة (إطار متقطّع بلا خلفية مموّهة)
    expect(document.querySelector('.pf-img-zone.has-img')).toBeNull()

    const saveBtn = document.querySelector('.pf-act-save') as HTMLElement | null
    expect(saveBtn).toBeTruthy()
    fireEvent.click(saveBtn as HTMLElement)

    await waitFor(() => {
      expect(api.products.update).toHaveBeenCalledWith(5, expect.objectContaining({ image_path: null }))
    }, { timeout: 15000 })
  }, 30000)

  it('R9: فشل التحقق يعرض رسالة ولا يرسل طلب حفظ صامت', async () => {
    // منتج بلا فئة: حقل الفئة إلزامي في البطاقة
    const withoutCategory = { ...editableRow, id: 6, name: 'بلا فئة', category_id: null }
    vi.mocked(api.products.list).mockResolvedValue({ data: [withoutCategory], total: 1 } as never)
    vi.mocked(api.products.get).mockResolvedValue({ ...withoutCategory } as never)
    vi.mocked(api.products.images).mockResolvedValue({} as never)
    vi.mocked(api.categories.list).mockResolvedValue([{ id: 1, name: 'عطور' }])
    vi.mocked(api.suppliers.list).mockResolvedValue([])

    renderProducts()

    fireEvent.click(await screen.findByText('بلا فئة', {}, { timeout: 15000 }))

    const saveBtn = await waitFor(() => {
      const b = document.querySelector('.pf-act-save') as HTMLElement | null
      expect(b).toBeTruthy()
      return b as HTMLElement
    }, { timeout: 15000 })
    fireEvent.click(saveBtn)

    expect(await screen.findByText(/أكمل الحقول المطلوبة أولاً/, {}, { timeout: 15000 })).toBeTruthy()
    expect(api.products.update).not.toHaveBeenCalled()
  }, 30000)

  it('R10: اختيار صورة جديدة يُحفظ فعلياً ويُرسل image_path', async () => {
    vi.mocked(api.products.list).mockResolvedValue({ data: [editableRow], total: 1 } as never)
    vi.mocked(api.products.get).mockResolvedValue({ ...editableRow } as never)
    vi.mocked(api.products.images).mockResolvedValue({} as never)
    vi.mocked(api.categories.list).mockResolvedValue([{ id: 1, name: 'عطور' }])
    vi.mocked(api.suppliers.list).mockResolvedValue([])
    vi.mocked(api.products.getByBarcode).mockRejectedValue(new Error('غير موجود'))
    vi.mocked(api.products.update).mockResolvedValue({} as never)

    // jsdom لا يفكّ الصور ولا يرسم Canvas — نستبدلهما بما يحاكي ضغط الصورة
    const originalImage = globalThis.Image
    const originalGetContext = HTMLCanvasElement.prototype.getContext
    const originalToDataURL = HTMLCanvasElement.prototype.toDataURL
    class FakeImage {
      width = 100
      height = 100
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) { setTimeout(() => this.onload?.(), 0) }
    }
    vi.stubGlobal('Image', FakeImage as unknown as typeof Image)
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: vi.fn(), fillRect: vi.fn(), fillStyle: '' })) as never
    HTMLCanvasElement.prototype.toDataURL = vi.fn(() => 'data:image/jpeg;base64,NEWIMG') as never

    try {
      renderProducts()

      fireEvent.click(await screen.findByText('شامبو موجود', {}, { timeout: 15000 }))

      const fileInput = await waitFor(() => {
        const el = document.querySelector('input[type="file"]') as HTMLInputElement | null
        expect(el).toBeTruthy()
        return el as HTMLInputElement
      }, { timeout: 15000 })

      const file = new File(['fake-bytes'], 'product.jpg', { type: 'image/jpeg' })
      fireEvent.change(fileInput, { target: { files: [file] } })

      await waitFor(() => {
        const preview = document.querySelector('img.pf-img-preview') as HTMLImageElement | null
        expect(preview?.getAttribute('src')).toBe('data:image/jpeg;base64,NEWIMG')
      }, { timeout: 15000 })
      // المربع يأخذ صنف has-img فتظهر الخلفية المموّهة والإطار المتصل
      expect(document.querySelector('.pf-img-zone.has-img')).toBeTruthy()

      fireEvent.click(document.querySelector('.pf-act-save') as HTMLElement)

      await waitFor(() => {
        expect(api.products.update).toHaveBeenCalledWith(
          5,
          expect.objectContaining({ image_path: 'data:image/jpeg;base64,NEWIMG' }),
        )
      }, { timeout: 15000 })
    } finally {
      vi.stubGlobal('Image', originalImage)
      HTMLCanvasElement.prototype.getContext = originalGetContext
      HTMLCanvasElement.prototype.toDataURL = originalToDataURL
    }
  }, 30000)

  it('R11: صورة تتجاوز السقف بعد كل درجات الضغط تُرفض برسالة ولا تُحفظ', async () => {
    vi.mocked(api.products.list).mockResolvedValue({ data: [editableRow], total: 1 } as never)
    vi.mocked(api.products.get).mockResolvedValue({ ...editableRow } as never)
    vi.mocked(api.products.images).mockResolvedValue({} as never)
    vi.mocked(api.categories.list).mockResolvedValue([{ id: 1, name: 'عطور' }])
    vi.mocked(api.suppliers.list).mockResolvedValue([])
    vi.mocked(api.products.update).mockResolvedValue({} as never)

    const originalImage = globalThis.Image
    const originalGetContext = HTMLCanvasElement.prototype.getContext
    const originalToDataURL = HTMLCanvasElement.prototype.toDataURL
    class FakeImage {
      width = 100
      height = 100
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) { setTimeout(() => this.onload?.(), 0) }
    }
    vi.stubGlobal('Image', FakeImage as unknown as typeof Image)
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: vi.fn(), fillRect: vi.fn(), fillStyle: '' })) as never
    // صورة ضخمة تفوق سقف 2,000,000 حرف في كل المحاولات
    HTMLCanvasElement.prototype.toDataURL = vi.fn(
      () => `data:image/jpeg;base64,${'A'.repeat(2_100_000)}`,
    ) as never

    try {
      renderProducts()

      fireEvent.click(await screen.findByText('شامبو موجود', {}, { timeout: 15000 }))

      const fileInput = await waitFor(() => {
        const el = document.querySelector('input[type="file"]') as HTMLInputElement | null
        expect(el).toBeTruthy()
        return el as HTMLInputElement
      }, { timeout: 15000 })

      fireEvent.change(fileInput, {
        target: { files: [new File(['fake'], 'big.jpg', { type: 'image/jpeg' })] },
      })

      expect(await screen.findByText(/الصورة كبيرة جدًا/, {}, { timeout: 15000 })).toBeTruthy()
      // لم تُضف الصورة إلى النموذج، فلا يُرسل حقل image_path عند الحفظ
      const preview = document.querySelector('img.pf-img-preview')
      expect(preview).toBeNull()
    } finally {
      vi.stubGlobal('Image', originalImage)
      HTMLCanvasElement.prototype.getContext = originalGetContext
      HTMLCanvasElement.prototype.toDataURL = originalToDataURL
    }
  }, 30000)

  // ── انحدار: MySQL يعيد DECIMAL كنص ("150.00")، وكانت بطاقة التعديل ترسلها
  // كما هي فيرفضها زود بـ«Expected number, received string» ويفشل حفظ الصورة معه.
  it('R12: أسعار نصية من MySQL تُحوَّل إلى أرقام عند الحفظ فلا يُرفض الطلب', async () => {
    const stringDecimals = {
      ...editableRow,
      purchase_price: '100.0000',
      sale_price: '150.00',
      min_quantity: '0.000',
      old_price: null,
      piece_price: null,
    }
    vi.mocked(api.products.list).mockResolvedValue({ data: [stringDecimals], total: 1 } as never)
    vi.mocked(api.products.get).mockResolvedValue({ ...stringDecimals } as never)
    vi.mocked(api.products.images).mockResolvedValue({} as never)
    vi.mocked(api.categories.list).mockResolvedValue([{ id: 1, name: 'عطور' }])
    vi.mocked(api.suppliers.list).mockResolvedValue([])
    vi.mocked(api.products.getByBarcode).mockRejectedValue(new Error('غير موجود'))
    vi.mocked(api.products.update).mockResolvedValue({} as never)

    renderProducts()

    fireEvent.click(await screen.findByText('شامبو موجود', {}, { timeout: 15000 }))

    const saveBtn = await waitFor(() => {
      const b = document.querySelector('.pf-act-save') as HTMLElement | null
      expect(b).toBeTruthy()
      return b as HTMLElement
    }, { timeout: 15000 })
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(api.products.update).toHaveBeenCalledWith(
        5,
        expect.objectContaining({ purchase_price: 100, sale_price: 150, min_quantity: 0 }),
      )
    }, { timeout: 15000 })
    expect(screen.queryByText(/Expected number/)).toBeNull()
  }, 30000)
})
