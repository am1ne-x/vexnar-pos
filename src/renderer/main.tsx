import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles/global.css'
import { ensureLoginRequired } from './utils/appLaunch'
import { initLocale } from './stores/localeStore'

// يُضاف فقط في المتصفح/الهاتف — Electron يوفّر window.api فلا يتأثر الديسكتوب إطلاقاً
const isWebMode = !(window as unknown as { api?: unknown }).api
if (isWebMode) document.documentElement.classList.add('web-mode')

/**
 * نتحقق أولاً من أن هذا تشغيل جديد للبرنامج (وليس تحديثاً للصفحة)،
 * فنمسح الجلسة السابقة ونعرض صفحة تسجيل الدخول قبل رسم أي شيء من التطبيق.
 */
async function bootstrap(): Promise<void> {
  // طبّق اللغة المحفوظة قبل أول رسم لمنع وميض العربية عند استخدام الفرنسية
  initLocale()
  await ensureLoginRequired()
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  )
}

void bootstrap()
