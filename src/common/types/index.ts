// الأنواع المشتركة - تُستخدم في Main و Renderer

export type Unit = 'pcs' | 'kg' | 'mL'
export type ProductType = 'simple' | 'weighted'

export interface Category {
  id: number
  name: string
  description?: string
  createdAt: string
  updatedAt: string
}

export interface Product {
  id: number
  name: string
  imagePath?: string
  barcode?: string
  /** باركودات إضافية للمنتج (باركود المورد/المصنع...) */
  extraBarcodes?: string[]
  internalCode?: string
  categoryId?: number
  categoryName?: string
  unit: Unit
  productType?: ProductType
  purchasePrice: number
  salePrice: number
  quantity: number
  minQuantity: number
  expiryDate?: string
  supplierId?: number
  deletedAt?: string
  createdAt: string
  updatedAt: string
}

export interface StockBatch {
  id: number
  productId: number
  purchaseId?: number
  quantity: number
  remainingQuantity: number
  purchasePrice: number
  expiryDate?: string
  createdAt: string
}

export interface StockMovement {
  id: number
  productId: number
  type: 'purchase' | 'sale' | 'return_sale' | 'return_purchase' | 'damage' | 'breakage' | 'expiry' | 'adjustment' | 'inventory'
  direction: 'in' | 'out'
  quantity: number
  referenceId?: number
  referenceType?: string
  notes?: string
  createdAt: string
}

export interface Supplier {
  id: number
  name: string
  phone?: string
  address?: string
  debt: number
}

export interface Customer {
  id: number
  name: string
  phone?: string
  address?: string
  debt: number
}

export interface SaleItem {
  productId: number
  quantity: number
  unitPrice: number
  unitId?: number | null
  unitName?: string | null
  unitFactor?: number
  enteredQuantity?: number | null
  enteredUnitPrice?: number | null
  discountType?: 'percent' | 'amount'
  discountValue?: number
}

export interface Sale {
  id: number
  invoiceNumber: string
  customerId: number
  totalAmount: number
  discountType?: 'percent' | 'amount'
  discountValue?: number
  discountAmount: number
  finalAmount: number
  paidAmount: number
  remainingAmount: number
  profit?: number
  createdAt: string
}

export type ConnectionStatus = { isConnected: boolean; host: string; port: number }
