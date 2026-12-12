; NSIS Installer Customizations for Vexnar
; - يهيّئ MySQL الرسمية بصمت بعد نسخ الملفات (provision.ps1)
; - يزيل خدمة MySQL عند إلغاء التثبيت مع الاحتفاظ بالبيانات (unprovision.ps1)

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"

; ============================================================
; Installation Directory
; ============================================================
InstallDir "$PROGRAMFILES64\Vexnar"
InstallDirRegKey HKLM "Software\Vexnar" "InstallDir"

; ============================================================
; UI Text
; ============================================================
!define MUI_WELCOMEPAGE_TITLE "مرحباً بك في معالج تثبيت Vexnar"
!define MUI_WELCOMEPAGE_TEXT "سيقوم هذا المعالج بتثبيت برنامج Vexnar لإدارة المحلات على جهازك.\n\nسيتم أيضاً تجهيز قاعدة البيانات تلقائياً — لا تحتاج إلى تثبيت أي شيء آخر.\n\nانقر على 'التالي' للمتابعة."
!define MUI_LICENSEPAGE_TEXT_TOP "يرجى قراءة اتفاقية الترخيص التالية بعناية قبل المتابعة."
!define MUI_LICENSEPAGE_TEXT_BOTTOM "إذا وافقت على الشروط، اختر 'أوافق' للمتابعة."
!define MUI_DIRPAGE_TEXT_TOP "اختر المجلد الذي تريد تثبيت Vexnar فيه."
!define MUI_DIRPAGE_TEXT_DESTINATION "مجلد التثبيت:"
!define MUI_INSTFILESPAGE_TEXT_INSTALLING "جاري تثبيت Vexnar وتجهيز قاعدة البيانات..."
!define MUI_INSTFILESPAGE_TEXT_DONE "تم التثبيت بنجاح!"
!define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "اكتمل تثبيت Vexnar"
!define MUI_INSTFILESPAGE_FINISHTEXT "تم تثبيت Vexnar بنجاح على جهازك.\n\nانقر على 'إنهاء' لإغلاق المعالج."
!define MUI_FINISHPAGE_TITLE "اكتمل التثبيت"
!define MUI_FINISHPAGE_TEXT "تم تثبيت Vexnar وقاعدة البيانات بنجاح.\n\nبيانات الدخول الأولى:\nالمستخدم: amine\nكلمة المرور: amine9999\n\nسيُطلب منك تغيير كلمة المرور عند أول دخول."
!define MUI_UNWELCOMEPAGE_TITLE "إلغاء تثبيت Vexnar"
!define MUI_UNWELCOMEPAGE_TEXT "سيقوم هذا المعالج بإزالة Vexnar من جهازك.\n\nلن تُحذف بيانات المحل."
!define MUI_UNCONFIRMPAGE_TITLE "تأكيد الإلغاء"
!define MUI_UNCONFIRMPAGE_TEXT "هل أنت متأكد من رغبتك في إلغاء تثبيت Vexnar؟"
!define MUI_UNINSTFILESPAGE_TITLE "جاري الإزالة"
!define MUI_UNINSTFILESPAGE_TEXT "جاري إزالة Vexnar..."
!define MUI_UNFINISHPAGE_TITLE "اكتملت الإزالة"
!define MUI_UNFINISHPAGE_TEXT "تمت إزالة Vexnar من جهازك.\n\nبيانات المحل محفوظة في:\nC:\ProgramData\Vexnar"
!define MUI_ABORTWARNING

; ============================================================
; Install: provision MySQL silently
; ============================================================
!macro customInstall
  DetailPrint "تجهيز قاعدة البيانات (MySQL) — قد يستغرق عدة دقائق…"
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\scripts\mysql\provision.ps1" -AppDir "$INSTDIR" -InstallRoot "$INSTDIR"'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION|MB_YESNO "تم تثبيت البرنامج، لكن تجهيز قاعدة البيانات لم يكتمل (رمز $0).$\r$\n$\r$\nالسبب المفصّل في:$\r$\nC:\ProgramData\Vexnar\install.log$\r$\n$\r$\nالأسباب الشائعة: مضاد الفيروسات منع خدمة MySQL، أو المنفذ 3307 مشغول، أو مساحة القرص غير كافي.$\r$\n$\r$\nهل تريد فتح ملف السجل الآن؟" IDYES OpenLog IDNO SkipLog
    OpenLog:
      ExecShell "open" "C:\ProgramData\Vexnar\install.log"
    SkipLog:
  ${Else}
    DetailPrint "اكتمل تجهيز قاعدة البيانات"
  ${EndIf}
!macroend

; ============================================================
; Uninstall: remove service, keep data
; ============================================================
!macro customUnInstall
  DetailPrint "إيقاف خدمة قاعدة البيانات…"
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\scripts\mysql\unprovision.ps1" -InstallRoot "$INSTDIR"'
  Pop $0
!macroend
