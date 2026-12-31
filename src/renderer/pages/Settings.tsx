import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Select,
  Spin,
  Switch,
  Tabs,
} from 'antd'
import type { FormInstance } from 'antd'
import {
  AppstoreOutlined,
  BellOutlined,
  BgColorsOutlined,
  CheckCircleFilled,
  CloudDownloadOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  DollarOutlined,
  FileTextOutlined,
  GlobalOutlined,
  InfoCircleOutlined,
  LockOutlined,
  MobileOutlined,
  PrinterOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
  SearchOutlined,
  SettingOutlined,
  ShopOutlined,
  ShoppingCartOutlined,
  UserOutlined,
} from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { api, isWebMode } from '../api/client'
import { useAuthStore } from '../stores/authStore'
import { useLocaleStore } from '../stores/localeStore'
import { useSettingsStore } from '../stores/settingsStore'
import { SUPPORTED_LOCALES, localeTag, t, type Locale } from '../../common/i18n'
import {
  SETTING_MAP,
  coerceSettingValue,
  settingsByGroup,
  type SettingDef,
  type SettingGroup,
} from '../../common/settings/registry'
import { LABEL_SIZES } from '../utils/labelPrint'
import { savedLabelConfig } from '../utils/labelSettings'
import { LABEL_BLOCK_IDS } from '../../common/utils/labelTemplate'
import { isStandaloneSettings } from '../utils/posWindow'
import { lettersOnly, digitsOnly } from '../utils/inputFilter'
import { PhoneSettingsTab } from '../components/settings/PhoneSettingsTab'
import { ZoomControl } from '../components/common/ZoomControl'
import '../styles/settings.css'

type SettingsKey =
  | 'store'
  | 'currency'
  | 'language'
  | 'sales'
  | 'inventory'
  | 'alerts'
  | 'invoice'
  | 'appearance'
  | 'system'
  | 'database'
  | 'security'
  | 'securityPolicy'
  | 'account'
  | 'settingsPassword'
  | 'securityHub'
  | 'phone'

interface NavItem {
  key: SettingsKey
  label: string
  icon: React.ReactNode
  keywords: string
}

interface NavGroup {
  label: string
  items: NavItem[]
}

interface DbEnvManaged {
  host?: boolean
  port?: boolean
  name?: boolean
  user?: boolean
  password?: boolean
}

interface HealthState {
  ok: boolean
  latencyMs?: number
  error?: string
  info?: { host?: string; port?: number; database?: string; user?: string }
  dbManagedByEnv?: DbEnvManaged
  dbPasswordSet?: boolean | string
}

interface StoreValues {
  storeName?: string
  storeAddress?: string
  storePhone?: string
  storeTaxId?: string
  storeCommercialReg?: string
}

interface NetworkValues {
  dbHost?: string
  dbPort?: number
  dbName?: string
  dbUser?: string
  dbPassword?: string
  dbPasswordClear?: boolean
}

interface AlertsValues {
  expiryAlertDays?: number
}

interface SecurityValues {
  reportsPassword?: string
  reportsPasswordConfirm?: string
}

interface SettingsPasswordValues {
  settingsPassword?: string
  settingsPasswordConfirm?: string
}

interface AccountValues {
  username: string
  currentPassword: string
  newPassword?: string
  newPasswordConfirm?: string
}

interface AccountResponse {
  user?: {
    id: number
    username: string
    display_name?: string | null
    role?: 'admin' | 'cashier' | 'manager'
  }
  token?: string
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'عام',
    items: [
      { key: 'store', label: 'المتجر', icon: <ShopOutlined />, keywords: 'store shop boutique متجر' },
      { key: 'currency', label: 'العملة', icon: <DollarOutlined />, keywords: 'currency money دج عملة' },
      { key: 'language', label: 'اللغة', icon: <GlobalOutlined />, keywords: 'language locale lang langue لغة' },
    ],
  },
  {
    label: 'التشغيل',
    items: [
      { key: 'sales', label: 'المبيعات', icon: <ShoppingCartOutlined />, keywords: 'sales pos vente مبيعات بيع' },
      { key: 'inventory', label: 'المخزون', icon: <AppstoreOutlined />, keywords: 'inventory stock مخزون باركود' },
      { key: 'alerts', label: 'التنبيهات', icon: <BellOutlined />, keywords: 'alerts expiry notifications تنبيه صلاحية' },
      { key: 'invoice', label: 'الفاتورة والطباعة', icon: <PrinterOutlined />, keywords: 'invoice printer print tva فاتورة طباعة ضريبة' },
    ],
  },
  {
    label: 'التخصيص',
    items: [
      { key: 'appearance', label: 'المظهر', icon: <BgColorsOutlined />, keywords: 'theme dark light appearance مظهر لون' },
      { key: 'system', label: 'السلوك والنظام', icon: <SettingOutlined />, keywords: 'system behavior startup tray نظام تشغيل' },
      {
        key: 'phone',
        label: 'الهاتف',
        icon: <MobileOutlined />,
        keywords: 'phone mobile lan wifi network qr certificate هاتف جوال شبكة واي فاي شهادة',
      },
    ],
  },
  {
    label: 'الحماية',
    items: [
      {
        key: 'securityHub',
        label: 'الأمان',
        icon: <SafetyCertificateOutlined />,
        keywords:
          'security account login user username password reports settings policy attempts lock sécurité compte connexion utilisateur mot de passe أمان حساب دخول مستخدم اسم كلمة مرور إعدادات تقارير سياسة محاولات قفل',
      },
    ],
  },
  {
    label: 'النظام',
    items: [
      { key: 'database', label: 'قاعدة البيانات', icon: <DatabaseOutlined />, keywords: 'database mysql connection base données قاعدة اتصال' },
    ],
  },
]

const PAGE_META: Record<SettingsKey, { title: string; desc: string }> = {
  store: { title: 'المتجر', desc: 'المعلومات الأساسية التي تظهر في واجهة البرنامج وأعلى الفاتورة والتقارير المطبوعة.' },
  currency: { title: 'العملة', desc: 'رمز العملة وعدد الكسور وموضع الرمز في كل شاشات البرنامج والفاتورة.' },
  language: { title: 'اللغة', desc: 'لغة واجهة البرنامج واتجاهها في كل الشاشات والفاتورة والتقارير.' },
  sales: { title: 'المبيعات', desc: 'قواعد البيع والدفع والطباعة والخصم وسلوك نقطة البيع.' },
  inventory: { title: 'المخزون', desc: 'حدود التنبيه الافتراضية وتوليد الباركود للمنتجات الجديدة.' },
  alerts: { title: 'التنبيهات', desc: 'ضبط تنبيهات المخزون وتواريخ انتهاء الصلاحية والديون.' },
  invoice: { title: 'الفاتورة والطباعة', desc: 'تخصيص الفاتورة والضريبة وطابعة الفواتير وتصميم ملصقات الباركود بالكامل.' },
  appearance: { title: 'المظهر', desc: 'الوضع الفاتح أو الداكن واللون الرئيسي وحجم الخط وكثافة الواجهة.' },
  system: { title: 'السلوك والنظام', desc: 'الشاشة الافتتاحية والتشغيل مع Windows وسلوك الإغلاق والقفل التلقائي.' },
  database: { title: 'قاعدة البيانات', desc: 'إعدادات الاتصال بخادم MySQL وحالة الاتصال الحالية.' },
  phone: {
    title: 'الهاتف',
    desc: 'فتح البرنامج على هاتف أو جهاز لوحي داخل شبكة المحل: الرابط، رمز QR، وجدار الحماية.',
  },
  security: { title: 'كلمة مرور التقارير', desc: 'كلمة المرور المستقلة المطلوبة لفتح قسم التقارير.' },
  securityPolicy: { title: 'سياسة الأمان', desc: 'طول كلمة المرور ومحاولات الدخول ومدة القفل.' },
  securityHub: { title: 'الأمان', desc: 'كلمات مرور الأقسام وحساب الدخول وسياسة الحماية في مكان واحد.' },
  account: { title: 'حساب الدخول', desc: 'اسم المستخدم وكلمة المرور المستخدمة للدخول إلى البرنامج.' },
  settingsPassword: { title: 'كلمة مرور الإعدادات', desc: 'كلمة المرور المطلوبة لفتح قسم الإعدادات.' },
}

/** صف إعداد: العنوان والوصف في جهة، والحقل في الجهة الأخرى */
const SettingsRow: React.FC<{
  label: string
  desc?: string
  required?: boolean
  children: React.ReactNode
}> = ({ label, desc, required, children }) => (
  <div className="settings-row">
    <div className="settings-row-text">
      <div className="settings-row-label">
        {label}
        {required && <span className="settings-required">*</span>}
      </div>
      {desc && <div className="settings-row-desc">{desc}</div>}
    </div>
    <div className="settings-row-control">{children}</div>
  </div>
)

const SettingsHint: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="settings-hint">
    <InfoCircleOutlined />
    <span>{children}</span>
  </div>
)

const CURRENCY_DEFS = ['currency', 'currency_decimals', 'currency_position']
  .map((key) => SETTING_MAP[key])
  .filter(Boolean) as SettingDef[]

const INVOICE_TAX_DEFS = settingsByGroup('invoice').filter((def) => def.key.startsWith('invoice_tax_'))

const SECURITY_POLICY_DEFS = settingsByGroup('security')

const SALES_DEFS = settingsByGroup('sales')
const INVENTORY_DEFS = settingsByGroup('inventory')
const APPEARANCE_DEFS = settingsByGroup('appearance')
const SYSTEM_DEFS = settingsByGroup('system')

/** يرتّب مجموعة حقول حسب قائمة مفاتيح دون تغيير ترتيب السجل */
const defsByKeys = (defs: SettingDef[], keys: string[]): SettingDef[] =>
  defs.filter((def) => keys.includes(def.key))

const SALES_PAYMENT_DEFS = defsByKeys(SALES_DEFS, ['sales_default_payment', 'sales_require_customer'])
const SALES_PRINTING_DEFS = defsByKeys(SALES_DEFS, ['sales_auto_print', 'sales_print_copies', 'sales_open_drawer'])
const SALES_RULES_DEFS = defsByKeys(SALES_DEFS, [
  'sales_allow_negative_stock',
  'sales_block_expired',
  'sales_max_discount_percent',
])

const SYSTEM_BEHAVIOR_DEFS = SYSTEM_DEFS.filter(
  (def) =>
    def.key !== 'maintenance_log_retention_days' &&
    def.key !== 'app_lan_enabled' &&
    def.key !== 'app_phone_intro_done'
)
const SYSTEM_MAINTENANCE_DEFS = SYSTEM_DEFS.filter((def) => def.key === 'maintenance_log_retention_days')

function snapshotFor(defs: SettingDef[], raw: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    defs.map((def) => [def.key, coerceSettingValue(def, raw[def.key] !== undefined ? raw[def.key] : def.default)])
  )
}

/**
 * يبني عنصر التحكم المناسب لنوع الإعداد في السجل.
 *
 * مهم: تُستدعى هذه الدالة مباشرة (لا تُستخدم كمكوّن <SettingControl />):
 * Form.Item يحقن value/onChange (أو checked/onChange) في **ابنه المباشر** فقط.
 * عندما كان التحكم يُغلَّف في مكوّن وسيط كانت هذه الخصائص تُبتلع، فتبقى الحقول
 * غير مرتبطة بالنموذج: القيم المحفوظة لا تظهر، وتعديلات المستخدم لا تُسجَّل،
 * ولذلك يبقى زر «حفظ التغييرات» معطّلاً ولا يعمل.
 */
function buildSettingControl(def: SettingDef, disabled = false): React.ReactElement {
  switch (def.type) {
    case 'bool':
      return <Switch disabled={disabled} />
    case 'int':
      return <InputNumber disabled={disabled} min={def.min} max={def.max} step={1} style={{ width: 170 }} />
    case 'decimal':
      return <InputNumber disabled={disabled} min={def.min} max={def.max} step={def.step ?? 0.5} style={{ width: 170 }} />
    case 'select':
      return (
        <Select
          disabled={disabled}
          style={{ minWidth: 200 }}
          options={(def.options ?? []).map((opt) => ({ value: opt.value, label: t(opt.labelAr) }))}
        />
      )
    case 'color':
      return <input type="color" className="settings-color-input" aria-label={t(def.labelAr)} disabled={disabled} />
    case 'time':
      return <Input disabled={disabled} dir="ltr" style={{ textAlign: 'left', width: 150 }} placeholder="02:00" />
    case 'path':
      return <Input disabled={disabled} dir="ltr" style={{ textAlign: 'left' }} />
    case 'text':
    default:
      return <Input disabled={disabled} />
  }
}

function rulesFor(def: SettingDef): Array<Record<string, unknown>> | undefined {
  const rules: Array<Record<string, unknown>> = []
  if (def.type === 'time') rules.push({ pattern: /^([01]\d|2[0-3]):[0-5]\d$/, message: t('صيغة الوقت HH:mm') })
  return rules.length ? rules : undefined
}

export const Settings: React.FC = () => {
  const navigate = useNavigate()
  const standalone = isStandaloneSettings()
  const locale = useLocaleStore((s) => s.locale)
  const setLocale = useLocaleStore((s) => s.setLocale)
  const currentUser = useAuthStore((s) => s.user)
  const setCurrentUser = useAuthStore((s) => s.setUser)

  const [formStore] = Form.useForm<StoreValues>()
  const [formNet] = Form.useForm<NetworkValues>()
  const [formSecurity] = Form.useForm<SecurityValues>()
  const [formSettingsPassword] = Form.useForm<SettingsPasswordValues>()
  const [formAccount] = Form.useForm<AccountValues>()
  const [formAlerts] = Form.useForm<Record<string, unknown>>()
  const [formCurrency] = Form.useForm<Record<string, unknown>>()
  const [formSales] = Form.useForm<Record<string, unknown>>()
  const [formInventory] = Form.useForm<Record<string, unknown>>()
  const [formAppearance] = Form.useForm<Record<string, unknown>>()
  const [formSystem] = Form.useForm<Record<string, unknown>>()
  const [formInvoiceTax] = Form.useForm<Record<string, unknown>>()
  const [formSecurityPolicy] = Form.useForm<Record<string, unknown>>()
  const refreshSettingsStore = useSettingsStore((s) => s.refresh)
  const queryClient = useQueryClient()
  const clearDbPassword = Form.useWatch('dbPasswordClear', formNet)
  const autoBarcode = Form.useWatch('inventory_auto_barcode', formInventory)
  const debtAlerts = Form.useWatch('alerts_debt', formAlerts)

  const [active, setActive] = useState<SettingsKey>('store')
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [health, setHealth] = useState<HealthState | null>(null)
  const [reportsPasswordSet, setReportsPasswordSet] = useState(false)
  const [settingsPasswordSet, setSettingsPasswordSet] = useState(false)
  const [invoicePrinter, setInvoicePrinter] = useState({ name: '', width: '80mm', mode: 'escpos' })
  const [loadedSettings, setLoadedSettings] = useState<Record<string, unknown>>({})
  const [dirty, setDirty] = useState<Partial<Record<SettingsKey, boolean>>>({})
  const [saving, setSaving] = useState<Partial<Record<SettingsKey, boolean>>>({})
  const [languageSaving, setLanguageSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [legacyImporting, setLegacyImporting] = useState(false)
  const [legacyRefreshing, setLegacyRefreshing] = useState(false)
  const [dataVersion, setDataVersion] = useState(0)

  // مصدر إعدادات الاتصال: من الإعدادات المحمّلة، أو من فحص الصحة في وضع الإنقاذ
  const dbEnv = (loadedSettings.dbManagedByEnv || health?.dbManagedByEnv || {}) as DbEnvManaged
  const dbAnyEnv = !!(dbEnv.host || dbEnv.port || dbEnv.name || dbEnv.user || dbEnv.password)
  const dbPasswordSet =
    loadedSettings.dbPasswordSet === true ||
    loadedSettings.dbPasswordSet === 'true' ||
    health?.dbPasswordSet === true ||
    health?.dbPasswordSet === 'true'

  const snapshots = useRef<Record<string, Record<string, unknown>>>({})
  const dirtyRef = useRef<Partial<Record<SettingsKey, boolean>>>({})
  const bodyRef = useRef<HTMLDivElement>(null)
  const importInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    dirtyRef.current = dirty
  }, [dirty])

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }, [active])

  // اسم المستخدم الحالي يملأ حقل الحساب تلقائياً (ويُحدَّث بعد أي تغيير ناجح)
  useEffect(() => {
    if (currentUser?.username) formAccount.setFieldsValue({ username: currentUser.username })
  }, [currentUser?.username, formAccount])

  const importLegacySpreadsheet = async (): Promise<void> => {
    const bridge = (window as unknown as {
      api?: {
        legacyImport?: {
          importFromFile: () => Promise<{ ok: boolean; canceled?: boolean; imported?: number; skipped?: number; error?: string }>
        }
      }
    }).api?.legacyImport
    if (!bridge) {
      message.warning(t('هذه الميزة متاحة في تطبيق سطح المكتب فقط'))
      return
    }
    setLegacyImporting(true)
    try {
      const res = await bridge.importFromFile()
      if (res?.canceled) return
      if (!res?.ok) {
        message.error(res?.error || t('تعذر استيراد الملف'))
        return
      }
      const skippedPart = res.skipped ? ` — ${t('تم تجاهل {n}', { n: res.skipped })}` : ''
      message.success(t('تم استيراد {n} منتجًا', { n: res.imported ?? 0 }) + skippedPart)
      void queryClient.invalidateQueries()
    } catch (e) {
      message.error(e instanceof Error ? e.message : t('تعذر استيراد الملف'))
    } finally {
      setLegacyImporting(false)
    }
  }

  const refreshLegacyStock = async (): Promise<void> => {
    const bridge = (window as unknown as {
      api?: {
        legacyImport?: {
          refreshFromDatabase: () => Promise<{
            ok: boolean
            updated?: number
            alreadyHadStock?: number
            unmatched?: number
            stockUnitsAdded?: number
            error?: string
          }>
        }
      }
    }).api?.legacyImport
    if (!bridge) {
      message.warning(t('هذه الميزة متاحة في تطبيق سطح المكتب فقط'))
      return
    }
    setLegacyRefreshing(true)
    try {
      const res = await bridge.refreshFromDatabase()
      if (!res?.ok) {
        message.error(res?.error || t('تعذر استكمال كميات المخزون'))
        return
      }
      const updated = res.updated ?? 0
      const units = res.stockUnitsAdded ?? 0
      if (updated > 0) {
        message.success(
          t('تم استكمال كميات المخزون لـ {n} منتجًا ({u} وحدة)', { n: updated, u: units })
        )
      } else {
        message.info(t('كل المنتجات المطابقة لديها كميات مخزون مسبقًا؛ لم يُعدَّل شيء'))
      }
      void queryClient.invalidateQueries()
    } catch (e) {
      message.error(e instanceof Error ? e.message : t('تعذر استكمال كميات المخزون'))
    } finally {
      setLegacyRefreshing(false)
    }
  }

  const markDirty = (key: SettingsKey) => {
    setDirty((prev) => (prev[key] ? prev : { ...prev, [key]: true }))
  }

  const resetForm = (key: SettingsKey, form: FormInstance) => {
    const snapshot = snapshots.current[key]
    if (snapshot) form.setFieldsValue(snapshot)
    else form.resetFields()
    setDirty((prev) => ({ ...prev, [key]: false }))
    if (key === 'database') setTestResult(null)
  }

  const resetInvoice = () => {
    const snapshot = snapshots.current.invoiceTax
    if (snapshot) formInvoiceTax.setFieldsValue(snapshot as never)
    else formInvoiceTax.resetFields()
    setDirty((prev) => ({ ...prev, invoice: false }))
  }

  const load = useCallback(
    async (initial = false) => {
      if (initial) setLoading(true)
      else setRefreshing(true)

      const [settingsRes, healthRes] = await Promise.allSettled([
        api.settings.get(),
        api.system.health(),
      ])

      if (settingsRes.status === 'fulfilled') {
        const raw = settingsRes.value as { merged?: Record<string, unknown> } & Record<string, unknown>
        const s = ((raw?.merged || raw) || {}) as Record<string, unknown>
        setLoadedSettings(s)

        const storeValues: StoreValues = {
          storeName: String(s.store_name ?? s.storeName ?? ''),
          storeAddress: String(s.store_address ?? s.storeAddress ?? ''),
          storePhone: String(s.store_phone ?? s.storePhone ?? ''),
          storeTaxId: String(s.store_tax_id ?? ''),
          storeCommercialReg: String(s.store_commercial_reg ?? ''),
        }
        const networkValues: NetworkValues = {
          dbHost: String(s.db_host ?? s.dbHost ?? '127.0.0.1'),
          dbPort: Number(s.db_port ?? s.dbPort ?? 3306),
          dbName: String(s.db_name ?? s.dbName ?? 'cosmetic_store'),
          dbUser: String(s.db_user ?? s.dbUser ?? 'root'),
          // كلمة المرور لا تُرسل للواجهة؛ تبقى فارغة حتى يكتب المستخدم كلمة جديدة
          dbPassword: '',
          dbPasswordClear: false,
        }
        const alertsValues = snapshotFor(settingsByGroup('alerts'), s)

        snapshots.current = {
          store: storeValues as Record<string, unknown>,
          database: networkValues as Record<string, unknown>,
          alerts: alertsValues as Record<string, unknown>,
          currency: snapshotFor(CURRENCY_DEFS, s),
          sales: snapshotFor(SALES_DEFS, s),
          inventory: snapshotFor(INVENTORY_DEFS, s),
          appearance: snapshotFor(APPEARANCE_DEFS, s),
          system: snapshotFor(SYSTEM_DEFS, s),
          invoiceTax: snapshotFor(INVOICE_TAX_DEFS, s),
          securityPolicy: snapshotFor(SECURITY_POLICY_DEFS, s),
        }

        // تُحفظ القيم في اللقطات، ثم يعبّئها تأثير مستقل في كل النماذج المركّبة.
        setReportsPasswordSet(s.reports_password_set === true || s.reports_password_set === 'true')
        setSettingsPasswordSet(s.settings_password_set === true || s.settings_password_set === 'true')
        setInvoicePrinter({
          name: String(s.printer_name ?? s.printerName ?? ''),
          width: String(s.printer_width ?? s.printerWidth ?? '80mm'),
          mode: String(s.printer_mode ?? s.printerMode ?? 'escpos'),
        })
        setDirty((prev) => (initial ? {} : prev))
        setLoadError('')
      } else {
        setLoadedSettings({})
        formNet.setFieldsValue({ dbPassword: '', dbPasswordClear: false })
        setLoadError(
          settingsRes.reason instanceof Error ? settingsRes.reason.message : t('تعذر تحميل الإعدادات')
        )
      }

      if (healthRes.status === 'fulfilled') {
        const h = healthRes.value as {
          ok?: boolean
          isConnected?: boolean
          latencyMs?: number
          error?: string
          info?: HealthState['info']
          dbManagedByEnv?: DbEnvManaged
          dbPasswordSet?: boolean | string
        }
        setHealth({
          ok: !!(h.ok ?? h.isConnected),
          latencyMs: h.latencyMs,
          error: h.error,
          info: h.info,
          dbManagedByEnv: h.dbManagedByEnv,
          dbPasswordSet: h.dbPasswordSet,
        })
        // في وضع الإنقاذ (فشل تحميل الإعدادات) نعبّئ نموذج الاتصال من فحص الصحة
        if (settingsRes.status !== 'fulfilled' && h.info) {
          formNet.setFieldsValue({
            dbHost: h.info.host,
            dbPort: h.info.port,
            dbName: h.info.database,
            dbUser: h.info.user,
            dbPassword: '',
            dbPasswordClear: false,
          })
        }
      } else {
        setHealth({
          ok: false,
          error: healthRes.reason instanceof Error ? healthRes.reason.message : t('تعذر الوصول للخادم'),
        })
      }

      if (!initial) {
        // كل النماذج مركّبة دائماً (مخفية) — اللقطة تُطبَّق عليها بعد كل تحميل
        setDataVersion((value) => value + 1)
      }
      if (initial) setLoading(false)
      else setRefreshing(false)
    },
    [formAlerts, formNet, formStore]
  )

  useEffect(() => {
    void load(true)
  }, [load])

  // عند العودة إلى النافذة — تحديث هادئ إن لم توجد تعديلات غير محفوظة (أعلاه)

  // تحديث هادئ عند العودة إلى النافذة — إلا إذا كانت هناك تعديلات غير محفوظة
  useEffect(() => {
    const onFocus = () => {
      if (Object.values(dirtyRef.current).some(Boolean)) return
      void load(false)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  // كل النماذج مركّبة (الصفحات المخفية أيضاً) — نعبّئها من اللقطات بعد التحميل
  useEffect(() => {
    if (loading) return
    const apply = (key: SettingsKey, form: FormInstance) => {
      const snapshot = snapshots.current[key]
      if (!snapshot || dirtyRef.current[key]) return
      form.setFieldsValue(snapshot)
    }
    apply('store', formStore)
    apply('database', formNet)
    apply('alerts', formAlerts)
    apply('currency', formCurrency)
    apply('sales', formSales)
    apply('inventory', formInventory)
    apply('appearance', formAppearance)
    apply('system', formSystem)
    const taxSnapshot = snapshots.current.invoiceTax
    if (taxSnapshot && !dirtyRef.current.invoice) formInvoiceTax.setFieldsValue(taxSnapshot as never)
    const securityPolicySnapshot = snapshots.current.securityPolicy
    if (securityPolicySnapshot && !dirtyRef.current.securityPolicy) formSecurityPolicy.setFieldsValue(securityPolicySnapshot as never)
  }, [dataVersion, formAlerts, formAppearance, formCurrency, formInventory, formInvoiceTax, formNet, formSales, formSecurityPolicy, formStore, formSystem, loading])

  const setSavingKey = (key: SettingsKey, value: boolean) => {
    setSaving((prev) => ({ ...prev, [key]: value }))
  }

  /** حفظ عام لأي مجموعة معرّفة في سجل الإعدادات */
  const saveRegistryGroup = async (key: SettingsKey, form: FormInstance) => {
    setSavingKey(key, true)
    try {
      const values = (await form.validateFields()) as Record<string, unknown>
      await api.settings.update(values)
      snapshots.current[key] = { ...values }
      setLoadedSettings((prev) => ({ ...prev, ...values }))
      setDirty((prev) => ({ ...prev, [key]: false }))
      await refreshSettingsStore().catch(() => {})
      message.success(t('تم حفظ الإعدادات بنجاح'))
    } catch (e: unknown) {
      if (e instanceof Error) message.error(e.message)
    } finally {
      setSavingKey(key, false)
    }
  }

  const saveStore = async () => {
    try {
      const v = await formStore.validateFields()
      setSavingKey('store', true)
      await api.settings.update({
        store_name: v.storeName || '',
        store_address: v.storeAddress || '',
        store_phone: v.storePhone || '',
        store_tax_id: v.storeTaxId || '',
        store_commercial_reg: v.storeCommercialReg || '',
      })
      snapshots.current.store = { ...(v as Record<string, unknown>) }
      setLoadedSettings((prev) => ({
        ...prev,
        store_name: v.storeName || '',
        store_address: v.storeAddress || '',
        store_phone: v.storePhone || '',
        store_tax_id: v.storeTaxId || '',
        store_commercial_reg: v.storeCommercialReg || '',
      }))
      setDirty((prev) => ({ ...prev, store: false }))
      await refreshSettingsStore().catch(() => {})
      message.success(t('تم حفظ بيانات المتجر'))
    } catch (e: unknown) {
      if (e instanceof Error) message.error(e.message)
    } finally {
      setSavingKey('store', false)
    }
  }

  /**
   * يبني حقول الاتصال القابلة للتعديل فقط. الحقول التي يتحكم بها .env لا تُرسل
   * ويستخدم الخادم قيمها الفعلية تلقائياً.
   */
  const buildConnectionPayload = (v: NetworkValues, forTest: boolean): Record<string, unknown> => {
    const payload: Record<string, unknown> = {}
    if (!dbEnv.host) payload[forTest ? 'host' : 'dbHost'] = v.dbHost
    if (!dbEnv.port) payload[forTest ? 'port' : 'dbPort'] = v.dbPort
    if (!dbEnv.name) payload[forTest ? 'database' : 'dbName'] = v.dbName
    if (!dbEnv.user) payload[forTest ? 'user' : 'dbUser'] = v.dbUser
    if (!dbEnv.password) {
      if (v.dbPasswordClear) {
        if (forTest) payload.password = ''
        else payload.dbPasswordClear = true
      } else if (v.dbPassword) {
        if (forTest) payload.password = v.dbPassword
        else payload.dbPassword = v.dbPassword
      }
    }
    return payload
  }

  const testNetwork = async () => {
    let v: NetworkValues
    try {
      v = await formNet.validateFields()
    } catch {
      return
    }
    setTesting(true)
    setTestResult(null)
    try {
      await api.settings.testConnection(buildConnectionPayload(v, true))
      setTestResult({ ok: true, message: t('الاتصال ناجح ✓') })
      message.success(t('الاتصال ناجح ✓'))
      void api.system.health().then((h) => {
        const row = h as {
          ok?: boolean
          isConnected?: boolean
          latencyMs?: number
          error?: string
          info?: HealthState['info']
          dbManagedByEnv?: DbEnvManaged
          dbPasswordSet?: boolean | string
        }
        setHealth({
          ok: !!(row.ok ?? row.isConnected),
          latencyMs: row.latencyMs,
          error: row.error,
          info: row.info,
          dbManagedByEnv: row.dbManagedByEnv,
          dbPasswordSet: row.dbPasswordSet,
        })
      }).catch(() => {})
    } catch (e: unknown) {
      const text = e instanceof Error ? e.message : t('فشل الاتصال')
      setTestResult({ ok: false, message: text })
      message.error(text)
    } finally {
      setTesting(false)
    }
  }

  const saveNetwork = async () => {
    let v: NetworkValues
    try {
      v = await formNet.validateFields()
    } catch {
      return
    }
    const payload = buildConnectionPayload(v, false)
    if (!Object.keys(payload).length) {
      message.warning(t('كل إعدادات الاتصال تأتي من متغيرات البيئة .env ولا يمكن تعديلها من هنا'))
      return
    }
    setSavingKey('database', true)
    try {
      await api.settings.testConnection(buildConnectionPayload(v, true))
    } catch (e: unknown) {
      message.error(t('لم يتم الحفظ — الاتصال فشل: {error}', { error: e instanceof Error ? e.message : '' }))
      setSavingKey('database', false)
      return
    }
    try {
      await api.settings.update(payload)
      snapshots.current.database = { ...(v as Record<string, unknown>) }
      setDirty((prev) => ({ ...prev, database: false }))
      if (dbAnyEnv) {
        message.warning(t('تم حفظ القيم القابلة للتعديل — الحقول المُدارة من .env تبقى كما هي'))
      } else {
        message.success(t('تم حفظ إعدادات الشبكة وتطبيقها ✓'))
      }
      await load(false)
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل'))
    } finally {
      setSavingKey('database', false)
    }
  }

  const saveInvoiceTax = async () => {
    setSavingKey('invoice', true)
    try {
      const tax = (await formInvoiceTax.validateFields()) as Record<string, unknown>
      await api.settings.update(tax)
      snapshots.current.invoiceTax = { ...tax }
      setLoadedSettings((prev) => ({ ...prev, ...tax }))
      setDirty((prev) => ({ ...prev, invoice: false }))
      await refreshSettingsStore().catch(() => {})
      message.success(t('تم حفظ الإعدادات بنجاح'))
    } catch (e: unknown) {
      if (e instanceof Error) message.error(e.message)
    } finally {
      setSavingKey('invoice', false)
    }
  }

  /** تصدير كل الإعدادات إلى ملف JSON */
  const exportAllSettings = async () => {
    try {
      const data = await api.settings.exportAll()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `cosmetic-settings-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 5000)
      message.success(t('تم تصدير الإعدادات'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل تصدير الإعدادات'))
    }
  }

  const importAllSettings = async (file: File) => {
    try {
      const text = await file.text()
      const payload = JSON.parse(text)
      await api.settings.importAll(payload)
      await load(true)
      await refreshSettingsStore().catch(() => {})
      message.success(t('تم استيراد الإعدادات'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('ملف الإعدادات غير صالح'))
    }
  }

  const resetAllSettings = () => {
    Modal.confirm({
      title: t('إعادة ضبط المصنع للإعدادات'),
      content: t('ستعود كل إعدادات البرنامج إلى القيم الافتراضية. البيانات التجارية (المنتجات والفواتير والزبائن) لن تُمس. هل تريد المتابعة؟'),
      okText: t('إعادة الضبط'),
      okButtonProps: { danger: true },
      cancelText: t('إلغاء'),
      onOk: async () => {
        try {
          await api.settings.resetAll()
          await load(true)
          await refreshSettingsStore().catch(() => {})
          message.success(t('تمت إعادة ضبط الإعدادات'))
        } catch (e: unknown) {
          message.error(e instanceof Error ? e.message : t('فشل إعادة الضبط'))
          throw e
        }
      },
    })
  }

  const cleanupLogs = () => {
    Modal.confirm({
      title: t('حذف السجلات القديمة'),
      content: t('سيتم حذف سجلات التدقيق والتنبيهات الأقدم من المدة المحددة في الإعدادات. هل تريد المتابعة؟'),
      okText: t('حذف'),
      okButtonProps: { danger: true },
      cancelText: t('إلغاء'),
      onOk: async () => {
        try {
          const res = (await api.settings.cleanupLogs()) as { auditDeleted?: number; notificationsDeleted?: number }
          message.success(
            t('تم حذف {audit} سجل تدقيق و{notifications} تنبيه', {
              audit: Number(res?.auditDeleted) || 0,
              notifications: Number(res?.notificationsDeleted) || 0,
            })
          )
        } catch (e: unknown) {
          message.error(e instanceof Error ? e.message : t('فشل حذف السجلات'))
          throw e
        }
      },
    })
  }

  const saveReportsPassword = async () => {
    let v: SecurityValues
    try {
      v = await formSecurity.validateFields()
    } catch {
      return
    }
    setSavingKey('security', true)
    try {
      await api.settings.update({ reports_password: v.reportsPassword })
      setReportsPasswordSet(true)
      setLoadedSettings((prev) => ({ ...prev, reports_password_set: 'true' }))
      formSecurity.resetFields()
      setDirty((prev) => ({ ...prev, security: false }))
      message.success(t('تم حفظ كلمة مرور التقارير'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل حفظ كلمة مرور التقارير'))
    } finally {
      setSavingKey('security', false)
    }
  }

  const removeReportsPassword = () => {
    Modal.confirm({
      title: t('إزالة كلمة المرور الخاصة'),
      content: t('سيُستخدم بعدها كلمة مرور حساب المدير لفتح قسم التقارير. هل تريد المتابعة؟'),
      okText: t('إزالة'),
      okButtonProps: { danger: true },
      cancelText: t('إلغاء'),
      onOk: async () => {
        setSavingKey('security', true)
        try {
          await api.settings.update({ reports_password: null })
          setReportsPasswordSet(false)
          setLoadedSettings((prev) => ({ ...prev, reports_password_set: 'false' }))
          formSecurity.resetFields()
          setDirty((prev) => ({ ...prev, security: false }))
          message.success(t('تمت إزالة كلمة المرور الخاصة — سيُستخدم حساب المدير'))
        } catch (e: unknown) {
          message.error(e instanceof Error ? e.message : t('فشل حفظ كلمة مرور التقارير'))
          throw e
        } finally {
          setSavingKey('security', false)
        }
      },
    })
  }

  const saveAccount = async () => {
    let v: AccountValues
    try {
      v = await formAccount.validateFields()
    } catch {
      return
    }
    setSavingKey('account', true)
    try {
      const payload: Record<string, unknown> = {
        username: String(v.username || '').trim(),
        currentPassword: v.currentPassword,
      }
      if (v.newPassword) payload.newPassword = v.newPassword
      const res = (await api.auth.updateAccount(payload)) as AccountResponse
      const user = res?.user
      if (user) {
        setCurrentUser({
          id: user.id,
          username: user.username,
          displayName: user.display_name || user.username,
          role: user.role,
        })
      }
      formAccount.resetFields()
      formAccount.setFieldsValue({ username: user?.username || String(v.username || '').trim() })
      setDirty((prev) => ({ ...prev, account: false }))
      message.success(t('تم تحديث بيانات الدخول — استخدم البيانات الجديدة في الدخول القادم'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل تحديث بيانات الدخول'))
    } finally {
      setSavingKey('account', false)
    }
  }

  const saveSettingsPassword = async () => {
    let v: SettingsPasswordValues
    try {
      v = await formSettingsPassword.validateFields()
    } catch {
      return
    }
    setSavingKey('settingsPassword', true)
    try {
      await api.settings.update({ settings_password: v.settingsPassword })
      setSettingsPasswordSet(true)
      setLoadedSettings((prev) => ({ ...prev, settings_password_set: 'true' }))
      formSettingsPassword.resetFields()
      setDirty((prev) => ({ ...prev, settingsPassword: false }))
      message.success(t('تم حفظ كلمة مرور الإعدادات'))
    } catch (e: unknown) {
      message.error(e instanceof Error ? e.message : t('فشل حفظ كلمة مرور الإعدادات'))
    } finally {
      setSavingKey('settingsPassword', false)
    }
  }

  const removeSettingsPassword = () => {
    Modal.confirm({
      title: t('إزالة كلمة مرور الإعدادات'),
      content: t('سيُستخدم بعدها كلمة مرور حساب المدير لفتح قسم الإعدادات. هل تريد المتابعة؟'),
      okText: t('إزالة'),
      okButtonProps: { danger: true },
      cancelText: t('إلغاء'),
      onOk: async () => {
        setSavingKey('settingsPassword', true)
        try {
          await api.settings.update({ settings_password: null })
          setSettingsPasswordSet(false)
          setLoadedSettings((prev) => ({ ...prev, settings_password_set: 'false' }))
          formSettingsPassword.resetFields()
          setDirty((prev) => ({ ...prev, settingsPassword: false }))
          message.success(t('تمت إزالة كلمة مرور الإعدادات — سيُستخدم حساب المدير'))
        } catch (e: unknown) {
          message.error(e instanceof Error ? e.message : t('فشل حفظ كلمة مرور الإعدادات'))
          throw e
        } finally {
          setSavingKey('settingsPassword', false)
        }
      },
    })
  }

  const saveAlerts = async () => {
    await saveRegistryGroup('alerts', formAlerts)
  }

  const changeLanguage = async (next: Locale) => {
    if (next === locale || languageSaving) return
    const previous = locale
    setLocale(next)
    setLanguageSaving(true)
    try {
      await api.settings.update({ language: next })
      setLoadedSettings((prev) => ({ ...prev, language: next }))
      await refreshSettingsStore().catch(() => {})
      message.success(t('تم تغيير لغة البرنامج'))
    } catch (e: unknown) {
      setLocale(previous)
      message.error(e instanceof Error ? e.message : t('فشل'))
    } finally {
      setLanguageSaving(false)
    }
  }

  const normalizedQuery = query.trim().toLowerCase()
  const filteredGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (!normalizedQuery) return true
      return (
        t(item.label).toLowerCase().includes(normalizedQuery) ||
        item.label.toLowerCase().includes(normalizedQuery) ||
        item.keywords.toLowerCase().includes(normalizedQuery)
      )
    }),
  })).filter((group) => group.items.length > 0)

  const footer = (
    key: SettingsKey,
    onSave: () => void,
    options?: { reset?: () => void; extra?: React.ReactNode; note?: string; saveLabel?: string; saveIcon?: React.ReactNode }
  ) => {
    const saveLabel = options?.saveLabel || (key === 'security' ? t('حفظ كلمة المرور') : t('حفظ التغييرات'))
    return (
    <div className="settings-footer">
      <div className={`settings-save-note${dirty[key] ? ' is-dirty' : ''}`}>
        {dirty[key] ? (
          <>
            <span className="dot" /> {t('تغييرات غير محفوظة')}
          </>
        ) : (
          <>
            <CheckCircleFilled /> {options?.note || t('كل التغييرات محفوظة')}
          </>
        )}
      </div>
      <div className="settings-footer-actions">
        {options?.extra}
        {options?.reset && (
          <Button onClick={options.reset} disabled={!dirty[key]}>
            {t('إلغاء')}
          </Button>
        )}
        <Button
          type="primary"
          icon={options?.saveIcon || (key === 'security' ? <LockOutlined /> : <SaveOutlined />)}
          loading={!!saving[key]}
          disabled={!dirty[key]}
          onClick={onSave}
          aria-label={saveLabel}
        >
          {saveLabel}
        </Button>
      </div>
    </div>
    )
  }

  /** صفوف أي مجموعة من سجل الإعدادات (بلا غلاف) */
  const renderRegistryRows = (defs: SettingDef[], isDisabled?: (def: SettingDef) => boolean) => (
    <>
      {defs.map((def) => {
        const disabled = !!isDisabled?.(def)
        return (
          <SettingsRow key={def.key} label={t(def.labelAr)} desc={def.descAr ? t(def.descAr) : undefined}>
            <div className="settings-inline-field">
              <Form.Item
                name={def.key}
                className="settings-form-item"
                valuePropName={def.type === 'bool' ? 'checked' : 'value'}
                rules={rulesFor(def)}
              >
                {buildSettingControl(def, disabled)}
              </Form.Item>
              {def.requiresRestart && <span className="settings-badge">{t('يتطلب إعادة تشغيل')}</span>}
            </div>
          </SettingsRow>
        )
      })}
    </>
  )

  /** مجموعة بعنوان اختياري */
  const renderRegistryFields = (
    defs: SettingDef[],
    title?: string,
    isDisabled?: (def: SettingDef) => boolean
  ) => (
    <section className="settings-group">
      {title ? <div className="settings-group-title">{t(title)}</div> : null}
      {renderRegistryRows(defs, isDisabled)}
    </section>
  )

  const renderRegistrySection = (
    key: SettingsKey,
    form: FormInstance,
    defs: SettingDef[],
    hint?: string
  ) => {
    const visible = isWebMode() ? defs.filter((def) => !def.webHidden) : defs
    return (
      <>
        <Form form={form} layout="vertical" onValuesChange={() => markDirty(key)}>
          {renderRegistryFields(visible)}
        </Form>
        {hint ? <SettingsHint>{hint}</SettingsHint> : null}
        {footer(key, () => void saveRegistryGroup(key, form), { reset: () => resetForm(key, form) })}
      </>
    )
  }

  const renderCurrency = () =>
    renderRegistrySection(
      'currency',
      formCurrency,
      CURRENCY_DEFS,
      t('يُطبَّق رمز العملة وعدد الكسور فوراً على كل المبالغ في الشاشات والفواتير والتقارير.')
    )

  const visibleDefs = (defs: SettingDef[]) => (isWebMode() ? defs.filter((def) => !def.webHidden) : defs)

  const renderSales = () => (
    <>
      <Form form={formSales} layout="vertical" onValuesChange={() => markDirty('sales')}>
        {renderRegistryFields(visibleDefs(SALES_PAYMENT_DEFS), 'الدفع والزبون')}
        {renderRegistryFields(visibleDefs(SALES_PRINTING_DEFS), 'الطباعة والدرج')}
        {renderRegistryFields(visibleDefs(SALES_RULES_DEFS), 'قواعد البيع')}
      </Form>
      <SettingsHint>
        {t('هذه القواعد تُطبَّق فوراً على نقطة البيع: البيع بالسالب، الصلاحية، سقف الخصم، وطريقة الدفع الافتراضية.')}
      </SettingsHint>
      {footer('sales', () => void saveRegistryGroup('sales', formSales), { reset: () => resetForm('sales', formSales) })}
    </>
  )

  const renderInventory = () => (
    <>
      <Form form={formInventory} layout="vertical" onValuesChange={() => markDirty('inventory')}>
        {renderRegistryFields(visibleDefs(INVENTORY_DEFS), undefined, (def) =>
          def.key === 'inventory_barcode_prefix' && !autoBarcode
        )}
      </Form>
      <SettingsHint>
        {t('حد التنبيه الافتراضي يُستخدم فقط عند إنشاء منتج جديد بدون حد مخصص. الباركود التلقائي لا يغيّر باركودات المنتجات الموجودة.')}
      </SettingsHint>
      {footer('inventory', () => void saveRegistryGroup('inventory', formInventory), {
        reset: () => resetForm('inventory', formInventory),
      })}
    </>
  )

  const renderAppearance = () =>
    renderRegistrySection(
      'appearance',
      formAppearance,
      APPEARANCE_DEFS,
      t('يُطبَّق المظهر فوراً على كل النوافذ المفتوحة. الوضع الداكن يتبع تفضيل نظام Windows عند اختيار «حسب النظام».')
    )

  const renderSystem = () => {
    const behaviorDefs = isWebMode() ? SYSTEM_BEHAVIOR_DEFS.filter((def) => !def.webHidden) : SYSTEM_BEHAVIOR_DEFS
    const maintenanceDefs = isWebMode() ? SYSTEM_MAINTENANCE_DEFS.filter((def) => !def.webHidden) : SYSTEM_MAINTENANCE_DEFS
    return (
      <>
        <Form form={formSystem} layout="vertical" onValuesChange={() => markDirty('system')}>
          {renderRegistryFields(behaviorDefs, 'السلوك')}
          <section className="settings-group">
            <div className="settings-group-title">{t('الصيانة')}</div>
            {renderRegistryRows(maintenanceDefs)}
            <SettingsRow label={t('تصدير الإعدادات')} desc={t('حفظ كل إعدادات البرنامج في ملف JSON للنقل إلى جهاز آخر.')}>
              <Button icon={<FileTextOutlined />} onClick={() => void exportAllSettings()}>
                {t('تصدير إلى ملف')}
              </Button>
            </SettingsRow>
            <SettingsRow label={t('استيراد الإعدادات')} desc={t('استعادة الإعدادات من ملف JSON صادر من هذا البرنامج.')}>
              <>
                <input
                  ref={importInputRef}
                  type="file"
                  accept="application/json,.json"
                  style={{ display: 'none' }}
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    if (file) void importAllSettings(file)
                    event.target.value = ''
                  }}
                />
                <Button icon={<CloudDownloadOutlined />} onClick={() => importInputRef.current?.click()}>
                  {t('استيراد من ملف')}
                </Button>
              </>
            </SettingsRow>
            <SettingsRow label={t('حذف السجلات القديمة')} desc={t('يحذف سجلات التدقيق والتنبيهات الأقدم من مدة الاحتفاظ المحددة أعلاه.')}>
              <Button danger onClick={cleanupLogs}>
                {t('حذف السجلات')}
              </Button>
            </SettingsRow>
            <SettingsRow label={t('إعادة ضبط المصنع')} desc={t('إرجاع كل الإعدادات للقيم الافتراضية دون المساس بالبيانات التجارية.')}>
              <Button danger icon={<DeleteOutlined />} onClick={resetAllSettings}>
                {t('إعادة ضبط الإعدادات')}
              </Button>
            </SettingsRow>
          </section>
        </Form>

        <SettingsHint>
          {t('إعدادات التشغيل مع Windows والتصغير إلى شريط النظام تُطبَّق على هذا الجهاز فقط ولا تُصدَّر مع نسخة الإعدادات.')}
        </SettingsHint>

        <section className="settings-group settings-save-card" aria-label={t('حفظ البيانات')}>
          <div className="settings-save-card-head">
            <div className="settings-group-title">{t('حفظ البيانات')}</div>
            <span className={`settings-save-note${dirty.system ? ' is-dirty' : ''}`}>
              {dirty.system ? (
                <>
                  <span className="dot" /> {t('تغييرات غير محفوظة')}
                </>
              ) : (
                <>
                  <CheckCircleFilled /> {t('كل التغييرات محفوظة')}
                </>
              )}
            </span>
          </div>
          <div className="settings-save-card-body">
            <div className="settings-row-text">
              <div className="settings-row-label">{t('حفظ تغييرات السلوك والنظام')}</div>
              <div className="settings-row-desc">
                {t('يحفظ الشاشة الافتتاحية وسلوك التشغيل والإغلاق والقفل التلقائي ومدة الاحتفاظ بالسجلات.')}
              </div>
            </div>
            <div className="settings-save-card-actions">
              <Button onClick={() => resetForm('system', formSystem)} disabled={!dirty.system}>
                {t('إلغاء')}
              </Button>
              <Button
                type="primary"
                icon={<SaveOutlined />}
                loading={!!saving.system}
                disabled={!dirty.system}
                onClick={() => void saveRegistryGroup('system', formSystem)}
              >
                {t('حفظ التغييرات')}
              </Button>
            </div>
          </div>
        </section>
      </>
    )
  }

  const renderLanguage = () => (
    <section className="settings-group">
      <div className="settings-group-title">{t('لغة الواجهة')}</div>
      <div className="settings-language-grid">
        {SUPPORTED_LOCALES.map((option) => {
          const activeOpt = locale === option.value
          return (
            <button
              key={option.value}
              type="button"
              disabled={languageSaving}
              onClick={() => void changeLanguage(option.value)}
              className={`settings-lang${activeOpt ? ' is-active' : ''}`}
              aria-pressed={activeOpt}
            >
              <span className="settings-lang-top">
                <span className="settings-lang-name">
                  {option.value === 'ar' ? t('العربية') : 'Français'}
                </span>
                {activeOpt && <CheckCircleFilled />}
              </span>
              <span className="settings-lang-desc">
                {option.value === 'ar' ? t('من اليمين إلى اليسار') : t('من اليسار إلى اليمين')}
              </span>
              <span className="settings-lang-dir">{option.value === 'ar' ? 'RTL' : 'LTR'}</span>
            </button>
          )
        })}
      </div>
      <SettingsHint>{t('يُطبَّق تغيير اللغة فوراً على واجهة البرنامج والفاتورة والتقارير في كل النوافذ.')}</SettingsHint>
    </section>
  )

  const renderStore = () => (
    <>
      <Form form={formStore} layout="vertical" onValuesChange={() => markDirty('store')}>
        <section className="settings-group">
          <div className="settings-group-title">{t('بيانات المتجر')}</div>
          <SettingsRow label={t('اسم المتجر')} desc={t('الاسم الذي يظهر أعلى الفاتورة وفي تقارير الطباعة.')} required>
            <Form.Item
              name="storeName"
              className="settings-form-item"
              normalize={lettersOnly}
              rules={[{ required: true, message: t('مطلوب') }]}
            >
              <Input placeholder={t('متجر العام')} />
            </Form.Item>
          </SettingsRow>
          <SettingsRow label={t('رقم الهاتف')} desc={t('رقم التواصل الذي يُطبع مع بيانات المتجر.')}>
            <Form.Item name="storePhone" className="settings-form-item" normalize={digitsOnly}>
              <Input dir="ltr" style={{ textAlign: 'left' }} placeholder="0555 12 34 56" />
            </Form.Item>
          </SettingsRow>
          <SettingsRow label={t('العنوان')} desc={t('العنوان الكامل للمتجر كما سيظهر في الفاتورة.')}>
            <Form.Item name="storeAddress" className="settings-form-item">
              <Input placeholder={t('حي الأمل، الجزائر العاصمة')} />
            </Form.Item>
          </SettingsRow>
          <SettingsRow label={t('الرقم الجبائي (NIF)')} desc={t('الرقم الجبائي للمتجر إن وُجد.')}>
            <Form.Item name="storeTaxId" className="settings-form-item">
              <Input dir="ltr" style={{ textAlign: 'left' }} />
            </Form.Item>
          </SettingsRow>
          <SettingsRow label={t('السجل التجاري')} desc={t('رقم السجل التجاري إن وُجد.')}>
            <Form.Item name="storeCommercialReg" className="settings-form-item">
              <Input dir="ltr" style={{ textAlign: 'left' }} />
            </Form.Item>
          </SettingsRow>
        </section>
      </Form>
      <SettingsHint>
        {t('تُستخدم هذه البيانات في رأس الفاتورة المطبوعة. لتغيير الشعار أو الخطوط أو الحقول الإضافية، انتقل إلى «الفاتورة والطباعة».')}
      </SettingsHint>
      {footer('store', () => void saveStore(), { reset: () => resetForm('store', formStore) })}
    </>
  )

  const renderAlerts = () => (
    <>
      <Form form={formAlerts} layout="vertical" onValuesChange={() => markDirty('alerts')}>
        {renderRegistryFields(settingsByGroup('alerts'), undefined, (def) =>
          def.key === 'alerts_debt_threshold' && debtAlerts === false
        )}
      </Form>
      <SettingsHint>
        {t('القيمة الافتراضية 7 أيام. تُطبَّق التنبيهات الجديدة بعد الحفظ مباشرة.')}
      </SettingsHint>
      {footer('alerts', () => void saveAlerts(), { reset: () => resetForm('alerts', formAlerts) })}
    </>
  )

  const renderInvoice = () => {
    const labelSizeKey = String(loadedSettings.label_size_key || '40x30')
    const labelPreset = LABEL_SIZES.find((item) => item.key === labelSizeKey && item.key !== 'custom')
    const labelSizeText =
      labelSizeKey === 'custom'
        ? t('{width} × {height} مم', {
            width: Number(loadedSettings.label_width_mm) || 40,
            height: Number(loadedSettings.label_height_mm) || 30,
          })
        : t('{width} × {height} مم', {
            width: labelPreset?.widthMm ?? 40,
            height: labelPreset?.heightMm ?? 30,
          })
    const labelCopies = Number(loadedSettings.label_copies) || 3
    const labelPrinterName = String(loadedSettings.printer_label_name || '')
    const labelConfig = savedLabelConfig(loadedSettings as Record<string, unknown>)
    const visibleBlocks = LABEL_BLOCK_IDS.filter((id) => labelConfig.template[id].show).length
    return (
    <>
      <section className="settings-group">
        <div className="settings-group-title">{t('الفاتورة')}</div>
        <SettingsRow
          label={t('إعدادات الفاتورة الكاملة')}
          desc={t('الخطوط والأحجام والشعار والحقول والإجماليات، مع معاينة مباشرة.')}
        >
          <div className="settings-invoice-summary">
            <span className="settings-chip">
              <PrinterOutlined /> {invoicePrinter.name || t('غير مضبوطة')}
            </span>
            <span className="settings-chip">{invoicePrinter.width === '58mm' ? '58mm' : '80mm'}</span>
            <span className="settings-chip">{invoicePrinter.mode === 'html' ? 'HTML' : 'ESC/POS'}</span>
            <Button onClick={() => navigate('/settings/invoice')}>{t('فتح الإعدادات')}</Button>
          </div>
        </SettingsRow>
      </section>

      <Form form={formInvoiceTax} layout="vertical" onValuesChange={() => markDirty('invoice')}>
        {renderRegistryFields(INVOICE_TAX_DEFS, 'الضريبة')}
      </Form>

      <section className="settings-group">
        <div className="settings-group-title">{t('إعدادات الملصقات')}</div>
        <SettingsRow
          label={t('تصميم الملصق والمقاس والنسخ')}
          desc={t('تحكم كامل في موضع الباركود والسعر والاسم وكل عناصر الملصق، مع معاينة حقيقية بالسحب.')}
        >
          <div className="settings-invoice-summary">
            <span className="settings-chip">
              <PrinterOutlined /> {labelPrinterName || t('غير مضبوطة')}
            </span>
            <span className="settings-chip">{labelSizeText}</span>
            <span className="settings-chip">{t('{n} نسخ', { n: labelCopies })}</span>
            <span className="settings-chip">{t('{n} عناصر ظاهرة', { n: visibleBlocks })}</span>
            <Button onClick={() => navigate('/settings/invoice?tab=labels')}>{t('فتح الإعدادات')}</Button>
          </div>
        </SettingsRow>
      </section>

      {footer('invoice', () => void saveInvoiceTax(), { reset: resetInvoice })}
    </>
    )
  }

  const renderDatabase = () => (
    <>
      <section className="settings-group">
        <div className="settings-group-title">{t('حالة الاتصال')}</div>
        <SettingsRow label={t('الاتصال بخادم MySQL')} desc={t('يُفحص الاتصال تلقائياً عند فتح البرنامج وعند الحفظ.')}>
          <div className="settings-conn-line">
            <span className={`settings-conn ${health?.ok ? 'is-ok' : health ? 'is-bad' : ''}`}>
              <i />
              {health ? (health.ok ? t('متصل') : t('غير متصل')) : t('جاري الفحص...')}
              {health?.ok && health.latencyMs ? <em>{health.latencyMs}ms</em> : null}
            </span>
            {health?.info && (
              <span className="settings-conn-info" dir="ltr">
                {health.info.host}:{health.info.port}/{health.info.database}
              </span>
            )}
          </div>
        </SettingsRow>
      </section>

      <Form form={formNet} layout="vertical" onValuesChange={() => { markDirty('database'); setTestResult(null) }}>
        <section className="settings-group">
          <div className="settings-group-title">{t('إعدادات الاتصال')}</div>
          <SettingsRow label={t('مضيف قاعدة البيانات')} desc={t('IP أو اسم مضيف MySQL فقط — بدون منفذ وبدون http.')} required>
            <Form.Item
              name="dbHost"
              className="settings-form-item"
              rules={[
                { required: true, message: t('مطلوب') },
                { pattern: /^[a-zA-Z0-9.\-_]+$/, message: t('IP أو اسم المضيف فقط — بدون منفذ وبدون http') },
              ]}
            >
              <Input dir="ltr" style={{ textAlign: 'left' }} placeholder="127.0.0.1" disabled={!!dbEnv.host} />
            </Form.Item>
          </SettingsRow>
          <SettingsRow label={t('منفذ MySQL')} desc={t('عادة يكون 3306.')} required>
            <Form.Item name="dbPort" className="settings-form-item" rules={[{ required: true, message: t('مطلوب') }]}>
              <InputNumber min={1} max={65535} style={{ width: 150 }} disabled={!!dbEnv.port} />
            </Form.Item>
          </SettingsRow>
          <SettingsRow label={t('اسم قاعدة البيانات')}>
            <Form.Item name="dbName" className="settings-form-item">
              <Input dir="ltr" style={{ textAlign: 'left' }} placeholder="cosmetic_store" disabled={!!dbEnv.name} />
            </Form.Item>
          </SettingsRow>
          <SettingsRow label={t('المستخدم')}>
            <Form.Item name="dbUser" className="settings-form-item">
              <Input dir="ltr" style={{ textAlign: 'left' }} placeholder="root" disabled={!!dbEnv.user} />
            </Form.Item>
          </SettingsRow>
          <SettingsRow
            label={t('كلمة المرور')}
            desc={
              dbEnv.password
                ? t('كلمة المرور تأتي من متغيرات البيئة .env.')
                : dbPasswordSet
                  ? t('كلمة المرور محفوظة ومخفية — اترك الحقل فارغاً للإبقاء عليها.')
                  : t('لا توجد كلمة مرور محفوظة — أدخل واحدة لتعيينها.')
            }
          >
            <Form.Item name="dbPassword" className="settings-form-item">
              <Input.Password
                prefix={<LockOutlined />}
                autoComplete="new-password"
                disabled={!!dbEnv.password || !!clearDbPassword}
                placeholder={dbPasswordSet ? t('اتركه فارغاً للإبقاء على الكلمة الحالية') : t('كلمة مرور قاعدة البيانات')}
              />
            </Form.Item>
            {!dbEnv.password && dbPasswordSet && (
              <Form.Item
                name="dbPasswordClear"
                valuePropName="checked"
                className="settings-form-item"
                style={{ marginTop: 4 }}
              >
                <Checkbox>{t('حذف كلمة المرور (الاتصال بدون كلمة مرور)')}</Checkbox>
              </Form.Item>
            )}
          </SettingsRow>
        </section>
      </Form>

      {testResult && (
        <div className={`settings-test-result ${testResult.ok ? 'is-ok' : 'is-bad'}`}>
          {testResult.ok ? <CheckCircleFilled /> : <InfoCircleOutlined />}
          <span>{testResult.message}</span>
        </div>
      )}

      <section className="settings-group">
        <div className="settings-group-title">{t('استيراد المنتجات من برنامج قديم')}</div>
        <SettingsRow
          label={t('استيراد من ملف Excel / CSV')}
          desc={t('صدّر قائمة المنتجات من البرنامج القديم إلى Excel أو CSV ثم اختر الملف لاستيراد المنتجات والمخزون. لا يُعدَّل البرنامج القديم.')}
        >
          <Button loading={legacyImporting} onClick={() => void importLegacySpreadsheet()}>
            {t('اختيار ملف واستيراد')}
          </Button>
        </SettingsRow>
        <SettingsRow
          label={t('استكمال كميات المخزون الناقصة')}
          desc={t('إن استُوردت المنتجات بكميات فارغة، يقرأ قاعدة البرنامج القديم ويضع الكمية للمنتجات التي مخزونها صفر فقط دون تعديل المنتجات التي لها مخزون ودون تكرار المنتجات.')}
        >
          <Button loading={legacyRefreshing} onClick={() => void refreshLegacyStock()}>
            {t('استكمال المخزون من البرنامج القديم')}
          </Button>
        </SettingsRow>
      </section>

      {footer('database', () => void saveNetwork(), {
        reset: () => resetForm('database', formNet),
        extra: (
          <Button loading={testing} onClick={() => void testNetwork()}>
            {t('اختبار الاتصال')}
          </Button>
        ),
      })}
    </>
  )

  const renderAccount = () => {
    const minPasswordLength = Math.min(32, Math.max(4, Number(loadedSettings.security_password_min_length) || 8))
    const newPasswordRules = [
      {
        validator: (_rule: unknown, value: string) =>
          !value || String(value).length >= minPasswordLength
            ? Promise.resolve()
            : Promise.reject(new Error(t('{n} أحرف على الأقل', { n: minPasswordLength }))),
      },
    ]
    return (
    <>
      <section className="settings-group">
        <div className="settings-group-title">{t('حساب الدخول إلى البرنامج')}</div>
        <SettingsRow
          label={t('حساب الدخول الحالي')}
          desc={t('بيانات الدخول المستخدمة لفتح البرنامج.')}
        >
          <span className="settings-value" dir="ltr">{currentUser?.username || '—'}</span>
        </SettingsRow>
      </section>

      <Form form={formAccount} layout="vertical" onValuesChange={() => markDirty('account')}>
        <section className="settings-group">
          <div className="settings-group-title">{t('اسم المستخدم وكلمة المرور')}</div>
          <SettingsRow label={t('اسم المستخدم')} desc={t('يُستخدم للدخول إلى البرنامج. يمكنك تغييره في أي وقت.')} required>
            <Form.Item
              name="username"
              className="settings-form-item"
              rules={[
                { required: true, message: t('مطلوب') },
                { min: 3, message: t('3 أحرف على الأقل') },
                { max: 50, message: t('50 حرفاً كحد أقصى') },
              ]}
            >
              <Input prefix={<UserOutlined />} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder={t('اسم المستخدم للدخول')} />
            </Form.Item>
          </SettingsRow>
          <SettingsRow label={t('كلمة المرور الحالية')} desc={t('مطلوبة لتأكيد أي تغيير على بيانات الدخول.')} required>
            <Form.Item name="currentPassword" className="settings-form-item" rules={[{ required: true, message: t('مطلوب') }]}>
              <Input.Password prefix={<LockOutlined />} autoComplete="current-password" placeholder={t('كلمة المرور الحالية للدخول')} />
            </Form.Item>
          </SettingsRow>
          <SettingsRow
            label={t('كلمة المرور الجديدة')}
            desc={t('اتركها فارغة للإبقاء على كلمة المرور الحالية. الحد الأدنى {n} أحرف.', { n: minPasswordLength })}
          >
            <Form.Item name="newPassword" className="settings-form-item" rules={newPasswordRules}>
              <Input.Password prefix={<LockOutlined />} autoComplete="new-password" placeholder={t('كلمة مرور الدخول الجديدة')} />
            </Form.Item>
          </SettingsRow>
          <SettingsRow label={t('تأكيد كلمة المرور الجديدة')}>
            <Form.Item
              name="newPasswordConfirm"
              className="settings-form-item"
              dependencies={['newPassword']}
              rules={[
                ({ getFieldValue }) => ({
                  validator: (_rule, value: string) => {
                    const next = getFieldValue('newPassword')
                    if (!next) return Promise.resolve()
                    return value === next
                      ? Promise.resolve()
                      : Promise.reject(new Error(t('كلمتا المرور غير متطابقتين')))
                  },
                }),
              ]}
            >
              <Input.Password prefix={<LockOutlined />} autoComplete="new-password" placeholder={t('تأكيد كلمة مرور الدخول')} />
            </Form.Item>
          </SettingsRow>
        </section>
      </Form>

      <SettingsHint>
        {t('بعد تغيير اسم المستخدم أو كلمة المرور، استخدم البيانات الجديدة في الدخول القادم إلى البرنامج.')}
      </SettingsHint>

      {footer('account', () => void saveAccount(), {
        saveLabel: t('حفظ بيانات الحساب'),
        saveIcon: <UserOutlined />,
        reset: () => {
          formAccount.resetFields()
          formAccount.setFieldsValue({ username: currentUser?.username || '' })
        },
      })}
    </>
    )
  }

  const renderSettingsPassword = () => (
    <>
      <section className="settings-group">
        <div className="settings-group-title">{t('حماية قسم الإعدادات')}</div>
        <SettingsRow
          label={t('حالة الحماية')}
          desc={t('تُطلب كلمة المرور في كل مرة يُفتح فيها قسم الإعدادات.')}
        >
          <div className={`settings-security-state ${settingsPasswordSet ? 'is-ok' : 'is-warn'}`}>
            <span className="dot" />
            {settingsPasswordSet ? t('كلمة مرور خاصة مفعّلة') : t('غير مضبوطة — تُستخدم كلمة مرور حساب المدير')}
          </div>
        </SettingsRow>
      </section>

      <Form form={formSettingsPassword} layout="vertical" onValuesChange={() => markDirty('settingsPassword')}>
        <section className="settings-group">
          <div className="settings-group-title">{t('كلمة مرور الإعدادات')}</div>
          <SettingsRow label={t('كلمة المرور الجديدة')} desc={t('كلمة مرور مستقلة لفتح قسم الإعدادات. 4 أحرف على الأقل.')} required>
            <Form.Item
              name="settingsPassword"
              className="settings-form-item"
              rules={[{ required: true, message: t('مطلوب') }]}
            >
              <Input.Password prefix={<LockOutlined />} autoComplete="new-password" placeholder={t('كلمة مرور الإعدادات الجديدة')} />
            </Form.Item>
          </SettingsRow>
          <SettingsRow label={t('تأكيد كلمة المرور')} required>
            <Form.Item
              name="settingsPasswordConfirm"
              className="settings-form-item"
              dependencies={['settingsPassword']}
              rules={[
                { required: true, message: t('مطلوب') },
                ({ getFieldValue }) => ({
                  validator: (_rule, value: string) =>
                    value === getFieldValue('settingsPassword')
                      ? Promise.resolve()
                      : Promise.reject(new Error(t('كلمتا المرور غير متطابقتين'))),
                }),
              ]}
            >
              <Input.Password prefix={<LockOutlined />} autoComplete="new-password" placeholder={t('تأكيد كلمة مرور الإعدادات')} />
            </Form.Item>
          </SettingsRow>
        </section>
      </Form>

      <SettingsHint>
        {t('إن لم تُضبط كلمة مرور خاصة للإعدادات، يستخدم قسم الإعدادات كلمة مرور حساب المدير.')}
      </SettingsHint>

      {footer('settingsPassword', () => void saveSettingsPassword(), {
        saveLabel: t('حفظ كلمة مرور الإعدادات'),
        reset: () => resetForm('settingsPassword', formSettingsPassword),
        extra: (
          <Button danger icon={<DeleteOutlined />} disabled={!settingsPasswordSet || !!saving.settingsPassword} onClick={removeSettingsPassword}>
            {t('إزالة كلمة المرور الخاصة')}
          </Button>
        ),
      })}
    </>
  )

  const renderReportsPassword = () => (
    <>
      <section className="settings-group">
        <div className="settings-group-title">{t('حماية قسم التقارير')}</div>
        <SettingsRow
          label={t('حالة الحماية')}
          desc={t('تُطلب كلمة المرور في كل مرة يُفتح فيها قسم التقارير.')}
        >
          <div className={`settings-security-state ${reportsPasswordSet ? 'is-ok' : 'is-warn'}`}>
            <span className="dot" />
            {reportsPasswordSet ? t('كلمة مرور خاصة مفعّلة') : t('غير مضبوطة — تُستخدم كلمة مرور حساب المدير')}
          </div>
        </SettingsRow>
      </section>

      <Form form={formSecurity} layout="vertical" onValuesChange={() => markDirty('security')}>
        <section className="settings-group">
          <div className="settings-group-title">{t('كلمة مرور التقارير')}</div>
          <SettingsRow label={t('كلمة المرور الجديدة')} desc={t('كلمة مرور مستقلة لفتح قسم التقارير. 4 أحرف على الأقل.')} required>
            <Form.Item
              name="reportsPassword"
              className="settings-form-item"
              rules={[{ required: true, message: t('مطلوب') }]}
            >
              <Input.Password prefix={<LockOutlined />} autoComplete="new-password" placeholder={t('أدخل كلمة المرور')} />
            </Form.Item>
          </SettingsRow>
          <SettingsRow label={t('تأكيد كلمة المرور')} required>
            <Form.Item
              name="reportsPasswordConfirm"
              className="settings-form-item"
              dependencies={['reportsPassword']}
              rules={[
                { required: true, message: t('مطلوب') },
                ({ getFieldValue }) => ({
                  validator: (_rule, value: string) =>
                    value === getFieldValue('reportsPassword')
                      ? Promise.resolve()
                      : Promise.reject(new Error(t('كلمتا المرور غير متطابقتين'))),
                }),
              ]}
            >
              <Input.Password prefix={<LockOutlined />} autoComplete="new-password" placeholder={t('أعد إدخال كلمة المرور')} />
            </Form.Item>
          </SettingsRow>
        </section>
      </Form>

      <SettingsHint>
        {t('إن لم تُضبط كلمة مرور خاصة، يستخدم قسم التقارير كلمة مرور حساب المدير.')}
      </SettingsHint>

      {footer('security', () => void saveReportsPassword(), {
        reset: () => resetForm('security', formSecurity),
        extra: (
          <Button danger icon={<DeleteOutlined />} disabled={!reportsPasswordSet || !!saving.security} onClick={removeReportsPassword}>
            {t('إزالة كلمة المرور الخاصة')}
          </Button>
        ),
      })}
    </>
  )

  const renderSecurityPolicy = () => (
    <>
      <Form form={formSecurityPolicy} layout="vertical" onValuesChange={() => markDirty('securityPolicy')}>
        {renderRegistryFields(SECURITY_POLICY_DEFS)}
      </Form>
      <SettingsHint>
        {t('تُطبَّق سياسة طول كلمة المرور على كلمة مرور الدخول عند إنشائها أو تغييرها.')}
      </SettingsHint>
      {footer('securityPolicy', () => void saveRegistryGroup('securityPolicy', formSecurityPolicy), {
        reset: () => resetForm('securityPolicy', formSecurityPolicy),
      })}
    </>
  )

  const tabLabel = (key: SettingsKey, label: string) => (
    <span className="settings-tab-label">
      {t(label)}
      {dirty[key] ? <i className="settings-tab-dirty" title={t('تغييرات غير محفوظة')} aria-hidden="true" /> : null}
    </span>
  )

  const renderSecurityHub = () => (
    <Tabs
      className="settings-security-tabs"
      defaultActiveKey="account"
      items={[
        { key: 'account', label: tabLabel('account', 'حساب الدخول'), forceRender: true, children: renderAccount() },
        {
          key: 'settingsPassword',
          label: tabLabel('settingsPassword', 'كلمة مرور الإعدادات'),
          forceRender: true,
          children: renderSettingsPassword(),
        },
        {
          key: 'security',
          label: tabLabel('security', 'كلمة مرور التقارير'),
          forceRender: true,
          children: renderReportsPassword(),
        },
        {
          key: 'securityPolicy',
          label: tabLabel('securityPolicy', 'سياسة الأمان'),
          forceRender: true,
          children: renderSecurityPolicy(),
        },
      ]}
    />
  )

  const pageViews: Array<{ key: SettingsKey; node: React.ReactNode }> = [
    { key: 'store', node: renderStore() },
    { key: 'currency', node: renderCurrency() },
    { key: 'language', node: renderLanguage() },
    { key: 'sales', node: renderSales() },
    { key: 'inventory', node: renderInventory() },
    { key: 'alerts', node: renderAlerts() },
    { key: 'invoice', node: renderInvoice() },
    { key: 'appearance', node: renderAppearance() },
    { key: 'system', node: renderSystem() },
    { key: 'database', node: renderDatabase() },
    { key: 'securityHub', node: renderSecurityHub() },
    { key: 'phone', node: <PhoneSettingsTab /> },
  ]

  const shownKey: SettingsKey = loadError ? 'database' : active
  const meta = PAGE_META[shownKey]

  return (
    <div className={`page settings-page${standalone ? ' settings-standalone' : ''}`}>
      <div className="settings-shell">
        <aside className="settings-side">
          <div className="settings-side-head">
            <div className="settings-side-title">{t('الإعدادات')}</div>
            <div className="settings-side-sub">{t('إدارة النظام والتفضيلات')}</div>
          </div>
          <div className="settings-search">
            <SearchOutlined />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('ابحث في الإعدادات...')}
              aria-label={t('ابحث في الإعدادات...')}
            />
          </div>
          <nav className="settings-nav">
            {filteredGroups.length === 0 ? (
              <div className="settings-nav-empty">{t('لا توجد نتائج')}</div>
            ) : (
              filteredGroups.map((group) => (
                <div key={group.label}>
                  <div className="settings-nav-label">{t(group.label)}</div>
                  {group.items.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      className={`settings-nav-item${shownKey === item.key ? ' is-active' : ''}`}
                      onClick={() => setActive(item.key)}
                      aria-label={t(item.label)}
                      aria-current={shownKey === item.key ? 'page' : undefined}
                    >
                      <span className="settings-nav-icon">{item.icon}</span>
                      <span>{t(item.label)}</span>
                    </button>
                  ))}
                </div>
              ))
            )}
          </nav>
          <div className="settings-side-foot">
            <span className={`settings-side-state ${health?.ok ? 'is-ok' : health ? 'is-bad' : ''}`}>
              <i /> {health ? (health.ok ? t('متصل') : t('غير متصل')) : t('...')}
            </span>
          </div>
        </aside>

        <main className="settings-content">
          <header className="settings-c-head">
            <div>
              <h1>{t(meta.title)}</h1>
              <p>{t(meta.desc)}</p>
            </div>
            <div className="settings-head-side">
              {standalone && <ZoomControl tone="light" />}
              <span className={`settings-conn ${health?.ok ? 'is-ok' : health ? 'is-bad' : ''}`}>
                <i />
                {health ? (health.ok ? t('متصل بقاعدة البيانات') : t('غير متصل')) : t('جاري الفحص...')}
                {health?.ok && health.latencyMs ? <em>{health.latencyMs}ms</em> : null}
              </span>
              <button
                type="button"
                className="settings-icon-btn"
                title={t('تحديث الحالة')}
                aria-label={t('تحديث الحالة')}
                onClick={() => void load(false)}
                disabled={refreshing}
              >
                <ReloadOutlined spin={refreshing} />
              </button>
            </div>
          </header>

          <div className="settings-page-body" ref={bodyRef}>
            {loading ? (
              <div className="settings-loading">
                <Spin size="large" />
              </div>
            ) : loadError ? (
              <>
                <div className="settings-load-error">
                  <Alert
                    type="error"
                    showIcon
                    message={t('تعذر تحميل الإعدادات')}
                    description={loadError}
                    action={
                      <Button size="small" onClick={() => void load(true)}>
                        {t('إعادة المحاولة')}
                      </Button>
                    }
                  />
                </div>
                <SettingsHint>
                  {t('يمكنك تعديل اتصال قاعدة البيانات من هنا لإصلاح الاتصال ثم إعادة المحاولة.')}
                </SettingsHint>
                {renderDatabase()}
              </>
            ) : (
              pageViews.map((view) => (
                <div
                  key={view.key}
                  className={`settings-view${shownKey === view.key ? ' is-active' : ''}`}
                  aria-hidden={shownKey !== view.key}
                  hidden={shownKey !== view.key}
                >
                  {view.node}
                </div>
              ))
            )}
          </div>
        </main>
      </div>
    </div>
  )
}

export default Settings
