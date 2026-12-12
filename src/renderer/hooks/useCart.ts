import { useCallback } from 'react'
import { message } from 'antd'
import { useCartStore, makeLineKey, type CartItem } from '../stores/cartStore'
import { useConnectionStore } from '../stores/connectionStore'
import { api } from '../api/client'
import { entryToBaseQuantity, formatPackStock, isPackProduct, isWeightUnit, unitLabel } from '../../common/utils/units'
import { playCheckoutSound } from '../utils/sound'
import { formatDZD } from '../utils/format'
import { t } from '../../common/i18n'

type Row = Record<string, unknown>

const packSizeOf = (p: Row): number => Math.max(1, Math.round(Number(p.pack_size) || 1))

function buildItem(p: Row): CartItem {
  const productId = Number(p.id)
  const baseUnit = String(p.unit ?? 'pcs')
  const isPack = baseUnit === 'pack'
  const factor = isPack ? packSizeOf(p) : 1
  const unitName = isPack ? 'علبة' : unitLabel(baseUnit)
  return {
    lineKey: makeLineKey(productId, null, unitName),
    productId,
    name: String(p.name ?? ''),
    barcode: p.barcode as string | undefined,
    imagePath: p.image_path as string | undefined,
    quantity: 1,
    unitPrice: Number(p.sale_price ?? 0),
    unitCost: Number(p.purchase_price ?? 0),
    available: Number(p.quantity ?? 0),
    unit: baseUnit,
    unitId: null,
    unitName,
    unitFactor: factor,
    isWeighted: p.product_type === 'weighted' || isWeightUnit(baseUnit),
    expiryDate: p.expiry_date as string | undefined,
  }
}

export function useCart() {
  const store = useCartStore()
  const { isConnected } = useConnectionStore()

  const addByBarcode = useCallback(
    async (barcode: string): Promise<number | null> => {
      try {
        const product = (await api.products.getByBarcode(barcode)) as Row
        if (!product) {
          message.error(t('المنتج غير موجود بهذا الباركود'))
          return null
        }
        if (product.expiry_date) {
          const exp = new Date(product.expiry_date as string)
          if (exp <= new Date()) {
            message.error(t('المنتج منتهي الصلاحية - لا يمكن بيعه'))
            return null
          }
        }
        const available = Number(product.quantity ?? 0)
        if (available <= 0) {
          message.error(t('المنتج غير متوفر في المخزون'))
          return null
        }
        // حماية: لا نضيف منتج علبة/حبة بسعر العلبة دون اختيار الوحدة
        if (isPackProduct(product.unit as string, Number(product.pack_size), product.piece_price as number | null)) {
          message.warning(t('هذا المنتج يُباع بالعلبة أو الحبة — اختر وحدة البيع أولاً'))
          return null
        }

        const item = buildItem(product)
        const existing = store.items.find((x) => x.lineKey === item.lineKey)
        const newBase = (existing ? existing.quantity : 0) + item.quantity
        if (newBase * item.unitFactor > available + 1e-9) {
          message.error(t('الكمية غير كافية - المتاح: {available}', { available }))
          return null
        }
        store.addItem(item)
        message.success(t('تمت إضافة {name}', { name: String(product.name ?? '') }))
        return Number(product.id)
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e)
        message.error(msg)
        return null
      }
    },
    [store]
  )

  const addProduct = useCallback(
    (p: Row): boolean => {
      const available = Number(p.quantity ?? 0)
      if (available <= 0) {
        message.error(t('المنتج غير متوفر'))
        return false
      }
      // حماية: منتجات العلبة لا تُضاف مباشرة بسعر العلبة — يجب اختيار الوحدة
      if (isPackProduct(String(p.unit ?? 'pcs'), Number(p.pack_size), p.piece_price as number | null)) {
        message.warning(t('هذا المنتج يُباع بالعلبة أو الحبة — اختر وحدة البيع أولاً'))
        return false
      }
      if (p.expiry_date && new Date(p.expiry_date as string) <= new Date()) {
        message.error(t('المنتج منتهي الصلاحية - لا يمكن بيعه'))
        return false
      }
      const item = buildItem(p)
      const existing = store.items.find((x) => x.lineKey === item.lineKey)
      const newQty = (existing ? existing.quantity : 0) + item.quantity
      if (newQty * item.unitFactor > available + 1e-9) {
        message.error(t('الكمية غير كافية - المتاح: {available}', { available }))
        return false
      }
      const ok = store.addItem(item)
      if (!ok) message.error(t('الكمية غير كافية'))
      return ok
    },
    [store]
  )

  /**
   * منتج «علبة/حبة»: إضافة سطر بالعلبة (خصم pack_size حبة لكل علبة) أو بالحبة.
   * `count` = عدد العلب أو عدد الحبات المطلوبة.
   */
  const addPack = useCallback(
    (p: Row, mode: 'pack' | 'piece', count = 1): boolean => {
      const available = Number(p.quantity ?? 0)
      if (available <= 0) {
        message.error(t('المنتج غير متوفر'))
        return false
      }
      if (p.expiry_date && new Date(p.expiry_date as string) <= new Date()) {
        message.error(t('المنتج منتهي الصلاحية - لا يمكن بيعه'))
        return false
      }
      const packSize = packSizeOf(p)
      const factor = mode === 'pack' ? packSize : 1
      const unitName = mode === 'pack' ? 'علبة' : 'حبة'
      const piecePrice = Number(p.piece_price ?? 0) || Number(p.sale_price ?? 0) / packSize
      const unitPrice = mode === 'pack' ? Number(p.sale_price ?? 0) : piecePrice
      const productId = Number(p.id)
      const qty = Math.max(1, Math.floor(Number(count) || 1))
      const lineKey = makeLineKey(productId, null, unitName)
      const existing = store.items.find((x) => x.lineKey === lineKey)
      const nextQty = (existing ? existing.quantity : 0) + qty
      if (nextQty * factor > available + 1e-9) {
        message.error(t('الكمية غير كافية - المتاح: {available}', { available: formatPackStock(available, packSize) }))
        return false
      }
      if (existing) return store.updateQty(lineKey, nextQty)
      const ok = store.addItem({
        lineKey,
        productId,
        name: String(p.name ?? ''),
        barcode: p.barcode as string | undefined,
        imagePath: p.image_path as string | undefined,
        quantity: qty,
        unitPrice,
        unitCost: mode === 'pack' ? Number(p.purchase_price ?? 0) : Number(p.purchase_price ?? 0) / packSize,
        available,
        unit: 'pack',
        unitId: null,
        unitName,
        unitFactor: factor,
        isWeighted: false,
        expiryDate: p.expiry_date as string | undefined,
      })
      if (!ok) message.error(t('الكمية غير كافية'))
      return ok
    },
    [store]
  )

  /** إضافة منتج وزني — الكمية بالوحدة الأساسية مباشرة (كغ بفواصل عشرية أو مل) */
  const addWeighted = useCallback(
    (p: Row, qty: number): boolean => {
      const available = Number(p.quantity ?? 0)
      if (available <= 0) {
        message.error(t('المنتج غير متوفر'))
        return false
      }
      const baseUnit = String(p.unit ?? 'kg')
      const baseQty = entryToBaseQuantity(baseUnit, qty)
      if (!(baseQty > 0)) {
        message.error(t('الوزن غير صالح'))
        return false
      }
      if (p.expiry_date && new Date(p.expiry_date as string) <= new Date()) {
        message.error(t('المنتج منتهي الصلاحية - لا يمكن بيعه'))
        return false
      }
      const unitName = unitLabel(baseUnit)
      const productId = Number(p.id)
      const lineKey = makeLineKey(productId, null, unitName)
      const existing = store.items.find((x) => x.lineKey === lineKey)
      const newQty = (existing ? existing.quantity : 0) + baseQty
      if (newQty > available + 1e-9) {
        message.error(t('الكمية غير كافية - المتاح: {available}', { available }))
        return false
      }
      if (existing) {
        return store.updateQty(lineKey, newQty)
      }
      return store.addItem({
        lineKey,
        productId,
        name: String(p.name ?? ''),
        barcode: p.barcode as string | undefined,
        imagePath: p.image_path as string | undefined,
        quantity: baseQty,
        unitPrice: Number(p.sale_price ?? 0),
        unitCost: Number(p.purchase_price ?? 0),
        available,
        unit: baseUnit,
        unitId: null,
        unitName,
        unitFactor: 1,
        isWeighted: true,
        expiryDate: p.expiry_date as string | undefined,
      })
    },
    [store]
  )

  const checkout = useCallback(
    async (paidOverride?: number, saleId?: number) => {
      if (!isConnected) {
        message.error(t('غير متصل - لا يمكن إتمام البيع'))
        return null
      }
      const live = useCartStore.getState()
      const extraOnly = Number(live.extraAmount) > 0
      // أثناء تعديل فاتورة قائمة يُسمح بإفراغها بالكامل (إرجاع كامل)
      if (live.items.length === 0 && !extraOnly && !saleId) {
        message.warning(t('الفاتورة فارغة'))
        return null
      }
      const final = live.getFinal()
      const paid = paidOverride ?? live.paidAmount
      if (paid > final && final > 0) {
        // مسموح يعطي باقي، لكن ننبه
      }
      try {
        const payload = {
          customer_id: live.customerId,
          items: live.items.map((it) => ({
            product_id: it.productId,
            quantity: it.quantity,
            unit_price: it.unitPrice,
            unit_factor: it.unitFactor || 1,
            unit_name: it.unitName,
            discount_type: it.discountType,
            discount_value: it.discountValue,
          })),
          discount_type: live.discountType,
          discount_value: live.discountValue,
          extra_label: live.extraLabel || undefined,
          extra_amount: Number(live.extraAmount) || 0,
          paid_amount: paid,
          notes: live.notes,
        }
        const res = (saleId
          ? await api.sales.update(saleId, payload)
          : await api.sales.create(payload)) as Row
        // نغمة إتمام البيع — تؤكد أن الفاتورة اكتملت (اختصار F12 أو زر إتمام)
        playCheckoutSound()
        const invoiceNumber = (res as { invoice_number?: string }).invoice_number ?? ''
        const refunded = Number((res as { refunded_amount?: number }).refunded_amount) || 0
        const refundNote = refunded > 0 ? ` — ${t('أُرجع {amount} للزبون', { amount: formatDZD(refunded) })}` : ''
        message.success(
          saleId
            ? t('تم تعديل الفاتورة {invoice}', { invoice: invoiceNumber }) + refundNote
            : t('تم البيع - فاتورة {invoice}', { invoice: invoiceNumber })
        )
        live.clear()
        return res
      } catch (e: unknown) {
        message.error(e instanceof Error ? e.message : (saleId ? t('فشل تعديل الفاتورة') : t('فشل إتمام البيع')))
        return null
      }
    },
    [isConnected]
  )

  return { ...store, addByBarcode, addProduct, addPack, addWeighted, checkout }
}
