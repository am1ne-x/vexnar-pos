import type { ThemeConfig } from 'antd'

/**
 * ثيم احترافي Vexnar - RTL
 * @see docs/screens.md:19
 * ألوان: بنفسجي Vexnar + محايد دافئ، Rounded 8px
 */
export const theme: ThemeConfig = {
  token: {
    colorPrimary: '#7c3aed',
    colorSuccess: '#10b981',
    colorWarning: '#f59e0b',
    colorError: '#ef4444',
    colorInfo: '#7c3aed',
    colorBgBase: '#fafafb',
    colorBgContainer: '#ffffff',
    colorTextBase: '#1e1b2e',
    borderRadius: 8,
    borderRadiusLG: 12,
    borderRadiusSM: 6,
    fontFamily: 'Tajawal, Cairo, "Segoe UI", sans-serif',
    fontSize: 14,
    controlHeight: 36,
    colorBorderSecondary: '#ede9fe',
  },
  components: {
    Layout: {
      headerBg: '#ffffff',
      bodyBg: '#f5f3ff',
      siderBg: '#ffffff',
    },
    Menu: {
      itemBg: 'transparent',
      itemSelectedBg: '#ede9fe',
      itemSelectedColor: '#7c3aed',
      activeBarBorderWidth: 0,
      horizontalItemSelectedColor: '#7c3aed',
    },
    Button: {
      controlHeight: 38,
      fontWeight: 600,
    },
    Card: {
      paddingLG: 20,
    },
    Table: {
      headerBg: '#f5f3ff',
      headerColor: '#4c1d95',
      rowHoverBg: '#faf5ff',
    },
    Tag: {
      borderRadiusSM: 6,
    },
  },
}

export const colors = {
  primary: '#7c3aed',
  primaryLight: '#ede9fe',
  primaryDark: '#5b21b6',
  accent: '#ec4899',
  success: '#10b981',
  warning: '#f59e0b',
  danger: '#ef4444',
  bg: '#f5f3ff',
  surface: '#ffffff',
  text: '#1e1b2e',
  muted: '#6b7280',
  border: '#ede9fe',
} as const
