import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { message, Modal, Select, Spin } from 'antd'
import { CloseOutlined, PrinterOutlined, ShoppingCartOutlined } from '@ant-design/icons'
import { roundQty, unitLabel } from '../../../common/utils/units'
import { playSuccessSound } from '../../utils/sound'
import { CameraScanCard } from '../common/CameraScanCard'
import { printProductLabelDirect } from '../../utils/labelSettings'
import { currencySymbol } from '../../stores/settingsStore'
import { resolveProductByBarcode } from '../../utils/barcodeScan'
import { getI18nLocale, localeTag, t } from '../../../common/i18n'

export interface ScaleProduct {
  id: number
  name: string
  image_path?: string
  barcode?: string
  unit?: string
  sale_price: number
  quantity: number
  min_quantity?: number
}

interface ScaleDialogProps {
  open: boolean
  products: ScaleProduct[]
  loading?: boolean
  initialProduct?: ScaleProduct | null
  mode?: 'scale' | 'perfume'
  /** منتجات فئة الزجاجات — تُعرض في النصف الثاني من بطاقة الصورة (وضع العطور فقط) */
  bottleProducts?: ScaleProduct[]
  onClose: () => void
  onConfirm: (product: ScaleProduct, quantity: number, price: number, bottle?: ScaleProduct | null) => boolean
}

type ActiveField = 'qty'

const fmtMoney = (n: number): string =>
  new Intl.NumberFormat(localeTag(getI18nLocale()), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0)

const fmtQty = (n: number): string =>
  new Intl.NumberFormat(localeTag(getI18nLocale()), { maximumFractionDigits: 3 }).format(Number(n) || 0)

const onlyDecimal = (v: string): string => v.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')

export const ScaleDialog: React.FC<ScaleDialogProps> = ({
  open,
  products,
  loading,
  initialProduct,
  mode = 'scale',
  bottleProducts,
  onClose,
  onConfirm,
}) => {
  const isPerfume = mode === 'perfume'
  const title = isPerfume ? `🧴 ${t('العطور')}` : `⚖️ ${t('الميزان')}`
  const placeholder = isPerfume
    ? t('ابحث عن منتج يباع بالمليلتر...')
    : t('ابحث عن منتج يباع بالكيلوغرام...')
  const photoEmoji = isPerfume ? '🧴' : '⚖️'
  const [productId, setProductId] = useState<number | undefined>()
  const [bottleId, setBottleId] = useState<number | undefined>()
  // الكاشير يُدخل الكمية فقط (كغ بفواصل عشرية في الميزان / مل في العطور) — المبلغ يُحسب تلقائياً
  const [qtyStr, setQtyStr] = useState('0')
  const [activeField, setActiveField] = useState<ActiveField>('qty')
  // منتج تم تحديده بالمسح وقد لا يكون ضمن قائمة البحث — نضيفه للقائمة محلياً
  const [scanned, setScanned] = useState<ScaleProduct | null>(null)
  const resetScanned = () => setScanned(null)
  // طباعة ملصق العطر المحدد مباشرة — بلا نافذة إعدادات
  const [labelPrinting, setLabelPrinting] = useState(false)
  const qtyInputRef = useRef<HTMLInputElement>(null)

  /** نقل التركيز إلى حقل الكمية (الميزان): بعد فتح النافذة من بطاقة البحث أو عند اختيار منتج */
  const focusQty = useCallback((delay = 0) => {
    window.setTimeout(() => {
      const el = qtyInputRef.current
      if (el) {
        el.focus()
        el.select()
      }
    }, delay)
  }, [])

  /** مسح الباركود بالكاميرا (الهاتف): بحث واختيار المنتج مباشرة */
  const scanForProduct = async (code: string): Promise<boolean> => {
    const found = await resolveProductByBarcode(code)
    if (!found) {
      message.warning(t('لا يوجد منتج بهذا الباركود'))
      return false
    }
    const p = found.product as unknown as Record<string, unknown>
    const sp: ScaleProduct = {
      id: Number(p.id),
      name: String(p.name ?? ''),
      image_path: p.image_path ? String(p.image_path) : undefined,
      barcode: p.barcode ? String(p.barcode) : undefined,
      unit: p.unit ? String(p.unit) : undefined,
      sale_price: Number(p.sale_price ?? 0) || 0,
      quantity: Number(p.quantity ?? 0) || 0,
      min_quantity: p.min_quantity != null ? Number(p.min_quantity) : undefined,
    }
    resetScanned(); setScanned(sp)
    setProductId(sp.id)
    setQtyStr('0')
    setActiveField('qty')
    // بعد اختيار المنتج: التركيز على الكمية — اكتبها ثم اضغط Enter للإضافة
    focusQty(50)
    message.success(sp.name || t('تم اختيار المنتج'))
    return true
  }

  useEffect(() => {
    if (!open) {
      resetScanned()
      setLabelPrinting(false)
      return
    }
    setProductId(initialProduct ? Number(initialProduct.id) : undefined)
    setBottleId(undefined)
    setQtyStr('0')
    setActiveField('qty')
    // الميزان/العطور: عند الفتح من بطاقة البحث يكون المنتج محدداً — التركيز مباشرة على حقل الكمية
    // وإلا (فتح النافذة من زر الميزان/العطور) يكون التركيز على حقل البحث عن المنتج
    setTimeout(() => {
      if (initialProduct) {
        const qtyInput = qtyInputRef.current
        if (qtyInput) {
          qtyInput.focus()
          qtyInput.select()
        }
        return
      }
      const selectInput = document.querySelector('.psc-scale-modal .ant-select-selection-search-input') as HTMLInputElement
      if (selectInput) {
        selectInput.focus()
      }
    }, 150)
  }, [open, initialProduct])

  const options = useMemo(() => {
    const map = new Map<number, ScaleProduct>()
    if (initialProduct) map.set(Number(initialProduct.id), initialProduct)
    if (scanned) map.set(Number(scanned.id), scanned)
    for (const p of products) map.set(Number(p.id), p)
    return [...map.values()]
  }, [products, initialProduct, scanned])

  const bottleOptions = useMemo(() => {
    const map = new Map<number, ScaleProduct>()
    for (const p of bottleProducts || []) map.set(Number(p.id), p)
    return [...map.values()]
  }, [bottleProducts])

  const selected = useMemo(
    () => options.find((p) => Number(p.id) === Number(productId)),
    [options, productId]
  )

  const bottle = useMemo(
    () => (isPerfume ? bottleOptions.find((p) => Number(p.id) === Number(bottleId)) : undefined),
    [isPerfume, bottleOptions, bottleId]
  )

  // الباركود اختياري: بلا باركود يُطبع الملصق بالاسم والسعر فقط
  const barcode = String(selected?.barcode || '').trim()
  const unit = String(selected?.unit || (isPerfume ? 'mL' : 'kg'))
  const available = Number(selected?.quantity ?? 0)
  const minQty = Number(selected?.min_quantity ?? 0)
  const qty = Math.max(0, roundQty(Number(qtyStr) || 0))
  const price = Math.max(0, Number(selected?.sale_price ?? 0) || 0)
  // المبلغ للعرض فقط: الكمية × سعر البيع (لا يمكن للكاشير تعديله)
  const amount = Math.round(qty * price * 100) / 100
  const total = amount
  const bottlePrice = Math.max(0, Number(bottle?.sale_price ?? 0) || 0)
  const grandTotal = Math.round((total + (bottle ? bottlePrice : 0)) * 100) / 100
  const labelPriceText = `${fmtMoney(price)} ${currencySymbol()}`
  const overStock = qty > available + 1e-9
  const canAdd = !!selected && qty > 0 && price > 0 && !overStock

  const selectProduct = (id?: number) => {
    setProductId(id)
    setQtyStr('0')
    setActiveField('qty')
    // بعد اختيار منتج من القائمة — التركيز على حقل الكمية (الميزان والعطور)
    if (id != null) focusQty(50)
  }

  /** طباعة ملصق العطر مباشرة على طابعة الملصقات المحلية بلا نافذة إعدادات */
  const printPerfumeLabel = async () => {
    if (!selected) {
      message.warning(t('اختر عطراً أولاً'))
      return
    }
    setLabelPrinting(true)
    try {
      await printProductLabelDirect({
        productId: Number(selected.id),
        data: {
          name: selected.name,
          barcode,
          price,
          priceText: labelPriceText,
          currency: currencySymbol(),
        },
      })
      message.success(t('تمت طباعة ملصق العطر ✓'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشلت الطباعة — تحقق من الطابعة والاتصال'))
    } finally {
      setLabelPrinting(false)
    }
  }

  const appendKey = (k: string) => {
    if (k === 'C') {
      setQtyStr('0')
      return
    }
    if (k === '.') {
      if (!qtyStr.includes('.')) setQtyStr(qtyStr === '' ? '0.' : `${qtyStr}.`)
      return
    }
    if (qtyStr === '0') setQtyStr(k)
    else if (qtyStr.length < 12) setQtyStr(`${qtyStr}${k}`)
  }

  const submit = () => {
    if (!selected) {
      message.warning(t('اختر منتجاً أولاً'))
      return
    }
    if (!(qty > 0)) {
      message.warning(t('أدخل كمية أكبر من صفر'))
      setActiveField('qty')
      return
    }
    if (!(price > 0)) {
      message.warning(t('سعر بيع المنتج غير محدد — حدّده من بطاقة المنتج أولاً'))
      return
    }
    if (overStock) {
      message.warning(t('الكمية غير كافية — المتاح: {qty} {unit}', { qty: fmtQty(available), unit: unitLabel(unit) }))
      return
    }
    if (bottle) {
      const bottlePrice = Number(bottle.sale_price ?? 0) || 0
      if (!(bottlePrice > 0)) {
        message.warning(t('سعر بيع الزجاجة «{name}» غير محدد — حدّده من بطاقة المنتج أولاً', { name: bottle.name }))
        return
      }
      if (Number(bottle.quantity ?? 0) < 1) {
        message.warning(t('لا توجد كمية متاحة من الزجاجة «{name}»', { name: bottle.name }))
        return
      }
    }
    const ok = onConfirm(selected, qty, price, bottle || null)
    if (ok) {
      // صوت نجاح عند إضافة المنتج الموزون (ميزان/عطور) إلى الفاتورة
      playSuccessSound()
      onClose()
    }
  }

  /**
   * زر Enter = «إضافة إلى الفاتورة» من أي مكان في النافذة (ميزان/عطور).
   * لا نتدخّل داخل منتقي البحث: Enter هناك يخص فتح القائمة/اختيار المنتج منها.
   */
  const handleEnterKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    const target = e.target as HTMLElement | null
    if (target?.closest?.('.ant-select')) return
    e.preventDefault()
    // نمنع وصول Enter إلى قارئ الباركود العام في شاشة المبيعات
    e.stopPropagation()
    submit()
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={980}
      centered
      destroyOnHidden
      className="psc-scale-modal"
      title={null}
      closable={false}
      keyboard
    >
      <div className="psc-scale" dir={getI18nLocale() === 'ar' ? 'rtl' : 'ltr'} onKeyDown={handleEnterKey}>
        <div className="psc-scale-head">
          <span className="psc-scale-title">{title}</span>
          <button type="button" className="psc-scale-close" onClick={onClose} aria-label={t('إغلاق')}>
            <CloseOutlined />
          </button>
        </div>

        <div className="psc-scale-body">
          <div className="psc-scale-left">
            <div className="psc-scale-field">
              <label>{t('المنتج (بحث بالاسم أو الباركود)')}</label>
              <div className="psc-scale-select" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Select
                    autoFocus={!initialProduct}
                    showSearch
                    value={productId}
                    onChange={(v) => selectProduct(v)}
                    placeholder={placeholder}
                    optionFilterProp="label"
                    options={options.map((p) => ({
                      value: Number(p.id),
                      label: `${p.name}${p.barcode ? ` — ${p.barcode}` : ''}`,
                    }))}
                    notFoundContent={loading ? t('جارٍ التحميل...') : t('لا توجد منتجات')}
                  />
                </div>
                <div className="psc-scale-actions">
                  <CameraScanCard variant="button" onDetected={scanForProduct} label={t('مسح')} title={t('مسح باركود المنتج بالكاميرا (يحدده تلقائياً)')} />
                  {isPerfume && (
                    <button
                      type="button"
                      className="psc-scale-print"
                      title={
                        !selected
                          ? t('اختر عطراً أولاً')
                          : barcode
                            ? t('طباعة ملصق باركود العطر')
                            : t('طباعة ملصق (بدون باركود)')
                      }
                      aria-label={t('طباعة ملصق العطر')}
                      disabled={labelPrinting}
                      onClick={() => void printPerfumeLabel()}
                    >
                      <PrinterOutlined spin={labelPrinting} />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {isPerfume && selected && !barcode && (
              <div style={{ marginTop: -2, fontSize: 11, fontWeight: 600, color: '#b26a00' }}>
                {t('هذا العطر لا يملك باركود — سيُطبع الملصق بالاسم والسعر فقط.')}
              </div>
            )}

            {isPerfume && (
              <div className="psc-scale-field">
                <label>{t('الزجاجة (تُضاف مع العطر)')}</label>
                <div className="psc-scale-select">
                  <Select
                    allowClear
                    showSearch
                    value={bottleId}
                    onChange={(v) => setBottleId(v)}
                    placeholder={t('ابحث عن زجاجة من قسم الزجاجات...')}
                    optionFilterProp="label"
                    options={bottleOptions.map((p) => ({
                      value: Number(p.id),
                      label: `${p.name}${p.barcode ? ` — ${p.barcode}` : ''}`,
                    }))}
                    notFoundContent={loading ? t('جارٍ التحميل...') : t('لا توجد زجاجات')}
                  />
                </div>
              </div>
            )}

            <div className="psc-scale-grid2">
              <div className="psc-scale-field">
                <label>{t('الوحدة')}</label>
                <div className="psc-scale-value">{unitLabel(unit)}</div>
              </div>
              <div className="psc-scale-field">
                <label>{t('آخر سعر بيع')}</label>
                <div className="psc-scale-value" dir="ltr">{fmtMoney(Number(selected?.sale_price ?? 0))}</div>
              </div>
              <div className="psc-scale-field">
                <label>{t('الحد الأدنى')}</label>
                <div className="psc-scale-value is-warn" dir="ltr">{fmtQty(minQty)}</div>
              </div>
              <div className="psc-scale-field">
                <label>{t('الكمية المتاحة')}</label>
                <div className="psc-scale-value is-ok" dir="ltr">{fmtQty(available)}</div>
              </div>
            </div>

            {isPerfume ? (
              <div className="psc-scale-gallery">
                <div className={`psc-scale-half${selected?.image_path ? ' has-image' : ''}`}>
                  <span className="psc-scale-half-title">{t('العطر — بالحجم')}</span>
                  <div className="psc-scale-half-img">
                    <Spin spinning={!!loading}>
                      {selected?.image_path ? (
                        <img src={selected.image_path} alt={selected.name} />
                      ) : (
                        <span className="psc-scale-half-ph">🧴</span>
                      )}
                    </Spin>
                  </div>
                  <div className="psc-scale-half-foot">
                    <b>{selected?.name || t('لم يُحدَّد عطر')}</b>
                    {selected && <small>{fmtMoney(price)} {t('د.ج')} / {unitLabel(unit)}</small>}
                  </div>
                </div>

                <div className={`psc-scale-half${bottle?.image_path ? ' has-image' : ''}`}>
                  <span className="psc-scale-half-title">{t('الزجاجة')}</span>
                  <div className="psc-scale-half-img">
                    <Spin spinning={!!loading}>
                      {bottle?.image_path ? (
                        <img src={bottle.image_path} alt={bottle.name} />
                      ) : (
                        <span className="psc-scale-half-ph">🧴</span>
                      )}
                    </Spin>
                  </div>
                  <div className="psc-scale-half-foot">
                    <b>{bottle?.name || t('لم تُحدَّد زجاجة')}</b>
                    {bottle && <small>{fmtMoney(Number(bottle.sale_price ?? 0))} {t('د.ج')}</small>}
                  </div>
                </div>
              </div>
            ) : (
              <div className={`psc-scale-photo${selected?.image_path ? ' has-image' : ''}`}>
                <Spin spinning={!!loading}>
                  {selected?.image_path ? (
                    <img src={selected.image_path} alt={selected.name} />
                  ) : (
                    <span className="psc-scale-photo-ph">{photoEmoji}</span>
                  )}
                </Spin>
              </div>
            )}
          </div>

          <div className="psc-scale-right">
            <div className={`psc-scale-cell is-qty${activeField === 'qty' ? ' is-active' : ''}`} onClick={() => setActiveField('qty')}>
              <label>{t('الكمية التي أخذها الزبون ({unit})', { unit: unitLabel(unit) })}</label>
              <input
                ref={qtyInputRef}
                className="psc-scale-input"
                inputMode="decimal"
                value={qtyStr}
                onFocus={() => setActiveField('qty')}
                onChange={(e) => setQtyStr(onlyDecimal(e.target.value))}
                onKeyDown={(e) => {
                  // أحرف الكمية لا تُمرَّر إلى قارئ الباركود العام بشاشة المبيعات؛
                  // و Enter يُعالجه الحاوية (إضافة إلى الفاتورة).
                  if (e.key !== 'Enter') e.stopPropagation()
                }}
              />
            </div>

            <div className="psc-scale-cell is-price">
              <label>{t('سعر البيع (د.ج / {unit}) — ثابت', { unit: unitLabel(unit) })}</label>
              <div className="psc-scale-calc" dir="ltr">{fmtMoney(price)}</div>
            </div>

            <div className="psc-scale-cell is-calc">
              <label>{t('المبلغ (د.ج) — يُحسب تلقائياً')}</label>
              <div className="psc-scale-calc" dir="ltr">{fmtMoney(amount)}</div>
            </div>

            <div className="psc-scale-total">
              <span>{t('المجموع')}</span>
              <b dir="ltr">{fmtMoney(grandTotal)} <small>{t('د.ج')}</small></b>
              {bottle && <em className="is-bottle">{t('+ زجاجة: {amount} د.ج', { amount: fmtMoney(bottlePrice) })}</em>}
              {overStock && <em className="is-error">{t('يتجاوز المتاح ({qty})', { qty: fmtQty(available) })}</em>}
            </div>

            <div className="psc-scale-keypad" dir="ltr">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '.'].map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`psc-scale-key${k === 'C' ? ' is-clear' : ''}`}
                  onClick={() => appendKey(k)}
                >
                  {k}
                </button>
              ))}
            </div>

            <button type="button" className="psc-scale-add" disabled={!canAdd} onClick={submit}>
              <ShoppingCartOutlined />
              <span>{t('إضافة إلى الفاتورة')}</span>
              <kbd>Enter</kbd>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
