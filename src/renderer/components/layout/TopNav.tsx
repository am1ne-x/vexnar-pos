import React, { useState } from 'react'
import {
  HomeOutlined,
  DollarOutlined,
  AppstoreOutlined,
  BankOutlined,
  ShoppingCartOutlined,
  CarOutlined,
  TeamOutlined,
  BarChartOutlined,
  WalletOutlined,
  SettingOutlined,
  SearchOutlined,
  ShoppingOutlined,
  MenuOutlined,
  LogoutOutlined,
} from '@ant-design/icons'
import { Drawer, Modal, message } from 'antd'
import { useNavigate, useLocation } from 'react-router-dom'
import { openSalesWindow, openReportsWindow, openSettingsWindow } from '../../utils/posWindow'
import { ZoomControl } from '../common/ZoomControl'
import logoMark from '../../assets/logo-mark.png'
import { useAuthStore, isAdminUser } from '../../stores/authStore'
import { clearAuthSession, isWebMode } from '../../api/client'
import { getI18nLocale } from '../../../common/i18n'
import { t } from '../../../common/i18n'

interface TabDef {
  key: string
  label: string
  path: string
  icon: React.ReactNode
  iconColor: string
}

// ترتيب التبويبات: الرئيسية ثم المبيعات ... الإعدادات
const TABS: TabDef[] = [
  { key: 'home', label: 'الرئيسية', path: '/', icon: <HomeOutlined />, iconColor: '#1976d2' },
  { key: 'pos', label: 'المبيعات', path: '/pos', icon: <DollarOutlined />, iconColor: '#e6a817' },
  { key: 'products', label: 'المنتجات', path: '/products', icon: <AppstoreOutlined />, iconColor: '#2e9e5b' },
  { key: 'stock', label: 'المخزون', path: '/stock', icon: <BankOutlined />, iconColor: '#e8721d' },
  { key: 'purchases', label: 'المشتريات', path: '/purchases', icon: <ShoppingCartOutlined />, iconColor: '#7e57c2' },
  { key: 'suppliers', label: 'الموردون', path: '/suppliers', icon: <CarOutlined />, iconColor: '#d32f2f' },
  { key: 'customers', label: 'الزبائن', path: '/customers', icon: <TeamOutlined />, iconColor: '#ef6c00' },
  { key: 'reports', label: 'التقارير', path: '/reports', icon: <BarChartOutlined />, iconColor: '#42a5f5' },
  { key: 'expenses', label: 'المصاريف', path: '/expenses', icon: <WalletOutlined />, iconColor: '#009688' },
  { key: 'settings', label: 'الإعدادات', path: '/settings', icon: <SettingOutlined />, iconColor: '#00838f' },
]

export const TopNav: React.FC = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const [search, setSearch] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const logout = useAuthStore((s) => s.logout)
  const currentUser = useAuthStore((s) => s.user)
  // نسخة الهاتف/المتصفح لا تعرض قسم الإعدادات إطلاقاً — وهو للمدير فقط في الديسكتوب
  const tabs = TABS.filter((tab) => {
    if (tab.key !== 'settings') return true
    if (isWebMode()) return false
    return isAdminUser(currentUser)
  })

  const selectedKey = (() => {
    const path = location.pathname
    if (path === '/' || path === '/home') return 'home'
    const found = tabs.find((tab) => tab.key !== 'home' && path.startsWith(tab.path))
    return found ? found.key : 'home'
  })()

  const goSearch = () => {
    const q = search.trim()
    if (!q) return
    setMenuOpen(false)
    navigate(`/products?search=${encodeURIComponent(q)}`)
    setSearch('')
  }

  const doLogout = () => {
    Modal.confirm({
      title: t('تسجيل الخروج'),
      content: t('سيُقفل البرنامج وتُطلب كلمة السر عند الدخول التالي.'),
      okText: t('خروج'),
      okButtonProps: { danger: true },
      cancelText: t('إلغاء'),
      onOk: () => {
        clearAuthSession()
        logout()
        message.success(t('تم تسجيل الخروج'))
        navigate('/login')
      },
    })
  }

  const openTab = (tab: TabDef) => {
    setMenuOpen(false)
    if (tab.key === 'pos') void openSalesWindow(navigate)
    else if (tab.key === 'reports') void openReportsWindow(navigate)
    else if (tab.key === 'settings') void openSettingsWindow(navigate)
    else navigate(tab.path)
  }

  // الدخول العام ملغى — اسم ثابت بلا قائمة خروج
  return (
    <>
    <header className="dash-header">
      {/* الشريط الأزرق العلوي */}
      <div className="dash-topbar">
        <div className="dash-topbar-right">
          <button
            type="button"
            className="dash-menu-btn"
            aria-label={t('فتح القائمة')}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          >
            <MenuOutlined />
          </button>
          <img className="dash-store-logo" src={logoMark} alt={t('شعار محل تجاري')} />
          <span className="dash-topbar-brand">{t('Vexnar')}</span>
        </div>

        <div className="dash-topbar-center">
          <div className="dash-search">
            <SearchOutlined className="dash-search-icon" />
            <input
              className="dash-search-input"
              placeholder={t('بحث سريع...')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && goSearch()}
            />
          </div>
        </div>

        <div className="dash-topbar-left">
          <ZoomControl tone="dark" />
          <span className="dash-topbar-user" title={t('المستخدم: {name}', { name: currentUser?.displayName || currentUser?.username || '' })}>
            {currentUser?.displayName || currentUser?.username || ''}
          </span>
          <button
            type="button"
            className="dash-logout-btn"
            aria-label={t('تسجيل الخروج')}
            title={t('تسجيل الخروج')}
            onClick={doLogout}
          >
            <LogoutOutlined />
          </button>
        </div>
      </div>

      {/* شريط التبويبات الأبيض */}
      <div className="dash-tabbar">
        <nav className="dash-tabs">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              className={`dash-tab ${selectedKey === tab.key ? 'active' : ''}`}
              onClick={() => openTab(tab)}
              title={tab.key === 'pos' || tab.key === 'reports' || tab.key === 'settings' ? t('{label} — نافذة مستقلة', { label: t(tab.label) }) : t(tab.label)}
            >
              <span className="dash-tab-icon" style={{ color: selectedKey === tab.key && tab.key === 'home' ? '#1976d2' : tab.iconColor }}>
                {tab.icon}
              </span>
              <span className="dash-tab-label">{t(tab.label)}</span>
            </button>
          ))}
        </nav>
      </div>
    </header>

    <Drawer
      open={menuOpen}
      onClose={() => setMenuOpen(false)}
      placement={getI18nLocale() === 'ar' ? 'right' : 'left'}
      width={286}
      className="dash-mobile-drawer"
      title={<span className="dash-drawer-title"><ShoppingOutlined /> {t('متجر العام - الأقسام')}</span>}
      styles={{ body: { padding: 10 } }}
    >
      <nav className="dash-mobile-nav">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={`dash-mobile-item ${selectedKey === tab.key ? 'active' : ''}`}
            onClick={() => openTab(tab)}
          >
            <span className="dash-mobile-item-icon" style={{ color: tab.iconColor }}>{tab.icon}</span>
            <span className="dash-mobile-item-label">{t(tab.label)}</span>
          </button>
        ))}
      </nav>
    </Drawer>
    </>
  )
}

export default TopNav
