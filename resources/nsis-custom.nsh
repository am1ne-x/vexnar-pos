; NSIS Custom Script for Vexnar
; Adds Windows Firewall rule for LAN access during install/uninstall
; Runs with admin privileges (requestedExecutionLevel: requireAdministrator)

!include "LogicLib.nsh"
!include "x64.nsh"

; ============================================================
; Variables
; ============================================================
Var FIREWALL_RULE_NAME
Var APP_EXECUTABLE_PATH
Var SERVER_PORT

; ============================================================
; Install - Add Firewall Rule
; ============================================================
Function .onInstSuccess
  ; Called after successful installation
  ; Add Windows Firewall inbound rule for the Express server
  Call AddFirewallRule
FunctionEnd

Function AddFirewallRule
  StrCpy $FIREWALL_RULE_NAME "Vexnar - LAN Server"
  ; API + phone (LAN HTTPS) ports — يُفتحان معاً حتى يعمل الهاتف فوراً
  StrCpy $SERVER_PORT "3001,5443,5173"

  ; Get the installed executable path
  ; $INSTDIR is the installation directory
  StrCpy $APP_EXECUTABLE_PATH "$INSTDIR\Vexnar.exe"

  ; Check if running on Windows (always true for NSIS)
  ; Add inbound rule for TCP port (Express server)
  ; Using netsh advfirewall firewall add rule
  ExecWait 'netsh advfirewall firewall add rule name="$FIREWALL_RULE_NAME" dir=in action=allow protocol=TCP localport=$SERVER_PORT program="$APP_EXECUTABLE_PATH" enable=yes profile=domain,private,public description="السماح لحركة مرور الشبكة لتطبيق Vexnar (Express Server على المنفذ $SERVER_PORT)"'
  
  ; Also add rule for the specific executable (more secure)
  ExecWait 'netsh advfirewall firewall add rule name="$FIREWALL_RULE_NAME (App)" dir=in action=allow program="$APP_EXECUTABLE_PATH" enable=yes profile=domain,private,public description="السماح لتطبيق Vexnar بالاتصالات الواردة"'
  
  ; Log success/failure
  DetailPrint "تم إضافة قاعدة جدار الحماية: $FIREWALL_RULE_NAME"
FunctionEnd

; ============================================================
; Uninstall - Remove Firewall Rule
; ============================================================
; دوال الإزالة تُعرّف فقط أثناء توليد برنامج إلغاء التثبيت،
; لأن تعريفها في مثبّت عادي بلا WriteUninstaller يُنتج تحذير NSIS 6020.
!ifdef BUILD_UNINSTALLER
Function un.onUninstSuccess
  ; Called after successful uninstallation
  Call un.RemoveFirewallRule
FunctionEnd

Function un.RemoveFirewallRule
  StrCpy $FIREWALL_RULE_NAME "Vexnar - LAN Server"
  
  ; Remove both rules
  ExecWait 'netsh advfirewall firewall delete rule name="$FIREWALL_RULE_NAME"'
  ExecWait 'netsh advfirewall firewall delete rule name="$FIREWALL_RULE_NAME (App)"'
  
  DetailPrint "تم إزالة قاعدة جدار الحماية: $FIREWALL_RULE_NAME"
FunctionEnd
!endif

; ============================================================
; Custom Pages (optional)
; ============================================================
; You can add custom pages here for:
; - MySQL connection configuration
; - Backup path selection
; - LAN IP display

; ============================================================
; Helper: Get LAN IP for display
; ============================================================
; ملاحظة: أُزيلت الدالة غير المستخدمة GetLanIP لأن NSIS يعتبر الدوال
; غير المرجعية تحذيراً، وelectron-builder يحوّل التحذيرات إلى أخطاء.

; ============================================================
; Silent Install Support
; ============================================================
; For silent installs via command line:
; Vexnar-Setup-1.0.0.exe /S /D=C:\Program Files\Vexnar
; The firewall rules will still be added automatically