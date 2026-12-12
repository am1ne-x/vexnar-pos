import type { TranslationMap } from '../index'

/** رسائل الخادم والأخطاء والتحقق */
export const frServer: TranslationMap = {
  // ——— عام / الخادم ———
  'الخادم يعمل': 'Le serveur fonctionne',
  'عدد الطلبات كثير جداً - حاول بعد دقيقة': 'Trop de requêtes - réessayez dans une minute',
  'محاولات تسجيل دخول كثيرة - حاول بعد دقيقة': 'Trop de tentatives de connexion - réessayez dans une minute',
  'Vexnar': 'Vexnar',

  // ——— المصادقة والصلاحيات ———
  'رمز التحقق غير صالح أو منتهي - يرجى تسجيل الدخول مجدداً':
    'Jeton d’authentification invalide ou expiré - veuillez vous reconnecter',
  'رمز التحقق غير صالح': 'Jeton d’authentification invalide',
  'اسم المستخدم غير صالح': 'Nom d’utilisateur invalide',
  'غير مصرح - يجب تسجيل الدخول': 'Non autorisé - connexion requise',
  'غير مصرح': 'Non autorisé',
  'هذه العملية تتطلب صلاحيات مدير': 'Cette opération nécessite des droits d’administrateur',
  'لا يمكنك تغيير كلمة مرور مستخدم آخر':
    'Vous ne pouvez pas modifier le mot de passe d’un autre utilisateur',
  'تم إنشاء المستخدم': 'Utilisateur créé',
  'قاعدة البيانات مشغولة حالياً - حاول مرة أخرى بعد لحظات':
    'La base de données est occupée - réessayez dans quelques instants',
  'اسم المستخدم أو كلمة المرور غير صحيحة': 'Nom d’utilisateur ou mot de passe incorrect',
  'الحساب معطل': 'Compte désactivé',
  'تم تسجيل الدخول بنجاح': 'Connexion réussie',
  'المستخدم غير موجود': 'Utilisateur introuvable',
  'كلمة المرور القديمة غير صحيحة': 'Ancien mot de passe incorrect',
  'تم تغيير كلمة المرور': 'Mot de passe modifié',
  'اسم المستخدم موجود مسبقاً': 'Nom d’utilisateur déjà utilisé',
  'اسم المستخدم مطلوب': 'Nom d’utilisateur requis',
  'كلمة المرور مطلوبة': 'Mot de passe requis',
  'كلمة المرور القديمة مطلوبة': 'Ancien mot de passe requis',
  'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل':
    'Le nouveau mot de passe doit contenir au moins 6 caractères',

  // ——— قاعدة البيانات والاتصال ———
  'غير متصل بقاعدة البيانات - تحقق من الشبكة':
    'Non connecté à la base de données - vérifiez le réseau',
  'غير متصل بقاعدة البيانات - تحقق من الشبكة أو إعدادات MySQL':
    'Non connecté à la base de données - vérifiez le réseau ou les paramètres MySQL',
  'تعذر الاتصال بقاعدة البيانات - تحقق من إعدادات الشبكة':
    'Connexion à la base de données impossible - vérifiez les paramètres réseau',
  'بيانات غير صحيحة': 'Données incorrectes',
  'بيانات غير صحيحة - تحقق من الحقول': 'Données incorrectes - vérifiez les champs',
  'المسار غير موجود': 'Chemin introuvable',
  'حدث خطأ غير متوقع في الخادم': 'Une erreur inattendue s’est produite sur le serveur',
  'حدث خطأ غير متوقع': 'Une erreur inattendue s’est produite',
  'الباركود': 'Code-barres',
  'الكود الداخلي': 'Code interne',
  'الاسم': 'Nom',
  'القيمة': 'Valeur',
  '{field} مكرر - موجود مسبقاً': '{field} en doublon - existe déjà',
  'الكمية المطلوبة غير متوفرة في المخزون': 'Quantité demandée indisponible en stock',
  'المنتج منتهي الصلاحية - لا يمكن بيعه': 'Produit expiré - vente impossible',

  // ——— الأقسام ———
  'تم إنشاء القسم بنجاح': 'Catégorie créée avec succès',
  'تم تحديث القسم': 'Catégorie mise à jour',
  'تم حذف القسم': 'Catégorie supprimée',
  'القسم غير موجود': 'Catégorie introuvable',
  'اسم القسم موجود مسبقاً': 'Nom de catégorie déjà utilisé',
  'اسم القسم مكرر': 'Nom de catégorie en doublon',
  'لا يمكن حذف القسم - يوجد منتجات مرتبطة به':
    'Suppression impossible - des produits sont liés à cette catégorie',
  'اسم القسم مطلوب': 'Nom de catégorie requis',
  'الاسم طويل جداً': 'Nom trop long',
  'معرف القسم غير صحيح': 'Identifiant de catégorie invalide',

  // ——— الزبائن ———
  'تم إنشاء الزبون': 'Client créé',
  'تم التحديث': 'Mise à jour effectuée',
  'تم الحذف': 'Suppression effectuée',
  'تم تسجيل الدفعة': 'Paiement enregistré',
  'الزبون غير موجود': 'Client introuvable',
  'لا يمكن حذف الزبون العام': 'Impossible de supprimer le client générique',
  'لا يمكن حذف الزبون - عليه دين مستحق، سجّل دفعة أولاً':
    'Suppression impossible - le client a une dette impayée, enregistrez d’abord un paiement',
  'فاتورة البيع غير موجودة لهذا الزبون': 'Facture de vente introuvable pour ce client',
  'المبلغ أكبر من المتبقي للفاتورة': 'Montant supérieur au reste dû de la facture',
  'اسم الزبون مطلوب': 'Nom du client requis',
  'المبلغ يجب أن يكون أكبر من صفر': 'Le montant doit être supérieur à zéro',
  'تاريخ غير صحيح': 'Date invalide',

  // ——— المصاريف ———
  'تم إنشاء المصروف': 'Dépense créée',
  'تم إنشاء الفئة': 'Catégorie créée',
  'تم حذف الفئة': 'Catégorie supprimée',
  'المصروف غير موجود': 'Dépense introuvable',
  'فئة المصروف غير موجودة': 'Catégorie de dépense introuvable',
  'اسم الفئة موجود مسبقاً': 'Nom de catégorie déjà utilisé',
  'الفئة غير موجودة': 'Catégorie introuvable',
  'لا يمكن حذف الفئة - مرتبطة بمصاريف':
    'Suppression impossible - des dépenses sont liées à cette catégorie',
  'الوصف مطلوب': 'Description requise',
  'تاريخ من غير صحيح': 'Date de début invalide',
  'تاريخ إلى غير صحيح': 'Date de fin invalide',
  'اسم الفئة مطلوب': 'Nom de catégorie requis',

  // ——— الصور ———
  'رابط الصورة غير مسموح (مضيف داخلي)': 'URL d’image non autorisée (hôte interne)',
  'تعذر حل عنوان الصورة': 'Impossible de résoudre l’adresse de l’image',
  'رابط الصورة غير صالح': 'URL d’image invalide',
  'رابط الصورة غير مسموح (http/https فقط)':
    'URL d’image non autorisée (http/https uniquement)',
  'رابط الصورة غير مسموح': 'URL d’image non autorisée',
  'انتهت مهلة تنزيل الصورة': 'Délai de téléchargement de l’image dépassé',
  'تعذر تنزيل الصورة — تحقق من الإنترنت':
    'Téléchargement de l’image impossible — vérifiez la connexion Internet',
  'تعذر تنزيل الصورة (خطأ {status})':
    'Téléchargement de l’image impossible (erreur {status})',
  'الرابط لا يشير إلى صورة': 'Le lien ne pointe pas vers une image',
  'حجم الصورة كبير جداً (الحد 6MB)': 'Image trop volumineuse (limite 6 Mo)',
  'تعذر قراءة الصورة': 'Lecture de l’image impossible',
  'رابط الصورة مطلوب': 'URL d’image requise',
  'الرابط طويل جداً': 'Lien trop long',

  // ——— الجرد والمخزون ———
  'تمت التسوية': 'Ajustement effectué',
  'تم إنشاء الجرد': 'Inventaire créé',
  'تم إكمال الجرد وتسوية المخزون': 'Inventaire terminé et stock ajusté',
  'الجرد غير موجود': 'Inventaire introuvable',
  'الجرد مكتمل مسبقاً': 'Inventaire déjà terminé',
  'المنتج غير موجود': 'Produit introuvable',
  'المنتج مطلوب': 'Produit requis',
  'الكمية يجب أن تكون أكبر من صفر': 'La quantité doit être supérieure à zéro',
  'الكمية غير كافية - المتاح {quantity}':
    'Quantité insuffisante - disponible : {quantity}',
  'تسوية جرد #{id} - نقص {qty}': 'Ajustement d’inventaire n° {id} - manque {qty}',
  'تسوية جرد #{id} - زيادة {diff}': 'Ajustement d’inventaire n° {id} - excédent {diff}',

  // ——— المنتجات ———
  'تم إنشاء المنتج بنجاح': 'Produit créé avec succès',
  'تم تحديث المنتج': 'Produit mis à jour',
  'تم حذف المنتج (حذف ناعم)': 'Produit supprimé (suppression logique)',
  'تم حذف المنتج نهائياً': 'Produit supprimé définitivement',
  'تمت استعادة المنتج': 'Produit restauré',
  'هذا الباركود مستخدم بالفعل لمنتج آخر: {name}':
    'Ce code-barres est déjà utilisé par un autre produit : {name}',
  'هذا الباركود محجوز لمنتج محذوف (أرشيف) — استعده من المحذوفات أو استخدم باركود آخر':
    'Ce code-barres est réservé à un produit supprimé (archive) — restaurez-le depuis les éléments supprimés ou utilisez un autre code-barres',
  'المنتج غير موجود بهذا الباركود': 'Aucun produit avec ce code-barres',
  'الكود الداخلي مكرر': 'Code interne en doublon',
  'المورد غير موجود': 'Fournisseur introuvable',
  'رصيد افتتاحي': 'Stock initial',
  'المنتج محذوف مسبقاً': 'Produit déjà supprimé',
  'المنتج غير محذوف': 'Produit non supprimé',
  'لا يمكن الحذف النهائي - المنتج مرتبط بفواتير بيع':
    'Suppression définitive impossible - le produit est lié à des factures de vente',
  'لا يمكن الحذف النهائي - المنتج مرتبط بفواتير شراء':
    'Suppression définitive impossible - le produit est lié à des factures d’achat',
  'لا يمكن الحذف النهائي - المنتج مرتبط بمرتجعات':
    'Suppression définitive impossible - le produit est lié à des retours',
  'اسم المنتج مطلوب': 'Nom du produit requis',
  'صيغة الصورة غير صالحة': 'Format d’image invalide',
  'سعر الشراء لا يمكن أن يكون سالباً': 'Le prix d’achat ne peut pas être négatif',
  'سعر البيع يجب أن يكون أكبر من صفر': 'Le prix de vente doit être supérieur à zéro',
  'تاريخ الصلاحية غير صحيح': 'Date d’expiration invalide',

  // ——— فواتير الشراء ———
  'تم إنشاء فاتورة الشراء': 'Facture d’achat créée',
  'تم حذف الفاتورة': 'Facture supprimée',
  'فاتورة الشراء غير موجودة': 'Facture d’achat introuvable',
  'المنتج {product_id} غير موجود أو محذوف': 'Produit {product_id} introuvable ou supprimé',
  'الكمية غير صالحة': 'Quantité invalide',
  'المبلغ المدفوع أكبر من الإجمالي': 'Montant payé supérieur au total',
  'شراء {invoiceNumber}': 'Achat {invoiceNumber}',
  'دفعة فاتورة {invoiceNumber}': 'Paiement de facture {invoiceNumber}',
  'الفاتورة غير موجودة': 'Facture introuvable',
  'لا يمكن حذف الفاتورة - جزء من الكمية تم بيعها':
    'Suppression impossible - une partie de la quantité a été vendue',
  'معرف المنتج مطلوب': 'Identifiant du produit requis',
  'المورد مطلوب': 'Fournisseur requis',
  'يجب إضافة منتج واحد على الأقل': 'Ajoutez au moins un produit',
  'تاريخ الفاتورة غير صحيح أو في المستقبل':
    'Date de facture invalide ou dans le futur',

  // ——— التقارير ———
  'صيغة التصدير غير مدعومة': 'Format d’export non pris en charge',
  'تقرير': 'Rapport',
  'كل الفترات': 'Toutes les périodes',
  'الفترة: {from} إلى {to}': 'Période : {from} au {to}',
  'يرجى اختيار منتج لعرض أرباحه':
    'Veuillez sélectionner un produit pour afficher son bénéfice',
  'أقل من 30 يوم': 'Moins de 30 jours',
  '31 إلى 60 يوم': '31 à 60 jours',
  '61 إلى 90 يوم': '61 à 90 jours',
  'أكثر من 90 يوم': 'Plus de 90 jours',

  // ——— فواتير البيع والمرتجعات ———
  'تم إنشاء فاتورة البيع بنجاح': 'Facture de vente créée avec succès',
  'تم تعديل فاتورة البيع بنجاح': 'Facture de vente modifiée avec succès',
  'تم تسجيل المرتجع': 'Retour enregistré',
  'تم إرجاع {n} منتج إلى المخزون': '{n} produit(s) remis en stock',
  'تم تعليق الفاتورة': 'Facture mise en attente',
  'تم استرجاع الفاتورة المعلقة': 'Facture en attente restaurée',
  'تم حذف الفاتورة المعلقة': 'Facture en attente supprimée',
  'فاتورة البيع غير موجودة': 'Facture de vente introuvable',
  'الفاتورة المعلقة غير موجودة': 'Facture en attente introuvable',
  'المنتج {productId} غير موجود أو محذوف': 'Produit {productId} introuvable ou supprimé',
  'الكمية غير كافية للمنتج "{name}" - المتاح {quantity}':
    'Quantité insuffisante pour le produit « {name} » - disponible : {quantity}',
  'الكمية غير كافية للمنتج "{name}" - المطلوب {needed} والمتاح {quantity}':
    'Quantité insuffisante pour le produit « {name} » - requis : {needed}, disponible : {quantity}',
  'المنتج "{name}" منتهي الصلاحية أو كميته الصالحة غير كافية':
    'Le produit « {name} » est expiré ou sa quantité valide est insuffisante',
  'قيمة الخصم أكبر من إجمالي البند': 'La remise dépasse le total de la ligne',
  'قيمة الخصم على الفاتورة أكبر من الإجمالي':
    'La remise sur la facture dépasse le total',
  'المبلغ المدفوع أكبر من الصافي': 'Montant payé supérieur au net',
  'بيع {invoiceNumber}': 'Vente {invoiceNumber}',
  'لا يمكن تعديل فاتورة عليها مرتجعات — أنشئ فاتورة جديدة أو ألغِ المرتجع أولاً':
    'Modification impossible : la facture contient des retours — créez une nouvelle facture ou annulez d’abord le retour',
  'تعديل فاتورة — إرجاع بنود سابقة للمخزون':
    'Modification de facture — remise en stock des lignes précédentes',
  'بيع {invoice_number} (بعد التعديل)': 'Vente {invoice_number} (après modification)',
  'دفعة إضافية عند تعديل الفاتورة {invoice_number}':
    'Paiement supplémentaire lors de la modification de la facture {invoice_number}',
  'البند غير موجود في الفاتورة الأصلية (المنتج {product_id})':
    'Ligne introuvable dans la facture d’origine (produit {product_id})',
  'بند البيع لا يطابق المنتج المحدد':
    'La ligne de vente ne correspond pas au produit sélectionné',
  'كمية المرتجع غير صالحة': 'Quantité de retour invalide',
  'كمية المرتجع تتجاوز المتبقي (مباع {soldQty} - مرتجع سابق {already})':
    'La quantité retournée dépasse le reste (vendu {soldQty} - déjà retourné {already})',
  'المنتج رقم {id} غير موجود': 'Produit n° {id} introuvable',
  'المتوفر من «{name}» هو {onHand} فقط — لا يمكن إرجاع {totalBase}':
    'Disponible pour « {name} » : {onHand} seulement — impossible de retourner {totalBase}',
  'عدد الأصناف كبير جداً': 'Trop d’articles',
  'CORS: Origin غير مسموح': 'CORS : origine non autorisée',
  'CSRF: Origin غير مسموح': 'CSRF : origine non autorisée',
  'CSRF: Referer غير مسموح': 'CSRF : référent non autorisé',
  'سعر البيع مطلوب': 'Prix de vente requis',
  'المبلغ المدفوع لا يمكن أن يكون سالباً':
    'Le montant payé ne peut pas être négatif',
  'أضف منتجاً واحداً على الأقل، أو حدّد مبلغاً إضافياً':
    'Ajoutez au moins un produit ou indiquez un montant supplémentaire',
  'يجب تحديد منتج واحد على الأقل للمرتجع':
    'Sélectionnez au moins un produit pour le retour',
  'اختر منتجاً واحداً على الأقل للمرتجع':
    'Choisissez au moins un produit pour le retour',

  // ——— الإعدادات والنسخ الاحتياطي ———
  'تم حفظ الإعدادات': 'Paramètres enregistrés',
  'تم إنشاء النسخة بنجاح': 'Sauvegarde créée avec succès',
  'مسار النسخ غير صالح': 'Chemin de sauvegarde invalide',
  'مسار غير صالح': 'Chemin invalide',
  'مسار النسخ الاحتياطي غير مسموح': 'Chemin de sauvegarde non autorisé',
  'مسار ملف النسخة خارج المجلد المسموح':
    'Le chemin du fichier de sauvegarde est hors du dossier autorisé',
  'مضيف قاعدة البيانات غير صالح — أدخل IP أو اسم المضيف فقط (مثال: 127.0.0.1) بدون منفذ أو http':
    'Hôte de base de données invalide — saisissez uniquement une IP ou un nom d’hôte (ex. : 127.0.0.1), sans port ni http',
  'منفذ قاعدة البيانات غير صالح (1-65535)':
    'Port de base de données invalide (1-65535)',
  'اسم قاعدة البيانات غير صالح': 'Nom de base de données invalide',
  'مستخدم قاعدة البيانات غير صالح': 'Utilisateur de base de données invalide',
  'تم الحفظ لكن تعذر الاتصال بالإعدادات الجديدة: {error}':
    'Enregistré, mais connexion impossible avec les nouveaux paramètres : {error}',
  'مضيف غير صالح': 'Hôte invalide',
  'منفذ غير صالح': 'Port invalide',
  'مستخدم غير صالح': 'Utilisateur invalide',
  'قاعدة بيانات غير صالحة': 'Base de données invalide',
  'الاتصال ناجح': 'Connexion réussie',
  'فشل الاتصال: {msg}': 'Échec de la connexion : {msg}',
  'ملف النسخة غير موجود': 'Fichier de sauvegarde introuvable',
  'تمت الاستعادة بنجاح - قد تحتاج لإعادة تشغيل التطبيق':
    'Restauration réussie - vous devrez peut-être redémarrer l’application',
  'دقة الملصقات يجب أن تكون 203 أو 300':
    'La résolution des étiquettes doit être 203 ou 300',
  'صيغة الوقت يجب أن تكون HH:mm': 'Le format de l’heure doit être HH:mm',
  'بيانات الاتصال ناقصة (host/port/user/database)':
    'Informations de connexion incomplètes (host/port/user/database)',
  'مضيف قاعدة البيانات غير صالح': 'Hôte de base de données invalide',
  'منفذ قاعدة البيانات غير صالح': 'Port de base de données invalide',
  'اسم مستخدم قاعدة البيانات غير صالح':
    'Nom d’utilisateur de base de données invalide',
  'كلمة المرور طويلة جداً': 'Mot de passe trop long',
  'اسم الملف يحتوي على مسار غير مسموح':
    'Le nom du fichier contient un chemin non autorisé',
  'اسم ملف النسخ غير صالح': 'Nom de fichier de sauvegarde invalide',
  'مسار الملف خارج المجلد المسموح - Path traversal محظور':
    'Chemin hors du dossier autorisé - path traversal interdit',
  'أداة mysqldump غير متوفرة - تأكد من تثبيت MySQL وإضافته للـ PATH':
    'Outil mysqldump indisponible - vérifiez que MySQL est installé et ajouté au PATH',
  'فشل النسخ الاحتياطي: {msg}': 'Échec de la sauvegarde : {msg}',
  'امتداد ملف النسخة غير مسموح':
    'Extension de fichier de sauvegarde non autorisée',
  'فشل الاستعادة: {msg}': 'Échec de la restauration : {msg}',

  // ——— الموردون ———
  'تم إنشاء المورد': 'Fournisseur créé',
  'لا يمكن حذف المورد - مرتبط بفواتير شراء':
    'Suppression impossible - le fournisseur est lié à des factures d’achat',
  'فاتورة الشراء غير موجودة لهذا المورد':
    'Facture d’achat introuvable pour ce fournisseur',
  'اسم المورد مطلوب': 'Nom du fournisseur requis',

  // ——— المخزون (FIFO) ———
  'مرتجع بيع - استعادة FIFO': 'Retour de vente - restauration FIFO',
}
