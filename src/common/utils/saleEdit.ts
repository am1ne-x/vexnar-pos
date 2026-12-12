import { roundMoney } from './units'

export interface EditSettlement {
  /** المدفوع بعد التعديل (لا يتجاوز الإجمالي الجديد) */
  paid: number
  /** المبلغ الذي يُرجَع للزبون نقداً لأن الإجمالي نقص عن المدفوع */
  refund: number
  /** المتبقي على الزبون (دين) بعد التعديل */
  remaining: number
}

/**
 * تسوية المدفوع عند تعديل فاتورة بيع:
 * - `requestedPaid` هو المبلغ المستلم الذي أدخله الكاشير (اختياري — إن لم يُمرَّر يبقى المدفوع القديم).
 * - الإجمالي الجديد ≥ المدفوع المطلوب: يُسجَّل المطلوب والزيادة تصبح ديناً.
 * - المدفوع المطلوب/القديم أكبر من الإجمالي الجديد: يُخفَّض إلى الإجمالي والفرق يُرجَع للزبون.
 */
export function computeEditSettlement(oldPaid: number, newFinal: number, requestedPaid?: number): EditSettlement {
  const finalAmount = Math.max(0, roundMoney(Number(newFinal) || 0))
  const previous = Math.max(0, roundMoney(Number(oldPaid) || 0))
  const requested = requestedPaid == null
    ? previous
    : Math.max(0, roundMoney(Number(requestedPaid) || 0))
  const paid = Math.min(requested, finalAmount)
  return {
    paid,
    refund: roundMoney(Math.max(0, previous - paid)),
    remaining: roundMoney(finalAmount - paid),
  }
}
