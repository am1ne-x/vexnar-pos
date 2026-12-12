' Vexnar launcher — fast start
' 1) Starts the desktop app (Electron) immediately, so the window appears fast.
'    واجهة الهاتف تبدأ داخل Electron نفسه (lan.service.ts) فور الإقلاع.
' 2) Starts a hidden PowerShell that only verifies readiness / writes the phone URL.
Option Explicit

Dim shell, fso, here, root, ps1, electronExe, logsDir, appLog, errLog, cmd, q

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

here = fso.GetParentFolderName(WScript.ScriptFullName)
root = fso.GetParentFolderName(here)
ps1 = fso.BuildPath(here, "launch-app.ps1")
electronExe = fso.BuildPath(root, "node_modules\electron\dist\electron.exe")

If Not fso.FileExists(electronExe) Then
  MsgBox "Electron is not installed." & vbCrLf & "Run: npm install" & vbCrLf & electronExe, 16, "Vexnar"
  WScript.Quit 1
End If
If Not fso.FileExists(ps1) Then
  MsgBox "Missing file: " & ps1, 16, "Vexnar"
  WScript.Quit 1
End If

logsDir = fso.BuildPath(root, "logs")
If Not fso.FolderExists(logsDir) Then fso.CreateFolder(logsDir)
appLog = fso.BuildPath(logsDir, "app.log")
errLog = fso.BuildPath(logsDir, "app.err.log")

shell.CurrentDirectory = root
' Do not open DevTools when launched from the shortcut
shell.Environment("Process")("OPEN_DEVTOOLS") = "0"

q = Chr(34)

' --- 1) Desktop app first (hidden console, visible window) ---
cmd = "cmd.exe /c " & q & q & electronExe & q & " . 1>" & q & appLog & q & " 2>" & q & errLog & q & q
shell.Run cmd, 0, False

' Give the app a head start so its first window paints with zero contention
WScript.Sleep 900

' --- 2) Hidden helper: readiness check + URL file (silent, no popups) ---
cmd = "powershell.exe -NoProfile -Sta -ExecutionPolicy Bypass -WindowStyle Hidden -File " & q & ps1 & q & " -Silent -AppStarted"
shell.Run cmd, 0, False
