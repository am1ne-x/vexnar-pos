import React from 'react'
import {
  ShoppingCartOutlined,
  AppstoreOutlined,
  BankOutlined,
  ShoppingOutlined,
  CarOutlined,
  TeamOutlined,
  BarChartOutlined,
  WalletOutlined,
  SettingOutlined,
  ArrowLeftOutlined,
} from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { isWebMode } from '../api/client'
import { isAdminUser, useAuthStore } from '../stores/authStore'
import { openSalesWindow, openReportsWindow, openSettingsWindow } from '../utils/posWindow'
import { PhoneHomeCard } from '../components/phone/PhoneHomeCard'
import { t } from '../../common/i18n'

interface Tile {
  key: string
  title: string
  desc: string
  icon: React.ReactNode
  color: string
  path: string
}

const TILES: Tile[] = [
  { key: 'pos', title: 'المبيعات', desc: 'شاشة نقاط البيع وإدارة المبيعات', icon: <ShoppingCartOutlined />, color: '#1976d2', path: '/pos' },
  { key: 'products', title: 'المنتجات', desc: 'إدارة المنتجات والأسعار والوحدات', icon: <AppstoreOutlined />, color: '#2e9e5b', path: '/products' },
  { key: 'stock', title: 'المخزون', desc: 'إدارة المخزون وحركات الأصناف', icon: <BankOutlined />, color: '#e8721d', path: '/stock' },
  { key: 'purchases', title: 'المشتريات', desc: 'فواتير الشراء والموردين والمخزون', icon: <ShoppingOutlined />, color: '#7e57c2', path: '/purchases' },
  { key: 'suppliers', title: 'الموردون', desc: 'إدارة الموردين والديون والمدفوعات', icon: <CarOutlined />, color: '#1497a8', path: '/suppliers' },
  { key: 'customers', title: 'الزبائن', desc: 'إدارة الزبائن والديون والمبالغ المستحقة', icon: <TeamOutlined />, color: '#d32f2f', path: '/customers' },
  { key: 'reports', title: 'التقارير', desc: 'التقارير اليومية والشهرية والتحليلية', icon: <BarChartOutlined />, color: '#1976d2', path: '/reports' },
  { key: 'expenses', title: 'المصاريف', desc: 'إدارة المصاريف والمصروفات العامة', icon: <WalletOutlined />, color: '#d99a06', path: '/expenses' },
  { key: 'settings', title: 'الإعدادات', desc: 'إعدادات النظام والبيانات الأساسية', icon: <SettingOutlined />, color: '#2e9e5b', path: '/settings' },
]

export const Home: React.FC = () => {
  const webMode = isWebMode()
  const navigate = useNavigate()
  const currentUser = useAuthStore((s) => s.user)
  // نسخة الهاتف/المتصفح لا تعرض قسم الإعدادات إطلاقاً، وهو للمدير فقط في الديسكتوب
  const tiles = (webMode ? TILES.filter((tile) => tile.key !== 'settings') : TILES).filter(
    (tile) => tile.key !== 'settings' || isAdminUser(currentUser)
  )

  return (
    <div className="dash-page">
      <main className="dash-grid">
        <PhoneHomeCard />

        {tiles.map((tile) => (
          <button key={tile.key} className="dash-card" style={{ background: tile.color }} onClick={() => tile.key === 'pos' ? openSalesWindow(navigate) : tile.key === 'reports' ? openReportsWindow(navigate) : tile.key === 'settings' ? openSettingsWindow(navigate) : navigate(tile.path)}>
            <span className="dash-card-icon">{tile.icon}</span>
            <span className="dash-card-title">{t(tile.title)}</span>
            <span className="dash-card-desc">{t(tile.desc)}</span>
            <span className="dash-card-arrow">
              <ArrowLeftOutlined />
            </span>
          </button>
        ))}
      </main>


    </div>
  )
}

export default Home
