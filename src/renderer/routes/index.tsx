import React, { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { BrowserRouter, MemoryRouter, Routes, Route, Navigate, Outlet, useNavigate } from 'react-router-dom'
import { Button, Result, Spin } from 'antd'
import { TopNav } from '../components/layout/TopNav'
import { SettingsGate } from '../components/settings/SettingsGate'
import { api, isWebMode } from '../api/client'
import { isStandalonePos, isStandaloneReports, isStandaloneSettings } from '../utils/posWindow'
import { useAuthStore, isAdminUser } from '../stores/authStore'
import { useSettingsStore, readSetting } from '../stores/settingsStore'
import { t } from '../../common/i18n'
import Home from '../pages/Home'

// تحميل كسول للصفحات — يقلص حزمة البداية (Bundle) ويجعل كل نافذة تُفتح أسرع
const POS = lazy(() => import('../pages/POS'))
const Reports = lazy(() => import('../pages/Reports'))
const Products = lazy(() => import('../pages/Products'))
const Categories = lazy(() => import('../pages/Categories'))
const Stock = lazy(() => import('../pages/Stock'))
const Purchases = lazy(() => import('../pages/Purchases'))
const Suppliers = lazy(() => import('../pages/Suppliers'))
const Customers = lazy(() => import('../pages/Customers'))
const Expenses = lazy(() => import('../pages/Expenses'))
const Settings = lazy(() => import('../pages/Settings'))
const InvoiceSettings = lazy(() => import('../pages/InvoiceSettings'))
const Returns = lazy(() => import('../pages/Returns'))
const Login = lazy(() => import('../pages/Login'))

// الدخول العام ملغى — البرنامج يفتح مباشرة (بما فيه قسم التقارير)
// نافذة المبيعات المستقلة (?standalone=pos): تعرض قسم المبيعات فقط بدون شريط التنقل
// نافذة التقارير المستقلة (?standalone=reports): تعرض قسم التقارير فقط بدون شريط التنقل
// نافذة الإعدادات المستقلة (?standalone=settings): تعرض قسم الإعدادات فقط بدون شريط التنقل
// نسخة الهاتف/المتصفح لا تتضمن قسم الإعدادات إطلاقاً (يبقى في برنامج الحاسوب فقط)
const webMode = isWebMode()
const standaloneSettings = !webMode && isStandaloneSettings()
const standalonePos = !standaloneSettings && isStandalonePos()
const standaloneReports = !standaloneSettings && isStandaloneReports()
const standalone = standalonePos || standaloneReports || standaloneSettings
const standaloneHome = standaloneSettings ? '/settings' : standaloneReports ? '/reports' : '/pos'

/** عنصر بديل أثناء تحميل كود الصفحة — يمنع شاشة فارغة */
const PageLoading: React.FC = () => (
  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: 320 }}>
    <Spin size="large" />
  </div>
)

/** شاشة رفض الوصول — الإعدادات للمدير فقط */
const AdminOnly: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const user = useAuthStore((s) => s.user)
  const navigate = useNavigate()
  if (!isAdminUser(user)) {
    return (
      <Result
        status="403"
        title={t('هذا القسم للمدير فقط')}
        subTitle={t('الإعدادات متاحة لحساب المدير فقط. تواصل مع المدير إن كنت تحتاج تعديلاً.')}
        extra={<Button type="primary" onClick={() => navigate('/')}>{t('العودة للرئيسية')}</Button>}
      />
    )
  }
  return <>{children}</>
}

/** الإعدادات محمية بكلمة مرور: تُطلب في كل مرة يدخل المستخدم القسم. */
const SettingsGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [unlocked, setUnlocked] = useState(false)
  useEffect(() => api.settings.onLock(() => setUnlocked(false)), [])
  if (!unlocked) return <SettingsGate onUnlock={() => setUnlocked(true)} />
  return <>{children}</>
}

/** مسار الإعدادات: للمدير فقط + بوابة كلمة المرور */
const SettingsRoute: React.FC = () => (
  <AdminOnly>
    <SettingsGuard>
      <Settings />
    </SettingsGuard>
  </AdminOnly>
)

/**
 * تخطيط قسم الإعدادات: بوابة كلمة مرور واحدة تحمي صفحة الإعدادات
 * وصفحة الفاتورة والملصقات معاً، فلا تُطلب الكلمة مرتين عند التنقل بينهما.
 */
const SettingsLayout: React.FC = () => (
  <AdminOnly>
    <SettingsGuard>
      <Outlet />
    </SettingsGuard>
  </AdminOnly>
)

const LayoutRoutes: React.FC = () => (
  <>
    {!standalone && <TopNav />}
    <Suspense fallback={<PageLoading />}>
      <Routes>
        <Route
          path="/"
          element={
            standalone ? (
              standaloneSettings ? <SettingsRoute /> : standaloneReports ? <Reports /> : <POS />
            ) : (
              <Home />
            )
          }
        />
        <Route
          path="/home"
          element={
            standalone ? (
              standaloneSettings ? <SettingsRoute /> : standaloneReports ? <Reports /> : <POS />
            ) : (
              <Home />
            )
          }
        />
        <Route path="/pos" element={<POS />} />
        <Route path="/products" element={<Products />} />
        <Route path="/categories" element={<Categories />} />
        <Route path="/stock" element={<Stock />} />
        <Route path="/purchases" element={<Purchases />} />
        <Route path="/suppliers" element={<Suppliers />} />
        <Route path="/customers" element={<Customers />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/expenses" element={<Expenses />} />
        {!webMode && (
          <Route element={<SettingsLayout />}>
            <Route path="/settings" element={<Settings />} />
            <Route path="/settings/invoice" element={<InvoiceSettings />} />
          </Route>
        )}
        <Route path="/returns" element={<Returns />} />
        <Route path="*" element={<Navigate to={standalone ? standaloneHome : '/'} replace />} />
      </Routes>
    </Suspense>
  </>
)

// البرنامج محمي بكلمة سر: أي مسار غير مسجَّل الدخول يُحوَّل إلى /login
// (استثناء: قسم المبيعات مفتوح بدون تسجيل دخول — راجع PosRoute أدناه)
const LoginRoute: React.FC = () => {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  if (isAuthenticated) return <Navigate to="/" replace />
  return <Login />
}

const ProtectedLayout: React.FC = () => {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  if (!isAuthenticated) return <Navigate to="/login" replace />
  return <LayoutRoutes />
}

// قسم المبيعات مفتوح بدون تسجيل دخول: الكاشير لا يُطلب منه اسم مستخدم ولا كلمة مرور.
// داخل النافذة الرئيسية بعد تسجيل الدخول يُعرض ضمن التخطيط المعتاد (مع شريط التنقل)،
// أما في نافذة المبيعات المستقلة أو لغير المسجّلين فيُعرض المبيعات وحدها دون شريط تنقّل.
const PosRoute: React.FC = () => {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  // نسخة الهاتف/المتصفح: لا تُفتح المبيعات بلا تسجيل دخول (خلافًا لنافذة الكاشير على الحاسوب)
  if (isWebMode() && !isAuthenticated) return <Navigate to="/login" replace />
  // داخل النافذة الرئيسية (بعد تسجيل الدخول) نعرض شريط التنقل + قسم المبيعات مباشرةً.
  // لا نستخدم <LayoutRoutes /> هنا: توجيهه الداخلي المُتداخل لا يطابق /pos
  // (يُعرض الصفحة الرئيسية بدلاً من المبيعات) — يُلاحظ على الهاتف حيث تنتقل المبيعات داخل نفس التبويب.
  if (isAuthenticated && !standalone) {
    return (
      <>
        <TopNav />
        <Suspense fallback={<PageLoading />}>
          <POS />
        </Suspense>
      </>
    )
  }
  return (
    <Suspense fallback={<PageLoading />}>
      <POS />
    </Suspense>
  )
}

/** ينتقل للشاشة الافتتاحية المختارة في الإعدادات مرة واحدة بعد تحميلها */
const StartPageRedirect: React.FC = () => {
  const navigate = useNavigate()
  const loaded = useSettingsStore((s) => s.loaded)
  const startPage = useSettingsStore((s) => readSetting<string>(s.settings, 'app_start_page', 'home'))
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated)
  const done = useRef(false)
  useEffect(() => {
    if (done.current || !loaded || !isAuthenticated || standalone) return
    done.current = true
    if (startPage === 'pos') navigate('/pos')
  }, [loaded, startPage, isAuthenticated, navigate])
  return null
}

/**
 * في الويب نستخدم BrowserRouter حتى تعمل الروابط المباشرة (‎/products) وإعادة تحميل الصفحة،
 * وفي Electron نبقى على MemoryRouter لأن التطبيق يُحمّل من file:// ولا خادم لتوجيه المسارات.
 */
const AppRouter: React.FC<{ children: React.ReactNode }> = ({ children }) =>
  isWebMode()
    ? <BrowserRouter>{children}</BrowserRouter>
    : <MemoryRouter initialEntries={[standalone ? standaloneHome : '/']}>{children}</MemoryRouter>

export const AppRoutes: React.FC = () => {
  return (
    <AppRouter>
      <StartPageRedirect />
      <Suspense fallback={<PageLoading />}>
        <Routes>
          <Route path="/login" element={<LoginRoute />} />
          <Route path="/pos" element={<PosRoute />} />
          <Route
            path="/*"
            element={<ProtectedLayout />}
          />
        </Routes>
      </Suspense>
    </AppRouter>
  )
}
