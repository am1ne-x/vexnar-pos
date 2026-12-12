import { describe, expect, it } from 'vitest'
import {
  PUBLIC_SETTING_KEYS,
  SETTINGS,
  SETTING_MAP,
  buildSettingsMap,
  coerceSettingValue,
  getSettingDefaults,
  settingsByGroup,
} from '../../src/common/settings/registry'

describe('سجل الإعدادات المركزي', () => {
  it('لا يحتوي على مفاتيح مكررة', () => {
    const keys = SETTINGS.map((def) => def.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('يبني خريطة كاملة بالقيم الافتراضية', () => {
    const map = buildSettingsMap({})
    for (const def of SETTINGS) {
      expect(map[def.key]).toEqual(def.default)
    }
    expect(Object.keys(getSettingDefaults()).length).toBe(SETTINGS.length)
  })

  it('يطبّع القيم القادمة كنصوص من قاعدة البيانات', () => {
    expect(coerceSettingValue(SETTING_MAP.sales_auto_print, 'true')).toBe(true)
    expect(coerceSettingValue(SETTING_MAP.sales_auto_print, '0')).toBe(false)
    expect(coerceSettingValue(SETTING_MAP.currency_decimals, '7')).toBe(3)
    expect(coerceSettingValue(SETTING_MAP.ui_theme, 'neon')).toBe('light')
    expect(coerceSettingValue(SETTING_MAP.ui_primary_color, '#ABCDEF')).toBe('#abcdef')
    expect(coerceSettingValue(SETTING_MAP.maintenance_log_retention_days, '99999')).toBe(3650)
    expect(coerceSettingValue(SETTING_MAP.sales_max_discount_percent, '150')).toBe(100)
  })

  it('يحتوي على كل مجموعات الواجهة', () => {
    for (const group of ['store', 'sales', 'inventory', 'alerts', 'invoice', 'appearance', 'system', 'security'] as const) {
      expect(settingsByGroup(group).length).toBeGreaterThan(0)
    }
  })

  it('القراءة العامة لا تشمل أي إعداد حساس', () => {
    for (const key of ['dbPassword', 'dbHost', 'dbUser', 'security_password_min_length']) {
      expect(PUBLIC_SETTING_KEYS.has(key)).toBe(false)
    }
    // لكنها تشمل ما تحتاجه الواجهة فعلاً
    for (const key of ['currency', 'ui_theme', 'sales_auto_print']) {
      expect(PUBLIC_SETTING_KEYS.has(key)).toBe(true)
    }
  })
})
