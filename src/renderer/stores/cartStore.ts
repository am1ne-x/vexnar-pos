import { create } from 'zustand'
import { calcDiscount } from '../../common/utils/discount'
import { DEFAULT_CUSTOMER_ID } from '../../common/constants/index'
import { roundQty } from '../../common/utils/units'

export interface CartItem {
  lineKey: string
  productId: number
  name: string
  barcode?: string
  imagePath?: string
  quantity: number
  unitPrice: number
  /** تكلفة الوحدة المُدخلة (تقديرية) — تُستخدم لعرض الربح في نقطة البيع */
  unitCost: number
  available: number
  unit: string
  unitId?: number | null
  unitName: string
  unitFactor: number
  isWeighted?: boolean
  expiryDate?: string
  discountType?: 'percent' | 'amount'
  discountValue?: number
}

export function makeLineKey(productId: number, unitId: number | null | undefined, unitName: string): string {
  return `${productId}::${unitId || 0}::${unitName}`
}

export function cartBaseQuantity(it: Pick<CartItem, 'quantity' | 'unitFactor'>): number {
  return Math.round(it.quantity * (it.unitFactor || 1) * 1000) / 1000
}

interface CartState {
  items: CartItem[]
  customerId: number
  discountType?: 'percent' | 'amount'
  discountValue?: number
  extraLabel?: string
  extraAmount: number
  paidAmount: number
  notes?: string

  addItem: (item: CartItem) => boolean
  updateQty: (lineKey: string, qty: number) => boolean
  updatePrice: (lineKey: string, price: number) => void
  updateDiscount: (lineKey: string, type?: 'percent' | 'amount', value?: number) => void
  removeItem: (lineKey: string) => void
  clear: () => void
  setCustomer: (id: number) => void
  setInvoiceDiscount: (type?: 'percent' | 'amount', value?: number) => void
  setExtra: (label: string | undefined, amount: number | undefined) => void
  setPaidAmount: (v: number) => void
  // محسوبات
  getTotal: () => number
  getInvoiceDiscountAmount: () => number
  getFinal: () => number
  getRemaining: () => number
}

function lineTotal(it: CartItem): number {
  const base = Math.round(it.quantity * it.unitPrice * 100) / 100
  const disc = calcDiscount(base, it.discountType, it.discountValue)
  return Math.max(0, Math.round((base - disc) * 100) / 100)
}

export const useCartStore = create<CartState>((set, get) => ({
  items: [],
  customerId: DEFAULT_CUSTOMER_ID,
  discountType: undefined,
  discountValue: undefined,
  extraLabel: undefined,
  extraAmount: 0,
  paidAmount: 0,

  addItem: (item) => {
    let success = true
    set((s) => {
      const existing = s.items.find((x) => x.lineKey === item.lineKey)
      if (existing) {
        const newQty = existing.quantity + item.quantity
        if (newQty * existing.unitFactor > existing.available + 1e-9) { success = false; return s }
        return { items: s.items.map((x) => (x.lineKey === item.lineKey ? { ...x, quantity: newQty } : x)) }
      }
      if (item.quantity * item.unitFactor > item.available + 1e-9) { success = false; return s }
      return { items: [...s.items, item] }
    })
    return success
  },

  updateQty: (lineKey, qty) => {
    let success = true
    // دقة الكمية: 3 أرقام بعد الفاصلة كحدّ أقصى، ولا قيم سالبة
    const clamped = Math.max(0.001, roundQty(qty))
    set((s) => {
      const target = s.items.find((x) => x.lineKey === lineKey)
      if (target && clamped * target.unitFactor > target.available + 1e-9) { success = false; return s }
      return { items: s.items.map((x) => (x.lineKey === lineKey ? { ...x, quantity: clamped } : x)) }
    })
    return success
  },

  updateDiscount: (lineKey, type, value) =>
    set((s) => ({
      items: s.items.map((x) => (x.lineKey === lineKey ? { ...x, discountType: type, discountValue: value } : x)),
    })),

  updatePrice: (lineKey, price) =>
    set((s) => ({
      items: s.items.map((x) => (x.lineKey === lineKey ? { ...x, unitPrice: Math.max(0, price) } : x)),
    })),

  removeItem: (lineKey) => set((s) => ({ items: s.items.filter((x) => x.lineKey !== lineKey) })),

  clear: () => set({ items: [], discountType: undefined, discountValue: undefined, extraLabel: undefined, extraAmount: 0, paidAmount: 0, customerId: DEFAULT_CUSTOMER_ID }),

  setCustomer: (customerId) => set({ customerId }),

  setInvoiceDiscount: (discountType, discountValue) => set({ discountType, discountValue }),

  setExtra: (extraLabel, amount) => set({ extraLabel, extraAmount: Math.max(0, Number(amount) || 0) }),

  setPaidAmount: (paidAmount) => set({ paidAmount }),

  getTotal: () => get().items.reduce((sum, it) => sum + lineTotal(it), 0),

  getInvoiceDiscountAmount: () => {
    const total = get().getTotal()
    const { discountType, discountValue } = get()
    return calcDiscount(total, discountType, discountValue)
  },

  getFinal: () => {
    const total = get().getTotal()
    const disc = get().getInvoiceDiscountAmount()
    const extra = Math.max(0, Number(get().extraAmount) || 0)
    // فاتورة تُباع بالكيلوغرام → الصافي لأقرب دينار جزائري صحيح؛
    // بقيّة طرق البيع تبقى بدقة السنتيم (رقمين بعد الفاصلة)
    const hasKgItems = get().items.some((it) => it.unit === 'kg')
    const raw = Math.max(0, total - disc + extra)
    return hasKgItems ? Math.round(raw) : Math.round(raw * 100) / 100
  },

  getRemaining: () => {
    const fin = get().getFinal()
    return Math.max(0, fin - get().paidAmount)
  },
}))
