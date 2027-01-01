/**
 * قواعد تمييز المنتجات والمخزون في قاعدة برنامج قديم أو ملف Excel/CSV
 * وتحويلها إلى الشكل الذي يقبله Vexnar.
 *
 * دوال نقية بلا اتصال بقاعدة بيانات ولا نظام ملفات — تُختبر مباشرة.
 */

export type VexnarUnit = 'pcs' | 'kg' | 'mL'
export type VexnarProductType = 'simple' | 'weighted'

export interface SourceColumn {
  name: string
  dataType?: string
  /** عمود المفتاح الأساسي كما تعيده قاعدة البيانات (إن توفر) */
  primaryKey?: boolean
}

export interface SourceTable {
  name: string
  columns: SourceColumn[]
}

export type ColumnField =
  | 'name'
  | 'barcode'
  | 'internalCode'
  | 'purchasePrice'
  | 'salePrice'
  | 'stock'
  | 'unit'
  | 'categoryText'
  | 'categoryId'
  | 'expiry'
  | 'minQuantity'
  | 'oldPrice'
  | 'createdAt'

export interface ProductFields {
  name?: string
  barcode?: string
  internalCode?: string
  purchasePrice?: string
  salePrice?: string
  stock?: string
  unit?: string
  categoryText?: string
  categoryId?: string
  expiry?: string
  minQuantity?: string
  oldPrice?: string
  createdAt?: string
}

export interface StockJoin {
  table: string
  /** عمود الربط في جدول المخزون (معرّف المنتج أو الباركود حسب linkField) */
  productId: string
  quantity: string
  minQuantity?: string
  /** أي عمود في جدول المنتجات يُطابق productId (افتراضيًا مفتاح المنتج) */
  linkField?: 'id' | 'barcode' | 'internalCode'
}

export interface CategoryJoin {
  table: string
  idColumn: string
  nameColumn: string
}

export interface ProductTableMapping {
  table: string
  idColumn?: string
  fields: ProductFields
  stockJoin?: StockJoin
  categoryJoin?: CategoryJoin
  score: number
  matchedFields: string[]
}

export interface NormalizedProduct {
  name: string
  barcode: string | null
  internalCode: string | null
  purchasePrice: number
  salePrice: number
  quantity: number
  minQuantity: number
  unit: VexnarUnit
  productType: VexnarProductType
  categoryName: string | null
  expiryDate: string | null
  oldPrice: number | null
}

export interface SkippedRow {
  row: number
  name?: string
  reason: string
}

export interface ProductNormalizationResult {
  products: NormalizedProduct[]
  skipped: SkippedRow[]
  skippedTotal: number
  warnings: {
    negativeStock: number
    duplicateBarcode: number
    duplicateInternalCode: number
    unknownUnit: number
    invalidDate: number
    truncatedName: number
    packUnits: number
    fixedSalePrice: number
  }
}

export interface NormalizeOptions {
  existingBarcodes?: Iterable<string>
  existingInternalCodes?: Iterable<string>
  maxSkippedDetails?: number
  /**
   * حذف الصفر الأخير من سعر الشراء وسعر البيع كما هما في قاعدة المحل القديمة
   * (قبل تحويل الوحدات): 150 → 15، 300 → 30. الأرقام التي لا تنتهي بصفر تبقى كما هي.
   */
  stripTrailingZeroPrices?: boolean
  /** فرض عائلة/قسم واحد على كل المنتجات المستوردة (يُملأ تلقائيًا إن لم يوجد) */
  forceCategoryName?: string | null
}

/** العائلة/القسم الموحّد للمنتجات المستوردة من قاعدة بيانات المحل القديمة */
export const LEGACY_IMPORT_CATEGORY = 'Parfum Extrait'

// ── تطبيع النصوص والأرقام ───────────────────────────────────────

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩'
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹'

export function toLatinDigits(value: string): string {
  let out = ''
  for (const ch of value) {
    const a = AR_DIGITS.indexOf(ch)
    if (a >= 0) {
      out += String(a)
      continue
    }
    const f = FA_DIGITS.indexOf(ch)
    if (f >= 0) {
      out += String(f)
      continue
    }
    out += ch
  }
  return out
}

/** مفتاح موحّد لاسم عمود: حروف صغيرة بلا حركات لاتينية ومسافات → _ */
export function normalizeKey(value: string): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

function textValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object' && value && 'result' in (value as Record<string, unknown>)) {
    return textValue((value as { result?: unknown }).result)
  }
  return String(value)
}

export function parseLegacyNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  let s = toLatinDigits(value).trim()
  if (!s) return null
  s = s.replace(/[\s\u00A0\u202F]/g, '').replace(/[^\d.,\-+]/g, '')
  if (!s || s === '-' || s === '+' || s === '.' || s === ',') return null
  const lastDot = s.lastIndexOf('.')
  const lastComma = s.lastIndexOf(',')
  if (lastDot >= 0 && lastComma >= 0) {
    if (lastComma > lastDot) s = s.replace(/\./g, '').replace(/,/g, '.')
    else s = s.replace(/,/g, '')
  } else if (lastComma >= 0) {
    const parts = s.split(',')
    if (parts.length === 2 && parts[1].length >= 1 && parts[1].length <= 4) s = parts.join('.')
    else s = s.replace(/,/g, '')
  }
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function validYmd(y: number, m: number, d: number): string | null {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${pad2(m)}-${pad2(d)}`
}

/** تاريخ ISO YYYY-MM-DD أو null */
export function parseLegacyDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return validYmd(value.getFullYear(), value.getMonth() + 1, value.getDate())
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    // تاريخ Excel الرقمي (1900)
    if (value > 20000 && value < 80000) {
      const ms = Math.round((value - 25569) * 86400 * 1000)
      const d = new Date(ms)
      if (!Number.isNaN(d.getTime())) return validYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
    }
    return null
  }
  if (typeof value !== 'string') return null
  const s = toLatinDigits(value).trim()
  if (!s) return null
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s)
  if (m) return validYmd(Number(m[1]), Number(m[2]), Number(m[3]))
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s)
  if (m) {
    let d = Number(m[1])
    let mo = Number(m[2])
    // إن كان الجزء الأول > 12 فهو اليوم قطعًا، وإلا نفترض DD/MM/YYYY (المعتاد محليًا)
    if (d > 31) return null
    if (mo > 12) return null
    const iso = validYmd(Number(m[3]), mo, d)
    if (iso) return iso
    // محاولة MM/DD/YYYY عند فشل DD/MM
    if (d <= 12) return validYmd(Number(m[3]), d, mo)
    return null
  }
  return null
}

export function roundTo(value: number, decimals: number): number {
  const f = 10 ** decimals
  return Math.round((Number(value) + Number.EPSILON) * f) / f
}

/**
 * حذف الصفر الأخير من سعر مستورد من البرنامج القديم (150 → 15).
 * لا يغيّر الأرقام العشرية أو التي لا تنتهي بصفر (155 تبقى 155).
 */
export function stripTrailingZeroPrice(value: number): number {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value % 10 !== 0) return value
  return value / 10
}

/**
 * تخفيض سعر مخزَّن سابقًا (بعد تحويل الوحدات) إلى العُشر، للمنتجات التي
 * استوردتها النسخة القديمة. تُستخدم عند الترقية فقط لأن تحويل الوحدات
 * قد يكون أزال الصفر من القيمة المخزنة (مثل 150 لتر → 0.15 مل).
 */
export function scaleLegacyStoredPrice(value: number, decimals: number): number {
  if (!Number.isFinite(value) || value <= 0) return value
  const scaled = roundTo(value / 10, decimals)
  return scaled > 0 ? scaled : value
}

function normalizeCode(value: unknown): string {
  const raw = textValue(value).trim()
  if (!raw) return ''
  return toLatinDigits(raw).replace(/\s+/g, '').slice(0, 50)
}

// ── الوحدات ────────────────────────────────────────────────────

export interface UnitConversion {
  unit: VexnarUnit
  qtyFactor: number
  priceFactor: number
  known: boolean
  wasPack: boolean
}

const UNIT_SETS: Array<{ unit: VexnarUnit; kind: string; tokens: string[] }> = [
  { unit: 'kg', kind: 'kg', tokens: ['kg', 'kilo', 'kilogramme', 'kilogram', 'kgs', 'كغ', 'كج', 'كيلو', 'كيلوغرام', 'كيلوغرام'] },
  { unit: 'kg', kind: 'g', tokens: ['g', 'gr', 'gm', 'gramme', 'gram', 'grams', 'غ', 'غرام', 'جرام', 'غرامات'] },
  { unit: 'mL', kind: 'ml', tokens: ['ml', 'millilitre', 'milliliter', 'mills', 'مل', 'مليلتر', 'ميليلتر'] },
  { unit: 'mL', kind: 'cl', tokens: ['cl', 'centilitre', 'centiliter', 'سنتيلتر'] },
  { unit: 'mL', kind: 'l', tokens: ['l', 'lt', 'litre', 'liter', 'litres', 'لتر', 'ل'] },
  { unit: 'pcs', kind: 'pcs', tokens: ['pcs', 'pc', 'piece', 'pieces', 'unite', 'unites', 'unit', 'units', 'u', 'p', 'حبة', 'حبات', 'قطعة', 'قطع'] },
  { unit: 'pcs', kind: 'pack', tokens: ['pack', 'carton', 'cartons', 'boite', 'boites', 'bouteille', 'bouteilles', 'sachet', 'sachets', 'paquet', 'paquets', 'علبة', 'علب', 'كرتونة', 'كرتون', 'كيس', 'قارورة', 'عبوة'] },
]

export function unitConversion(raw: unknown): UnitConversion {
  const key = normalizeKey(textValue(raw))
  if (!key) return { unit: 'pcs', qtyFactor: 1, priceFactor: 1, known: true, wasPack: false }
  const hit = UNIT_SETS.find((set) => set.tokens.includes(key))
  if (!hit) return { unit: 'pcs', qtyFactor: 1, priceFactor: 1, known: false, wasPack: false }
  if (hit.kind === 'g') return { unit: 'kg', qtyFactor: 0.001, priceFactor: 1000, known: true, wasPack: false }
  if (hit.kind === 'cl') return { unit: 'mL', qtyFactor: 10, priceFactor: 0.1, known: true, wasPack: false }
  if (hit.kind === 'l') return { unit: 'mL', qtyFactor: 1000, priceFactor: 0.001, known: true, wasPack: false }
  return {
    unit: hit.unit,
    qtyFactor: 1,
    priceFactor: 1,
    known: true,
    wasPack: hit.kind === 'pack',
  }
}

// ── تمييز أعمدة المنتجات في جدول ───────────────────────────────

const TEXT_TYPES = new Set(['char', 'varchar', 'tinytext', 'text', 'mediumtext', 'longtext', 'enum', 'set'])
const NUMBER_TYPES = new Set([
  'tinyint', 'smallint', 'mediumint', 'int', 'integer', 'bigint', 'decimal', 'numeric', 'float', 'double', 'real', 'bit',
])

const FIELD_SYNONYMS: Record<ColumnField, string[]> = {
  name: [
    'designation', 'libelle', 'nom_produit', 'nom_article', 'nom', 'name', 'product_name', 'item_name', 'article_name',
    'intitule', 'title', 'label', 'description', 'desc', 'produit', 'article', 'designation_article',
    'designation_produit', 'libelle_produit', 'libelle_article', 'nomproduit', 'nomarticle', 'design', 'lib',
    'product', 'item', 'اسم', 'الاسم', 'اسم_المنتج', 'المنتج', 'التسمية', 'البيان', 'الصنف', 'صنف',
    'اسم_الصنف', 'اسم_المادة', 'المادة',
  ],
  salePrice: [
    'prix_vente', 'prix_vente_ht', 'prix_vente_ttc', 'prixvente', 'sale_price', 'selling_price', 'price', 'prix',
    'prix_detail', 'prix_detaille', 'prix_unitaire', 'pu', 'pv', 'p_vente', 'tarif', 'prix_public', 'retail_price',
    'prix_ventes', 'prix_vente_unitaire', 'prixventeunitaire', 'prix_vente_detail', 'prix_vente_gros', 'pv_ht', 'pv_ttc',
    'pv_unitaire', 'prix_unitaire_vente', 'prix_de_vente', 'prix_vente_public',
    'سعر_البيع', 'سعر البيع', 'الثمن', 'السعر', 'سعر', 'سعر_الوحدة', 'ثمن_البيع', 'سعر_البيع_للعموم', 'سعر_المبيع',
  ],
  purchasePrice: [
    'prix_achat', 'prix_achat_ht', 'prix_achat_ttc', 'prixachat', 'purchase_price', 'cost_price', 'cost', 'prix_cout',
    'cout_achat', 'prix_revient', 'revient', 'pa_ht', 'p_achat', 'prix_gros', 'achat', 'buy_price',
    'prix_achats', 'prix_achat_unitaire', 'prixachatunitaire', 'pa_ttc', 'pa_unitaire', 'prix_unitaire_achat', 'prix_de_achat',
    'prix_de_revient', 'cout_revient', 'cout_unitaire',
    'سعر_الشراء', 'سعر الشراء', 'ثمن_الشراء', 'ثمن الشراء', 'التكلفة', 'تكلفة', 'سعر_التكلفة', 'ثمن_التكلفة',
  ],
  barcode: [
    'code_barre', 'codebarre', 'code_a_barre', 'code_barres', 'barcode', 'barcodes', 'ean', 'ean13', 'ean_13',
    'code_ean', 'c_barre', 'ref_barcode', 'sku', 'code', 'reference', 'ref',
    'codebar', 'code_bar', 'bar_code', 'code_a_barres', 'code_abarre', 'cb', 'cbar', 'barcode_produit', 'code_barre_produit',
    'الباركود', 'باركود', 'الرمز_الشريطي', 'رمز_شريطي', 'الكود', 'رمز_الباركود', 'البار_كود',
  ],
  internalCode: [
    'code_interne', 'internal_code', 'code_produit', 'code_article', 'code_item', 'reference_interne', 'ref', 'reference',
    'sku', 'code', 'legacy_code', 'code_legacy', 'ancien_code', 'code_ancien', 'codeproduit', 'codearticle',
    'ref_produit', 'ref_article', 'reference_produit', 'reference_article', 'code_prod', 'code_art',
    'الكود_الداخلي', 'المرجع', 'رمز_المنتج', 'رمز_الصنف', 'الرمز_القديم', 'رمز_المادة',
  ],
  stock: [
    'stock', 'quantite', 'qte', 'quantite_stock', 'qte_stock', 'stock_actuel', 'stock_reel', 'stock_disponible',
    'qty', 'quantity', 'disponible', 'solde_stock', 'nb_stock', 'quantite_actuelle', 'qte_actuelle',
    'qtestock', 'quantitestock', 'quantitedisponible', 'stockdispo', 'stockreste', 'stockactuel', 'stocks',
    'stock_actuelle', 'stock_reelle', 'stock_dispo', 'stock_disponible', 'stock_en_stock', 'stock_restant', 'stock_final',
    'stock_theorique', 'stock_initial', 'stock_courant', 'stock_act', 'stock_qty', 'stock_quantity', 'stock_value',
    'quantite_disponible', 'quantite_dispo', 'quantite_reelle', 'quantite_restante', 'quantite_reste', 'quantite_finale',
    'quantite_theorique', 'quantite_stock_actuelle', 'quantite_stock_disponible', 'quantite_en_stock', 'quantite_actuelle_stock',
    'qte_disponible', 'qte_dispo', 'qte_reelle', 'qte_restante', 'qte_reste', 'qte_finale', 'qte_theorique', 'qte_en_stock',
    'qte_stock_actuelle', 'qte_stock_disponible', 'qty_stock', 'quantity_stock', 'quantity_on_hand', 'on_hand', 'onhand',
    'dispo', 'disponibilite', 'disponible_stock', 'en_stock', 'enstock', 'reste', 'reste_stock', 'solde', 'nbr_stock',
    'الكمية', 'الكمية_المتوفرة', 'المخزون', 'الرصيد', 'رصيد_المخزون',
    'كمية', 'كمية_المخزون', 'كمية_متوفرة', 'كمية_متاحة', 'الكمية_الحالية', 'الكمية_المتبقية', 'المخزون_الحالي',
    'المخزون_المتوفر', 'الرصيد_الحالي', 'المتبقي', 'المتوفر', 'رصيد', 'مخزون',
  ],
  unit: ['unite', 'unit', 'unite_mesure', 'unite_de_mesure', 'u_mesure', 'conditionnement', 'packaging', 'unites', 'unite_vente', 'type_unite', 'الوحدة', 'وحدة_القياس', 'وحدة', 'الوحده'],
  categoryText: ['categorie', 'category', 'categorie_nom', 'category_name', 'famille', 'rayon', 'groupe', 'type_produit', 'الفئة', 'فئة', 'القسم', 'العائلة', 'التصنيف', 'صنف_المنتج'],
  categoryId: ['categorie_id', 'category_id', 'id_categorie', 'id_category', 'famille_id', 'id_famille', 'rayon_id', 'groupe_id', 'id_groupe', 'categorieid', 'categoryid', 'idcategorie', 'idcategory', 'id_famille', 'familleid'],
  expiry: [
    'date_expiration', 'date_peremption', 'expiration', 'peremption', 'expiry_date', 'expiry', 'expire_at', 'dlc',
    'date_limite', 'date_fin', 'date_exp', 'dateperemption', 'dateexpiration', 'peremption_date',
    'تاريخ_الانتهاء', 'تاريخ_الصلاحية', 'الصلاحية', 'تاريخ_انتهاء_الصلاحية',
  ],
  minQuantity: [
    'min_quantity', 'quantite_min', 'qte_min', 'seuil_alerte', 'seuil', 'stock_min', 'stock_alerte', 'stock_minimum',
    'minimum', 'min', 'alerte_stock', 'alert_threshold', 'threshold', 'reorder_level', 'stock_level',
    'min_stock', 'stock_mini', 'stockmin', 'stockmini', 'quantite_minimum', 'quantite_minimale', 'qte_minimum', 'qte_mini',
    'qtemin', 'quantitemin', 'quantiteminimum', 'quantiteminimale', 'seuil_stock', 'seuil_alerte_stock', 'stock_seuil',
    'alerte', 'niveau_alerte', 'reorder_point', 'point_commande', 'quantite_alerte', 'qte_alerte',
    'حد_التنبيه', 'الحد_الأدنى', 'الحد_الادنى', 'كمية_الحد_الأدنى', 'الحد_الأدنى_للمخزون',
  ],
  oldPrice: ['old_price', 'prix_ancien', 'ancien_prix', 'prix_precedent', 'السعر_القديم', 'السعر_السابق'],
  createdAt: ['created_at', 'date_creation', 'date_ajout', 'date_entree', 'تاريخ_الإضافة', 'تاريخ_الإدخال'],
}

export const TABLE_NAME_HINTS: Array<{ re: RegExp; score: number }> = [
  { re: /(produit|produits|article|articles|product|products|item|items|marchandise|marchandises|بضاع|منتجات|منتج|سلع|اصناف|صنف|أصناف)/i, score: 25 },
  { re: /(stock|stocks|inventaire|inventory|مخزون|مخزن)/i, score: 8 },
  { re: /(vente|ventes|sale|sales|achat|achats|purchase|purchases|facture|factures|invoice|invoices|commande|commandes|order|ligne|lignes|mouvement|mouvements|reglement|paiement|retour|returns)/i, score: -28 },
  { re: /(client|clients|customer|customers|fournisseur|fournisseurs|supplier|suppliers|utilisateur|users|user|parametre|settings|config|journal|log|audit)/i, score: -35 },
]

function scoreColumnMatch(columnNorm: string, synonym: string): number {
  const syn = normalizeKey(synonym)
  if (!columnNorm || !syn) return 0
  if (columnNorm === syn) return 1
  const colTokens = columnNorm.split('_').filter(Boolean)
  const synTokens = syn.split('_').filter(Boolean)
  if (synTokens.length > 1) {
    if (synTokens.every((t) => colTokens.includes(t))) return 0.85
    return 0
  }
  if (colTokens.includes(syn)) return 0.7
  return 0
}

function baseDataType(dataType?: string): string {
  // SQLite يعلن النوع مع الطول مثل DECIMAL(10,2) أو VARCHAR(200)
  return String(dataType || '')
    .toLowerCase()
    .replace(/\(.*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function isTextDataType(t: string): boolean {
  return TEXT_TYPES.has(t) || t.includes('char') || t.includes('text') || t.includes('clob')
}

function columnTypeAllowed(field: ColumnField, dataType?: string): boolean {
  const t = baseDataType(dataType)
  if (!t) return true
  if (field === 'name' || field === 'categoryText' || field === 'unit') {
    return isTextDataType(t)
  }
  if (field === 'barcode' || field === 'internalCode') {
    return isTextDataType(t) || NUMBER_TYPES.has(t) || t.includes('int') || t.includes('dec') || t.includes('num')
  }
  // بعض البرامج القديمة تخزن الأسعار والكميات في أعمدة نصية رقمية
  return (
    NUMBER_TYPES.has(t) ||
    t.includes('int') ||
    t.includes('dec') ||
    t.includes('num') ||
    t.includes('real') ||
    t.includes('double') ||
    t.includes('float') ||
    isTextDataType(t)
  )
}

function isIdLike(name: string): boolean {
  const k = normalizeKey(name)
  return k === 'id' || k.endsWith('_id') || k.startsWith('id_')
}

/** أعمدة حدّ التنبيه/الحد الأدنى لا تصلح ككمية مخزون حتى لو احتوت كلمة quantity/stock. */
const MIN_QTY_TOKENS = new Set([
  'min', 'mini', 'minimum', 'minimale', 'minimal', 'seuil', 'alerte', 'alert', 'threshold', 'reorder', 'reorderpoint',
])
const MIN_QTY_KEYS = new Set(FIELD_SYNONYMS.minQuantity.map((s) => normalizeKey(s)))

function isMinQuantityKey(key: string): boolean {
  if (MIN_QTY_KEYS.has(key)) return true
  return key.split('_').some((token) => MIN_QTY_TOKENS.has(token))
}

function exactFieldForColumn(key: string): ColumnField | null {
  for (const field of Object.keys(FIELD_SYNONYMS) as ColumnField[]) {
    for (const syn of FIELD_SYNONYMS[field]) {
      if (normalizeKey(syn) === key) return field
    }
  }
  return null
}

function bestColumnForField(
  field: ColumnField,
  columns: SourceColumn[],
  used: Set<string>
): { column: string; score: number } | null {
  let best: { column: string; score: number } | null = null
  for (const col of columns) {
    if (used.has(col.name)) continue
    if (!columnTypeAllowed(field, col.dataType)) continue
    const key = normalizeKey(col.name)
    if (field !== 'categoryId' && isIdLike(col.name)) continue
    if (field === 'stock' && isMinQuantityKey(key)) continue
    let score = 0
    for (const syn of FIELD_SYNONYMS[field]) {
      score = Math.max(score, scoreColumnMatch(key, syn))
    }
    if (score <= 0) continue
    // لا تسرق عمودًا يطابق حقلًا آخر تطابقًا تامًا عبر تطابق جزئي (مثل min_quantity لصالح stock)
    const exactField = exactFieldForColumn(key)
    if (exactField && exactField !== field && score < 1) continue
    // فضّل الأعمدة الأقصر والأكثر تطابقًا عند التساوي
    if (!best || score > best.score) best = { column: col.name, score }
  }
  return best
}

function mapFields(columns: SourceColumn[]): { fields: ProductFields; used: Set<string>; fieldScores: Record<string, number> } {
  const fields: ProductFields = {}
  const fieldScores: Record<string, number> = {}
  const used = new Set<string>()
  const order: ColumnField[] = [
    'purchasePrice',
    'salePrice',
    'barcode',
    'internalCode',
    'stock',
    'unit',
    'categoryId',
    'categoryText',
    'expiry',
    'minQuantity',
    'oldPrice',
    'createdAt',
    'name',
  ]
  for (const field of order) {
    const hit = bestColumnForField(field, columns, used)
    if (!hit) continue
    fields[field] = hit.column
    used.add(hit.column)
    fieldScores[field] = hit.score
  }
  return { fields, used, fieldScores }
}

const STOCK_TABLE_NAME = /(stock|stocks|inventaire|inventory|etat_stock|stock_produit|stock_produits|quantite|quantites|dispo|disponible|solde|مخزون|رصيد|كمية)/i
const STOCK_TABLE_EXCLUDE = /(mouvement|mouvements|movement|movements|mvt|historique|history|journal|log|audit|ligne|lignes|detail|details|vente|ventes|sale|sales|achat|achats|purchase|purchases|commande|commandes|order|orders|facture|factures|invoice|invoices|retour|retours|return|returns|transfert|transferts|perte|pertes|casse|inventaire_ligne|inventaire_comptage|comptage|inventaire_details)/i
const STOCK_ID_LINK_COLUMNS = [
  'product_id', 'produit_id', 'id_produit', 'id_product', 'productid', 'produitid', 'idproduit', 'idproduct',
  'article_id', 'id_article', 'articleid', 'idarticle', 'item_id', 'id_item', 'itemid', 'iditem',
  'produit', 'product', 'article', 'item', 'produit_ref', 'product_ref', 'article_ref', 'ref_produit', 'ref_article',
  'code_produit', 'code_product', 'code_article', 'codeproduit', 'codeproduct', 'codearticle',
]
const STOCK_BARCODE_LINK_COLUMNS = [
  'barcode', 'code_barre', 'codebarre', 'code_barres', 'codebar', 'code_bar', 'bar_code', 'ean', 'ean13', 'ean_13',
  'code_ean', 'cb', 'cbar', 'barcode_produit', 'code_barre_produit',
]
const STOCK_INTERNAL_LINK_COLUMNS = [
  'internal_code', 'code_interne', 'reference', 'reference_produit', 'ref_produit', 'ref', 'sku', 'code', 'code_article',
  'code_produit', 'legacy_code', 'ancien_code',
]
const STOCK_MIN_ALIASES = [
  'min_quantity', 'quantite_min', 'qte_min', 'seuil', 'seuil_alerte', 'seuil_stock', 'stock_min', 'stock_alerte',
  'stock_minimum', 'stock_mini', 'minimum', 'min', 'min_stock', 'alerte_stock', 'quantite_minimum',
]
const CATEGORY_TABLE_NAME = /(categorie|categories|category|famille|familles|rayon|rayons|groupe|groupes|categorie_produit|categories_produits|فئة|فئات|قسم|اقسام|أقسام|عائلة)/i
const CATEGORY_ID_COLUMNS = ['id', 'id_categorie', 'id_category', 'categorie_id', 'category_id', 'code', 'id_famille', 'famille_id']
const CATEGORY_NAME_COLUMNS = ['nom', 'name', 'libelle', 'designation', 'titre', 'title', 'categorie', 'category', 'famille', 'اسم', 'الاسم', 'الفئة', 'القسم']

const PRODUCT_ID_CANDIDATES = [
  'id', 'id_produit', 'id_product', 'id_article', 'id_item', 'produit_id', 'product_id', 'article_id', 'item_id',
  'code_produit', 'code_product', 'code_article', 'code_item', 'ref_produit', 'ref_article', 'reference',
  'ref', 'code', 'sku',
]
const NON_PRODUCT_ID_TOKENS = new Set([
  'categorie', 'category', 'cat', 'fournisseur', 'supplier', 'client', 'customer', 'user', 'utilisateur', 'depot',
  'magasin', 'store', 'tva', 'taxe', 'tax', 'vente', 'sale', 'achat', 'purchase', 'commande', 'order', 'facture',
  'invoice', 'ligne', 'line', 'stock', 'mouvement', 'movement', 'unite', 'unit', 'famille', 'rayon', 'groupe',
])

/** يحدد عمود معرّف المنتج: المفتاح الأساسي الفعلي ثم الأسماء الشائعة */
export function findProductIdColumn(table: SourceTable): string | undefined {
  const primary = table.columns.find((c) => c.primaryKey)
  if (primary) return primary.name
  const byKey = new Map(table.columns.map((c) => [normalizeKey(c.name), c.name]))
  for (const candidate of PRODUCT_ID_CANDIDATES) {
    const found = byKey.get(candidate)
    if (found) return found
  }
  for (const col of table.columns) {
    const k = normalizeKey(col.name)
    const tokens = k.split('_').filter(Boolean)
    if (!tokens.length || tokens.some((t) => NON_PRODUCT_ID_TOKENS.has(t))) continue
    if ((k.startsWith('id_') || k.endsWith('_id') || k.endsWith('id')) && tokens.some((t) => /^(produit|product|article|item|art|prod)$/.test(t))) {
      return col.name
    }
  }
  return undefined
}

function findStockQuantityColumn(columns: SourceColumn[]): string | undefined {
  let best: { name: string; score: number } | null = null
  for (const col of columns) {
    if (!columnTypeAllowed('stock', col.dataType)) continue
    const key = normalizeKey(col.name)
    if (!key || isIdLike(col.name) || isMinQuantityKey(key)) continue
    let score = 0
    for (const syn of FIELD_SYNONYMS.stock) score = Math.max(score, scoreColumnMatch(key, syn))
    if (score <= 0) continue
    if (!best || score > best.score) best = { name: col.name, score }
  }
  return best?.name
}

function findLinkColumn(
  stockColumns: SourceColumn[],
  candidates: string[],
  preferredProductKey?: string
): string | undefined {
  const candidateSet = new Set(candidates.map(normalizeKey))
  let best: { name: string; score: number } | null = null
  for (const col of stockColumns) {
    const key = normalizeKey(col.name)
    if (key === 'id') continue // غالبًا مفتاح جدول المخزون نفسه وليس معرّف المنتج
    let score = 0
    if (candidateSet.has(key)) score = 3
    else if (key.startsWith('id_') && candidateSet.has(key.slice(3))) score = 2
    else if (key.endsWith('_id') && candidateSet.has(key.slice(0, -3))) score = 2
    else if (preferredProductKey && key === preferredProductKey) score = 4
    if (score <= 0) continue
    // فضّل الأعمدة التي تحمل كلمة produit/product/article/item
    if (/(produit|product|article|item)/.test(key)) score += 2
    if (key.includes('barcode') || key.includes('barre') || key === 'ean' || key === 'cb') score -= 1
    if (!best || score > best.score) best = { name: col.name, score }
  }
  return best?.name
}

function findStockJoin(
  productTable: SourceTable,
  allTables: SourceTable[],
  productPk: string | undefined,
  productFields: ProductFields
): StockJoin | undefined {
  let best: { join: StockJoin; score: number } | null = null
  for (const table of allTables) {
    if (table.name === productTable.name) continue
    if (!STOCK_TABLE_NAME.test(table.name)) continue
    if (STOCK_TABLE_EXCLUDE.test(table.name)) continue
    const cols = table.columns
    const qtyCol = findStockQuantityColumn(cols)
    if (!qtyCol) continue

    // 1) الربط بمعرّف المنتج (المفتاح الأساسي الفعلي أو عمود id المنتج)
    let linkField: StockJoin['linkField'] = 'id'
    let productIdCol: string | undefined
    if (productPk) {
      const pkKey = normalizeKey(productPk)
      const idLikePk = pkKey === 'id' || pkKey.startsWith('id_') || pkKey.endsWith('_id')
      if (idLikePk) {
        productIdCol = findLinkColumn(cols, STOCK_ID_LINK_COLUMNS, pkKey)
      } else {
        // مفتاح المنتج رمز نصي (code_produit/ref_article...): نطالب بنفس الاسم في جدول المخزون
        // حتى لا نربطه خطأً بمعرّف رقمي يخص جدول منتجات آخر
        productIdCol = cols.find(
          (c) => c.name !== qtyCol && normalizeKey(c.name) === pkKey && columnTypeAllowed('barcode', c.dataType)
        )?.name
      }
    }
    let linkScore = productIdCol ? 10 : 0

    // 2) الربط بالباركود أو الكود الداخلي عندما لا يوجد ربط بالمعرّف
    if (!productIdCol && productFields.barcode) {
      const barcodeCol = findLinkColumn(cols, STOCK_BARCODE_LINK_COLUMNS, normalizeKey(productFields.barcode))
      if (barcodeCol) {
        productIdCol = barcodeCol
        linkField = 'barcode'
        linkScore = 7
      }
    }
    if (!productIdCol && productFields.internalCode) {
      const internalCol = findLinkColumn(cols, STOCK_INTERNAL_LINK_COLUMNS, normalizeKey(productFields.internalCode))
      if (internalCol) {
        productIdCol = internalCol
        linkField = 'internalCode'
        linkScore = 5
      }
    }
    if (!productIdCol) continue

    // لا تستخدم نفس عمود الكمية كعمود ربط
    if (productIdCol === qtyCol) continue
    const minCol = cols.find((c) => {
      if (c.name === productIdCol || c.name === qtyCol) return false
      const k = normalizeKey(c.name)
      return STOCK_MIN_ALIASES.includes(k) || isMinQuantityKey(k)
    })?.name

    const nameScore = /(stock|inventaire|inventory|مخزون)/i.test(table.name) ? 6 : 3
    const qtyScore = /^(quantity|quantite|qte|qty|stock|stock_actuel|stock_reel|stock_disponible)$/.test(normalizeKey(qtyCol)) ? 4 : 2
    const score = 20 + nameScore + linkScore + qtyScore + (minCol ? 1 : 0)
    if (!best || score > best.score) {
      best = {
        score,
        join: { table: table.name, productId: productIdCol, quantity: qtyCol, minQuantity: minCol, linkField },
      }
    }
  }
  return best?.join
}

function findCategoryJoin(
  productFields: ProductFields,
  allTables: SourceTable[]
): CategoryJoin | undefined {
  if (!productFields.categoryId) return undefined
  let best: { join: CategoryJoin; score: number } | null = null
  for (const table of allTables) {
    if (!CATEGORY_TABLE_NAME.test(table.name)) continue
    const cols = table.columns
    const idCol = cols.find((c) => CATEGORY_ID_COLUMNS.includes(normalizeKey(c.name)))?.name
    if (!idCol) continue
    const nameCol = cols.find((c) => {
      if (c.name === idCol) return false
      const k = normalizeKey(c.name)
      return CATEGORY_NAME_COLUMNS.includes(k) || FIELD_SYNONYMS.categoryText.some((s) => scoreColumnMatch(k, s) >= 0.7)
    })?.name
    if (!nameCol) continue
    const score = CATEGORY_TABLE_NAME.test(table.name) ? 20 : 10
    if (!best || score > best.score) {
      best = { score, join: { table: table.name, idColumn: idCol, nameColumn: nameCol } }
    }
  }
  return best?.join
}

/** يقيّم جدولًا كجدول منتجات ويعيد أفضل مطابقة أو null */
export function detectProductTable(table: SourceTable, allTables: SourceTable[] = [table]): ProductTableMapping | null {
  const { fields, fieldScores } = mapFields(table.columns)
  if (!fields.name || !fields.salePrice) return null

  let score = 0
  for (const hint of TABLE_NAME_HINTS) {
    if (hint.re.test(table.name)) score += hint.score
  }
  const weights: Partial<Record<ColumnField, number>> = {
    name: 25,
    salePrice: 20,
    purchasePrice: 12,
    stock: 15,
    barcode: 10,
    internalCode: 5,
    unit: 8,
    categoryText: 10,
    categoryId: 10,
    expiry: 4,
    minQuantity: 4,
    oldPrice: 2,
    createdAt: 2,
  }
  const matchedFields: string[] = []
  for (const [field, weight] of Object.entries(weights) as Array<[ColumnField, number]>) {
    if (fields[field]) {
      matchedFields.push(field)
      score += weight * (0.6 + 0.4 * (fieldScores[field] ?? 1))
    }
  }

  const idColumn = findProductIdColumn(table)
  const stockJoin = findStockJoin(table, allTables, idColumn, fields)
  if (stockJoin) {
    matchedFields.push('stockJoin')
    score += fields.stock ? 8 : 14
  }
  const categoryJoin = findCategoryJoin(fields, allTables)
  if (categoryJoin) {
    matchedFields.push('categoryJoin')
    score += 6
  }
  if (score < 30) return null
  return {
    table: table.name,
    idColumn,
    fields,
    stockJoin,
    categoryJoin,
    score: Math.round(score * 10) / 10,
    matchedFields,
  }
}

/** يرتّب الجداول المرشّحة من الأعلى احتمالًا إلى الأدنى */
export function rankProductTables(tables: SourceTable[]): ProductTableMapping[] {
  const out: ProductTableMapping[] = []
  for (const table of tables) {
    const mapping = detectProductTable(table, tables)
    if (mapping) out.push(mapping)
  }
  return out.sort((a, b) => b.score - a.score)
}

function normalizeJoinKey(value: unknown): string {
  const s = textValue(value).trim()
  if (!s) return ''
  if (/^-?\d+\.0+$/.test(s)) return s.replace(/\.0+$/, '')
  return toLatinDigits(s).replace(/\s+/g, '')
}

/**
 * يجمّع كميات جدول المخزون المنفصل (صفوف فيها __link و__qty و__min) ويلحقها
 * بصفوف المنتجات كحقل stock. إن وُجد عمود stock في جدول المنتجات وكانت قيمه
 * كلها صفر/فارغة بينما جدول المخزون يحمل كميات موجبة، يُعتمد جدول المخزون.
 */
export function aggregateStockIntoRows(
  rows: Array<Record<string, unknown>>,
  stockRows: Array<Record<string, unknown>>,
  mapping: ProductTableMapping
): void {
  if (!mapping.stockJoin) return
  const sums = new Map<string, number>()
  const mins = new Map<string, number>()
  for (const s of stockRows) {
    const key = normalizeJoinKey(s.__link)
    if (!key) continue
    const q = parseLegacyNumber(s.__qty)
    if (q !== null) sums.set(key, roundTo((sums.get(key) ?? 0) + q, 3))
    const m = parseLegacyNumber(s.__min)
    if (m !== null && m > 0 && m > (mins.get(key) ?? 0)) mins.set(key, roundTo(m, 3))
  }

  const linkField = mapping.stockJoin.linkField ?? 'id'
  const keyForRow = (r: Record<string, unknown>): string => {
    if (linkField === 'id') return normalizeJoinKey(r.__link)
    if (linkField === 'barcode') return normalizeJoinKey(r.barcode)
    return normalizeJoinKey(r.internal_code)
  }
  const directPositive = rows.some((r) => {
    const n = parseLegacyNumber(r.stock)
    return n !== null && n > 0
  })
  let joinPositive = false
  for (const v of sums.values()) {
    if (v > 0) {
      joinPositive = true
      break
    }
  }

  for (const r of rows) {
    const key = keyForRow(r)
    const has = key !== '' && sums.has(key)
    const direct = parseLegacyNumber(r.stock)
    if (mapping.fields.stock) {
      if ((!directPositive && joinPositive && has) || (direct === null && has)) {
        r.stock = String(sums.get(key))
      }
    } else if (has) {
      r.stock = String(sums.get(key))
    }
    if (!mapping.fields.minQuantity && has) {
      const m = mins.get(key)
      if (m !== undefined && m > 0) r.min_quantity = String(m)
    }
    delete r.__link
  }
}

// ── رأس Excel / CSV ───────────────────────────────────────────

export interface HeaderFieldMap {
  name: number
  salePrice: number
  barcode?: number
  internalCode?: number
  purchasePrice?: number
  stock?: number
  unit?: number
  category?: number
  expiry?: number
  minQuantity?: number
  oldPrice?: number
}

/** يعيد خريطة أعمدة الملف إن احتوى على اسم المنتج وسعر البيع على الأقل */
export function mapHeaderRow(headers: unknown[]): HeaderFieldMap | null {
  // بلا نوع: رؤوس الملفات نصوص حرّة وقد تحمل أرقامًا/أسعارًا في نفس العمود
  const columns: SourceColumn[] = headers.map((h) => ({ name: textValue(h).trim() }))
  const { fields } = mapFields(columns)
  if (!fields.name || !fields.salePrice) return null
  const indexOf = (col?: string): number | undefined => {
    if (!col) return undefined
    const idx = columns.findIndex((c) => c.name === col)
    return idx >= 0 ? idx : undefined
  }
  const map: HeaderFieldMap = {
    name: indexOf(fields.name)!,
    salePrice: indexOf(fields.salePrice)!,
  }
  if (fields.barcode) map.barcode = indexOf(fields.barcode)
  if (fields.internalCode) map.internalCode = indexOf(fields.internalCode)
  if (fields.purchasePrice) map.purchasePrice = indexOf(fields.purchasePrice)
  if (fields.stock) map.stock = indexOf(fields.stock)
  if (fields.unit) map.unit = indexOf(fields.unit)
  if (fields.categoryText) map.category = indexOf(fields.categoryText)
  if (fields.expiry) map.expiry = indexOf(fields.expiry)
  if (fields.minQuantity) map.minQuantity = indexOf(fields.minQuantity)
  if (fields.oldPrice) map.oldPrice = indexOf(fields.oldPrice)
  return map
}

/** يحوّل صفوف Excel/CSV (مع خريطة الرأس) إلى صفوف بالمفاتيح القانونية */
export function rowsFromHeaderMap(
  headerMap: HeaderFieldMap,
  rowAt: (rowIndex: number, columnIndex: number) => unknown,
  rowCount: number,
  firstDataRow: number
): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = []
  for (let r = firstDataRow; r < rowCount; r++) {
    const row: Record<string, unknown> = {}
    row.name = rowAt(r, headerMap.name)
    row.sale_price = rowAt(r, headerMap.salePrice)
    if (headerMap.barcode !== undefined) row.barcode = rowAt(r, headerMap.barcode)
    if (headerMap.internalCode !== undefined) row.internal_code = rowAt(r, headerMap.internalCode)
    if (headerMap.purchasePrice !== undefined) row.purchase_price = rowAt(r, headerMap.purchasePrice)
    if (headerMap.stock !== undefined) row.stock = rowAt(r, headerMap.stock)
    if (headerMap.unit !== undefined) row.unit = rowAt(r, headerMap.unit)
    if (headerMap.category !== undefined) row.category = rowAt(r, headerMap.category)
    if (headerMap.expiry !== undefined) row.expiry = rowAt(r, headerMap.expiry)
    if (headerMap.minQuantity !== undefined) row.min_quantity = rowAt(r, headerMap.minQuantity)
    if (headerMap.oldPrice !== undefined) row.old_price = rowAt(r, headerMap.oldPrice)
    // تجاهل الصفوف الفارغة تمامًا
    const hasValue = Object.values(row).some((v) => textValue(v).trim() !== '')
    if (hasValue) rows.push(row)
  }
  return rows
}

// ── استكمال كميات المخزون للمنتجات الموجودة ────────────────────

export interface ExistingProductStockRow {
  id: number
  name: string
  barcode?: string | null
  internal_code?: string | null
  quantity: number | string
}

export interface StockRefillUpdate {
  productId: number
  name: string
  quantity: number
  matchedBy: 'barcode' | 'internalCode' | 'name'
}

export interface StockRefillPlan {
  updates: StockRefillUpdate[]
  /** منتجات مطابقة لديها مخزون مسبق (> 0) فلا تُمسّ */
  alreadyHadStock: number
  /** صفوف مصدر لم تُطابق أي منتج أو كانت مطابقتها ملتبسة */
  unmatched: number
  /** منتجات طابقت لكن كمية المصدر صفر */
  zeroTarget: number
  stockUnitsAdded: number
}

function normalizeNameKey(value: unknown): string {
  return toLatinDigits(textValue(value)).replace(/\s+/g, ' ').trim().toLowerCase()
}

function normalizeCodeKey(value: unknown): string {
  return toLatinDigits(textValue(value)).replace(/\s+/g, '').trim()
}

/**
 * يخطط استكمال كميات المخزون الناقصة فقط: المنتجات الموجودة في Vexnar التي
 * كميتها صفر وتطابق منتجًا في المصدر (بالباركود ثم الكود الداخلي ثم الاسم)
 * تأخذ كمية المصدر. أي منتج له مخزون > 0 لا يُعدَّل أبدًا، والمطابقة الملتبسة
 * (أكثر من منتج بنفس الاسم/الرمز) تُترك دون تعديل.
 */
export function planStockRefill(
  existing: ExistingProductStockRow[],
  sourceProducts: NormalizedProduct[]
): StockRefillPlan {
  const byBarcode = new Map<string, ExistingProductStockRow[]>()
  const byInternal = new Map<string, ExistingProductStockRow[]>()
  const byName = new Map<string, ExistingProductStockRow[]>()
  const push = (map: Map<string, ExistingProductStockRow[]>, key: string, row: ExistingProductStockRow) => {
    if (!key) return
    const list = map.get(key)
    if (list) list.push(row)
    else map.set(key, [row])
  }
  for (const row of existing) {
    push(byBarcode, normalizeCodeKey(row.barcode), row)
    push(byInternal, normalizeCodeKey(row.internal_code), row)
    push(byName, normalizeNameKey(row.name), row)
  }

  const claimed = new Set<number>()
  const updates: StockRefillUpdate[] = []
  let alreadyHadStock = 0
  let unmatched = 0
  let zeroTarget = 0
  let stockUnitsAdded = 0

  for (const p of sourceProducts) {
    let match: ExistingProductStockRow | undefined
    let matchedBy: StockRefillUpdate['matchedBy'] = 'name'
    const lookup = (map: Map<string, ExistingProductStockRow[]>, key: string): ExistingProductStockRow | null | undefined => {
      const list = map.get(key)
      if (!list || list.length === 0) return undefined
      if (list.length > 1) return null // ملتبس
      return list[0]
    }

    const barcodeKey = normalizeCodeKey(p.barcode)
    if (barcodeKey) {
      const hit = lookup(byBarcode, barcodeKey)
      if (hit === null) {
        unmatched++
        continue
      }
      if (hit) {
        match = hit
        matchedBy = 'barcode'
      }
    }
    if (!match && p.internalCode) {
      const hit = lookup(byInternal, normalizeCodeKey(p.internalCode))
      if (hit === null) {
        unmatched++
        continue
      }
      if (hit) {
        match = hit
        matchedBy = 'internalCode'
      }
    }
    if (!match) {
      const hit = lookup(byName, normalizeNameKey(p.name))
      if (hit === null) {
        unmatched++
        continue
      }
      if (hit) {
        match = hit
        matchedBy = 'name'
      }
    }
    if (!match) {
      unmatched++
      continue
    }
    if (claimed.has(match.id)) continue
    claimed.add(match.id)

    const current = Number(match.quantity) || 0
    const target = roundTo(Math.max(0, p.quantity), 3)
    if (current > 0) {
      alreadyHadStock++
      continue
    }
    if (!(target > 0)) {
      zeroTarget++
      continue
    }
    updates.push({ productId: match.id, name: match.name, quantity: target, matchedBy })
    stockUnitsAdded = roundTo(stockUnitsAdded + target, 3)
  }

  return { updates, alreadyHadStock, unmatched, zeroTarget, stockUnitsAdded }
}

// ── التحويل النهائي إلى منتجات Vexnar ──────────────────────────

const SKIP_REASONS: Record<string, string> = {
  missing_name: 'الاسم فارغ',
  invalid_sale_price: 'سعر البيع غير موجود أو غير صالح',
  sale_price_too_large: 'سعر البيع أكبر من الحد الذي تقبله قاعدة Vexnar',
  purchase_price_too_large: 'سعر الشراء أكبر من الحد الذي تقبله قاعدة Vexnar',
  quantity_too_large: 'الكمية أكبر من الحد الذي تقبله قاعدة Vexnar',
}

export function buildNormalizedProducts(
  rows: Array<Record<string, unknown>>,
  options: NormalizeOptions = {}
): ProductNormalizationResult {
  const usedBarcodes = new Set<string>()
  for (const code of options.existingBarcodes ?? []) if (code) usedBarcodes.add(String(code))
  const usedInternal = new Set<string>()
  for (const code of options.existingInternalCodes ?? []) if (code) usedInternal.add(String(code))

  const maxSkipped = options.maxSkippedDetails ?? 200
  const products: NormalizedProduct[] = []
  const skipped: SkippedRow[] = []
  let skippedTotal = 0
  const warnings = {
    negativeStock: 0,
    duplicateBarcode: 0,
    duplicateInternalCode: 0,
    unknownUnit: 0,
    invalidDate: 0,
    truncatedName: 0,
    packUnits: 0,
    fixedSalePrice: 0,
  }

  const skip = (row: number, name: string, reason: string): void => {
    skippedTotal++
    if (skipped.length < maxSkipped) skipped.push({ row, name: name.slice(0, 80), reason })
  }

  rows.forEach((row, index) => {
    let name = textValue(row.name).replace(/\s+/g, ' ').trim()
    if (!name) {
      skip(index + 1, '', SKIP_REASONS.missing_name)
      return
    }
    if (name.length > 200) {
      name = name.slice(0, 200)
      warnings.truncatedName++
    }

    // سعر البيع الفارغ/الصفري شائع في قواعد المحلات القديمة: نستخدم سعر الشراء
    // (أو 1 دج عند غيابهما) بدل حذف المنتج، مع تسجيله ضمن التحذيرات.
    let rawSale = parseLegacyNumber(row.sale_price)
    let rawPurchase = parseLegacyNumber(row.purchase_price)
    if (options.stripTrailingZeroPrices) {
      if (rawSale !== null) rawSale = stripTrailingZeroPrice(rawSale)
      if (rawPurchase !== null) rawPurchase = stripTrailingZeroPrice(rawPurchase)
    }
    if (rawPurchase === null || rawPurchase < 0) rawPurchase = 0
    if (rawSale === null || !(rawSale > 0)) {
      warnings.fixedSalePrice++
      rawSale = rawPurchase > 0 ? rawPurchase : 1
    }
    let rawStock = parseLegacyNumber(row.stock)
    if (rawStock === null) rawStock = 0
    if (rawStock < 0) {
      warnings.negativeStock++
      rawStock = 0
    }

    const conv = unitConversion(row.unit)
    if (!conv.known) warnings.unknownUnit++
    if (conv.wasPack) warnings.packUnits++

    let qty = roundTo(rawStock * conv.qtyFactor, 3)
    let sale = rawSale * conv.priceFactor
    let purchase = rawPurchase * conv.priceFactor
    if (!(sale > 0)) {
      skip(index + 1, name, SKIP_REASONS.invalid_sale_price)
      return
    }
    let salePrice = roundTo(sale, 2)
    if (salePrice <= 0) salePrice = 0.01
    let purchasePrice = roundTo(Math.max(0, purchase), 4)
    if (salePrice > 9999999999.99) {
      skip(index + 1, name, SKIP_REASONS.sale_price_too_large)
      return
    }
    if (purchasePrice > 99999999.9999) {
      skip(index + 1, name, SKIP_REASONS.purchase_price_too_large)
      return
    }
    if (qty > 999999999.999 || qty < -999999999.999) {
      skip(index + 1, name, SKIP_REASONS.quantity_too_large)
      return
    }
    qty = Math.max(0, qty)

    let barcode = normalizeCode(row.barcode)
    let internalCode = normalizeCode(row.internal_code)
    // الكود غير الرقمي ليس باركودًا مقروءًا بالجهاز: انقله إلى الكود الداخلي
    if (barcode && !/^\d+$/.test(barcode)) {
      if (!internalCode) internalCode = barcode
      barcode = ''
    }
    if (barcode) {
      if (usedBarcodes.has(barcode)) {
        warnings.duplicateBarcode++
        barcode = ''
      } else {
        usedBarcodes.add(barcode)
      }
    }
    if (internalCode) {
      if (usedInternal.has(internalCode) || internalCode === barcode) {
        if (internalCode !== barcode) warnings.duplicateInternalCode++
        internalCode = ''
      } else {
        usedInternal.add(internalCode)
      }
    }

    const rawMin = parseLegacyNumber(row.min_quantity)
    const minQuantity = rawMin !== null && rawMin > 0 ? roundTo(rawMin * conv.qtyFactor, 3) : 0

    let expiryDate: string | null = null
    if (row.expiry !== undefined && row.expiry !== null && textValue(row.expiry).trim() !== '') {
      expiryDate = parseLegacyDate(row.expiry)
      if (!expiryDate) warnings.invalidDate++
    }

    const oldPriceRaw = parseLegacyNumber(row.old_price)
    const oldPrice =
      oldPriceRaw !== null && oldPriceRaw > 0 ? roundTo(oldPriceRaw * conv.priceFactor, 2) : null

    const forcedCategory = options.forceCategoryName
      ? options.forceCategoryName.replace(/\s+/g, ' ').trim().slice(0, 100)
      : ''
    const categoryName = forcedCategory || textValue(row.category).replace(/\s+/g, ' ').trim().slice(0, 100) || null

    products.push({
      name,
      barcode: barcode || null,
      internalCode: internalCode || null,
      purchasePrice,
      salePrice,
      quantity: qty,
      minQuantity: Math.min(minQuantity, 999999999.999),
      unit: conv.unit,
      productType: conv.unit === 'kg' || conv.unit === 'mL' ? 'weighted' : 'simple',
      categoryName,
      expiryDate,
      oldPrice,
    })
  })

  return { products, skipped, skippedTotal, warnings }
}
