import { describe, expect, it } from 'vitest'
import {
  normalizeZoom,
  zoomIn,
  zoomOut,
  ZOOM_DEFAULT,
  ZOOM_MAX,
  ZOOM_MIN,
} from '../../src/common/utils/zoom'

/**
 * منطق تكبير/تصغير الواجهة: حدود 70%–150% بخطوات 10%، وأي قيمة غير صالحة = 100%.
 */
describe('normalizeZoom', () => {
  it('يقصّ القيم خارج المدى', () => {
    expect(normalizeZoom(0.2)).toBe(ZOOM_MIN)
    expect(normalizeZoom(0.7)).toBe(0.7)
    expect(normalizeZoom(3)).toBe(ZOOM_MAX)
    expect(normalizeZoom(1.5)).toBe(1.5)
  })

  it('يقرّب إلى أقرب خطوة 10%', () => {
    expect(normalizeZoom(1.04)).toBe(1)
    expect(normalizeZoom(1.06)).toBe(1.1)
    expect(normalizeZoom(0.84)).toBe(0.8)
    expect(normalizeZoom(1.44)).toBe(1.4)
  })

  it('يعيد 100% للقيم غير الصالحة', () => {
    expect(normalizeZoom(Number.NaN)).toBe(ZOOM_DEFAULT)
    expect(normalizeZoom(Number.POSITIVE_INFINITY)).toBe(ZOOM_DEFAULT)
    expect(normalizeZoom('1.2')).toBe(ZOOM_DEFAULT)
    expect(normalizeZoom(null)).toBe(ZOOM_DEFAULT)
    expect(normalizeZoom(undefined)).toBe(ZOOM_DEFAULT)
  })
})

describe('zoomIn/zoomOut', () => {
  it('يزيد وينقص بخطوة واحدة', () => {
    expect(zoomIn(1)).toBe(1.1)
    expect(zoomOut(1)).toBe(0.9)
    expect(zoomIn(0.7)).toBe(0.8)
  })

  it('لا يتجاوز الحدين', () => {
    expect(zoomIn(ZOOM_MAX)).toBe(ZOOM_MAX)
    expect(zoomOut(ZOOM_MIN)).toBe(ZOOM_MIN)
  })
})
