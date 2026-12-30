// ملاحظة أداء: لا نستورد الخادم/قاعدة البيانات/الخدمات هنا.
// تُحمَّل ديناميكياً بعد ظهور نافذة الإقلاع، فيبدأ البرنامج أسرع بكثير.
import './env' // يجب أن يبقى أول import — يحمّل .env قبل الخادم وقاعدة البيانات
import { app, BrowserWindow, dialog, Menu, shell } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync } from 'fs'
import { bindingProblemMessage, checkInstalledBinding } from './deviceBinding'
import {
  inspectTrial,
  resolveTrialInstallRoot,
  touchTrialLastSeen,
  trialProblemMessage,
} from './trial'
import { startTrialWatcher, stopTrialWatcher } from './trialRuntime'
import { IS_TRIAL_BUILD } from '../common/buildFlags'
import { TRIAL_CONTACT_PHONE_DISPLAY } from '../common/utils/trial'
import { getDeviceRole } from './deviceRole'
import { storedMainLocale } from './language'
import { findResource } from './resources'
import { fitWindowSize } from './windows/windowFit'
import { applySavedZoom } from './zoomState'
import { registerUiWindow } from './uiWindows'
import {
  confirmQuit,
  hideToTray,
  initRuntime,
  isQuitting,
  loadRuntimeSettings,
  markQuitting,
  shouldConfirmClose,
  shouldMinimizeToTray,
} from './runtime'

/**
 * Electron Main Process
 * @see docs/architecture.md:2.1
 */

// نسخة التجربة: برنامج لجهاز واحد. يبقى Express على 127.0.0.1 (خادم الهاتف
// يمرّر طلبات الشبكة المحلية إليه) مع دور الخادم حتى لا يعمل وضع الجهازين.
if (IS_TRIAL_BUILD) {
  process.env.HOST = '127.0.0.1'
  process.env.VEXNAR_ROLE = 'server'
}

let mainWindow: BrowserWindow | null = null
let expressStarted = false
let lanStarted = false
let prewarmTimer: NodeJS.Timeout | null = null
let networkMonitorStarted = false
let stopPrinterWatcher: (() => void) | null = null
let printerProvisionTimer: NodeJS.Timeout | null = null

/** إبلاغ كل النوافذ بتغيّر حالة خادم الهاتف (شبكة أو إعداد). */
function broadcastPhoneChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send('phone:changed')
    } catch {
      // نافذة أُغلقت
    }
  }
}

/** إبلاغ النوافذ بوصول/فصل طابعة USB حتى يحدّث المستخدم القائمة بلا إعادة تشغيل. */
function broadcastPrintersChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send('printer:devices-changed')
    } catch {
      // نافذة أُغلقت
    }
  }
}

/**
 * تهيئة نافذة المبيعات مسبقاً (مخفية) بعد استقرار النافذة الرئيسية.
 * الهدف: فتح المبيعات بضغطة واحدة دون أي انتظار.
 *
 * ملاحظة أداء: لم نعد نهيّئ نافذة التقارير مسبقاً — كانت تُطلق ~9 طلبات
 * و~50 استعلاماً في الخلفية أثناء انشغال الكاشير، فتزاحم المبيعات على
 * اتصالات قاعدة البيانات. تُنشأ عند الطلب فقط.
 */
function scheduleStandalonePrewarm(): void {
  if (prewarmTimer) clearTimeout(prewarmTimer)
  prewarmTimer = setTimeout(() => {
    prewarmTimer = null
    void import('./windows/pos.window')
      .then((m) => m.preloadPosWindow())
      .catch(() => {})
  }, 200)
}

/** دمج الشعار في شاشة الإقلاع كـ data URL حتى تظهر فوراً دون انتظار تحميل ملف */
function splashLogoDataUrl(): string {
  const file = findResource('logo-mark.png')
  if (!file) return ''
  try {
    const data = readFileSync(file)
    return data.length ? `data:image/png;base64,${data.toString('base64')}` : ''
  } catch {
    return ''
  }
}

/** شاشة إقلاع فورية تُعرض قبل أي اتصال بقاعدة البيانات (تظهر خلال أقل من ثانية) */
function splashHtml(): string {
  const logo = splashLogoDataUrl()
  const locale = storedMainLocale()
  const isFr = locale === 'fr'
  const logoEl = logo
    ? `<img class="logo" src="${logo}" alt="${isFr ? 'Boutique' : 'محل تجاري'}" />`
    : `<div class="logo-fallback">${isFr ? 'C' : 'كو'}</div>`
  return `<!DOCTYPE html><html lang="${locale}" dir="${isFr ? 'ltr' : 'rtl'}"><head><meta charset="utf-8">
<style>
  html,body{margin:0;height:100%;background:#f6f8fc;font-family:"Segoe UI",Tahoma,Arial,sans-serif;-webkit-user-select:none;user-select:none}
  .wrap{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px}
  .logo{width:172px;height:auto;max-height:180px;object-fit:contain;filter:drop-shadow(0 12px 22px rgba(21,91,181,.22))}
  .logo-fallback{width:88px;height:88px;border-radius:24px;background:linear-gradient(145deg,#1d6bcd,#155bb5);color:#fff;display:flex;align-items:center;justify-content:center;font-size:34px;font-weight:700;box-shadow:0 12px 28px rgba(21,91,181,.28)}
  .title{font-size:22px;font-weight:700;color:#1b2537;letter-spacing:.2px}
  .bar{width:190px;height:4px;border-radius:99px;background:#dde7f7;overflow:hidden}
  .bar i{display:block;width:45%;height:100%;background:#155bb5;border-radius:99px;animation:mv 1.05s ease-in-out infinite}
  @keyframes mv{0%{transform:translateX(-110%)}100%{transform:translateX(250%)}}
  .hint{font-size:12.5px;color:#6b7688}
</style></head><body><div class="wrap">
  ${logoEl}
  <div class="title">Vexnar</div>
  <div class="bar"><i></i></div>
  <div class="hint">${isFr ? 'Préparation du programme…' : 'جارٍ تجهيز البرنامج…'}</div>
</div></body></html>`
}

async function createWindow(): Promise<void> {
  const win = new BrowserWindow({
    ...fitWindowSize({ width: 1280, height: 800, minWidth: 1024, minHeight: 600 }),
    title: 'Vexnar',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
    show: false,
    backgroundColor: '#f6f8fc',
    autoHideMenuBar: true,
    icon: findResource('icon.png'),
  })

  mainWindow = win
  registerUiWindow(win)
  // يُطبَّق بعد كل تحميل: شاشة الإقلاع ثم الواجهة الحقيقية (التكبير يُعاد بعد التنقل)
  win.webContents.on('did-finish-load', () => applySavedZoom(win))

  // ربط حدث الجاهزية قبل التحميل — قد يصل قبل انتهاء await loadURL فتضيع النافذة
  mainWindow.once('ready-to-show', () => mainWindow?.show())

  // سلوك الإغلاق حسب الإعدادات: التصغير إلى شريط النظام أو تأكيد الإغلاق
  mainWindow.on('close', (event) => {
    if (isQuitting()) return
    if (shouldMinimizeToTray()) {
      try {
        hideToTray(mainWindow!)
        event.preventDefault()
      } catch {
        /* تعذّر إنشاء أيقونة شريط النظام — نسمح بالإغلاق العادي */
      }
      return
    }
    if (shouldConfirmClose() && !confirmQuit(mainWindow!)) {
      event.preventDefault()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
    // النوافذ المستقلة تبقى جاهزة ومخفية، لذلك ندمّرها صراحةً ليُغلق التطبيق
    void import('./windows/pos.window')
      .then((m) => m.destroyPosWindow())
      .catch(() => {})
    void import('./windows/reports.window')
      .then((m) => m.destroyReportsWindow())
      .catch(() => {})
    void import('./windows/settings.window')
      .then((m) => m.destroySettingsWindow())
      .catch(() => {})
  })

  // شاشة الإقلاع أولاً: المستخدم يرى البرنامج فوراً بينما تُجهَّز قاعدة البيانات
  try {
    await mainWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(splashHtml()))
  } catch {
    // تجاهل — سيتم تحميل الواجهة الحقيقية لاحقاً
  }
  if (mainWindow && !mainWindow.isVisible()) mainWindow.show()
}

/** تحميل الواجهة الحقيقية بعد جهوزية الخادم */
async function loadAppUi(): Promise<void> {
  if (!mainWindow) return
  const isDev = !app.isPackaged
  const devUrl = process.env.ELECTRON_RENDERER_URL || process.env.ELECTRON_START_URL
  const devToolsDisabled =
    process.env.OPEN_DEVTOOLS === '0' || process.env.ELECTRON_DISABLE_DEV_TOOLS === 'true'

  try {
    if (isDev && devUrl) {
      console.log(`[Main] Loading dev URL: ${devUrl}`)
      await mainWindow.loadURL(devUrl)
    } else {
      // production: __dirname = out/main -> ../renderer/index.html = out/renderer/index.html
      const prodPath = join(__dirname, '../renderer/index.html')
      try {
        await mainWindow.loadFile(prodPath)
      } catch {
        // fallback وحيد صحيح باستخدام app.getAppPath() عند تغليف asar
        await mainWindow.loadFile(join(app.getAppPath(), 'out/renderer/index.html'))
      }
    }
  } catch (err) {
    console.error('[Main] تعذر تحميل الواجهة:', err instanceof Error ? err.message : String(err))
  }

  if (mainWindow && !mainWindow.isVisible()) mainWindow.show()

  // DevTools في التطوير (يمكن تعطيلها عند التشغيل من الاختصار: OPEN_DEVTOOLS=0)
  if (mainWindow && isDev && !devToolsDisabled) {
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  }
}

async function initApp(): Promise<void> {
  const t0 = Date.now()

  // دور الجهاز: خادم (قاعدة محلية) أو عميل (قاعدة الجهاز الرئيسي).
  // العميل لا يشغّل خادم الهاتف ولا الترحيلات، لأن قاعدة البيانات ليست عليه.
  const deviceRole = getDeviceRole()
  const clientMode = !IS_TRIAL_BUILD && deviceRole === 'client'
  if (clientMode) {
    process.env.LAN_ENABLED = 'false'
    console.log('[Main] وضع العميل: قاعدة البيانات على الجهاز الرئيسي')
  }

  // بوابة النسخة التجريبية (يوم واحد): إن انتهت المدة أو عُدّلت السجلات لا يُفتح
  // البرنامج أصلًا. في النسخة الكاملة لا يكون هناك سجل تجربة فتُخطّى البوابة.
  const trialRoot = resolveTrialInstallRoot()
  const trial = inspectTrial(trialRoot)
  if (trial.edition === 'trial') {
    if (!trial.active) {
      console.error('[Main] رُفض التشغيل: نسخة تجريبية غير صالحة —', trial.problem)
      const { response } = await dialog.showMessageBox({
        type: 'error',
        title: 'Vexnar',
        message: trialProblemMessage(trial.problem),
        detail: `للطلب هاتفيًا: ${TRIAL_CONTACT_PHONE_DISPLAY}\nأو عبر الموقع: vexnar.pages.dev — إنستقرام: @vexnarr`,
        buttons: ['اطلب النسخة الكاملة', 'إغلاق'],
        defaultId: 1,
        cancelId: 1,
      })
      if (response === 0) {
        try {
          await shell.openExternal('https://vexnar.pages.dev')
        } catch {
          /* تعذّر فتح المتصفح */
        }
      }
      app.exit(1)
      return
    }
    touchTrialLastSeen(trialRoot)
    startTrialWatcher()
    console.log(`[Main] نسخة تجريبية — متبقٍ ${Math.ceil(trial.remainingMs / 86400000)} يوم`)
  }

  // ربط النسخة بالحاسوب: يمنع نسخ مجلد البرنامج إلى جهاز آخر.
  // يُفحص قبل إنشاء النافذة حتى لا يظهر البرنامج أصلًا على جهاز غير مربوط.
  const binding = checkInstalledBinding({
    execPath: app.getPath('exe'),
    packaged: app.isPackaged,
  })
  if (!binding.ok) {
    console.error('[Main] رُفض التشغيل: النسخة غير مربوطة بهذا الحاسوب —', binding.problem)
    dialog.showErrorBox('Vexnar', bindingProblemMessage(binding.problem))
    app.exit(1)
    return
  }
  if (binding.skipped) {
    console.log('[Main] فحص ربط النسخة متخطّى (تطوير أو بناء غير مثبّت)')
  }

  // إخفاء شريط القوائم الافتراضي (File/Edit/...) نهائيًا من كل النوافذ
  Menu.setApplicationMenu(null)

  // 0) خادم الهاتف (LAN) يُشغَّل بعد جهوزية Express — انظر phoneTask أدناه.
  //    الإعداد app_lan_enabled افتراضيًا مفعّل في نسخة USB، ويمكن إيقافه من الإعدادات.

  // 1) سجّل قناة app:launch-id وحدها مبكراً (ملف صغير جداً): الواجهة تحتاجها
  //    قبل أول رسم لتعرف أنها تشغيل جديد. بقية القنوات تُسجَّل بالتوازي أدناه.
  try {
    const appIpc = await import('./ipc/app.ipc')
    appIpc.registerAppIpc()
  } catch {
    /* ستُسجَّل ضمن registerAllIpc */
  }
  try {
    const legacyIpc = await import('./legacyImport/ipc')
    legacyIpc.registerLegacyImportIpc()
  } catch (err) {
    console.warn('[Main] تعذر تسجيل قنوات الاستيراد التلقائي:', err instanceof Error ? err.message : String(err))
  }

  // 2) النافذة أولاً (شاشة إقلاع فورية) — قبل أي عمل على قاعدة البيانات
  await createWindow()
  console.log(`[Main] النافذة جاهزة في ${Date.now() - t0}ms`)

  // 2.1) الاستيراد التلقائي من برنامج المحل القديم: قرار التشغيل قبل عرض الواجهة.
  //      على التثبيت الجديد فقط (بلا علامة انتهاء وقاعدة Vexnar فارغة من المنتجات)
  //      نُبقي شاشة الإقلاع ظاهرة ريثما نتأكد، ثم تُفتح بوابة التقدّم في الواجهة.
  let legacyService: typeof import('./legacyImport/service') | null = null
  let legacyRun = false
  try {
    legacyService = await import('./legacyImport/service')
    legacyRun = await legacyService.prepareLegacyImportGate({ clientMode, trialBuild: IS_TRIAL_BUILD })
  } catch (err) {
    console.warn('[Main] تعذر فحص أول تشغيل للاستيراد:', err instanceof Error ? err.message : String(err))
  }

  // 3) الواجهة أولاً: نحمّلها وحدها حتى ترسم بأقصى سرعة (بلا منافسة على المعالج/القرص).
  //    قناة app:launch-id وحدها مسجّلة مسبقاً، وهي كل ما تحتاجه الواجهة قبل أول رسم.
  await loadAppUi()
  console.log(`[Main] الواجهة جاهزة في ${Date.now() - t0}ms`)

  // 3.1) بدء البحث والاستيراد في الخلفية — بوابة الواجهة تعرض التقدّم وتمنع الدخول حتى ينتهي
  if (legacyRun && legacyService) {
    void legacyService.startLegacyImport()
  }

  // 4) ثم نسجّل بقية IPC. فور جهوزيتها نُبلّغ الواجهة لإعادة تحميل الإعدادات
  //    (بدل انتظار محاولة فاشلة ثم إعادة محاولة بعد 1.5 ثانية).
  const ipcTask = (async () => {
    const ipcModule = await import('./ipc')
    ipcModule.registerAllIpc()
    console.log(`[Main] IPC جاهز في ${Date.now() - t0}ms`)
  })()
  await ipcTask
  try {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('settings:changed')
  } catch {
    /* الواجهة قد تكون أُغلقت — لا مشكلة */
  }

  // تهيئة نافذة المبيعات مسبقاً (مخفية) بمجرد جهوزية IPC — تُفتح لاحقاً بلا انتظار
  scheduleStandalonePrewarm()

  // 5) الخادم (للهاتف/HTTP فقط) والترحيلات في الخلفية — لا يحجبان الدخول
  const serverTask = (async () => {
    try {
      const serverModule = await import('../server')
      await serverModule.startServer()
      expressStarted = true
    } catch (err) {
      console.error('[Main] فشل تشغيل Express:', err)
    }
    console.log(`[Main] الخادم جاهز في ${Date.now() - t0}ms`)
  })()

  // الترحيلات في الخلفية — لا تحجب ظهور الواجهة.
  // ملاحظة: في الحزمة لا يوجد مجلد migrations (ملفات TS لا تُنسخ)، وكان ذلك
  // يُنتج خطأ ENOENT في كل تشغيل. SchemaGuard يغطي المخطط، لذا نتخطاه بهدوء.
  const migrateTask = (async () => {
    if (clientMode) {
      console.log('[Main] وضع العميل: تخطّي الترحيلات (تُنفَّذ على الجهاز الرئيسي)')
      return
    }
    try {
      const migrationsDir = join(__dirname, 'migrations')
      if (!existsSync(migrationsDir)) {
        console.log('[Main] لا يوجد مجلد ترحيلات — تم تجاوزه (SchemaGuard يغطي المخطط)')
        return
      }
      const { getDb } = await import('../server/db/connection')
      const db = getDb()
      await db.migrate.latest()
      console.log('[Main] Migrations checked')
    } catch (err) {
      console.warn('[Main] Migrations failed (قد يكون MySQL غير متاح):', err instanceof Error ? err.message : String(err))
    }
    console.log(`[Main] الترحيلات انتهت في ${Date.now() - t0}ms`)
  })()
  void serverTask
  void migrateTask

  // 5.1) خادم الهاتف: بعد جهوزية Express حتى لا يرى أول هاتف صفحة خطأ
  const phoneTask = (async () => {
    try {
      await serverTask
      await loadRuntimeSettings()
      const { startNetworkWatch, syncLanServer } = await import('./services/lan.service')
      const info = await syncLanServer()
      lanStarted = !!info
      if (!info) {
        console.log('[Main] خادم الهاتف مطفأ')
        return
      }
      console.log(`[Main] خادم الهاتف جاهز في ${Date.now() - t0}ms: ${info.url}`)
      startNetworkWatch(() => broadcastPhoneChanged())
      broadcastPhoneChanged()
    } catch (err) {
      console.warn('[Main] تعذر تشغيل خادم الهاتف:', err instanceof Error ? err.message : String(err))
    }
  })()
  void phoneTask

  if (mainWindow) {
    const { startNetworkMonitor } = await import('./services/network.service')
    startNetworkMonitor(mainWindow)
    networkMonitorStarted = true
  }

  // إعدادات الجهاز (Tray / التشغيل مع Windows / سلوك الإغلاق) — بعد جهوزية القاعدة
  initRuntime(findResource('icon.png'))
  void loadRuntimeSettings()

  // تجهيز أداة الطباعة الخام مرة واحدة في الخلفية — أول فاتورة لا تنتظر ترجمة C#
  void import('./services/escapos.service')
    .then((m) => m.warmRawPrintHelper())
    .catch(() => {})

  // مراقبة وصل/فصل طابعات USB (WM_DEVICECHANGE) وإبلاغ النوافذ
  void import('./services/printerAgent.service')
    .then((m) => {
      stopPrinterWatcher = m.startPrinterDeviceWatcher(() => {
        broadcastPrintersChanged()
        if (printerProvisionTimer) clearTimeout(printerProvisionTimer)
        // تجهيز صامت بعد استقرار الجهاز: يعمل فقط إن كانت مهمة الصلاحيات مسجّلة
        printerProvisionTimer = setTimeout(() => {
          void (async () => {
            try {
              const { getPrinterSnapshot } = await import('./services/printer.service')
              const { devicesNeedingSetup } = await import('../common/utils/printerProvision')
              const snapshot = await getPrinterSnapshot(true)
              if (devicesNeedingSetup(snapshot.devices).length === 0) return
              const ran = await m.runSilentProvision()
              if (ran) broadcastPrintersChanged()
            } catch {
              /* التجهيز الصامت اختياري */
            }
          })()
        }, 3000)
      })
    })
    .catch(() => {})

  // 6) حراس المخطط في الخلفية — لا يؤخّرون دخول المستخدم
  void (async () => {
    if (clientMode) {
      console.log('[Main] وضع العميل: تخطّي حراس المخطط')
      return
    }
    try {
      const { ensureSchemaGuards } = await import('../server/db/schemaGuard')
      await ensureSchemaGuards()
      console.log(`[Main] حراس المخطط انتهوا في ${Date.now() - t0}ms`)
    } catch (err) {
      console.warn('[Main] SchemaGuard failed:', err instanceof Error ? err.message : String(err))
    }
  })()
}

// نسخة واحدة فقط: الضغط على الاختصار والبرنامج مفتوح يُبرز النافذة الحالية بدل تشغيل خادم ثانٍ
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    if (!mainWindow.isVisible()) mainWindow.show()
    // ويندوز يمنع سرقة التركيز غالباً؛ رفع النافذة للحظات يضمن ظهورها
    mainWindow.setAlwaysOnTop(true)
    mainWindow.focus()
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setAlwaysOnTop(false)
    }, 2000)
  })
  app.whenReady().then(initApp)
}

app.on('window-all-closed', () => {
  if (prewarmTimer) {
    clearTimeout(prewarmTimer)
    prewarmTimer = null
  }
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    void createWindow().then(() => loadAppUi())
  }
})

async function finalizeQuit(): Promise<void> {
  const { setAllowWindowClose } = await import('./windows/lifecycle').catch(() => ({
    setAllowWindowClose: (_value: boolean) => {},
  }))
  setAllowWindowClose(true)
  if (prewarmTimer) {
    clearTimeout(prewarmTimer)
    prewarmTimer = null
  }
  stopTrialWatcher()
  if (networkMonitorStarted) {
    const { stopNetworkMonitor } = await import('./services/network.service').catch(() => ({
      stopNetworkMonitor: () => {},
    }))
    stopNetworkMonitor()
  }
  if (stopPrinterWatcher) {
    try {
      stopPrinterWatcher()
    } catch {
      /* ignore */
    }
    stopPrinterWatcher = null
  }
  if (printerProvisionTimer) {
    clearTimeout(printerProvisionTimer)
    printerProvisionTimer = null
  }
  if (lanStarted) {
    const { stopLanServer } = await import('./services/lan.service').catch(() => ({
      stopLanServer: async () => {},
    }))
    await stopLanServer().catch(() => {})
  }
  if (expressStarted) {
    const { stopServer } = await import('../server').catch(() => ({ stopServer: async () => {} }))
    await stopServer().catch(() => {})
  }
  try {
    const { destroyPool } = await import('../server/db/connection')
    await destroyPool()
  } catch {}
}

app.on('before-quit', () => {
  markQuitting()
  void finalizeQuit()
})

// معالجة أخطاء غير متوقعة
process.on('unhandledRejection', (reason) => {
  console.error('[Main] Unhandled Rejection:', reason)
})
process.on('uncaughtException', (err) => {
  console.error('[Main] Uncaught Exception:', err)
})
