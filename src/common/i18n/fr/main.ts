import type { TranslationMap } from '../index'

/** رسائل عملية Electron الرئيسية والأخطاء القادمة من IPC */
export const frMain: TranslationMap = {
  // ——— النافذة والعناوين ———
  'Vexnar - نظام إدارة المتجر': 'Vexnar - Système de gestion de magasin',
  'نقطة البيع - المبيعات': 'Point de vente - Ventes',
  'التقارير': 'Rapports',

  // ——— المصادقة وتحديد المحاولات ———
  'محاولات كثيرة - حاول مرة أخرى بعد {secs} ثانية':
    'Trop de tentatives - réessayez dans {secs} secondes',
  'محاولات تسجيل دخول كثيرة - حاول مرة أخرى بعد {secs} ثانية':
    'Trop de tentatives de connexion - réessayez dans {secs} secondes',
  'قاعدة البيانات مشغولة حالياً - حاول مرة أخرى بعد لحظات':
    'La base de données est occupée - réessayez dans quelques instants',
  'اسم المستخدم مطلوب': 'Nom d’utilisateur requis',
  'بيانات غير صحيحة': 'Données incorrectes',

  // ——— أخطاء الطباعة والطابعات ———
  'لا توجد طابعات مثبتة في Windows — ثبّت الطابعة أولاً':
    'Aucune imprimante installée sous Windows — installez d’abord une imprimante',
  'الطابعة غير موجودة: {name} — اخترها من الإعدادات':
    'Imprimante introuvable : {name} — sélectionnez-la dans les paramètres',
  'الطابعة غير موجودة: {wanted} — تحقق من اتصالها (USB)':
    'Imprimante introuvable : {wanted} — vérifiez sa connexion (USB)',
  'طابعة الفاتورة وطابعة الملصقات هي نفس الطابعة — اختر طابعة مستقلة للباركود':
    'L’imprimante de factures et l’imprimante d’étiquettes sont identiques — choisissez une imprimante distincte pour le code-barres',
  'الطابعتان مربوطتان بنفس منفذ USB ({invoicePort}) — أعد ربط طابعة الملصقات بمنفذ مستقل ثم أعد المحاولة':
    'Les deux imprimantes sont connectées au même port USB ({invoicePort}) — reconnectez l’imprimante d’étiquettes à un port distinct, puis réessayez',
  'بيانات الفاتورة غير صالحة': 'Données de facture invalides',
  'لم تُحدَّد طابعة الفاتورة — اخترها من الإعدادات ← الطابعة':
    'Aucune imprimante de factures sélectionnée — choisissez-la dans les paramètres ← Imprimante',
  'لم تُحدَّد طابعة الفاتورة — اخترها من الإعدادات':
    'Aucune imprimante de factures sélectionnée — choisissez-la dans les paramètres',
  'لم تُحدَّد طابعة الملصقات — اخترها من الإعدادات ← الطابعات':
    'Aucune imprimante d’étiquettes sélectionnée — choisissez-la dans les paramètres ← Imprimantes',
  'اسم الطابعة غير صالح': 'Nom d’imprimante invalide',
  'مستند الطباعة غير صالح': 'Document d’impression invalide',
  'مقاس الملصق غير محدد — أعد فتح نافذة الطباعة واختر المقاس':
    'Format d’étiquette non défini — rouvrez la fenêtre d’impression et choisissez le format',
  'رفضت الطابعة مهمة الطباعة': 'L’imprimante a refusé la tâche d’impression',
  'فشلت الطباعة: {msg}': 'Échec de l’impression : {msg}',
  'الطباعة الخام مدعومة على Windows فقط':
    'L’impression brute n’est prise en charge que sous Windows',
  'تعذر إرسال الطباعة إلى «{printerName}» — تحقق من اتصال الطابعة':
    'Impossible d’envoyer l’impression à « {printerName} » — vérifiez la connexion de l’imprimante',
  'تعذر إرسال الطباعة إلى «{printerName}» — تحقق من اتصال الطابعة ({detail})':
    'Impossible d’envoyer l’impression à « {printerName} » — vérifiez la connexion de l’imprimante ({detail})',
  'الطابعة «{printerName}» أرجعت خطأ في الطباعة — تحقق من تشغيلها واتصال الكابل، أو أعد تثبيت تعريفها من Windows':
    'L’imprimante « {printerName} » a renvoyé une erreur d’impression — vérifiez qu’elle est allumée et que le câble est connecté, ou réinstallez son pilote sous Windows',
  'فشلت الطباعة الخام: {detail}': 'Échec de l’impression brute : {detail}',
  'تعذر رسم الفاتورة (صورة فارغة)': 'Impossible de générer la facture (image vide)',
  'تعذر التقاط صورة الفاتورة': 'Impossible de capturer l’image de la facture',

  // ——— أخطاء طباعة الملصقات ———
  'تعذر رسم الملصق (صورة فارغة)': 'Impossible de générer l’étiquette (image vide)',
  'عرض الملصق يجب أن يكون بين 15 و 210 مم':
    'La largeur de l’étiquette doit être comprise entre 15 et 210 mm',
  'ارتفاع الملصق يجب أن يكون بين 10 و 297 مم':
    'La hauteur de l’étiquette doit être comprise entre 10 et 297 mm',
  'عدد الملصقات كبير ({total}) — اطبعها على دفعات لا تتجاوز {maxLabels} ملصقاً':
    'Nombre d’étiquettes élevé ({total}) — imprimez-les par lots ne dépassant pas {maxLabels} étiquettes',

  // ——— تصدير التقارير ———
  'لم يُحدَّد التقرير المطلوب تصديره': 'Aucun rapport sélectionné pour l’export',
  'اختر تبويباً محدداً للتصدير': 'Sélectionnez un onglet précis à exporter',
  'مستند التقرير غير صالح': 'Document de rapport invalide',

  // ——— خادم الهاتف (رسائل HTTP للمستخدم) ———
  'الخادم غير جاهز بعد': 'Le serveur n’est pas encore prêt',
  'غير موجود': 'Introuvable',
  'طلب غير صالح': 'Requête invalide',
  'ممنوع': 'Interdit',
}
