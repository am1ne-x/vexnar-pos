using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.ServiceProcess;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace VexnarUninstaller
{
    internal static class Log
    {
        private static readonly object Gate = new object();
        public static readonly string FilePath = Path.Combine(Path.GetTempPath(), "Vexnar-Uninstall.log");

        public static void Write(string message)
        {
            try
            {
                lock (Gate)
                {
                    System.IO.File.AppendAllText(FilePath, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + message + Environment.NewLine, new UTF8Encoding(false));
                }
            }
            catch
            {
            }
        }
    }

    internal static class Native
    {
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern uint GetShortPathNameW(string longPath, StringBuilder shortPath, uint bufferLength);

        public static bool IsAscii(string value)
        {
            if (string.IsNullOrEmpty(value)) return true;
            for (int i = 0; i < value.Length; i++) if (value[i] > 127) return false;
            return true;
        }

        public static string ShortPath(string path)
        {
            if (string.IsNullOrEmpty(path) || IsAscii(path)) return path;
            try
            {
                StringBuilder builder = new StringBuilder(1024);
                uint length = GetShortPathNameW(path, builder, (uint)builder.Capacity);
                if (length > 0 && length < builder.Capacity)
                {
                    string result = builder.ToString();
                    if (IsAscii(result)) return result;
                }
            }
            catch
            {
            }
            return path;
        }

        public static bool PortOpen(int port, int timeoutMs)
        {
            try
            {
                using (TcpClient client = new TcpClient())
                {
                    IAsyncResult result = client.BeginConnect(IPAddress.Loopback, port, null, null);
                    if (!result.AsyncWaitHandle.WaitOne(timeoutMs)) return false;
                    client.EndConnect(result);
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        public static bool IsElevated()
        {
            try
            {
                System.Security.Principal.WindowsIdentity identity = System.Security.Principal.WindowsIdentity.GetCurrent();
                System.Security.Principal.WindowsPrincipal principal = new System.Security.Principal.WindowsPrincipal(identity);
                return principal.IsInRole(System.Security.Principal.WindowsBuiltInRole.Administrator);
            }
            catch
            {
                return false;
            }
        }
    }

    internal class Target
    {
        public string Kind;
        public string Path;
        public string Note;
        public bool Admin;

        public Target(string kind, string path, string note, bool admin)
        {
            Kind = kind;
            Path = path;
            Note = note;
            Admin = admin;
        }
    }

    internal static class Detection
    {
        public static List<Target> Collect()
        {
            List<Target> targets = new List<Target>();
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string publicRoot = Environment.GetEnvironmentVariable("PUBLIC");
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string programData = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);

            string overrideDir = Environment.GetEnvironmentVariable("VEXNAR_INSTALL_DIR");
            List<string> installRoots = new List<string>();
            if (!string.IsNullOrEmpty(overrideDir)) installRoots.Add(overrideDir);
            installRoots.Add(Path.Combine(local, "Vexnar"));
            if (!string.IsNullOrEmpty(publicRoot)) installRoots.Add(Path.Combine(publicRoot, "Vexnar"));

            foreach (string root in installRoots)
            {
                if (Directory.Exists(root)) targets.Add(new Target("تثبيت", root, "البرنامج وقاعدة البيانات", false));
            }

            string settings = Path.Combine(appData, "Vexnar");
            if (Directory.Exists(settings)) targets.Add(new Target("إعدادات", settings, "الإعدادات وكلمات المرور", false));

            string oldInstall = Path.Combine(programFiles, "Vexnar");
            if (Directory.Exists(oldInstall)) targets.Add(new Target("مثبّت قديم", oldInstall, "برنامج المثبّت القديم", true));

            string oldData = Path.Combine(programData, "Vexnar");
            if (Directory.Exists(oldData)) targets.Add(new Target("بيانات قديمة", oldData, "بيانات المثبّت القديم", true));

            List<string> shortcuts = new List<string>();
            shortcuts.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Vexnar.lnk"));
            shortcuts.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Vexnar.lnk"));
            shortcuts.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory), "Vexnar.lnk"));
            shortcuts.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms), "Vexnar.lnk"));
            shortcuts.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "كوسميتيك.lnk"));
            foreach (string link in shortcuts)
            {
                if (System.IO.File.Exists(link)) targets.Add(new Target("اختصار", link, string.Empty, false));
            }

            if (ServiceExists("VexnarMySQL"))
            {
                targets.Add(new Target("خدمة", "VexnarMySQL", "خدمة قاعدة بيانات المثبّت القديم", true));
            }

            List<string> runTargets = new List<string>();
            foreach (string value in RunValues(Registry.CurrentUser, "HKCU"))
            {
                if (MatchesVexnar(value)) runTargets.Add("HKCU\\" + value);
            }
            foreach (string value in RunValues(Registry.LocalMachine, "HKLM"))
            {
                if (MatchesVexnar(value)) runTargets.Add("HKLM\\" + value);
            }
            foreach (string run in runTargets)
            {
                targets.Add(new Target("تشغيل تلقائي", run, string.Empty, run.StartsWith("HKLM")));
            }

            foreach (string key in UninstallKeys())
            {
                targets.Add(new Target("سجل إلغاء التثبيت", key, string.Empty, key.StartsWith("HKLM") || key.StartsWith("HKEY_LOCAL_MACHINE")));
            }

            return targets;
        }

        private static bool ServiceExists(string name)
        {
            try
            {
                foreach (ServiceController service in ServiceController.GetServices())
                {
                    if (string.Equals(service.ServiceName, name, StringComparison.OrdinalIgnoreCase)) return true;
                }
            }
            catch
            {
            }
            return false;
        }

        public static List<string> RunValues(RegistryKey hive, string label)
        {
            List<string> result = new List<string>();
            try
            {
                using (RegistryKey run = hive.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run"))
                {
                    if (run == null) return result;
                    foreach (string name in run.GetValueNames())
                    {
                        string value = Convert.ToString(run.GetValue(name));
                        if (string.IsNullOrEmpty(value)) continue;
                        if (name.IndexOf("Vexnar", StringComparison.OrdinalIgnoreCase) >= 0 || ContainsInstallPath(value))
                        {
                            result.Add(name);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                Log.Write("تعذر قراءة Run من " + label + ": " + ex.Message);
            }
            return result;
        }

        private static bool MatchesVexnar(string value)
        {
            return true;
        }

        private static bool ContainsInstallPath(string value)
        {
            string text = value.ToLowerInvariant();
            if (text.Contains("\\vexnar\\") || text.Contains("\\vexnar\"") || text.Contains("vexnar.exe")) return true;
            return false;
        }

        public static List<string> UninstallKeys()
        {
            List<string> result = new List<string>();
            string[] paths = new string[]
            {
                @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
                @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"
            };
            RegistryKey[] hives = new RegistryKey[] { Registry.LocalMachine, Registry.CurrentUser };
            foreach (RegistryKey hive in hives)
            {
                foreach (string path in paths)
                {
                    try
                    {
                        using (RegistryKey root = hive.OpenSubKey(path))
                        {
                            if (root == null) continue;
                            foreach (string name in root.GetSubKeyNames())
                            {
                                using (RegistryKey sub = root.OpenSubKey(name))
                                {
                                    if (sub == null) continue;
                                    string display = Convert.ToString(sub.GetValue("DisplayName"));
                                    if (display != null && display.IndexOf("Vexnar", StringComparison.OrdinalIgnoreCase) >= 0)
                                    {
                                        result.Add((hive == Registry.LocalMachine ? "HKLM\\" : "HKCU\\") + name);
                                    }
                                }
                            }
                        }
                    }
                    catch
                    {
                    }
                }
            }
            return result;
        }
    }

    internal static class ProcessUtil
    {
        public static List<string> InstallRoots()
        {
            List<string> roots = new List<string>();
            string overrideDir = Environment.GetEnvironmentVariable("VEXNAR_INSTALL_DIR");
            if (!string.IsNullOrEmpty(overrideDir)) roots.Add(overrideDir);
            roots.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Vexnar"));
            string publicRoot = Environment.GetEnvironmentVariable("PUBLIC");
            if (!string.IsNullOrEmpty(publicRoot)) roots.Add(Path.Combine(publicRoot, "Vexnar"));
            return roots;
        }

        public static bool PathUnderRoots(string path)
        {
            if (string.IsNullOrEmpty(path)) return false;
            string lower = path.ToLowerInvariant();
            foreach (string root in InstallRoots())
            {
                if (lower.StartsWith(root.ToLowerInvariant())) return true;
            }
            return false;
        }

        public static void KillApps()
        {
            foreach (Process process in Process.GetProcessesByName("Vexnar"))
            {
                try
                {
                    string path = null;
                    try { path = process.MainModule.FileName; } catch { }
                    if (path != null && PathUnderRoots(path))
                    {
                        Log.Write("إغلاق التطبيق pid=" + process.Id);
                        process.CloseMainWindow();
                        if (!process.WaitForExit(5000)) process.Kill();
                    }
                }
                catch (Exception ex)
                {
                    Log.Write("تعذر إغلاق التطبيق: " + ex.Message);
                }
                finally
                {
                    try { process.Dispose(); } catch { }
                }
            }
        }

        public static void KillProcesses()
        {
            string[] names = new string[] { "Vexnar", "mysqld", "mysql", "mysqladmin" };
            foreach (string name in names)
            {
                foreach (Process process in Process.GetProcessesByName(name))
                {
                    try
                    {
                        string path = null;
                        try { path = process.MainModule.FileName; } catch { }
                        if (path != null && PathUnderRoots(path))
                        {
                            Log.Write("إيقاف عملية: " + name + " pid=" + process.Id);
                            process.Kill();
                            process.WaitForExit(8000);
                        }
                    }
                    catch (Exception ex)
                    {
                        Log.Write("تعذر إيقاف " + name + ": " + ex.Message);
                    }
                    finally
                    {
                        try { process.Dispose(); } catch { }
                    }
                }
            }
        }
    }

    internal static class ToolRunner
    {
        public class Result
        {
            public int ExitCode;
            public string Output = string.Empty;
        }

        public static Result Run(string exe, string arguments, string workingDirectory, int timeoutMs)
        {
            Result result = new Result();
            if (!System.IO.File.Exists(exe))
            {
                result.ExitCode = -2;
                result.Output = "missing: " + exe;
                return result;
            }
            StringBuilder output = new StringBuilder();
            ProcessStartInfo info = new ProcessStartInfo(exe, arguments);
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.StandardOutputEncoding = Encoding.UTF8;
            info.StandardErrorEncoding = Encoding.UTF8;
            if (!string.IsNullOrEmpty(workingDirectory)) info.WorkingDirectory = workingDirectory;
            try
            {
                using (Process process = new Process())
                {
                    process.StartInfo = info;
                    process.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) lock (output) output.AppendLine(e.Data); };
                    process.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) lock (output) output.AppendLine(e.Data); };
                    process.Start();
                    process.BeginOutputReadLine();
                    process.BeginErrorReadLine();
                    if (!process.WaitForExit(timeoutMs))
                    {
                        try { process.Kill(); } catch { }
                        result.ExitCode = -999;
                    }
                    else
                    {
                        result.ExitCode = process.ExitCode;
                    }
                    try { process.WaitForExit(3000); } catch { }
                    lock (output) result.Output = output.ToString();
                }
            }
            catch (Exception ex)
            {
                result.ExitCode = -1;
                result.Output = ex.Message;
            }
            return result;
        }
    }

    internal class MySqlContext
    {
        public string Root;
        public string BinDir;
        public string DataDir;
        public string IniFile;
        public string RootCnf;
        public int Port;
        public bool StartedByUs;
        public Process Server;
    }

    internal static class Backup
    {
        public static string Run(string backupRoot, Action<string> status)
        {
            Directory.CreateDirectory(backupRoot);
            Log.Write("نسخة احتياطية إلى: " + backupRoot);

            foreach (string root in ProcessUtil.InstallRoots())
            {
                if (Directory.Exists(root)) BackupRoot(root, Path.Combine(backupRoot, "portable"), status);
            }

            string oldInstall = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Vexnar");
            string oldData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Vexnar");
            if (Directory.Exists(oldData))
            {
                status("نسخ بيانات المثبّت القديم...");
                CopyDirectory(oldData, Path.Combine(backupRoot, "old-install-data"));
            }
            else if (Directory.Exists(oldInstall))
            {
                status("لا توجد بيانات مثبّت قديم — نسخ الإعدادات فقط");
            }

            return backupRoot;
        }

        private static void BackupRoot(string root, string destination, Action<string> status)
        {
            MySqlContext context = MySql.Open(root);
            bool dumped = false;
            try
            {
                if (context != null)
                {
                    status("تصدير قاعدة البيانات إلى ملف SQL...");
                    string sqlFile = Path.Combine(destination, "vexnar-database.sql");
                    Directory.CreateDirectory(destination);
                    dumped = MySql.Dump(context, sqlFile);
                    if (!dumped) status("تعذر التصدير — سيُنسخ مجلد البيانات كما هو");
                }
            }
            finally
            {
                MySql.Close(context);
            }

            // إيقاف الخادم قبل نسخ مجلد البيانات حتى تكون النسخة متسقة
            MySql.Shutdown(root);
            for (int i = 0; i < 30 && Native.PortOpen(ReadPort(Path.Combine(root, "my.ini")), 300); i++)
            {
                Thread.Sleep(500);
            }

            string dataDir = Path.Combine(root, "data");
            if (Directory.Exists(dataDir))
            {
                status("نسخ مجلد البيانات...");
                CopyDirectory(dataDir, Path.Combine(destination, "data"));
            }

            string settings = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Vexnar", "settings.json");
            if (System.IO.File.Exists(settings))
            {
                Directory.CreateDirectory(destination);
                System.IO.File.Copy(settings, Path.Combine(destination, "settings.json"), true);
            }

            string state = Path.Combine(root, "install-state.json");
            if (System.IO.File.Exists(state))
            {
                System.IO.File.Copy(state, Path.Combine(destination, "install-state.json"), true);
            }
        }

        private static int ReadPort(string iniFile)
        {
            try
            {
                if (!System.IO.File.Exists(iniFile)) return 3307;
                foreach (string line in System.IO.File.ReadAllLines(iniFile))
                {
                    string text = line.Trim();
                    if (text.StartsWith("port=", StringComparison.OrdinalIgnoreCase))
                    {
                        int port;
                        if (int.TryParse(text.Substring(5).Trim(), out port)) return port;
                    }
                }
            }
            catch
            {
            }
            return 3307;
        }

        public static void CopyDirectory(string source, string destination)
        {
            Directory.CreateDirectory(destination);
            foreach (string directory in Directory.GetDirectories(source, "*", SearchOption.AllDirectories))
            {
                Directory.CreateDirectory(directory.Replace(source, destination));
            }
            foreach (string file in Directory.GetFiles(source, "*", SearchOption.AllDirectories))
            {
                string target = file.Replace(source, destination);
                string parent = Path.GetDirectoryName(target);
                if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                System.IO.File.Copy(file, target, true);
            }
        }
    }

    internal static class MySql
    {
        public static MySqlContext Open(string root)
        {
            MySqlContext context = new MySqlContext();
            context.Root = root;
            context.BinDir = Path.Combine(root, "mysql", "bin");
            context.DataDir = Path.Combine(root, "data");
            context.IniFile = Path.Combine(root, "my.ini");
            context.RootCnf = Path.Combine(root, "root.cnf");
            context.Port = ReadPort(context.IniFile);
            if (context.Port <= 0) context.Port = 3307;

            if (!System.IO.File.Exists(Path.Combine(context.BinDir, "mysqld.exe"))) return null;
            if (!Directory.Exists(context.DataDir)) return null;

            if (!System.IO.File.Exists(context.RootCnf))
            {
                string password = ReadRootPasswordFromSettings();
                if (string.IsNullOrEmpty(password)) return null;
                WriteCnf(context.RootCnf, password, context.Port);
            }

            if (!Native.PortOpen(context.Port, 500))
            {
                ProcessStartInfo info = new ProcessStartInfo(Path.Combine(context.BinDir, "mysqld.exe"));
                info.Arguments = "--defaults-file=\"" + Native.ShortPath(context.IniFile) + "\"";
                info.UseShellExecute = false;
                info.CreateNoWindow = true;
                info.WorkingDirectory = context.BinDir;
                context.Server = Process.Start(info);
                context.StartedByUs = true;
                for (int i = 0; i < 60; i++)
                {
                    if (context.Server.HasExited) break;
                    if (Native.PortOpen(context.Port, 400)) break;
                    Thread.Sleep(1000);
                }
                if (!Native.PortOpen(context.Port, 400))
                {
                    try { if (!context.Server.HasExited) context.Server.Kill(); } catch { }
                    return null;
                }
            }
            else
            {
                context.Port = DetectPort(context.Port);
            }
            return context;
        }

        public static void Close(MySqlContext context)
        {
            if (context == null) return;
            if (context.StartedByUs)
            {
                RunAdmin(context, "shutdown", 30000);
                try
                {
                    if (context.Server != null && !context.Server.HasExited) context.Server.WaitForExit(15000);
                    if (context.Server != null && !context.Server.HasExited) context.Server.Kill();
                }
                catch
                {
                }
            }
        }

        private static int DetectPort(int fallback)
        {
            return fallback;
        }

        private static int ReadPort(string iniFile)
        {
            try
            {
                if (!System.IO.File.Exists(iniFile)) return 0;
                foreach (string line in System.IO.File.ReadAllLines(iniFile))
                {
                    string text = line.Trim();
                    if (text.StartsWith("port=", StringComparison.OrdinalIgnoreCase))
                    {
                        int port;
                        if (int.TryParse(text.Substring(5).Trim(), out port)) return port;
                    }
                }
            }
            catch
            {
            }
            return 0;
        }

        private static string ReadRootPasswordFromSettings()
        {
            try
            {
                string file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Vexnar", "settings.json");
                if (!System.IO.File.Exists(file)) return null;
                string json = System.IO.File.ReadAllText(file, Encoding.UTF8);
                int index = json.IndexOf("\"dbRootPassword\"", StringComparison.Ordinal);
                if (index < 0) return null;
                int colon = json.IndexOf(':', index);
                int quote1 = json.IndexOf('"', colon + 1);
                int quote2 = json.IndexOf('"', quote1 + 1);
                if (quote1 < 0 || quote2 < 0) return null;
                string value = json.Substring(quote1 + 1, quote2 - quote1 - 1);
                if (value.StartsWith("b64:", StringComparison.Ordinal))
                {
                    return Encoding.UTF8.GetString(Convert.FromBase64String(value.Substring(4)));
                }
                return value;
            }
            catch
            {
                return null;
            }
        }

        private static void WriteCnf(string file, string password, int port)
        {
            StringBuilder builder = new StringBuilder();
            builder.AppendLine("[client]");
            builder.AppendLine("user=root");
            builder.AppendLine("password=" + password);
            builder.AppendLine("host=127.0.0.1");
            builder.AppendLine("port=" + port);
            System.IO.File.WriteAllText(file, builder.ToString(), Encoding.ASCII);
        }

        private static ToolRunner.Result RunAdmin(MySqlContext context, string command, int timeoutMs)
        {
            string admin = Path.Combine(context.BinDir, "mysqladmin.exe");
            string arguments = "--defaults-extra-file=\"" + Native.ShortPath(context.RootCnf) + "\" " + command;
            return ToolRunner.Run(admin, arguments, context.BinDir, timeoutMs);
        }

        public static bool Dump(MySqlContext context, string sqlFile)
        {
            string dump = Path.Combine(context.BinDir, "mysqldump.exe");
            if (!System.IO.File.Exists(dump))
            {
                Log.Write("mysqldump غير موجود — تخطي التصدير");
                return false;
            }
            string target = Native.ShortPath(sqlFile);
            if (!Native.IsAscii(target))
            {
                Log.Write("مسار النسخة غير لاتيني — تخطي تصدير SQL");
                return false;
            }
            string arguments = "--defaults-extra-file=\"" + Native.ShortPath(context.RootCnf) + "\" --single-transaction --routines --events --databases cosmetic_store --result-file=\"" + target + "\"";
            ToolRunner.Result result = ToolRunner.Run(dump, arguments, context.BinDir, 300000);
            Log.Write("mysqldump exit=" + result.ExitCode + " " + result.Output);
            return result.ExitCode == 0 && System.IO.File.Exists(sqlFile);
        }

        public static void Shutdown(string root)
        {
            MySqlContext context = new MySqlContext();
            context.Root = root;
            context.BinDir = Path.Combine(root, "mysql", "bin");
            context.RootCnf = Path.Combine(root, "root.cnf");
            if (!System.IO.File.Exists(context.RootCnf) || !System.IO.File.Exists(Path.Combine(context.BinDir, "mysqladmin.exe"))) return;
            RunAdmin(context, "shutdown", 30000);
        }
    }

    internal static class Cleanup
    {
        public static List<string> Removed = new List<string>();
        public static List<string> Failed = new List<string>();

        public static void Run(Action<string> status)
        {
            status("إغلاق Vexnar وMySQL...");
            ProcessUtil.KillApps();

            foreach (string root in ProcessUtil.InstallRoots())
            {
                if (Directory.Exists(root)) MySql.Shutdown(root);
            }
            ProcessUtil.KillProcesses();

            status("إزالة التشغيل التلقائي...");
            RemoveRunValues();

            status("إزالة الاختصارات...");
            RemoveShortcuts();

            status("إزالة الخدمة والقواعد...");
            RemoveOldService();
            RemoveFirewallRules();

            status("حذف الملفات...");
            foreach (string root in ProcessUtil.InstallRoots()) DeleteDirectory(root);
            DeleteDirectory(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Vexnar"));

            string oldInstall = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Vexnar");
            string oldData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Vexnar");
            DeleteDirectory(oldInstall);
            DeleteDirectory(oldData);

            status("إزالة سجلات إلغاء التثبيت...");
            RemoveUninstallKeys();
        }

        private static void RemoveRunValues()
        {
            RemoveRunFrom(Registry.CurrentUser, "HKCU");
            if (Native.IsElevated()) RemoveRunFrom(Registry.LocalMachine, "HKLM");
        }

        private static void RemoveRunFrom(RegistryKey hive, string label)
        {
            try
            {
                using (RegistryKey run = hive.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                {
                    if (run == null) return;
                    foreach (string name in Detection.RunValues(hive, label))
                    {
                        try
                        {
                            run.DeleteValue(name, false);
                            Removed.Add("تشغيل تلقائي: " + label + "\\" + name);
                            RemoveStartupApproved(name);
                        }
                        catch (Exception ex)
                        {
                            Failed.Add("تعذر حذف " + label + "\\" + name + ": " + ex.Message);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                Failed.Add("تعذر فتح Run " + label + ": " + ex.Message);
            }
        }

        private static void RemoveStartupApproved(string name)
        {
            string[] paths = new string[]
            {
                @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run",
                @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run32",
                @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder"
            };
            foreach (string path in paths)
            {
                try
                {
                    using (RegistryKey key = Registry.CurrentUser.OpenSubKey(path, true))
                    {
                        if (key == null) continue;
                        if (Array.IndexOf(key.GetValueNames(), name) >= 0)
                        {
                            key.DeleteValue(name, false);
                        }
                    }
                }
                catch
                {
                }
            }
        }

        private static void RemoveShortcuts()
        {
            List<string> links = new List<string>();
            links.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Vexnar.lnk"));
            links.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Vexnar.lnk"));
            links.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory), "Vexnar.lnk"));
            links.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms), "Vexnar.lnk"));
            links.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "كوسميتيك.lnk"));
            links.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "فيديو تدريب Vexnar.lnk"));
            links.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Vexnar-Readme.txt"));

            foreach (string dir in new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Startup"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms), "StartUp")
            })
            {
                try
                {
                    if (!Directory.Exists(dir)) continue;
                    foreach (string file in Directory.GetFiles(dir, "*.lnk"))
                    {
                        string target = ShortcutTarget(file);
                        if (!string.IsNullOrEmpty(target) && target.IndexOf("Vexnar", StringComparison.OrdinalIgnoreCase) >= 0) links.Add(file);
                    }
                }
                catch
                {
                }
            }

            foreach (string link in links)
            {
                try
                {
                    if (!System.IO.File.Exists(link)) continue;
                    System.IO.File.Delete(link);
                    Removed.Add("اختصار: " + link);
                    RemoveStartupApproved(Path.GetFileName(link));
                }
                catch (Exception ex)
                {
                    Failed.Add("تعذر حذف الاختصار " + link + ": " + ex.Message);
                }
            }
        }

        private static string ShortcutTarget(string link)
        {
            object shellLink = null;
            try
            {
                shellLink = new ShellLink();
                ((IPersistFile)shellLink).Load(link, 0);
                StringBuilder builder = new StringBuilder(1024);
                ((IShellLinkW)shellLink).GetPath(builder, builder.Capacity, IntPtr.Zero, 0);
                return builder.ToString();
            }
            catch
            {
                return null;
            }
            finally
            {
                if (shellLink != null && Marshal.IsComObject(shellLink)) Marshal.ReleaseComObject(shellLink);
            }
        }

        private static void RemoveOldService()
        {
            if (!ServiceExists("VexnarMySQL")) return;
            if (!Native.IsElevated())
            {
                Failed.Add("خدمة VexnarMySQL تحتاج صلاحيات مدير لإزالتها");
                return;
            }
            ToolRunner.Run("sc.exe", "stop VexnarMySQL", null, 60000);
            ToolRunner.Result result = ToolRunner.Run("sc.exe", "delete VexnarMySQL", null, 60000);
            if (result.ExitCode == 0) Removed.Add("خدمة VexnarMySQL");
            else Failed.Add("تعذر حذف خدمة VexnarMySQL: " + result.Output);
        }

        private static void RemoveFirewallRules()
        {
            if (!Native.IsElevated()) return;
            foreach (string name in new string[] { "Vexnar - LAN Server", "Vexnar - LAN Server (App)", "Vexnar-Phone" })
            {
                ToolRunner.Result result = ToolRunner.Run("netsh.exe", "advfirewall firewall delete rule name=\"" + name + "\"", null, 30000);
                if (result.ExitCode == 0) Removed.Add("قاعدة جدار الحماية: " + name);
            }
        }

        private static bool ServiceExists(string name)
        {
            try
            {
                foreach (ServiceController service in ServiceController.GetServices())
                {
                    if (string.Equals(service.ServiceName, name, StringComparison.OrdinalIgnoreCase)) return true;
                }
            }
            catch
            {
            }
            return false;
        }

        private static void DeleteDirectory(string path)
        {
            if (string.IsNullOrEmpty(path) || !Directory.Exists(path)) return;
            for (int attempt = 0; attempt < 4; attempt++)
            {
                try
                {
                    ClearReadOnly(path);
                    Directory.Delete(path, true);
                    Removed.Add("مجلد: " + path);
                    return;
                }
                catch (Exception ex)
                {
                    if (attempt == 3)
                    {
                        Failed.Add("تعذر حذف " + path + ": " + ex.Message);
                        return;
                    }
                    Thread.Sleep(1500);
                    ProcessUtil.KillProcesses();
                }
            }
        }

        private static void ClearReadOnly(string path)
        {
            try
            {
                foreach (string file in Directory.GetFiles(path, "*", SearchOption.AllDirectories))
                {
                    try { System.IO.File.SetAttributes(file, FileAttributes.Normal); } catch { }
                }
            }
            catch
            {
            }
        }

        private static void RemoveUninstallKeys()
        {
            foreach (string entry in Detection.UninstallKeys())
            {
                string hiveName = entry.StartsWith("HKLM") ? "HKLM" : "HKCU";
                string subKey = entry.Substring(entry.IndexOf('\\') + 1);
                RegistryKey hive = hiveName == "HKLM" ? Registry.LocalMachine : Registry.CurrentUser;
                try
                {
                    using (RegistryKey keys = hive.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall", true))
                    {
                        if (keys != null)
                        {
                            keys.DeleteSubKeyTree(subKey, false);
                            Removed.Add("سجل إلغاء التثبيت: " + entry);
                            continue;
                        }
                    }
                }
                catch (Exception ex)
                {
                    Failed.Add("تعذر حذف سجل إلغاء التثبيت " + entry + ": " + ex.Message);
                }
            }
        }

        [ComImport]
        [Guid("00021401-0000-0000-C000-000000000046")]
        private class ShellLink
        {
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("000214F9-0000-0000-C000-000000000046")]
        private interface IShellLinkW
        {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cchMaxPath, IntPtr pfd, int fFlags);
            void GetIDList(out IntPtr ppidl);
            void SetIDList(IntPtr pidl);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cchMaxName);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cchMaxPath);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cchMaxPath);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
            void GetHotkey(out short pwHotkey);
            void SetHotkey(short wHotkey);
            void GetShowCmd(out int piShowCmd);
            void SetShowCmd(int iShowCmd);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cchIconPath, out int piIcon);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszRelPath, int dwReserved);
            void Resolve(IntPtr hwnd, int fFlags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
        }

        [ComImport]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("0000010b-0000-0000-C000-000000000046")]
        private interface IPersistFile
        {
            void GetClassID(out Guid pClassID);
            void IsDirty();
            void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
            void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
            void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
            void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
        }
    }

    internal class ProgressForm : Form
    {
        private readonly Label _status;

        public ProgressForm()
        {
            Text = "إزالة Vexnar";
            RightToLeft = RightToLeft.Yes;
            RightToLeftLayout = true;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            StartPosition = FormStartPosition.CenterScreen;
            MaximizeBox = false;
            MinimizeBox = false;
            ControlBox = false;
            ClientSize = new Size(520, 130);
            BackColor = Color.FromArgb(246, 248, 252);
            Font = new Font("Segoe UI", 9F);

            Label title = new Label();
            title.Text = "إزالة Vexnar";
            title.Font = new Font("Segoe UI", 14F, FontStyle.Bold);
            title.ForeColor = Color.FromArgb(21, 91, 181);
            title.AutoSize = true;
            title.Location = new Point(24, 16);
            Controls.Add(title);

            _status = new Label();
            _status.Text = "جارٍ العمل...";
            _status.AutoSize = false;
            _status.Location = new Point(24, 60);
            _status.Size = new Size(470, 24);
            Controls.Add(_status);

            ProgressBar bar = new ProgressBar();
            bar.Location = new Point(24, 92);
            bar.Size = new Size(470, 16);
            bar.Style = ProgressBarStyle.Marquee;
            bar.MarqueeAnimationSpeed = 30;
            Controls.Add(bar);
        }

        public void SetStatus(string text)
        {
            _status.Text = text;
            Application.DoEvents();
        }
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool autoBackup = false;
            bool silent = false;
            bool quiet = false;
            foreach (string arg in args)
            {
                if (string.Equals(arg, "--backup", StringComparison.OrdinalIgnoreCase)) { autoBackup = true; silent = true; }
                if (string.Equals(arg, "--clean", StringComparison.OrdinalIgnoreCase)) { autoBackup = false; silent = true; }
                if (string.Equals(arg, "--quiet", StringComparison.OrdinalIgnoreCase)) { quiet = true; }
            }

            List<Target> targets = Detection.Collect();
            if (targets.Count == 0)
            {
                if (!quiet)
                {
                    MessageBox.Show(
                        "لم يُعثر على تثبيت Vexnar على هذا الجهاز.",
                        "إزالة Vexnar",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information,
                        MessageBoxDefaultButton.Button1,
                        MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
                }
                return 0;
            }

            bool adminNeeded = false;
            foreach (Target target in targets) if (target.Admin) adminNeeded = true;
            bool elevated = Native.IsElevated();

            if (silent)
            {
                return Execute(autoBackup, elevated, adminNeeded, quiet);
            }

            using (UninstallForm form = new UninstallForm(targets, adminNeeded && !elevated))
            {
                Application.Run(form);
                if (form.Choice == 0) return 0;
                autoBackup = form.Choice == 1;

                if (adminNeeded && !elevated)
                {
                    if (form.Choice == 0) return 0;
                    try
                    {
                        ProcessStartInfo info = new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName);
                        info.Arguments = autoBackup ? "--backup" : "--clean";
                        info.UseShellExecute = true;
                        info.Verb = "runas";
                        Process.Start(info);
                        return 0;
                    }
                    catch
                    {
                        MessageBox.Show(
                            "تعذر رفع الصلاحيات. ستُحذف العناصر المتاحة للمستخدم فقط.",
                            "إزالة Vexnar",
                            MessageBoxButtons.OK,
                            MessageBoxIcon.Warning,
                            MessageBoxDefaultButton.Button1,
                            MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
                    }
                }

                return Execute(autoBackup, elevated, adminNeeded, quiet);
            }
        }

        private static int Execute(bool backup, bool elevated, bool adminNeeded, bool quiet)
        {
            string backupDir = null;
            using (ProgressForm form = new ProgressForm())
            {
                form.Shown += delegate
                {
                    try
                    {
                        if (backup)
                        {
                            string stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
                            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                            backupDir = Path.Combine(desktop, "Vexnar-Backup-" + stamp);
                            if (!Native.IsAscii(desktop))
                            {
                                string publicRoot = Environment.GetEnvironmentVariable("PUBLIC");
                                if (!string.IsNullOrEmpty(publicRoot)) backupDir = Path.Combine(publicRoot, "Vexnar-Backup-" + stamp);
                            }
                            form.SetStatus("إنشاء نسخة احتياطية...");
                            Backup.Run(backupDir, form.SetStatus);
                        }
                        Cleanup.Run(form.SetStatus);
                    }
                    catch (Exception ex)
                    {
                        Log.Write("فشل غير متوقع: " + ex);
                        Cleanup.Failed.Add(ex.Message);
                    }
                    finally
                    {
                        form.Close();
                    }
                };
                Application.Run(form);
            }

            StringBuilder report = new StringBuilder();
            report.AppendLine("تمت إزالة Vexnar.");
            report.AppendLine();
            if (backupDir != null) report.AppendLine("النسخة الاحتياطية: " + backupDir + Environment.NewLine);
            report.AppendLine("العناصر المحذوفة: " + Cleanup.Removed.Count);
            if (Cleanup.Failed.Count > 0)
            {
                report.AppendLine();
                report.AppendLine("عناصر لم تُحذف:");
                foreach (string item in Cleanup.Failed) report.AppendLine("- " + item);
            }
            report.AppendLine();
            report.AppendLine("السجل: " + Log.FilePath);

            Log.Write(report.ToString());

            // نسخة سطح المكتب من أداة الإزالة (الخاصة بالتجربة) تحذف نفسها بعد الإغلاق.
            // لا تُطبَّق على النسخة الموجودة على فلاشة USB حتى لا تُحذف من الفلاشة.
            try
            {
                string self = Process.GetCurrentProcess().MainModule.FileName;
                string desktopDir = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                if (!string.IsNullOrEmpty(self) && !string.IsNullOrEmpty(desktopDir) &&
                    self.StartsWith(desktopDir, StringComparison.OrdinalIgnoreCase) && System.IO.File.Exists(self))
                {
                    ProcessStartInfo cleanup = new ProcessStartInfo(
                        "cmd.exe",
                        "/c ping -n 3 127.0.0.1 >nul & del /f /q \"" + self + "\"");
                    cleanup.CreateNoWindow = true;
                    cleanup.WindowStyle = ProcessWindowStyle.Hidden;
                    cleanup.UseShellExecute = false;
                    Process.Start(cleanup);
                }
            }
            catch
            {
            }

            if (!quiet)
            {
                MessageBox.Show(
                    report.ToString(),
                    "إزالة Vexnar",
                    MessageBoxButtons.OK,
                    Cleanup.Failed.Count > 0 ? MessageBoxIcon.Warning : MessageBoxIcon.Information,
                    MessageBoxDefaultButton.Button1,
                    MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
            }

            return Cleanup.Failed.Count > 0 ? 1 : 0;
        }
    }

    internal class UninstallForm : Form
    {
        public int Choice; // 0 cancel, 1 backup, 2 clean

        public UninstallForm(List<Target> targets, bool adminRequired)
        {
            Text = "إزالة Vexnar";
            RightToLeft = RightToLeft.Yes;
            RightToLeftLayout = true;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            StartPosition = FormStartPosition.CenterScreen;
            MaximizeBox = false;
            MinimizeBox = false;
            ClientSize = new Size(560, 380);
            BackColor = Color.FromArgb(246, 248, 252);
            Font = new Font("Segoe UI", 9F);

            Label title = new Label();
            title.Text = "إزالة Vexnar من هذا الجهاز";
            title.Font = new Font("Segoe UI", 14F, FontStyle.Bold);
            title.ForeColor = Color.FromArgb(21, 91, 181);
            title.AutoSize = true;
            title.Location = new Point(24, 18);
            Controls.Add(title);

            Label warning = new Label();
            warning.Text = "سيُحذف البرنامج وقاعدة البيانات نهائيًا. اختر الطريقة:";
            warning.AutoSize = true;
            warning.Location = new Point(24, 56);
            Controls.Add(warning);

            TextBox list = new TextBox();
            list.Multiline = true;
            list.ReadOnly = true;
            list.ScrollBars = ScrollBars.Vertical;
            list.Location = new Point(24, 84);
            list.Size = new Size(510, 180);
            list.BackColor = Color.White;
            StringBuilder contents = new StringBuilder();
            foreach (Target target in targets)
            {
                contents.AppendLine("• " + target.Kind + ": " + target.Path);
            }
            if (adminRequired)
            {
                contents.AppendLine();
                contents.AppendLine("بعض العناصر تحتاج صلاحيات مدير، وستُطلب مرة واحدة.");
            }
            list.Text = contents.ToString();
            Controls.Add(list);

            Button backupButton = new Button();
            backupButton.Text = "حذف مع نسخة احتياطية (موصى به)";
            backupButton.Location = new Point(24, 280);
            backupButton.Size = new Size(240, 36);
            backupButton.Click += delegate { Choice = 1; Close(); };
            Controls.Add(backupButton);

            Button cleanButton = new Button();
            cleanButton.Text = "حذف كل شيء نهائيًا";
            cleanButton.Location = new Point(276, 280);
            cleanButton.Size = new Size(160, 36);
            cleanButton.Click += delegate { Choice = 2; Close(); };
            Controls.Add(cleanButton);

            Button cancelButton = new Button();
            cancelButton.Text = "إلغاء";
            cancelButton.Location = new Point(446, 280);
            cancelButton.Size = new Size(88, 36);
            cancelButton.Click += delegate { Choice = 0; Close(); };
            Controls.Add(cancelButton);

            Label note = new Label();
            note.Text = "تُحفظ النسخة على سطح المكتب قبل الحذف.";
            note.ForeColor = Color.FromArgb(107, 118, 136);
            note.AutoSize = true;
            note.Location = new Point(24, 330);
            Controls.Add(note);
        }
    }
}
