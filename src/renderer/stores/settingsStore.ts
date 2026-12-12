import { create } from 'zustand'
import { api } from '../api/client'
import { getI18nLocale, translate } from '../../common/i18n'
import {
  SETTING_MAP,
  buildSettingsMap,
  coerceSettingValue,
  getSettingDefaults,
} from '../../common/settings/registry'

interface SettingsState {
  settings: Record<string, unknown>
  loading: boolean
  loaded: boolean
  setSettings: (s: Record<string, unknown>) => void
  setLoading: (v: boolean) => void
  refresh: () => Promise<Record<string, unknown>>
}

/** خريطة الإعدادات الكاملة مع الافتراضيات — تُستخدم قبل التحميل أيضاً. */
export const defaultSettings = buildSettingsMap(getSettingDefaults())

/** مفاتيح ليست في سجل الإعدادات لكن تحتاجها الواجهة (قوالب الطباعة) */
const EXTRA_SETTING_KEYS = ['invoice_template', 'label_template', 'invoice_fields'] as const

/** buildSettingsMap يُسقط المفاتيح خارج السجل — نُعيد قوالب الطباعة إليها */
function withExtraSettings(map: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  for (const key of EXTRA_SETTING_KEYS) {
    if (source[key] !== undefined) map[key] = source[key]
  }
  return map
}

export const useSettingsStore = create<SettingsState>((set, getState) => ({
  settings: { ...defaultSettings },
  loading: false,
  loaded: false,
  setSettings: (settings) =>
    set({ settings: withExtraSettings(buildSettingsMap({ ...getState().settings, ...settings }), { ...getState().settings, ...settings }), loaded: true }),
  setLoading: (loading) => set({ loading }),
  refresh: async () => {
    set({ loading: true })
    try {
      const raw = (await api.settings.getPublic()) as
        | { merged?: Record<string, unknown>; data?: Record<string, unknown> }
        | Record<string, unknown>
      const record = raw as Record<string, unknown>
      const merged = (record?.merged || record?.data || record || {}) as Record<string, unknown>
      const next = withExtraSettings(buildSettingsMap({ ...getState().settings, ...merged }), merged)
      // اللغة وملفات الفاتورة ليست مفاتيح في سجل الإعدادات، لذا buildSettingsMap
      // تُسقطها. نُعيد اللغة هنا حتى يستطيع App مزامنة لغة قاعدة البيانات عند الإقلاع
      // (كانت syncLocaleFromSettings لا تُستدعى أبداً لأن s.language دائماً undefined).
      const language = merged.language ?? merged.app_language ?? merged.lang
      const result = language !== undefined ? { ...next, language } : next
      set({ settings: result, loaded: true })
      return result
    } finally {
      set({ loading: false })
    }
  },
}))

/** قراءة إعداد واحد من الخريطة مع تطبيعه حسب السجل. */
export function readSetting<T = unknown>(settings: Record<string, unknown>, key: string, fallback?: T): T {
  const def = SETTING_MAP[key]
  if (!def) return (settings[key] as T) ?? (fallback as T)
  return coerceSettingValue(def, settings[key] ?? def.default) as T
}

/** قراءة إعداد من المخزن خارج مكوّن React (مثلاً داخل دالة). */
export function getSetting(key: string, fallback?: unknown): unknown {
  return readSetting(useSettingsStore.getState().settings, key, fallback)
}

/** رمز العملة الحالي (للنصوص الثابتة في الواجهة) — يتبع لغة البرنامج عند القيمة الافتراضية. */
export function currencySymbol(): string {
  const raw = readSetting<string>(useSettingsStore.getState().settings, 'currency', 'دج')
  return raw === 'دج' ? translate(getI18nLocale(), 'دج') : raw
}
