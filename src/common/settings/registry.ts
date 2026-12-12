/**
 * سجل الإعدادات المركزي — مصدر واحد للحقيقة.
 *
 * يستخدمه الخادم (قراءة/كتابة/تحقق)، والواجهة (بناء النماذج)، وعملية Electron
 * الرئيسية (سلوك النظام). أي إعداد جديد يُضاف هنا فقط ولا يُكرَّر في مكان آخر.
 */

export type SettingType = 'bool' | 'int' | 'decimal' | 'text' | 'select' | 'time' | 'path' | 'color'

export type SettingGroup =
  | 'store'
  | 'sales'
  | 'inventory'
  | 'alerts'
  | 'invoice'
  | 'label'
  | 'appearance'
  | 'system'
  | 'security'

export type SettingScope = 'app' | 'device'

export interface SettingOption {
  value: string
  labelAr: string
  labelFr: string
}

export interface SettingDef {
  key: string
  group: SettingGroup
  type: SettingType
  default: unknown
  labelAr: string
  labelFr?: string
  descAr?: string
  descFr?: string
  min?: number
  max?: number
  step?: number
  options?: SettingOption[]
  scope?: SettingScope
  /** لا تُعرض في نسخة الويب (متصفح) */
  webHidden?: boolean
  /** تحتاج إعادة تشغيل البرنامج لتُطبَّق */
  requiresRestart?: boolean
}

const YES_NO_AR = (label: string, desc?: string): Pick<SettingDef, 'labelAr' | 'descAr'> => ({
  labelAr: label,
  descAr: desc,
})

/** ملاحظة: المفاتيح snake_case تبقى متوافقة مع ما هو محفوظ في قاعدة البيانات. */
export const SETTINGS: SettingDef[] = [
  // ----------------------------- المتجر -----------------------------
  {
    key: 'store_name',
    group: 'store',
    type: 'text',
    default: '',
    labelAr: 'اسم المتجر',
    labelFr: 'Nom du magasin',
    descAr: 'الاسم الذي يظهر أعلى الفاتورة وفي تقارير الطباعة.',
    descFr: 'Nom affiché en haut de la facture et dans les rapports imprimés.',
  },
  {
    key: 'store_phone',
    group: 'store',
    type: 'text',
    default: '',
    labelAr: 'رقم الهاتف',
    labelFr: 'Téléphone',
    descAr: 'رقم التواصل الذي يُطبع مع بيانات المتجر.',
    descFr: 'Numéro affiché avec les informations du magasin.',
  },
  {
    key: 'store_address',
    group: 'store',
    type: 'text',
    default: '',
    labelAr: 'العنوان',
    labelFr: 'Adresse',
    descAr: 'العنوان الكامل للمتجر كما سيظهر في الفاتورة.',
    descFr: 'Adresse complète affichée sur la facture.',
  },
  {
    key: 'store_tax_id',
    group: 'store',
    type: 'text',
    default: '',
    labelAr: 'الرقم الجبائي (NIF)',
    labelFr: 'NIF',
    descAr: 'الرقم الجبائي للمتجر إن وُجد.',
    descFr: 'Numéro d’identification fiscale.',
  },
  {
    key: 'store_commercial_reg',
    group: 'store',
    type: 'text',
    default: '',
    labelAr: 'السجل التجاري',
    labelFr: 'Registre de commerce',
    descAr: 'رقم السجل التجاري إن وُجد.',
    descFr: 'Numéro du registre de commerce.',
  },
  {
    key: 'currency',
    group: 'store',
    type: 'text',
    default: 'دج',
    labelAr: 'رمز العملة',
    labelFr: 'Symbole monétaire',
    descAr: 'الرمز الذي يظهر بجانب كل مبلغ في البرنامج والفاتورة والتقارير.',
    descFr: 'Symbole affiché à côté de chaque montant dans l’application.',
  },
  {
    key: 'currency_decimals',
    group: 'store',
    type: 'int',
    default: 0,
    min: 0,
    max: 3,
    labelAr: 'عدد الكسور العشرية',
    labelFr: 'Décimales',
    descAr: 'عدد الأرقام بعد الفاصلة في المبالغ المعروضة.',
    descFr: 'Nombre de chiffres après la virgule.',
  },
  {
    key: 'currency_position',
    group: 'store',
    type: 'select',
    default: 'after',
    labelAr: 'موضع رمز العملة',
    labelFr: 'Position du symbole',
    options: [
      { value: 'after', labelAr: 'بعد المبلغ (100.00 دج)', labelFr: 'Après le montant' },
      { value: 'before', labelAr: 'قبل المبلغ (دج 100.00)', labelFr: 'Avant le montant' },
    ],
  },

  // ----------------------------- المبيعات -----------------------------
  {
    key: 'sales_default_payment',
    group: 'sales',
    type: 'select',
    default: 'cash',
    labelAr: 'طريقة الدفع الافتراضية',
    labelFr: 'Paiement par défaut',
    options: [
      { value: 'cash', labelAr: 'نقدي', labelFr: 'Espèces' },
      { value: 'credit', labelAr: 'آجل', labelFr: 'Crédit' },
    ],
  },
  {
    key: 'sales_auto_print',
    group: 'sales',
    type: 'bool',
    default: false,
    ...YES_NO_AR('طباعة الفاتورة تلقائياً', 'تُطبع الفاتورة مباشرة بعد إتمام البيع.'),
  },
  {
    key: 'sales_print_copies',
    group: 'sales',
    type: 'int',
    default: 1,
    min: 1,
    max: 3,
    labelAr: 'عدد نسخ الفاتورة',
    labelFr: 'Nombre de copies',
    descAr: 'عدد النسخ المطبوعة من كل فاتورة.',
    descFr: 'Nombre de copies imprimées par facture.',
  },
  {
    key: 'sales_open_drawer',
    group: 'sales',
    type: 'bool',
    default: false,
    ...YES_NO_AR('فتح درج النقود تلقائياً', 'يُرسل أمر فتح الدرج بعد إتمام البيع.'),
  },
  {
    key: 'sales_allow_negative_stock',
    group: 'sales',
    type: 'bool',
    default: false,
    ...YES_NO_AR('السماح بالبيع مع مخزون غير كافٍ', 'عند التعطيل يُمنع بيع كمية أكبر من المخزون المتاح.'),
  },
  {
    key: 'sales_block_expired',
    group: 'sales',
    type: 'bool',
    default: true,
    ...YES_NO_AR('منع بيع المنتجات منتهية الصلاحية', 'يمنع بيع أي دفعة انتهت صلاحيتها.'),
  },
  {
    key: 'sales_max_discount_percent',
    group: 'sales',
    type: 'int',
    default: 0,
    min: 0,
    max: 100,
    labelAr: 'سقف الخصم (%)',
    labelFr: 'Remise maximale (%)',
    descAr: 'أقصى نسبة خصم مسموحة. القيمة 0 تعني بلا حد.',
    descFr: 'Remise maximale autorisée. 0 = illimitée.',
  },
  {
    key: 'sales_require_customer',
    group: 'sales',
    type: 'bool',
    default: false,
    ...YES_NO_AR('إلزام اختيار الزبون', 'لا يمكن إتمام البيع دون اختيار زبون.'),
  },

  // ----------------------------- المخزون -----------------------------
  {
    key: 'inventory_default_min_qty',
    group: 'inventory',
    type: 'decimal',
    default: 0,
    min: 0,
    max: 1_000_000,
    labelAr: 'حد التنبيه الافتراضي',
    labelFr: 'Seuil d’alerte par défaut',
    descAr: 'يُطبَّق على المنتجات الجديدة عند عدم تحديد حد لها.',
    descFr: 'Appliqué aux nouveaux produits sans seuil personnalisé.',
  },
  {
    key: 'inventory_auto_barcode',
    group: 'inventory',
    type: 'bool',
    default: false,
    ...YES_NO_AR('توليد الباركود تلقائياً', 'يُنشأ باركود للمنتج الجديد إذا تُرك الحقل فارغاً.'),
  },
  {
    key: 'inventory_barcode_prefix',
    group: 'inventory',
    type: 'text',
    default: '200',
    labelAr: 'بادئة الباركود التلقائي',
    labelFr: 'Préfixe du code-barres',
    descAr: 'أرقام تبدأ بها الباركودات المولّدة تلقائياً.',
    descFr: 'Chiffres de départ des codes-barres générés.',
  },

  // ----------------------------- التنبيهات -----------------------------
  {
    key: 'expiry_alert_days',
    group: 'alerts',
    type: 'int',
    default: 7,
    min: 1,
    max: 365,
    labelAr: 'التنبيه قبل انتهاء الصلاحية (يوم)',
    labelFr: 'Alerte avant expiration (jours)',
    descAr: 'عدد الأيام التي يبدأ قبلها التنبيه في الرئيسية والمخزون.',
    descFr: 'Nombre de jours avant l’expiration pour déclencher l’alerte.',
  },
  {
    key: 'alerts_low_stock',
    group: 'alerts',
    type: 'bool',
    default: true,
    ...YES_NO_AR('تنبيه المخزون المنخفض', 'إظهار تنبيهات المنتجات تحت الحد الأدنى.'),
  },
  {
    key: 'alerts_expiry',
    group: 'alerts',
    type: 'bool',
    default: true,
    ...YES_NO_AR('تنبيه الصلاحية', 'إظهار تنبيهات المنتجات القريبة من الانتهاء.'),
  },
  {
    key: 'alerts_debt',
    group: 'alerts',
    type: 'bool',
    default: true,
    ...YES_NO_AR('تنبيه الديون', 'إظهار تنبيهات ديون الزبائن والموردين.'),
  },
  {
    key: 'alerts_debt_threshold',
    group: 'alerts',
    type: 'decimal',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    labelAr: 'حد تنبيه الدين',
    labelFr: 'Seuil de dette',
    descAr: 'لا يُنبَّه عن الديون الأقل من هذا المبلغ. 0 = كل الديون.',
    descFr: 'Ne pas alerter sous ce montant. 0 = toutes les dettes.',
  },
  {
    key: 'alerts_desktop',
    group: 'alerts',
    type: 'bool',
    default: true,
    ...YES_NO_AR('إشعارات سطح المكتب', 'إظهار إشعارات النظام عند وجود تنبيهات جديدة.'),
  },

  // ----------------------------- الفاتورة -----------------------------
  {
    key: 'invoice_tax_enabled',
    group: 'invoice',
    type: 'bool',
    default: false,
    ...YES_NO_AR('إظهار الضريبة على الفاتورة', 'تظهر كسطر للعرض فقط ولا تدخل في حسابات التقارير.'),
  },
  {
    key: 'invoice_tax_rate',
    group: 'invoice',
    type: 'decimal',
    default: 19,
    min: 0,
    max: 100,
    labelAr: 'نسبة الضريبة (%)',
    labelFr: 'Taux de TVA (%)',
    descAr: 'النسبة المعروضة على الفاتورة.',
    descFr: 'Taux affiché sur la facture.',
  },
  {
    key: 'invoice_tax_label',
    group: 'invoice',
    type: 'text',
    default: 'TVA',
    labelAr: 'تسمية الضريبة',
    labelFr: 'Libellé de la TVA',
    descAr: 'النص الذي يظهر بجانب سطر الضريبة.',
    descFr: 'Texte affiché à côté de la ligne de TVA.',
  },
  {
    key: 'printer_name',
    group: 'invoice',
    type: 'text',
    default: '',
    labelAr: 'طابعة الفواتير',
    labelFr: 'Imprimante des factures',
  },
  {
    key: 'printer_width',
    group: 'invoice',
    type: 'select',
    default: '80mm',
    labelAr: 'عرض ورق الفاتورة',
    labelFr: 'Largeur du papier',
    options: [
      { value: '58mm', labelAr: '58 مم', labelFr: '58 mm' },
      { value: '80mm', labelAr: '80 مم', labelFr: '80 mm' },
    ],
  },
  {
    key: 'printer_mode',
    group: 'invoice',
    type: 'select',
    default: 'escpos',
    labelAr: 'طريقة طباعة الفواتير',
    labelFr: 'Mode d’impression',
    options: [
      { value: 'escpos', labelAr: 'ESC/POS خام', labelFr: 'ESC/POS brut' },
      { value: 'html', labelAr: 'HTML عبر تعريف Windows', labelFr: 'HTML via Windows' },
    ],
  },
  {
    key: 'printer_label_name',
    group: 'invoice',
    type: 'text',
    default: '',
    labelAr: 'طابعة الملصقات',
    labelFr: 'Imprimante d’étiquettes',
  },
  {
    key: 'printer_label_mode',
    group: 'invoice',
    type: 'select',
    default: 'tspl',
    labelAr: 'طريقة طباعة الملصقات',
    labelFr: 'Mode des étiquettes',
    options: [
      { value: 'tspl', labelAr: 'TSPL خام (موصى به)', labelFr: 'TSPL brut' },
      { value: 'html', labelAr: 'HTML عبر تعريف Windows', labelFr: 'HTML via Windows' },
    ],
  },
  {
    key: 'printer_label_dpi',
    group: 'invoice',
    type: 'select',
    default: '203',
    labelAr: 'دقة طابعة الملصقات',
    labelFr: 'Résolution des étiquettes',
    options: [
      { value: '203', labelAr: '203 dpi (الشائع)', labelFr: '203 dpi' },
      { value: '300', labelAr: '300 dpi', labelFr: '300 dpi' },
    ],
  },
  {
    key: 'printer_label_gap',
    group: 'invoice',
    type: 'decimal',
    default: 2,
    min: 0,
    max: 10,
    labelAr: 'الفجوة بين الملصقات (مم)',
    labelFr: 'Espace entre étiquettes (mm)',
  },

  // ----------------------------- بطاقة الملصقات -----------------------------
  {
    key: 'label_size_key',
    group: 'label',
    type: 'select',
    default: '40x30',
    labelAr: 'مقاس الملصق',
    labelFr: 'Taille de l’étiquette',
    options: [
      { value: '30x20', labelAr: '30 × 20 مم', labelFr: '30 × 20 mm' },
      { value: '40x20', labelAr: '40 × 20 مم', labelFr: '40 × 20 mm' },
      { value: '40x30', labelAr: '40 × 30 مم', labelFr: '40 × 30 mm' },
      { value: '50x25', labelAr: '50 × 25 مم', labelFr: '50 × 25 mm' },
      { value: '50x30', labelAr: '50 × 30 مم', labelFr: '50 × 30 mm' },
      { value: '60x40', labelAr: '60 × 40 مم', labelFr: '60 × 40 mm' },
      { value: 'custom', labelAr: 'مخصص', labelFr: 'Personnalisé' },
    ],
  },
  {
    key: 'label_width_mm',
    group: 'label',
    type: 'int',
    default: 40,
    min: 15,
    max: 210,
    labelAr: 'عرض الملصق المخصص (مم)',
    labelFr: 'Largeur personnalisée (mm)',
  },
  {
    key: 'label_height_mm',
    group: 'label',
    type: 'int',
    default: 30,
    min: 10,
    max: 297,
    labelAr: 'ارتفاع الملصق المخصص (مم)',
    labelFr: 'Hauteur personnalisée (mm)',
  },
  {
    key: 'label_copies',
    group: 'label',
    type: 'int',
    default: 3,
    min: 1,
    max: 100,
    labelAr: 'عدد النسخ الافتراضي',
    labelFr: 'Nombre de copies par défaut',
  },
  {
    key: 'label_barcode_format',
    group: 'label',
    type: 'select',
    default: 'auto',
    labelAr: 'صيغة الباركود',
    labelFr: 'Format du code-barres',
    options: [
      { value: 'auto', labelAr: 'تلقائي', labelFr: 'Automatique' },
      { value: 'EAN13', labelAr: 'EAN-13', labelFr: 'EAN-13' },
      { value: 'CODE128', labelAr: 'CODE128', labelFr: 'CODE128' },
    ],
  },
  {
    key: 'label_show_name',
    group: 'label',
    type: 'bool',
    default: true,
    labelAr: 'إظهار اسم المنتج',
    labelFr: 'Afficher le nom du produit',
  },
  {
    key: 'label_show_price',
    group: 'label',
    type: 'bool',
    default: true,
    labelAr: 'إظهار السعر',
    labelFr: 'Afficher le prix',
  },
  {
    key: 'label_show_barcode_number',
    group: 'label',
    type: 'bool',
    default: true,
    labelAr: 'إظهار رقم الباركود',
    labelFr: 'Afficher le numéro du code-barres',
  },
  {
    key: 'label_show_store_name',
    group: 'label',
    type: 'bool',
    default: false,
    labelAr: 'إظهار اسم المتجر',
    labelFr: 'Afficher le nom du magasin',
  },
  {
    key: 'label_name_font_mm',
    group: 'label',
    type: 'decimal',
    default: 0,
    min: 0,
    max: 10,
    step: 0.5,
    labelAr: 'حجم خط اسم المنتج (مم)',
    labelFr: 'Taille du nom (mm)',
  },
  {
    key: 'label_price_font_mm',
    group: 'label',
    type: 'decimal',
    default: 0,
    min: 0,
    max: 10,
    step: 0.5,
    labelAr: 'حجم خط السعر (مم)',
    labelFr: 'Taille du prix (mm)',
  },
  {
    key: 'label_small_font_mm',
    group: 'label',
    type: 'decimal',
    default: 0,
    min: 0,
    max: 10,
    step: 0.5,
    labelAr: 'حجم الخط الصغير (مم)',
    labelFr: 'Petite taille de police (mm)',
  },

  // ----------------------------- المظهر -----------------------------
  {
    key: 'ui_theme',
    group: 'appearance',
    type: 'select',
    default: 'light',
    labelAr: 'المظهر',
    labelFr: 'Thème',
    descAr: 'الوضع الفاتح أو الداكن أو حسب إعداد النظام.',
    descFr: 'Clair, sombre ou selon le système.',
    options: [
      { value: 'light', labelAr: 'فاتح', labelFr: 'Clair' },
      { value: 'dark', labelAr: 'داكن', labelFr: 'Sombre' },
      { value: 'system', labelAr: 'حسب النظام', labelFr: 'Système' },
    ],
  },
  {
    key: 'ui_primary_color',
    group: 'appearance',
    type: 'color',
    default: '#7c3aed',
    labelAr: 'اللون الرئيسي',
    labelFr: 'Couleur principale',
    descAr: 'لون الأزرار والعناصر المميزة في الواجهة.',
    descFr: 'Couleur des boutons et éléments actifs.',
  },
  {
    key: 'ui_font_size',
    group: 'appearance',
    type: 'int',
    default: 14,
    min: 12,
    max: 18,
    labelAr: 'حجم الخط',
    labelFr: 'Taille du texte',
    descAr: 'الحجم الأساسي لنصوص الواجهة.',
    descFr: 'Taille de base du texte.',
  },
  {
    key: 'ui_density',
    group: 'appearance',
    type: 'select',
    default: 'comfortable',
    labelAr: 'كثافة الواجهة',
    labelFr: 'Densité',
    descAr: 'الوضع المضغوط يعرض عناصر أكثر في المساحة نفسها.',
    descFr: 'Le mode compact affiche plus d’éléments.',
    options: [
      { value: 'comfortable', labelAr: 'مريح', labelFr: 'Confort' },
      { value: 'compact', labelAr: 'مضغوط', labelFr: 'Compact' },
    ],
  },

  // ----------------------------- السلوك والنظام -----------------------------
  {
    key: 'app_start_page',
    group: 'system',
    type: 'select',
    default: 'home',
    scope: 'device',
    labelAr: 'الشاشة الافتتاحية',
    labelFr: 'Écran de démarrage',
    descAr: 'الصفحة التي تُفتح عند تشغيل البرنامج.',
    descFr: 'Page ouverte au démarrage.',
    options: [
      { value: 'home', labelAr: 'الرئيسية', labelFr: 'Accueil' },
      { value: 'pos', labelAr: 'المبيعات', labelFr: 'Ventes' },
    ],
  },
  {
    key: 'app_launch_on_startup',
    group: 'system',
    type: 'bool',
    default: false,
    scope: 'device',
    webHidden: true,
    ...YES_NO_AR('التشغيل مع Windows', 'يفتح البرنامج تلقائياً عند بدء تشغيل الجهاز.'),
  },
  {
    key: 'app_minimize_to_tray',
    group: 'system',
    type: 'bool',
    default: false,
    scope: 'device',
    webHidden: true,
    ...YES_NO_AR('التصغير إلى شريط النظام', 'عند إغلاق النافذة يبقى البرنامج يعمل في الخلفية.'),
  },
  {
    key: 'app_confirm_close',
    group: 'system',
    type: 'bool',
    default: true,
    scope: 'device',
    webHidden: true,
    ...YES_NO_AR('تأكيد قبل الإغلاق', 'سؤال المستخدم قبل إغلاق البرنامج.'),
  },
  {
    key: 'app_idle_lock_minutes',
    group: 'system',
    type: 'int',
    default: 0,
    min: 0,
    max: 240,
    scope: 'device',
    labelAr: 'القفل التلقائي بعد خمول (دقيقة)',
    labelFr: 'Verrouillage après inactivité (min)',
    descAr: '0 لتعطيل القفل التلقائي.',
    descFr: '0 pour désactiver.',
  },
  {
    key: 'app_lan_enabled',
    group: 'system',
    type: 'bool',
    default: true,
    scope: 'device',
    webHidden: true,
    ...YES_NO_AR(
      'فتح البرنامج على الهاتف',
      'تشغيل واجهة الهاتف عبر شبكة المحل. يُدار من تبويب «الهاتف» في الإعدادات.'
    ),
  },
  {
    key: 'app_phone_intro_done',
    group: 'system',
    type: 'bool',
    default: false,
    scope: 'device',
    webHidden: true,
    ...YES_NO_AR('عرض شاشة الهاتف', 'علامة داخلية: شاشة «شغّل Vexnar على هاتفك» تُعرض مرة واحدة فقط.'),
  },

  {
    key: 'maintenance_log_retention_days',
    group: 'system',
    type: 'int',
    default: 90,
    min: 0,
    max: 3650,
    labelAr: 'الاحتفاظ بالسجلات (يوم)',
    labelFr: 'Conservation des journaux (jours)',
    descAr: 'حذف سجلات التدقيق والتنبيهات الأقدم من هذه المدة. 0 = بدون حذف.',
    descFr: 'Supprimer les journaux plus anciens. 0 = jamais.',
  },

  // ----------------------------- الأمان -----------------------------
  {
    key: 'security_password_min_length',
    group: 'security',
    type: 'int',
    default: 8,
    min: 4,
    max: 32,
    labelAr: 'أدنى طول لكلمة المرور',
    labelFr: 'Longueur minimale du mot de passe',
    descAr: 'يُطبَّق عند إنشاء أو تغيير كلمات المرور.',
    descFr: 'Appliqué à la création ou au changement de mot de passe.',
  },
  {
    key: 'security_max_login_attempts',
    group: 'security',
    type: 'int',
    default: 5,
    min: 3,
    max: 20,
    labelAr: 'أقصى محاولات دخول',
    labelFr: 'Tentatives de connexion max',
    descAr: 'بعدها يُقفل الحساب مؤقتاً.',
    descFr: 'Au-delà, le compte est temporairement bloqué.',
  },
  {
    key: 'security_lock_minutes',
    group: 'security',
    type: 'int',
    default: 15,
    min: 1,
    max: 60,
    labelAr: 'مدة القفل (دقيقة)',
    labelFr: 'Durée du blocage (min)',
    descAr: 'مدة منع المحاولات بعد تجاوز الحد.',
    descFr: 'Durée du blocage après dépassement.',
  },
]

export const SETTING_MAP: Record<string, SettingDef> = Object.fromEntries(
  SETTINGS.map((def) => [def.key, def])
)

export const SETTING_GROUPS: SettingGroup[] = [
  'store',
  'sales',
  'inventory',
  'alerts',
  'invoice',
  'appearance',
  'system',
  'security',
]

/** إعدادات تُطبَّق على الواجهة فقط وتُخزَّن مع إعدادات الجهاز */
export const DEVICE_SETTING_KEYS = new Set(
  SETTINGS.filter((def) => def.scope === 'device').map((def) => def.key)
)

/** الإعدادات التي لا تُصدَّر مع ملف الإعدادات (أسرار أو خاصة بالجهاز) */
export const NON_EXPORTABLE_KEYS = new Set(
  SETTINGS.filter((def) => def.scope === 'device').map((def) => def.key)
)

/**
 * إعدادات آمنة للقراءة من كل الواجهة (بدون بيانات اتصال أو أسرار).
 * تُستخدم لتطبيق اللغة والعملة والمظهر وسلوك نقطة البيع لجميع المستخدمين.
 */
export const PUBLIC_SETTING_KEYS = new Set<string>([
  'store_name',
  'store_phone',
  'store_address',
  'store_tax_id',
  'store_commercial_reg',
  'currency',
  'currency_decimals',
  'currency_position',
  'sales_default_payment',
  'sales_auto_print',
  'sales_print_copies',
  'sales_open_drawer',
  'sales_allow_negative_stock',
  'sales_block_expired',
  'sales_max_discount_percent',
  'sales_require_customer',
  'expiry_alert_days',
  'alerts_low_stock',
  'alerts_expiry',
  'alerts_debt',
  'alerts_debt_threshold',
  'alerts_desktop',
  'invoice_tax_enabled',
  'invoice_tax_rate',
  'invoice_tax_label',
  'printer_name',
  'printer_width',
  'printer_mode',
  'printer_label_name',
  'printer_label_mode',
  'printer_label_dpi',
  'printer_label_gap',
  'label_size_key',
  'label_width_mm',
  'label_height_mm',
  'label_copies',
  'label_barcode_format',
  'label_show_name',
  'label_show_price',
  'label_show_barcode_number',
  'label_show_store_name',
  'label_name_font_mm',
  'label_price_font_mm',
  'label_small_font_mm',
  'ui_theme',
  'ui_primary_color',
  'ui_font_size',
  'ui_density',
  'app_start_page',
  'app_idle_lock_minutes',
])

export function getSettingDefaults(): Record<string, unknown> {
  return Object.fromEntries(SETTINGS.map((def) => [def.key, def.default]))
}

export function settingsByGroup(group: SettingGroup): SettingDef[] {
  return SETTINGS.filter((def) => def.group === group)
}

function clampNumber(value: number, min?: number, max?: number): number {
  let n = value
  if (typeof min === 'number') n = Math.max(min, n)
  if (typeof max === 'number') n = Math.min(max, n)
  return n
}

/** يطبّع أي قيمة قادمة من الواجهة/قاعدة البيانات إلى نوع الإعداد الصحيح. */
export function coerceSettingValue(def: SettingDef, raw: unknown): unknown {
  switch (def.type) {
    case 'bool': {
      if (typeof raw === 'boolean') return raw
      if (typeof raw === 'number') return raw !== 0
      if (typeof raw === 'string') {
        const v = raw.trim().toLowerCase()
        if (['true', '1', 'yes', 'on'].includes(v)) return true
        if (['false', '0', 'no', 'off', ''].includes(v)) return false
      }
      return def.default
    }
    case 'int': {
      const n = typeof raw === 'string' ? Number(raw) : raw
      if (typeof n !== 'number' || !Number.isFinite(n)) return def.default
      return Math.round(clampNumber(n, def.min, def.max))
    }
    case 'decimal': {
      const n = typeof raw === 'string' ? Number(raw.replace(',', '.')) : raw
      if (typeof n !== 'number' || !Number.isFinite(n)) return def.default
      return Math.round(clampNumber(n, def.min, def.max) * 100) / 100
    }
    case 'select': {
      const v = String(raw ?? '')
      return def.options?.some((opt) => opt.value === v) ? v : def.default
    }
    case 'color': {
      const v = String(raw ?? '').trim()
      return /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : def.default
    }
    case 'time': {
      const v = String(raw ?? '').trim()
      return /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : def.default
    }
    case 'path': {
      const v = String(raw ?? '').trim()
      return v.slice(0, 500)
    }
    case 'text':
    default: {
      const v = String(raw ?? '').trim()
      return v.slice(0, 200)
    }
  }
}

/** يبني خريطة إعدادات كاملة (قيم افتراضية + قيم محفوظة مطبَّعة). */
export function buildSettingsMap(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const def of SETTINGS) {
    out[def.key] = coerceSettingValue(def, raw[def.key] !== undefined ? raw[def.key] : def.default)
  }
  return out
}

export function isSettingKey(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(SETTING_MAP, key)
}
