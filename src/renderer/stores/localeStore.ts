import { create } from 'zustand'
import { normalizeLocale, setI18nLocale, type Locale } from '../../common/i18n'

/**
 * لغة البرنامج — تُحفظ محلياً للعرض الفوري، وتُزامن مع قاعدة البيانات.
 * تغيير اللغة يُطبّق على كل النوافذ المفتوحة عبر BroadcastChannel وstorage.
 */

const STORAGE_KEY = 'app_language'
const CHANNEL_NAME = 'cosmetic-language'

interface LocaleState {
  locale: Locale
  setLocale: (locale: Locale, options?: { broadcast?: boolean; persist?: boolean }) => void
}

function readStoredLocale(): Locale {
  try {
    return normalizeLocale(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return 'ar'
  }
}

/** تطبيق اللغة على مستند الصفحة (الاتجاه + اللغة + الخط) */
export function applyDocumentLocale(locale: Locale): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.lang = locale
  root.dir = locale === 'ar' ? 'rtl' : 'ltr'
  root.dataset.lang = locale
  document.body?.classList.toggle('locale-fr', locale === 'fr')
  document.body?.classList.toggle('locale-ar', locale === 'ar')
}

let channel: BroadcastChannel | null = null

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  if (!channel) {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME)
    } catch {
      channel = null
    }
  }
  return channel
}

function persistLocale(locale: Locale): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, locale)
  } catch {
    /* تجاهل */
  }
}

function broadcastLocale(locale: Locale): void {
  try {
    getChannel()?.postMessage(locale)
  } catch {
    /* تجاهل */
  }
}

export const useLocaleStore = create<LocaleState>((set) => ({
  locale: readStoredLocale(),
  setLocale: (locale, options) => {
    const next = normalizeLocale(locale)
    setI18nLocale(next)
    applyDocumentLocale(next)
    if (options?.persist !== false) persistLocale(next)
    if (options?.broadcast !== false) broadcastLocale(next)
    set({ locale: next })
  },
}))

/**
 * تهيئة اللغة عند الإقلاع — تُستدعى مرة واحدة قبل/أثناء أول رسم.
 * ترجع اللغة المطبقة حتى يستطيع App استخدامها مباشرة.
 */
export function initLocale(): Locale {
  const locale = useLocaleStore.getState().locale
  setI18nLocale(locale)
  applyDocumentLocale(locale)

  if (typeof window !== 'undefined') {
    // رسائل النوافذ الأخرى (نافذة المبيعات/التقارير المستقلة)
    try {
      getChannel()?.addEventListener('message', (event) => {
        const next = normalizeLocale(event.data)
        if (next === useLocaleStore.getState().locale) return
        useLocaleStore.getState().setLocale(next, { broadcast: false, persist: false })
      })
    } catch {
      /* المتصفح لا يدعم BroadcastChannel */
    }

    // البث المباشر من العملية الرئيسية (أكثر موثوقية من BroadcastChannel داخل Electron)
    try {
      const bridge = (window as unknown as { api?: { app?: { onLanguageChange?: (cb: (value: string) => void) => () => void } } }).api
      bridge?.app?.onLanguageChange?.((value) => {
        const next = normalizeLocale(value)
        if (next === useLocaleStore.getState().locale) return
        useLocaleStore.getState().setLocale(next, { broadcast: false, persist: true })
      })
    } catch {
      /* القناة غير متاحة */
    }

    // احتياط: تغيير localStorage من نافذة أخرى
    window.addEventListener('storage', (event) => {
      if (event.key !== STORAGE_KEY) return
      const next = normalizeLocale(event.newValue)
      if (next === useLocaleStore.getState().locale) return
      useLocaleStore.getState().setLocale(next, { broadcast: false, persist: false })
    })
  }

  return locale
}

/** مزامنة اللغة القادمة من إعدادات قاعدة البيانات */
export function syncLocaleFromSettings(value: unknown): Locale {
  const next = normalizeLocale(value)
  const current = useLocaleStore.getState().locale
  if (next !== current) {
    useLocaleStore.getState().setLocale(next, { broadcast: true, persist: true })
  } else {
    setI18nLocale(next)
    applyDocumentLocale(next)
  }
  return next
}
