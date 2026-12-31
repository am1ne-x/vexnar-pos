import { contextBridge, ipcRenderer } from 'electron'
import type {
  LegacyImportFileResult,
  LegacyImportPasswordResult,
  LegacyImportState,
  LegacyStockRefreshResult,
} from '../common/legacyImport'

/**
 * Preload - كشف API آمن للـ Renderer عبر contextBridge
 * @see docs/architecture.md:2.2
 * محصن: قنوات محددة بوضوح + typing صارم (CWE-116, CWE-90)
 */

// Whitelist للقنوات المسموحة - أي invoke خارجها يُرفض
const ALLOWED_CHANNELS = new Set([
  'products:list', 'products:index', 'products:images', 'products:labelConfigs', 'products:getLabelConfig', 'products:setLabelConfig', 'products:get', 'products:getByBarcode', 'products:create', 'products:update', 'products:delete', 'products:hardDelete', 'products:restore', 'products:lowStock', 'products:expiryAlerts',
  'categories:list', 'categories:create', 'categories:update', 'categories:delete',
  'suppliers:list', 'suppliers:get', 'suppliers:create', 'suppliers:update', 'suppliers:delete', 'suppliers:statement', 'suppliers:pay',
  'customers:list', 'customers:get', 'customers:create', 'customers:update', 'customers:delete', 'customers:statement', 'customers:pay',
  'purchases:list', 'purchases:get', 'purchases:create', 'purchases:delete',
  'sales:list', 'sales:get', 'sales:create', 'sales:update', 'sales:return', 'sales:return-quick', 'sales:hold', 'sales:held:list', 'sales:held:resume', 'sales:held:delete',
  'inventory:movements', 'inventory:adjust', 'inventory:alerts', 'inventory:batches', 'inventory:counts:list', 'inventory:counts:get', 'inventory:counts:create', 'inventory:counts:complete',
  'expenses:list', 'expenses:create', 'expenses:update', 'expenses:delete', 'expenses:categories', 'expenses:categories:create', 'expenses:categories:delete',
  'reports:unlock', 'reports:lock',
  'reports:sales', 'reports:purchases', 'reports:inventory', 'reports:profit', 'reports:product-profit', 'reports:expenses', 'reports:debts', 'reports:returns', 'reports:export', 'reports:exportPdf',
  'settings:get', 'settings:public', 'settings:unlock', 'settings:lock', 'settings:update', 'settings:testConnection',
  'settings:export', 'settings:import', 'settings:reset', 'settings:cleanupLogs',
  'auth:login', 'auth:me', 'auth:changePassword', 'auth:users', 'auth:updateAccount',
  'system:health', 'printer:print', 'printer:list', 'printer:printLabel', 'printer:config', 'printer:openDrawer', 'printer:discover', 'printer:provision', 'printer:open-windows-settings', 'printer:diagnose', 'printer:testPrint', 'printer:saveSetup', 'connection:changed',
  'phone:status', 'phone:refresh', 'phone:set-enabled', 'phone:allow-firewall', 'phone:is-enabled',
  'phone:intro-seen', 'phone:intro-done',
  'window:open-pos',
  'window:open-reports',
  'window:open-settings',
  'window:close-reports',
  'window:close-settings',
  'window:toggle-fullscreen',
  'ui:zoom:get',
  'ui:zoom:set',
  'ui:zoom:changed',
  'images:fetch',
  'app:launch-id',
  'app:trial-status',
  'app:trial-open-order',
  'app:trial-open-video',
  'app:trial-quit',
  'language:changed',
  'legacy-import:status',
  'legacy-import:password',
  'legacy-import:file',
  'legacy-import:retry',
  'legacy-import:skip',
  'legacy-import:refresh-stock',
])

function safeInvoke(channel: string, ...args: unknown[]): Promise<unknown> {
  if (!ALLOWED_CHANNELS.has(channel)) {
    return Promise.reject(new Error(`IPC channel محظور: ${channel}`))
  }
  return ipcRenderer.invoke(channel, ...args)
}

/** حالة النسخة التجريبية (يوم واحد) كما يعيدها المشغّل/العملية الرئيسية. */
export interface TrialStatusInfo {
  edition: 'trial' | 'full'
  active: boolean
  problem: 'expired' | 'tampered' | 'clock_rollback' | 'binding_mismatch' | null
  remainingMs: number
  startedAt: string
  expiresAt: string
  lastSeen: string
  videoPath: string
  readmePath: string
}

export interface CosmeticApi {
  app: {
    /** معرّف فريد لهذا التشغيل من البرنامج — يتغيّر عند كل إعادة تشغيل */
    launchId: () => Promise<string>
    /** الاشتراك في تغيير لغة البرنامج من أي نافذة أخرى */
    onLanguageChange: (cb: (locale: string) => void) => () => void
    /** الاشتراك في تغيير الإعدادات من أي نافذة أخرى */
    onSettingsChange: (cb: () => void) => () => void
    /** حالة النسخة التجريبية (null في النسخة الكاملة أو وضع الويب) */
    trialStatus: () => Promise<TrialStatusInfo | null>
    /** بثّ حالة التجربة من العملية الرئيسية كل 30 ثانية */
    onTrialStatus: (cb: (status: TrialStatusInfo) => void) => () => void
    /** يفتح صفحة طلب النسخة الكاملة في المتصفح */
    openTrialOrder: () => Promise<void>
    /** يشغّل فيديو التدريب بمشغل ويندوز */
    openTrialVideo: () => Promise<void>
    /** إغلاق البرنامج (من رسالة انتهاء التجربة) */
    quitTrial: () => Promise<void>
  }
  products: {
    list: (params?: unknown) => Promise<unknown>
    index: () => Promise<unknown>
    images: (ids: number[]) => Promise<unknown>
    labelConfigs: (ids: number[]) => Promise<unknown>
    getLabelConfig: (id: number) => Promise<unknown>
    setLabelConfig: (id: number, config: unknown) => Promise<unknown>
    get: (id: number) => Promise<unknown>
    getByBarcode: (barcode: string) => Promise<unknown>
    create: (data: unknown) => Promise<unknown>
    update: (id: number, data: unknown) => Promise<unknown>
    delete: (id: number) => Promise<unknown>
    hardDelete: (id: number) => Promise<unknown>
    restore: (id: number) => Promise<unknown>
    lowStock: () => Promise<unknown>
    expiryAlerts: (days?: number) => Promise<unknown>
  }
  categories: {
    list: () => Promise<unknown>
    create: (data: unknown) => Promise<unknown>
    update: (id: number, data: unknown) => Promise<unknown>
    delete: (id: number) => Promise<unknown>
  }
  suppliers: {
    list: (params?: unknown) => Promise<unknown>
    get: (id: number) => Promise<unknown>
    create: (data: unknown) => Promise<unknown>
    update: (id: number, data: unknown) => Promise<unknown>
    delete: (id: number) => Promise<unknown>
    statement: (id: number) => Promise<unknown>
    pay: (id: number, data: unknown) => Promise<unknown>
  }
  customers: {
    list: (params?: unknown) => Promise<unknown>
    get: (id: number) => Promise<unknown>
    create: (data: unknown) => Promise<unknown>
    update: (id: number, data: unknown) => Promise<unknown>
    delete: (id: number) => Promise<unknown>
    statement: (id: number) => Promise<unknown>
    pay: (id: number, data: unknown) => Promise<unknown>
  }
  purchases: {
    list: (params?: unknown) => Promise<unknown>
    get: (id: number) => Promise<unknown>
    create: (data: unknown) => Promise<unknown>
    delete: (id: number) => Promise<unknown>
  }
  sales: {
    list: (params?: unknown) => Promise<unknown>
    get: (id: number) => Promise<unknown>
    create: (data: unknown) => Promise<unknown>
    update: (id: number, data: unknown) => Promise<unknown>
    return: (saleId: number, data: unknown) => Promise<unknown>
    returnQuick: (data: unknown) => Promise<unknown>
    hold: (data: unknown) => Promise<unknown>
    heldList: () => Promise<unknown>
    heldResume: (heldId: number, paidAmount: number) => Promise<unknown>
    heldDelete: (heldId: number) => Promise<unknown>
  }
  inventory: {
    movements: (params?: unknown) => Promise<unknown>
    adjust: (data: unknown) => Promise<unknown>
    alerts: () => Promise<unknown>
    batches: (productId: number) => Promise<unknown>
    countsList: () => Promise<unknown>
    countsGet: (id: number) => Promise<unknown>
    countsCreate: (data: unknown) => Promise<unknown>
    countsComplete: (id: number) => Promise<unknown>
  }
  expenses: {
    list: (params?: unknown) => Promise<unknown>
    create: (data: unknown) => Promise<unknown>
    update: (id: number, data: unknown) => Promise<unknown>
    delete: (id: number) => Promise<unknown>
    categories: () => Promise<unknown>
    categoriesCreate: (data: { name: string; description?: string | null }) => Promise<unknown>
    categoriesDelete: (id: number) => Promise<unknown>
  }
  reports: {
    /** فتح قسم التقارير بكلمة المرور */
    unlock: (password: string) => Promise<unknown>
    /** إعادة قفل التقارير عند إخفاء نافذتها */
    onLock: (cb: () => void) => () => void
    sales: (q?: unknown) => Promise<unknown>
    purchases: (q?: unknown) => Promise<unknown>
    inventory: (q?: unknown) => Promise<unknown>
    profit: (q?: unknown) => Promise<unknown>
    productProfit: (q?: unknown) => Promise<unknown>
    expenses: (q?: unknown) => Promise<unknown>
    debts: (q?: unknown) => Promise<unknown>
    returns: (q?: unknown) => Promise<unknown>
    export: (q?: unknown) => Promise<unknown>
    exportPdf: (q?: unknown) => Promise<unknown>
  }
  settings: {
    getPublic: () => Promise<unknown>
    /** فتح قسم الإعدادات بكلمة المرور */
    unlock: (password: string) => Promise<unknown>
    /** إعادة قفل الإعدادات عند إخفاء نافذتها */
    onLock: (cb: () => void) => () => void
    get: (authToken?: string) => Promise<unknown>
    update: (data: unknown, authToken?: string) => Promise<unknown>
    testConnection: (params: unknown, authToken?: string) => Promise<unknown>
    exportAll: (authToken?: string) => Promise<unknown>
    importAll: (payload: unknown, authToken?: string) => Promise<unknown>
    reset: (authToken?: string) => Promise<unknown>
    cleanupLogs: (authToken?: string) => Promise<unknown>
  }
  auth: {
    login: (data: unknown) => Promise<unknown>
    me: (username: string) => Promise<unknown>
    changePassword: (username: string, oldPass: string, newPass: string) => Promise<unknown>
    /** تحديث اسم المستخدم/كلمة مرور الدخول للحساب المدير */
    updateAccount: (data: unknown, authToken?: string) => Promise<unknown>
    users: () => Promise<unknown>
  }
  system: {
    health: () => Promise<unknown>
    onConnectionChange: (cb: (data: { isConnected: boolean; latencyMs?: number }) => void) => () => void
  }
  printer: {
    print: (data: unknown) => Promise<unknown>
    list: (force?: boolean) => Promise<unknown>
    printLabel: (payload: unknown) => Promise<unknown>
    config: () => Promise<unknown>
    discover: () => Promise<unknown>
    provision: (deviceId: string) => Promise<unknown>
    openWindowsSettings: () => Promise<unknown>
    diagnose: () => Promise<unknown>
    testPrint: (printerName: string, kind: 'receipt' | 'label') => Promise<unknown>
    saveSetup: (payload: unknown) => Promise<unknown>
    openDrawer: () => Promise<unknown>
    /** وصل/فصل طابعة USB — تحديث القائمة بلا إعادة تشغيل */
    onDevicesChanged: (cb: () => void) => () => void
  }
  phone: {
    status: (authToken?: string) => Promise<unknown>
    refresh: (authToken?: string) => Promise<unknown>
    setEnabled: (enabled: boolean, authToken?: string) => Promise<unknown>
    allowFirewall: (authToken?: string) => Promise<unknown>
    isEnabled: () => Promise<boolean>
    introSeen: (authToken?: string) => Promise<boolean>
    markIntroDone: (authToken?: string) => Promise<boolean>
    /** اشتراك في تغيّر حالة خادم الهاتف (شبكة/إعداد) */
    onChange: (cb: () => void) => () => void
  }
  window: {
    openPos: () => Promise<unknown>
    openReports: () => Promise<unknown>
    openSettings: () => Promise<unknown>
    closeReports: () => Promise<unknown>
    closeSettings: () => Promise<unknown>
    toggleFullscreen: () => Promise<boolean>
  }
  uiZoom: {
    /** التكبير الحالي للبرنامج */
    get: () => Promise<{ factor: number }>
    /** يطبّق التكبير على البرنامج ويحفظه، ويعيد القيمة بعد الضبط */
    set: (factor: number) => Promise<number>
    /** تغيّر التكبير من نافذة أخرى */
    onChange: (cb: (factor: number) => void) => () => void
  }
  images: {
    fetch: (url: string) => Promise<unknown>
  }
  legacyImport: {
    /** حالة الاستيراد التلقائي من البرنامج القديم (أول تشغيل) */
    status: () => Promise<LegacyImportState>
    /** بثّ تغيّر الحالة من العملية الرئيسية */
    onStatus: (cb: (state: LegacyImportState) => void) => () => void
    /** نافذة كلمة السر الاستثنائية للقواعد المشفّرة */
    submitPassword: (password: string) => Promise<LegacyImportPasswordResult>
    /** فتح نافذة اختيار ملف Excel/CSV واستيراده */
    importFromFile: () => Promise<LegacyImportFileResult>
    /** إعادة المحاولة بعد فشل الاستيراد التلقائي */
    retry: () => Promise<boolean>
    /** تخطّي الاستيراد التلقائي (تُكتب علامة الانتهاء) */
    skip: () => Promise<boolean>
    /** استكمال كميات المخزون الناقصة (التي كميتها صفر) من قاعدة البرنامج القديم */
    refreshFromDatabase: () => Promise<LegacyStockRefreshResult>
  }
}

const api: CosmeticApi = {
  app: {
    launchId: () => safeInvoke('app:launch-id') as Promise<string>,
    onLanguageChange: (cb: (locale: string) => void) => {
      const handler = (_e: unknown, locale: string) => cb(locale)
      ipcRenderer.on('language:changed', handler)
      return () => ipcRenderer.removeListener('language:changed', handler)
    },
    onSettingsChange: (cb: () => void) => {
      const handler = () => cb()
      ipcRenderer.on('settings:changed', handler)
      return () => ipcRenderer.removeListener('settings:changed', handler)
    },
    trialStatus: () => safeInvoke('app:trial-status') as Promise<TrialStatusInfo | null>,
    onTrialStatus: (cb: (status: TrialStatusInfo) => void) => {
      const handler = (_e: unknown, status: TrialStatusInfo) => cb(status)
      ipcRenderer.on('trial:status', handler)
      return () => ipcRenderer.removeListener('trial:status', handler)
    },
    openTrialOrder: () => safeInvoke('app:trial-open-order') as Promise<void>,
    openTrialVideo: () => safeInvoke('app:trial-open-video') as Promise<void>,
    quitTrial: () => safeInvoke('app:trial-quit') as Promise<void>,
  },
  products: {
    list: (params?: unknown) => safeInvoke('products:list', params),
    index: () => safeInvoke('products:index'),
    images: (ids: number[]) => safeInvoke('products:images', ids),
    labelConfigs: (ids: number[]) => safeInvoke('products:labelConfigs', ids),
    getLabelConfig: (id: number) => safeInvoke('products:getLabelConfig', id),
    setLabelConfig: (id: number, config: unknown) => safeInvoke('products:setLabelConfig', id, config),
    get: (id: number) => safeInvoke('products:get', id),
    getByBarcode: (barcode: string) => safeInvoke('products:getByBarcode', barcode),
    create: (data: unknown) => safeInvoke('products:create', data),
    update: (id: number, data: unknown) => safeInvoke('products:update', id, data),
    delete: (id: number) => safeInvoke('products:delete', id),
    hardDelete: (id: number) => safeInvoke('products:hardDelete', id),
    restore: (id: number) => safeInvoke('products:restore', id),
    lowStock: () => safeInvoke('products:lowStock'),
    expiryAlerts: (days?: number) => safeInvoke('products:expiryAlerts', days),
  },
  categories: {
    list: () => safeInvoke('categories:list'),
    create: (data: unknown) => safeInvoke('categories:create', data),
    update: (id: number, data: unknown) => safeInvoke('categories:update', id, data),
    delete: (id: number) => safeInvoke('categories:delete', id),
  },
  suppliers: {
    list: (params?: unknown) => safeInvoke('suppliers:list', params),
    get: (id: number) => safeInvoke('suppliers:get', id),
    create: (data: unknown) => safeInvoke('suppliers:create', data),
    update: (id: number, data: unknown) => safeInvoke('suppliers:update', id, data),
    delete: (id: number) => safeInvoke('suppliers:delete', id),
    statement: (id: number) => safeInvoke('suppliers:statement', id),
    pay: (id: number, data: unknown) => safeInvoke('suppliers:pay', id, data),
  },
  customers: {
    list: (params?: unknown) => safeInvoke('customers:list', params),
    get: (id: number) => safeInvoke('customers:get', id),
    create: (data: unknown) => safeInvoke('customers:create', data),
    update: (id: number, data: unknown) => safeInvoke('customers:update', id, data),
    delete: (id: number) => safeInvoke('customers:delete', id),
    statement: (id: number) => safeInvoke('customers:statement', id),
    pay: (id: number, data: unknown) => safeInvoke('customers:pay', id, data),
  },
  purchases: {
    list: (params?: unknown) => safeInvoke('purchases:list', params),
    get: (id: number) => safeInvoke('purchases:get', id),
    create: (data: unknown) => safeInvoke('purchases:create', data),
    delete: (id: number) => safeInvoke('purchases:delete', id),
  },
  sales: {
    list: (params?: unknown) => safeInvoke('sales:list', params),
    get: (id: number) => safeInvoke('sales:get', id),
    create: (data: unknown) => safeInvoke('sales:create', data),
    update: (id: number, data: unknown) => safeInvoke('sales:update', id, data),
    return: (saleId: number, data: unknown) => safeInvoke('sales:return', saleId, data),
    returnQuick: (data: unknown) => safeInvoke('sales:return-quick', data),
    hold: (data: unknown) => safeInvoke('sales:hold', data),
    heldList: () => safeInvoke('sales:held:list'),
    heldResume: (heldId: number, paidAmount: number) => safeInvoke('sales:held:resume', heldId, paidAmount),
    heldDelete: (heldId: number) => safeInvoke('sales:held:delete', heldId),
  },
  inventory: {
    movements: (params?: unknown) => safeInvoke('inventory:movements', params),
    adjust: (data: unknown) => safeInvoke('inventory:adjust', data),
    alerts: () => safeInvoke('inventory:alerts'),
    batches: (productId: number) => safeInvoke('inventory:batches', productId),
    countsList: () => safeInvoke('inventory:counts:list'),
    countsGet: (id: number) => safeInvoke('inventory:counts:get', id),
    countsCreate: (data: unknown) => safeInvoke('inventory:counts:create', data),
    countsComplete: (id: number) => safeInvoke('inventory:counts:complete', id),
  },
  expenses: {
    list: (params?: unknown) => safeInvoke('expenses:list', params),
    create: (data: unknown) => safeInvoke('expenses:create', data),
    update: (id: number, data: unknown) => safeInvoke('expenses:update', id, data),
    delete: (id: number) => safeInvoke('expenses:delete', id),
    categories: () => safeInvoke('expenses:categories'),
    categoriesCreate: (data: { name: string; description?: string | null }) => safeInvoke('expenses:categories:create', data),
    categoriesDelete: (id: number) => safeInvoke('expenses:categories:delete', id),
  },
  reports: {
    unlock: (password: string) => safeInvoke('reports:unlock', password),
    onLock: (cb: () => void) => {
      if (!ALLOWED_CHANNELS.has('reports:lock')) throw new Error('Channel محظور')
      const handler = () => cb()
      ipcRenderer.on('reports:lock', handler)
      return () => ipcRenderer.removeListener('reports:lock', handler)
    },
    sales: (q?: unknown) => safeInvoke('reports:sales', q),
    purchases: (q?: unknown) => safeInvoke('reports:purchases', q),
    inventory: (q?: unknown) => safeInvoke('reports:inventory', q),
    profit: (q?: unknown) => safeInvoke('reports:profit', q),
    productProfit: (q?: unknown) => safeInvoke('reports:product-profit', q),
    expenses: (q?: unknown) => safeInvoke('reports:expenses', q),
    debts: (q?: unknown) => safeInvoke('reports:debts', q),
    returns: (q?: unknown) => safeInvoke('reports:returns', q),
    export: (q?: unknown) => safeInvoke('reports:export', q),
    exportPdf: (q?: unknown) => safeInvoke('reports:exportPdf', q),
  },
  settings: {
    getPublic: () => safeInvoke('settings:public'),
    unlock: (password: string) => safeInvoke('settings:unlock', password),
    onLock: (cb: () => void) => {
      if (!ALLOWED_CHANNELS.has('settings:lock')) throw new Error('Channel محظور')
      const handler = () => cb()
      ipcRenderer.on('settings:lock', handler)
      return () => ipcRenderer.removeListener('settings:lock', handler)
    },
    get: (authToken?: string) => safeInvoke('settings:get', authToken),
    update: (data: unknown, authToken?: string) => safeInvoke('settings:update', data, authToken),
    testConnection: (params: unknown, authToken?: string) => safeInvoke('settings:testConnection', params, authToken),
    exportAll: (authToken?: string) => safeInvoke('settings:export', authToken),
    importAll: (payload: unknown, authToken?: string) => safeInvoke('settings:import', payload, authToken),
    reset: (authToken?: string) => safeInvoke('settings:reset', authToken),
    cleanupLogs: (authToken?: string) => safeInvoke('settings:cleanupLogs', authToken),
  },
  auth: {
    login: (data: unknown) => safeInvoke('auth:login', data),
    me: (username: string) => safeInvoke('auth:me', username),
    changePassword: (username: string, oldPass: string, newPass: string) => safeInvoke('auth:changePassword', username, oldPass, newPass),
    updateAccount: (data: unknown, authToken?: string) => safeInvoke('auth:updateAccount', data, authToken),
    users: () => safeInvoke('auth:users'),
  },
  system: {
    health: () => safeInvoke('system:health'),
    onConnectionChange: (cb: (data: { isConnected: boolean; latencyMs?: number }) => void) => {
      if (!ALLOWED_CHANNELS.has('connection:changed')) throw new Error('Channel محظور')
      const handler = (_e: unknown, data: { isConnected: boolean; latencyMs?: number }) => cb(data)
      ipcRenderer.on('connection:changed', handler)
      return () => ipcRenderer.removeListener('connection:changed', handler)
    },
  },
  printer: {
    print: (data: unknown) => safeInvoke('printer:print', data),
    list: (force?: boolean) => safeInvoke('printer:list', force === true),
    printLabel: (payload: unknown) => safeInvoke('printer:printLabel', payload),
    config: () => safeInvoke('printer:config'),
    discover: () => safeInvoke('printer:discover'),
    provision: (deviceId: string) => safeInvoke('printer:provision', { deviceId }),
    openWindowsSettings: () => safeInvoke('printer:open-windows-settings'),
    diagnose: () => safeInvoke('printer:diagnose'),
    testPrint: (printerName: string, kind: 'receipt' | 'label') =>
      safeInvoke('printer:testPrint', { printerName, kind }),
    saveSetup: (payload: unknown) => safeInvoke('printer:saveSetup', payload),
    openDrawer: () => safeInvoke('printer:openDrawer'),
    onDevicesChanged: (cb: () => void) => {
      const handler = () => cb()
      ipcRenderer.on('printer:devices-changed', handler)
      return () => ipcRenderer.removeListener('printer:devices-changed', handler)
    },
  },
  phone: {
    status: (authToken?: string) => safeInvoke('phone:status', authToken),
    refresh: (authToken?: string) => safeInvoke('phone:refresh', authToken),
    setEnabled: (enabled: boolean, authToken?: string) => safeInvoke('phone:set-enabled', enabled, authToken),
    allowFirewall: (authToken?: string) => safeInvoke('phone:allow-firewall', authToken),
    isEnabled: () => safeInvoke('phone:is-enabled') as Promise<boolean>,
    introSeen: (authToken?: string) => safeInvoke('phone:intro-seen', authToken) as Promise<boolean>,
    markIntroDone: (authToken?: string) => safeInvoke('phone:intro-done', authToken) as Promise<boolean>,
    onChange: (cb: () => void) => {
      const handler = () => cb()
      ipcRenderer.on('phone:changed', handler)
      return () => ipcRenderer.removeListener('phone:changed', handler)
    },
  },
  window: {
    openPos: () => safeInvoke('window:open-pos'),
    openReports: () => safeInvoke('window:open-reports'),
    openSettings: () => safeInvoke('window:open-settings'),
    closeReports: () => safeInvoke('window:close-reports'),
    closeSettings: () => safeInvoke('window:close-settings'),
    toggleFullscreen: () => safeInvoke('window:toggle-fullscreen') as Promise<boolean>,
  },
  uiZoom: {
    get: () => safeInvoke('ui:zoom:get') as Promise<{ factor: number }>,
    set: (factor: number) => safeInvoke('ui:zoom:set', factor) as Promise<number>,
    onChange: (cb: (factor: number) => void) => {
      if (!ALLOWED_CHANNELS.has('ui:zoom:changed')) throw new Error('Channel محظور')
      const handler = (_e: unknown, factor: number) => cb(factor)
      ipcRenderer.on('ui:zoom:changed', handler)
      return () => ipcRenderer.removeListener('ui:zoom:changed', handler)
    },
  },
  images: {
    fetch: (url: string) => safeInvoke('images:fetch', url),
  },
  legacyImport: {
    status: () => safeInvoke('legacy-import:status') as Promise<LegacyImportState>,
    onStatus: (cb: (state: LegacyImportState) => void) => {
      const handler = (_e: unknown, next: LegacyImportState) => cb(next)
      ipcRenderer.on('legacy-import:changed', handler)
      return () => ipcRenderer.removeListener('legacy-import:changed', handler)
    },
    submitPassword: (password: string) =>
      safeInvoke('legacy-import:password', password) as Promise<LegacyImportPasswordResult>,
    importFromFile: () => safeInvoke('legacy-import:file') as Promise<LegacyImportFileResult>,
    retry: () => safeInvoke('legacy-import:retry') as Promise<boolean>,
    skip: () => safeInvoke('legacy-import:skip') as Promise<boolean>,
    refreshFromDatabase: () => safeInvoke('legacy-import:refresh-stock') as Promise<LegacyStockRefreshResult>,
  },
}

contextBridge.exposeInMainWorld('api', api)

declare global {
  interface Window {
    api: CosmeticApi
  }
}
