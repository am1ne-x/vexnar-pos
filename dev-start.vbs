' Vexnar - تشغيل بيئة التطوير بنقرة واحدة
' يشغّل MySQL المستقل على المنفذ 3308 إن لم يكن يعمل، ثم يفتح البرنامج.
Option Explicit

Dim fso, sh, root, mysqlExe, myIni, i
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")

root = fso.GetParentFolderName(WScript.ScriptFullName)
mysqlExe = root & "\.local\mysql\mysql-8.0.46-winx64\bin\mysqld.exe"
myIni = root & "\.local\my.ini"

If Not fso.FileExists(mysqlExe) Then
  MsgBox "لم يُعثر على MySQL داخل المشروع:" & vbCrLf & mysqlExe, 16, "Vexnar"
  WScript.Quit 1
End If

sh.CurrentDirectory = root

If Not PortListening(3308) Then
  sh.Run """" & mysqlExe & """ --defaults-file=""" & myIni & """", 0, False
  i = 0
  Do While Not PortListening(3308) And i < 60
    WScript.Sleep 1000
    i = i + 1
  Loop
  If Not PortListening(3308) Then
    MsgBox "تعذّر تشغيل MySQL على المنفذ 3308. راجع:" & vbCrLf & root & "\.local\logs\mysql-error.log", 16, "Vexnar"
    WScript.Quit 1
  End If
End If

sh.Run "cmd /c title Vexnar dev && set ""PATH=C:\Program Files\nodejs;%PATH%"" && npm run dev", 1, False

Function PortListening(port)
  Dim exec, out
  PortListening = False
  On Error Resume Next
  Set exec = sh.Exec("%ComSpec% /c netstat -an | findstr LISTENING | findstr :" & port)
  If Err.Number = 0 Then
    out = exec.StdOut.ReadAll
    If InStr(out, ":" & port) > 0 Then PortListening = True
  End If
  On Error GoTo 0
End Function
