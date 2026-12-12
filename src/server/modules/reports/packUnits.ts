import { roundCost, roundMoney, roundQty } from '../../../common/utils/units'

/**
 * صف بيع خام (sale_items) — يكفي لحساب أسعار الوحدة الفعلية.
 * `quantity` بالوحدة الصغرى (الحبة)، و`entered_quantity` بوحدة الإدخال (العلبة).
 */
export interface PackSaleRow {
  unit_factor?: number | string | null
  quantity?: number | string | null
  entered_quantity?: number | string | null
  total?: number | string | null
  profit?: number | string | null
}

export interface PackUnitStats {
  quantity: number
  revenue: number
  profit: number
  cost: number
  price: number
  unitCost: number
  unitProfit: number
  hasSales: boolean
}

export interface PackUnitsSummary {
  /** البيع بالحبة (الوحدة الصغرى) */
  piece: PackUnitStats
  /** البيع بالعلبة */
  pack: PackUnitStats
}

function finalizeUnit(
  quantity: number,
  revenue: number,
  profit: number,
  fallbackPrice: number,
  fallbackCost: number,
): PackUnitStats {
  const hasSales = quantity > 0
  const price = hasSales ? roundCost(revenue / quantity) : roundCost(fallbackPrice)
  const unitCost = hasSales ? roundCost((revenue - profit) / quantity) : roundCost(fallbackCost)
  return {
    quantity: roundQty(quantity),
    revenue: roundMoney(revenue),
    profit: roundMoney(profit),
    cost: roundMoney(revenue - profit),
    price,
    unitCost,
    unitProfit: roundCost(price - unitCost),
    hasSales,
  }
}

/**
 * يلخّص مبيعات منتج العلبة إلى وحدتين منفصلتين:
 * - «حبة»: كل بند `unit_factor <= 1` (الوحدة الصغرى).
 * - «علبة»: كل بند `unit_factor > 1` (الكمية المدخلة عدد علب).
 *
 * السعر والتكلفة والربح للوحدة تُشتق من مبيعات الفترة نفسها (بعد الخصومات)
 * حتى يعرض تقرير الأرباح السعر الفعلي الذي بيعت به الحبة، لا سعراً حالياً
 * قد يكون تغيّر بعد البيع. وعند غياب مبيعات الوحدة نرجع إلى السعر الحالي.
 */
export function summarizePackUnits(
  rows: PackSaleRow[],
  packSize: number,
  fallbackPiecePrice: number,
  fallbackPieceCost: number,
  fallbackPackPrice: number,
  fallbackPackCost: number,
): PackUnitsSummary {
  const size = Math.max(1, Number(packSize) || 1)
  let pieceQty = 0
  let pieceRevenue = 0
  let pieceProfit = 0
  let packQty = 0
  let packRevenue = 0
  let packProfit = 0

  for (const row of rows) {
    const factor = Math.max(1, Number(row.unit_factor) || 1)
    const baseQty = Number(row.quantity) || 0
    if (!(baseQty > 0)) continue
    const revenue = Number(row.total) || 0
    const profit = Number(row.profit) || 0
    if (factor > 1) {
      const enteredQty = row.entered_quantity != null
        ? Number(row.entered_quantity) || 0
        : baseQty / (factor || size)
      packQty += enteredQty
      packRevenue += revenue
      packProfit += profit
    } else {
      pieceQty += baseQty
      pieceRevenue += revenue
      pieceProfit += profit
    }
  }

  return {
    piece: finalizeUnit(pieceQty, pieceRevenue, pieceProfit, fallbackPiecePrice, fallbackPieceCost),
    pack: finalizeUnit(packQty, packRevenue, packProfit, fallbackPackPrice, fallbackPackCost),
  }
}
