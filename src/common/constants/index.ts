export const UNITS = [
  { value: 'pcs', label: 'قطعة' },
  { value: 'pack', label: 'علبة' },
  { value: 'kg', label: 'كغ' },
  { value: 'mL', label: 'مل' },
] as const

export const PRODUCT_TYPES = [
  { value: 'simple', label: 'عادي' },
  { value: 'weighted', label: 'وزني (كغ)' },
] as const

export const WEIGHT_UNITS = ['kg', 'mL'] as const

export const SHORTCUTS = {
  SEARCH: 'F9',
  DISCOUNT: 'F10',
  FULLSCREEN: 'F11',
  PAY: 'F12',
} as const

export const CURRENCY = 'DZD'
export const EXPIRY_ALERT_DAYS = 7
export const DEFAULT_CUSTOMER_ID = 1
export const DEFAULT_CUSTOMER_NAME = 'زبون عام'
