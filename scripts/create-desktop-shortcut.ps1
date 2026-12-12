<#
  ينشئ/يحدّث اختصار «Vexnar» على سطح المكتب وفي قائمة ابدأ ليشغّل
  scripts\open-latest-build.vbs (تشغيل MySQL المرفق ثم آخر بناء)، بلا نافذة console.
  يستخدم IShellLinkW (Unicode) حتى يعمل المسار العربي.

  التشغيل:
      powershell -NoProfile -ExecutionPolicy Bypass -File scripts\create-desktop-shortcut.ps1
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$Vbs = Join-Path $Root 'scripts\open-latest-build.vbs'
$AppExe = Join-Path $Root 'dist\win-unpacked\Vexnar.exe'
$Name = 'Vexnar'
# وصف فرنسي متوافق مع بيانات الملف التنفيذي (FileDescription) وسهل القراءة في كل اللغات.
$Description = 'Vexnar - gestion de magasin'

if (-not (Test-Path -LiteralPath $Vbs)) { throw "ملف التشغيل غير موجود: $Vbs" }
if (-not (Test-Path -LiteralPath $AppExe)) { throw "البناء غير موجود: $AppExe" }

# لا وسائط: الهدف هو ملف .vbs مباشرة (يُشغَّل عبر ارتباط wscript) لتبسيط الاختصار.
# مسار الهدف يُخزَّن Unicode عبر IShellLinkW فيعمل مع مجلد المشروع العربي.
$arguments = ''
$iconLocation = $AppExe

if (-not ('ShellLinkHelper' -as [type])) {
  Add-Type -Language CSharp -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

[ComImport, Guid("00021401-0000-0000-C000-000000000046")]
internal class ShellLinkCoClass { }

[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
internal interface IShellLinkW
{
    void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cch, IntPtr pfd, uint fFlags);
    void GetIDList(out IntPtr ppidl);
    void SetIDList(IntPtr pidl);
    void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cch);
    void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cch);
    void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
    void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cch);
    void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
    void GetHotkey(out short pwHotkey);
    void SetHotkey(short wHotkey);
    void GetShowCmd(out int piShowCmd);
    void SetShowCmd(int iShowCmd);
    void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cch, out int piIcon);
    void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
    void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, uint dwReserved);
    void Resolve(IntPtr hwnd, uint fFlags);
    void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
}

[ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010b-0000-0000-C000-000000000046")]
internal interface IPersistFile
{
    void GetClassID(out Guid pClassID);
    [PreserveSig] int IsDirty();
    void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
    void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
    void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
    void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
}

public static class ShellLinkHelper
{
    public static void Create(string shortcutPath, string targetPath, string arguments,
                              string workingDirectory, string iconPath, string description)
    {
        var link = (IShellLinkW)new ShellLinkCoClass();
        link.SetPath(targetPath);
        if (!string.IsNullOrEmpty(arguments)) link.SetArguments(arguments);
        if (!string.IsNullOrEmpty(workingDirectory)) link.SetWorkingDirectory(workingDirectory);
        if (!string.IsNullOrEmpty(iconPath)) link.SetIconLocation(iconPath, 0);
        if (!string.IsNullOrEmpty(description)) link.SetDescription(description);
        ((IPersistFile)link).Save(shortcutPath, false);
        Marshal.ReleaseComObject(link);
    }
}
'@
}

$targets = @(
  [Environment]::GetFolderPath('Desktop'),
  [Environment]::GetFolderPath('Programs')
)

$created = @()
foreach ($dir in $targets) {
  if (-not $dir) { continue }
  if (-not (Test-Path -LiteralPath $dir)) { continue }

  $lnkPath = Join-Path $dir ($Name + '.lnk')
  [ShellLinkHelper]::Create($lnkPath, $Vbs, $arguments, $Root, $iconLocation, $Description)

  if (Test-Path -LiteralPath $lnkPath) {
    $created += $lnkPath
    Write-Host "تم إنشاء الاختصار: $lnkPath" -ForegroundColor Green
  } else {
    Write-Warning "تعذر إنشاء: $lnkPath"
  }
}

if ($created.Count -eq 0) { exit 1 }
exit 0
