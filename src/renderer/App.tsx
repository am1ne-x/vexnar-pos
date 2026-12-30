import React, { useEffect, useMemo, useState } from 'react'
import { ConfigProvider, App as AntApp, theme as antdTheme } from 'antd'
import type { ThemeConfig } from 'antd'
import arEG from 'antd/locale/ar_EG'
import frFR from 'antd/locale/fr_FR'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import dayjs from 'dayjs'
import 'dayjs/locale/ar'
import 'dayjs/locale/fr'
import { AppRoutes } from './routes'
import { PhoneIntro } from './components/phone/PhoneIntro'
import { TrialNotice } from './components/trial/TrialNotice'
import { LegacyImportGate } from './components/legacyImport/LegacyImportGate'
import { theme } from './styles/theme'
import './styles/global.css'
import './styles/mobile.css'
import './styles/web-mobile.css'
import { useConnection } from './hooks/useConnection'
import { installArabicDigitFix } from './utils/digits'
import { api, clearAuthSession } from './api/client'
import { useLocaleStore, syncLocaleFromSettings } from './stores/localeStore'
import { useSettingsStore, readSetting } from './stores/settingsStore'
import { useAuthStore } from './stores/authStore'
import { t } from '../common/i18n'
import {
  DEFAULT_PRODUCTS_PARAMS,
  SUPPLIERS_PARAMS,
  CUSTOMERS_PARAMS,
  categoriesQueryOptions,
  customersQueryOptions,
  productsQueryOptions,
  suppliersQueryOptions,
} from './hooks/useProducts'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 5 * 60 * 1000, // 5 دقائق — البيانات تُعرض فوراً عند التنقل بين الصفحات بدون إعادة جلب
      gcTime: 10 * 60 * 1000, // 10 دقائق في الكاش قبل الحذف
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
    mutations: {
      retry: 0,
    },
  },
})

const ConnectionWrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  useConnection()
  return <>{children}</>
}

export default function App() {
  const locale = useLocaleStore((s) => s.locale)
  const settings = useSettingsStore((s) => s.settings)
  const refreshSettings = useSettingsStore((s) => s.refresh)
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const [systemDark, setSystemDark] = useState(false)

  // متابعة تفضيل النظام للوضع الداكن (عند اختيار «حسب النظام»)
  useEffect(() => {
    try {
      const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
      if (!mq) return
      setSystemDark(mq.matches)
      const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches)
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    } catch {
      return
    }
  }, [])

  // تحميل الإعدادات العامة بعد الإقلاع (تعمل قبل تسجيل الدخول) + عند تغييرها من أي نافذة
  useEffect(() => {
    let cancelled = false
    let attempts = 0
    const run = () => {
      void refreshSettings()
        .then((s) => {
          if (cancelled) return
          const value = s.language ?? s.app_language ?? s.lang
          if (value !== undefined) syncLocaleFromSettings(value)
        })
        .catch(() => {
          // قاعدة البيانات قد لا تكون جاهزة بعد عند الإقلاع — نعيد المحاولة بهدوء
          if (!cancelled && attempts < 6) {
            attempts += 1
            window.setTimeout(run, 1500)
          }
        })
    }
    run()
    return () => {
      cancelled = true
    }
  }, [refreshSettings])

  useEffect(() => {
    const win = window as unknown as {
      api?: { app?: { onSettingsChange?: (cb: () => void) => () => void } }
    }
    const unsubscribe = win.api?.app?.onSettingsChange?.(() => {
      void refreshSettings().catch(() => {})
    })
    return () => unsubscribe?.()
  }, [refreshSettings])

  // ترقية الجلسات القديمة: الدور لم يكن محفوظاً سابقاً — نجلبه مرة واحدة من الخادم
  useEffect(() => {
    if (!isAuthenticated) return
    const current = useAuthStore.getState().user
    if (!current || current.role) return
    void api.auth
      .me(current.username)
      .then((row) => {
        const data = row as { role?: 'admin' | 'cashier' | 'manager'; display_name?: string } | null
        if (data?.role) {
          useAuthStore.getState().setUser({
            ...current,
            role: data.role,
            displayName: data.display_name || current.displayName,
          })
        }
      })
      .catch(() => {})
  }, [isAuthenticated])

  const uiTheme = String(settings.ui_theme ?? 'light')
  const dark = uiTheme === 'dark' || (uiTheme === 'system' && systemDark)
  const primaryColor = String(settings.ui_primary_color ?? '#7c3aed')
  const fontSize = Number(settings.ui_font_size ?? 14)
  const compact = String(settings.ui_density ?? 'comfortable') === 'compact'
  const idleMinutes = Number(settings.app_idle_lock_minutes ?? 0)

  // القفل التلقائي بعد خمول: يسجّل الخروج ويمسح التوكن عند تجاوز المدة
  useEffect(() => {
    if (!isAuthenticated || !Number.isFinite(idleMinutes) || idleMinutes <= 0) return
    let timer: number | undefined
    const logout = () => {
      clearAuthSession()
      useAuthStore.getState().logout()
    }
    const reset = () => {
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(logout, idleMinutes * 60_000)
    }
    const events: Array<keyof WindowEventMap> = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel']
    events.forEach((event) => window.addEventListener(event, reset, { passive: true }))
    reset()
    return () => {
      if (timer) window.clearTimeout(timer)
      events.forEach((event) => window.removeEventListener(event, reset))
    }
  }, [isAuthenticated, idleMinutes])

  useEffect(() => {
    try {
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
      document.documentElement.style.setProperty('--app-primary', primaryColor)
    } catch {
      /* ignore */
    }
  }, [dark, primaryColor])

  const dynamicTheme = useMemo<ThemeConfig>(() => {
    const fontFamily =
      locale === 'ar' ? 'Tajawal, Cairo, "Segoe UI", sans-serif' : '"Segoe UI", Tahoma, Arial, sans-serif'
    const baseToken = {
      ...theme.token,
      colorPrimary: primaryColor,
      colorInfo: primaryColor,
      fontSize: Number.isFinite(fontSize) && fontSize >= 10 ? fontSize : 14,
      controlHeight: compact ? 32 : 36,
      fontFamily,
    }
    if (dark) {
      return {
        algorithm: antdTheme.darkAlgorithm,
        token: {
          ...baseToken,
          colorBgBase: '#14121c',
          colorBgContainer: '#1c1927',
          colorBorderSecondary: '#2c2740',
        },
        components: {
          Layout: { bodyBg: '#120f1a', headerBg: '#1c1927', siderBg: '#1c1927' },
          Menu: { itemSelectedBg: 'rgba(124,58,237,0.25)' },
          Table: { headerColor: '#e6ddff', rowHoverBg: '#241f33' },
        },
      }
    }
    return {
      ...theme,
      algorithm: antdTheme.defaultAlgorithm,
      token: baseToken,
    }
  }, [dark, primaryColor, fontSize, compact, locale])

  // ضبط لغة dayjs حسب لغة البرنامج
  useEffect(() => {
    dayjs.locale(locale === 'ar' ? 'ar' : 'fr')
  }, [locale])

  // عنوان النافذة: «Vexnar» للنافذة الرئيسية، وعنوان القسم للنوافذ المستقلة
  useEffect(() => {
    try {
      const standalone = new URLSearchParams(window.location.search).get('standalone')
      const key = standalone === 'pos'
        ? 'نقطة البيع - المبيعات'
        : standalone === 'reports'
          ? 'التقارير'
          : standalone === 'settings'
            ? 'الإعدادات - Vexnar'
            : 'Vexnar'
      document.title = t(key)
    } catch {
      document.title = t('Vexnar')
    }
  }, [locale])

  // نوافذ الأقسام المستقلة (المبيعات/التقارير) لا تحتاج تحميلاً مسبقاً عاماً،
  // لأنها تجلب بياناتها بنفسها — تجنّب طلبات مكررة تبطئ فتحها.
  const isStandaloneWindow = (() => {
    try {
      return new URLSearchParams(window.location.search).has('standalone')
    } catch {
      return false
    }
  })()

  // إصلاح عام: قبول الأرقام العربية (٠-٩) من لوحة المفاتيح العربية في كل الحقول
  // (نصية ورقمية) بتحويلها تلقائياً إلى 0-9 — راجع utils/digits.ts
  useEffect(() => installArabicDigitFix(), [])

  // تحميل مسبق للبيانات الأساسية عند تشغيل البرنامج — تظهر فوراً عند الانتقال لأي صفحة
  // ملاحظة: يجب استخدام نفس مصانع الاستعلامات (نفس queryKey + نفس queryFn) التي تستخدمها
  // الصفحات، وإلا خزّن التحميل المسبق شكل بيانات مختلفاً وتسبب في شاشة بيضاء.
  useEffect(() => {
    // لا نُسبق تحميل البيانات قبل تسجيل الدخول: كان يطلق 4 طلبات/استعلامات
    // أثناء ظهور شاشة الدخول فيزاحم فتح البرنامج. تبدأ بعد الدخول فقط.
    if (isStandaloneWindow || !isAuthenticated) return
    void Promise.all([
      queryClient.prefetchQuery(categoriesQueryOptions()),
      queryClient.prefetchQuery(suppliersQueryOptions(SUPPLIERS_PARAMS)),
      queryClient.prefetchQuery(customersQueryOptions(CUSTOMERS_PARAMS)),
      queryClient.prefetchQuery(productsQueryOptions(DEFAULT_PRODUCTS_PARAMS)),
    ])
  }, [isStandaloneWindow, isAuthenticated])

  // اختصار عام واحد: Alt+H للصفحة الرئيسية فقط
  // (تم حذف اختصارات الأقسام نهائيًا: المبيعات، المنتجات، المخزون، المشتريات،
  //  الموردون، الزبائن، التقارير، المصاريف، الإعدادات)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault()
        window.location.hash = '#/'
        // MemoryRouter لا يقرأ hash، نستخدم navigate عبر custom event
        window.dispatchEvent(new CustomEvent('app:navigate', { detail: '/' }))
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  return (
    <QueryClientProvider client={queryClient}>
      <ConfigProvider
        direction={locale === 'ar' ? 'rtl' : 'ltr'}
        locale={locale === 'ar' ? arEG : frFR}
        theme={dynamicTheme}
      >
        <AntApp>
          <TrialNotice />
          <ConnectionWrapper>
            <LegacyImportGate>
              <AppRoutes />
            </LegacyImportGate>
          </ConnectionWrapper>
          <PhoneIntro />
        </AntApp>
      </ConfigProvider>
    </QueryClientProvider>
  )
}
