/**
 * Barcode Uniqueness Integration Tests
 * اختبارات تكامل منع تكرار الباركود — فحص مسبق + قيد UNIQUE + رسالة عربية بالمالك
 *
 * المراجع:
 * - src/server/modules/products/products.service.ts (createProduct, updateProduct)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createMockDb } from '../__mocks__/dbMock'

// Mock getDb before importing service
vi.mock('../../src/server/db/connection', () => ({
  getDb: vi.fn(),
  db: {},
}))

import { getDb } from '../../src/server/db/connection'
import type { CreateProductDTO } from '../../src/server/modules/products/products.validation'
const mockGetDb = vi.mocked(getDb)

const baseDTO = (overrides: Partial<CreateProductDTO> = {}): CreateProductDTO => ({
  name: 'منتج اختبار',
  unit: 'pcs',
  purchase_price: 100,
  sale_price: 150,
  min_quantity: 1,
  ...overrides,
})

async function expectDupError(promise: Promise<unknown>, holderName: string) {
  try {
    await promise
    expect.unreachable('كان يجب رفض الباركود المكرر')
  } catch (err) {
    const e = err as Error & { status?: number; code?: string }
    expect(e.status).toBe(409)
    expect(e.message).toContain('هذا الباركود مستخدم بالفعل لمنتج آخر')
    expect(e.message).toContain(holderName)
  }
}

describe('Barcode uniqueness', () => {
  let mockDb: ReturnType<typeof createMockDb>

  beforeEach(() => {
    vi.clearAllMocks()
    mockDb = createMockDb({
      products: [],
      categories: [{ id: 1, name: 'تجميل' }],
      suppliers: [{ id: 1, name: 'مورد تجريبي' }],
      stock_batches: [],
      stock_movements: [],
      product_barcodes: [],
    })
    mockGetDb.mockReturnValue(mockDb.db as never)
  })

  it('BC01: إنشاء منتجين بنفس الباركود — الثاني مرفوض مع اسم المالك', async () => {
    const { createProduct } = await import('../../src/server/modules/products/products.service')
    await createProduct(baseDTO({ name: 'المنتج الأصلي', barcode: 'DUP-001' }))
    await expectDupError(
      createProduct(baseDTO({ name: 'المنتج المكرر', barcode: 'DUP-001' })),
      'المنتج الأصلي'
    )
  })

  it('BC02: تعديل منتج إلى باركود منتج آخر — مرفوض مع اسم المالك', async () => {
    const { createProduct, updateProduct } = await import('../../src/server/modules/products/products.service')
    const a = (await createProduct(baseDTO({ name: 'ألف', barcode: 'DUP-002' }))) as { id: number }
    await createProduct(baseDTO({ name: 'باء', barcode: 'DUP-003' }))
    await expectDupError(updateProduct(Number(a.id), { barcode: 'DUP-003' } as never), 'باء')
  })

  it('BC03: تعديل المنتج مع إبقاء باركوده — مسموح', async () => {
    const { createProduct, updateProduct } = await import('../../src/server/modules/products/products.service')
    const a = (await createProduct(baseDTO({ name: 'جيم', barcode: 'DUP-004' }))) as { id: number }
    const updated = (await updateProduct(Number(a.id), { barcode: 'DUP-004', name: 'جيم معدل' } as never)) as { name: string }
    expect(updated.name).toBe('جيم معدل')
  })

  it('BC04: منتجات بلا باركود (null) — مسموحة بتكرار', async () => {
    const { createProduct } = await import('../../src/server/modules/products/products.service')
    await createProduct(baseDTO({ name: 'بدون باركود 1' }))
    await createProduct(baseDTO({ name: 'بدون باركود 2' }))
  })

  it('BC05: تسابق جهازين (تجاوز الفحص) — قيد UNIQUE يمنع والرسالة مسماة', async () => {
    const holder = { id: 7, name: 'منتج أصلي', barcode: 'DUP-RACE' }
    let phase = 'check'
    const chain: Record<string, (...args: unknown[]) => unknown> = {}
    chain.where = () => chain as never
    chain.whereNull = () => chain as never
    chain.whereNot = () => chain as never
    chain.first = (async () => (phase === 'requery' ? holder : undefined)) as never
    const fakeDb = Object.assign((_t: string) => chain, {
      fn: { now: () => new Date() },
      transaction: async (fn: (trx: unknown) => Promise<unknown>) => {
        const trx = () => ({
          insert: async () => {
            phase = 'requery'
            throw new Error("Duplicate entry 'DUP-RACE' for key 'products.barcode' (ER_DUP_ENTRY: mock race)")
          },
          where: () => ({ whereNull: () => ({ first: async () => holder }) }),
        })
        return fn(trx)
      },
    })
    mockGetDb.mockReturnValue(fakeDb as never)
    const { createProduct } = await import('../../src/server/modules/products/products.service')
    await expectDupError(
      createProduct(baseDTO({ name: 'متسابق', barcode: 'DUP-RACE' })),
      'منتج أصلي'
    )
  })

  it('BC06: إعادة استخدام باركود منتج مؤرشف — مرفوض برسالة الأرشيف', async () => {
    // الفحص المسبق يتجاوز المؤرشف، لكن قيد UNIQUE يمنع — نحاكي ذلك
    const archived = { id: 9, name: 'قديم', barcode: 'DUP-ARCH', deleted_at: '2026-01-01' }
    const chain: Record<string, (...args: unknown[]) => unknown> = {}
    chain.where = () => chain as never
    chain.whereNull = () => chain as never
    chain.whereNot = () => chain as never
    chain.first = (async () => undefined) as never // غير محذوف: لا مالك
    const fakeDb = Object.assign((_t: string) => chain, {
      fn: { now: () => new Date() },
      transaction: async (fn: (trx: unknown) => Promise<unknown>) => {
        const trx = () => ({
          insert: async () => {
            throw new Error("Duplicate entry 'DUP-ARCH' for key 'products.barcode' (ER_DUP_ENTRY: mock)")
          },
          where: () => ({
            whereNull: () => ({ first: async () => undefined }),
            first: async () => archived,
          }),
        })
        return fn(trx)
      },
    })
    mockGetDb.mockReturnValue(fakeDb as never)
    const { createProduct } = await import('../../src/server/modules/products/products.service')
    try {
      await createProduct(baseDTO({ name: 'جديد', barcode: 'DUP-ARCH' }))
      expect.unreachable('كان يجب رفض باركود الأرشيف')
    } catch (err) {
      const e = err as Error & { status?: number }
      expect(e.status).toBe(409)
      expect(e.message).toContain('محجوز لمنتج محذوف')
    }
  })

  it('BC07: حفظ باركودات إضافية والبحث بأي منها يجد نفس المنتج', async () => {
    const { createProduct, getByBarcode, getProductById } = await import('../../src/server/modules/products/products.service')
    const created = await createProduct(baseDTO({
      name: 'منتج متعدد الباركود',
      barcode: 'MAIN-100',
      extra_barcodes: ['EXTRA-101', 'EXTRA-102'],
    })) as { id: number }

    const byExtra1 = await getByBarcode('EXTRA-101') as { id: number; name: string }
    const byExtra2 = await getByBarcode('EXTRA-102') as { id: number; name: string }
    expect(byExtra1.id).toBe(created.id)
    expect(byExtra2.id).toBe(created.id)
    expect(byExtra1.name).toBe('منتج متعدد الباركود')

    const full = await getProductById(created.id) as { extra_barcodes: string[] }
    expect(full.extra_barcodes).toEqual(['EXTRA-101', 'EXTRA-102'])
  })

  it('BC08: باركود إضافي يطابق باركود منتج آخر الأساسي — مرفوض باسم المالك', async () => {
    const { createProduct } = await import('../../src/server/modules/products/products.service')
    await createProduct(baseDTO({ name: 'المنتج الأصلي', barcode: 'OWNER-1' }))
    await expectDupError(
      createProduct(baseDTO({ name: 'منتج جديد', barcode: 'NEW-1', extra_barcodes: ['OWNER-1'] })),
      'المنتج الأصلي'
    )
  })

  it('BC09: تكرار نفس الباركود الإضافي بين منتجين — مرفوض', async () => {
    const { createProduct } = await import('../../src/server/modules/products/products.service')
    await createProduct(baseDTO({ name: 'منتج أ', barcode: 'A-1', extra_barcodes: ['SHARED-X'] }))
    await expectDupError(
      createProduct(baseDTO({ name: 'منتج ب', barcode: 'B-1', extra_barcodes: ['SHARED-X'] })),
      'منتج أ'
    )
  })

  it('BC10: تعديل الباركودات الإضافية يزامن القائمة (حذف وإضافة)', async () => {
    const { createProduct, updateProduct, getProductById } = await import('../../src/server/modules/products/products.service')
    const created = await createProduct(baseDTO({
      name: 'منتج للمزامنة',
      barcode: 'SYNC-1',
      extra_barcodes: ['SYNC-2', 'SYNC-3'],
    })) as { id: number }

    await updateProduct(created.id, { extra_barcodes: ['SYNC-4'] } as never)
    const full = await getProductById(created.id) as { extra_barcodes: string[] }
    expect(full.extra_barcodes).toEqual(['SYNC-4'])

    // المحذوف من القائمة أصبح متاحاً لمنتج آخر
    const { createProduct: createAgain } = await import('../../src/server/modules/products/products.service')
    await createAgain(baseDTO({ name: 'منتج آخر', barcode: 'OTHER-1', extra_barcodes: ['SYNC-3'] }))
  })

  it('BC11: بلا باركود أساسي — أول باركود إضافي يُرقّى إلى أساسي', async () => {
    const { createProduct } = await import('../../src/server/modules/products/products.service')
    const created = await createProduct(baseDTO({
      name: 'بلا أساسي',
      extra_barcodes: ['PROMOTE-1', 'PROMOTE-2'],
    })) as { id: number; barcode: string }
    expect(created.barcode).toBe('PROMOTE-1')
    const { getProductById } = await import('../../src/server/modules/products/products.service')
    const full = await getProductById(created.id) as { extra_barcodes: string[] }
    expect(full.extra_barcodes).toEqual(['PROMOTE-2'])
  })

  it('BC12: باركود إضافي لمنتج مؤرشف يبقى محجوزاً ولا يُعاد استخدامه', async () => {
    const { createProduct, softDeleteProduct } = await import('../../src/server/modules/products/products.service')
    const archived = await createProduct(baseDTO({
      name: 'منتج مؤرشف',
      barcode: 'ARCH-MAIN',
      extra_barcodes: ['ARCH-EXTRA'],
    })) as { id: number }
    await softDeleteProduct(archived.id)

    try {
      await createProduct(baseDTO({ name: 'منتج جديد', barcode: 'ARCH-EXTRA' }))
      expect.unreachable('كان يجب رفض الباركود المؤرشف')
    } catch (err) {
      const e = err as Error & { status?: number }
      expect(e.status).toBe(409)
      expect(e.message).toContain('محجوز لمنتج محذوف')
    }
  })
})
