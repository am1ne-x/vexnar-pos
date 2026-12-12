using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace VexnarLauncher
{
    internal static class Log
    {
        private static readonly object Gate = new object();
        private static string _file;

        public static void Init(string directory)
        {
            try
            {
                Directory.CreateDirectory(directory);
                _file = Path.Combine(directory, "launcher.log");
            }
            catch
            {
                _file = null;
            }
        }

        public static void Write(string message)
        {
            try
            {
                lock (Gate)
                {
                    if (_file == null) return;
                    File.AppendAllText(_file, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + message + Environment.NewLine, new UTF8Encoding(false));
                }
            }
            catch
            {
            }
        }
    }

    internal static class Util
    {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct OsVersionInfo
        {
            public int dwOSVersionInfoSize;
            public int dwMajorVersion;
            public int dwMinorVersion;
            public int dwBuildNumber;
            public int dwPlatformId;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
            public string szCSDVersion;
            public ushort wServicePackMajor;
            public ushort wServicePackMinor;
            public ushort wSuiteMask;
            public byte wProductType;
            public byte wReserved;
        }

        [DllImport("ntdll.dll", SetLastError = true)]
        private static extern int RtlGetVersion(ref OsVersionInfo versionInfo);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern uint GetShortPathNameW(string longPath, StringBuilder shortPath, uint bufferLength);

        /// <summary>نسخة ويندوز الحقيقية (Environment.OSVersion تكذب بلا manifest).</summary>
        public static int WindowsMajorVersion()
        {
            try
            {
                OsVersionInfo info = new OsVersionInfo();
                info.dwOSVersionInfoSize = Marshal.SizeOf(typeof(OsVersionInfo));
                if (RtlGetVersion(ref info) == 0) return info.dwMajorVersion;
            }
            catch
            {
            }
            return Environment.OSVersion.Version.Major;
        }

        public static bool IsAscii(string value)
        {
            if (string.IsNullOrEmpty(value)) return true;
            for (int i = 0; i < value.Length; i++)
            {
                if (value[i] > 127) return false;
            }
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
                    string shortPath = builder.ToString();
                    if (IsAscii(shortPath)) return shortPath;
                }
            }
            catch
            {
            }
            return path;
        }

        public static string RandomSecret(int length)
        {
            byte[] data = new byte[length];
            using (RNGCryptoServiceProvider rng = new RNGCryptoServiceProvider())
            {
                rng.GetBytes(data);
            }
            return Convert.ToBase64String(data).Replace('+', 'A').Replace('/', 'B').Replace("=", string.Empty);
        }

        public static string Base64(string value)
        {
            return "b64:" + Convert.ToBase64String(Encoding.UTF8.GetBytes(value));
        }

        public static string FromBase64(string value)
        {
            if (string.IsNullOrEmpty(value)) return string.Empty;
            if (value.StartsWith("b64:", StringComparison.Ordinal))
            {
                try
                {
                    return Encoding.UTF8.GetString(Convert.FromBase64String(value.Substring(4)));
                }
                catch
                {
                    return value;
                }
            }
            return value;
        }

        public static bool PortOpen(int port, int timeoutMs)
        {
            return TcpReachable("127.0.0.1", port, timeoutMs);
        }

        /// <summary>هل يمكن فتح اتصال TCP بالمضيف والمنفذ؟ (منفذ قاعدة الجهاز الرئيسي)</summary>
        public static bool TcpReachable(string host, int port, int timeoutMs)
        {
            try
            {
                using (TcpClient client = new TcpClient())
                {
                    IAsyncResult result = client.BeginConnect(host, port, null, null);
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

        /// <summary>عنوان IPv4 الذي يستخدمه ويندوز للوصول إلى الشبكة المحلية.</summary>
        public static string LocalIPv4Address()
        {
            try
            {
                // UDP Connect يختار بطاقة المسار الافتراضي دون إرسال بيانات فعلية.
                using (UdpClient client = new UdpClient())
                {
                    client.Connect("192.0.2.1", 9);
                    IPAddress address = ((IPEndPoint)client.Client.LocalEndPoint).Address;
                    if (address != null && address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(address))
                    {
                        string value = address.ToString();
                        if (!value.StartsWith("169.254.", StringComparison.Ordinal)) return value;
                    }
                }
            }
            catch { }

            try
            {
                foreach (IPAddress address in Dns.GetHostAddresses(Dns.GetHostName()))
                {
                    if (address.AddressFamily != AddressFamily.InterNetwork || IPAddress.IsLoopback(address)) continue;
                    string value = address.ToString();
                    if (!value.StartsWith("169.254.", StringComparison.Ordinal)) return value;
                }
            }
            catch { }
            return string.Empty;
        }

        public static int FindFreePort(int start)
        {
            for (int port = start; port < start + 80; port++)
            {
                TcpListener listener = null;
                try
                {
                    listener = new TcpListener(IPAddress.Loopback, port);
                    listener.Start();
                    listener.Stop();
                    return port;
                }
                catch
                {
                    if (listener != null)
                    {
                        try { listener.Stop(); } catch { }
                    }
                }
            }
            return start;
        }

        public static string ReadText(string path)
        {
            try
            {
                if (!File.Exists(path)) return string.Empty;
                return File.ReadAllText(path, Encoding.UTF8).Trim();
            }
            catch
            {
                return string.Empty;
            }
        }
    }

    internal static class Paths
    {
        public static string ExePath;
        public static string ExeDir;
        public static string PayloadDir;
        public static bool IsUsb;
        public static string InstallRoot;
        public static string AppDir;
        public static string MysqlDir;
        public static string DataDir;
        public static string LogsDir;
        public static string IniFile;
        public static string StateFile;
        public static string RootCnf;
        public static string InstalledVersionFile;
        public static string AppExe;
        public static string SchemaFile;
        public static string InstalledLauncher;
        public static string UsbSerialFile;
        public static string UsbBindingFile;
        public static string InstallBindingFile;
        public static string RoleFile;
        public static string ClientConfigFile;
        public static string InstallRoleFile;
        public static string InstallClientConfigFile;

        static Paths()
        {
            ExePath = Process.GetCurrentProcess().MainModule.FileName;
            ExeDir = Path.GetDirectoryName(ExePath);
            PayloadDir = Path.Combine(ExeDir, "payload");
            IsUsb = File.Exists(Path.Combine(PayloadDir, "app.zip"));

            string overrideDir = Environment.GetEnvironmentVariable("VEXNAR_INSTALL_DIR");
            if (!string.IsNullOrEmpty(overrideDir))
            {
                InstallRoot = overrideDir;
            }
            else
            {
                InstallRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Vexnar");
            }
            Apply();
        }

        private static void Apply()
        {
            AppDir = Path.Combine(InstallRoot, "app");
            MysqlDir = Path.Combine(InstallRoot, "mysql");
            DataDir = Path.Combine(InstallRoot, "data");
            LogsDir = Path.Combine(InstallRoot, "logs");
            IniFile = Path.Combine(InstallRoot, "my.ini");
            StateFile = Path.Combine(InstallRoot, "install-state.json");
            RootCnf = Path.Combine(InstallRoot, "root.cnf");
            InstalledVersionFile = Path.Combine(InstallRoot, "version.txt");
            InstalledLauncher = Path.Combine(InstallRoot, "Vexnar.exe");
            AppExe = Path.Combine(AppDir, "Vexnar.exe");
            SchemaFile = Path.Combine(InstallRoot, "schema.sql");
            UsbSerialFile = Path.Combine(ExeDir, DeviceBinding.SerialFileName);
            UsbBindingFile = Path.Combine(ExeDir, DeviceBinding.UsbBindingFileName);
            InstallBindingFile = Path.Combine(InstallRoot, DeviceBinding.BindingFileName);

            // دور النسخة: خادم (قاعدة محلية) أو عميل (قاعدة على الجهاز الرئيسي).
            // role.txt وclient.json يُقرآن من الفلاشة قبل التثبيت، ثم من جذر التثبيت بعدها.
            RoleFile = Path.Combine(ExeDir, "role.txt");
            ClientConfigFile = Path.Combine(ExeDir, "client.json");
            InstallRoleFile = Path.Combine(InstallRoot, "role.txt");
            InstallClientConfigFile = Path.Combine(InstallRoot, "client.json");
        }

        public static void Prepare()
        {
            Directory.CreateDirectory(InstallRoot);

            // MySQL على ويندوز يفشل إذا احتوى المسار حروفًا غير لاتينية.
            // نستخدم الاسم القصير (8.3) وإن لم يوجد ننتقل إلى C:\Users\Public.
            if (!Util.IsAscii(InstallRoot) && !Util.IsAscii(Util.ShortPath(InstallRoot)))
            {
                string publicRoot = Environment.GetEnvironmentVariable("PUBLIC");
                if (!string.IsNullOrEmpty(publicRoot))
                {
                    string alternative = Path.Combine(publicRoot, "Vexnar");
                    try
                    {
                        Directory.CreateDirectory(alternative);
                        if (Util.IsAscii(Util.ShortPath(alternative)))
                        {
                            Log.Write("المسار المحلي يحتوي حروفًا غير لاتينية، تم التحويل إلى: " + alternative);
                            InstallRoot = alternative;
                            Apply();
                        }
                    }
                    catch
                    {
                    }
                }
            }

            Directory.CreateDirectory(LogsDir);
            Directory.CreateDirectory(DataDir);
        }
    }

    internal static class Zip
    {
        public static void Extract(string zipPath, string destination, Action<long> progress)
        {
            Directory.CreateDirectory(destination);
            using (ZipArchive archive = ZipFile.OpenRead(zipPath))
            {
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    if (string.IsNullOrEmpty(entry.Name)) continue;
                    string target = Path.Combine(destination, entry.FullName.Replace('/', '\\'));
                    string directory = Path.GetDirectoryName(target);
                    if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
                    if (File.Exists(target))
                    {
                        try { File.SetAttributes(target, FileAttributes.Normal); } catch { }
                    }
                    entry.ExtractToFile(target, true);
                    if (progress != null) progress(entry.Length);
                }
            }
        }
    }

    internal class RunResult
    {
        public int ExitCode;
        public string Output = string.Empty;
    }

    internal static class Tool
    {
        public static RunResult Run(string exe, string arguments, string workingDirectory, string stdinFile, int timeoutMs)
        {
            RunResult result = new RunResult();
            StringBuilder output = new StringBuilder();
            ProcessStartInfo info = new ProcessStartInfo(exe, arguments);
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.RedirectStandardInput = true;
            info.StandardOutputEncoding = Encoding.UTF8;
            info.StandardErrorEncoding = Encoding.UTF8;
            if (!string.IsNullOrEmpty(workingDirectory)) info.WorkingDirectory = workingDirectory;

            using (Process process = new Process())
            {
                process.StartInfo = info;
                process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) { lock (output) { output.AppendLine(e.Data); } }
                };
                process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) { lock (output) { output.AppendLine(e.Data); } }
                };

                process.Start();
                process.BeginOutputReadLine();
                process.BeginErrorReadLine();

                try
                {
                    if (!string.IsNullOrEmpty(stdinFile) && File.Exists(stdinFile))
                    {
                        byte[] content = File.ReadAllBytes(stdinFile);
                        process.StandardInput.BaseStream.Write(content, 0, content.Length);
                        process.StandardInput.BaseStream.Flush();
                    }
                }
                catch
                {
                }

                try { process.StandardInput.Close(); } catch { }

                if (!process.WaitForExit(timeoutMs))
                {
                    try { process.Kill(); } catch { }
                    result.ExitCode = -999;
                }
                else
                {
                    result.ExitCode = process.ExitCode;
                }
                try { process.WaitForExit(5000); } catch { }
                lock (output) { result.Output = output.ToString(); }
            }
            return result;
        }
    }

    internal class InstallState
    {
        public bool initialized { get; set; }
        public string dbUser { get; set; }
        public string dbPassword { get; set; }
        public string rootPassword { get; set; }
        public int lastPort { get; set; }
        // مستخدم شبكة المحل (للعميل) وكلمة مروره.
        public string lanUser { get; set; }
        public string lanPassword { get; set; }
        public bool lanUserReady { get; set; }
        public bool lanConfigured { get; set; }

        public static InstallState Load()
        {
            try
            {
                if (File.Exists(Paths.StateFile))
                {
                    JavaScriptSerializer serializer = new JavaScriptSerializer();
                    InstallState state = serializer.Deserialize<InstallState>(File.ReadAllText(Paths.StateFile, Encoding.UTF8));
                    if (state != null) return state;
                }
            }
            catch
            {
            }
            return new InstallState();
        }

        public void Save()
        {
            try
            {
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                File.WriteAllText(Paths.StateFile, serializer.Serialize(this), new UTF8Encoding(false));
            }
            catch (Exception ex)
            {
                Log.Write("تعذر حفظ install-state: " + ex.Message);
            }
        }
    }

    /// <summary>
    /// دور هذه النسخة: خادم (قاعدة البيانات على هذا الجهاز) أو عميل
    /// (قاعدة البيانات على الجهاز الرئيسي في المحل نفسه).
    ///
    /// الدور يُحدَّد من role.txt في جذر الفلاشة/التثبيت:
    ///   server = النسخة التقليدية (افتراضي عند غياب الملف).
    ///   client = برنامج سطح مكتب كامل بلا MySQL محلي، يتصل بخادم المحل.
    /// وجود client.json وحده كافٍ لاعتبار النسخة عميلا (توافق مع الإصدارات السابقة).
    /// </summary>
    internal static class Deployment
    {
        public const string ServerRole = "server";
        public const string ClientRole = "client";
        private static int _dualUsbClient = -1;

        /// <summary>يثبت دور الجهاز الحالي وفق بصمتيه المحفوظتين في الفلاشة الثنائية.</summary>
        public static void ConfigureDualUsb(bool dual, bool client)
        {
            _dualUsbClient = dual ? (client ? 1 : 0) : -1;
        }

        public static bool IsDualUsb()
        {
            return Paths.IsUsb && _dualUsbClient >= 0;
        }

        public static bool IsClient()
        {
            if (IsDualUsb()) return _dualUsbClient == 1;
            string roleFile = Paths.InstallRoleFile;
            if (Paths.IsUsb) roleFile = Paths.RoleFile;

            string role = Util.ReadText(roleFile).Trim().ToLowerInvariant();
            if (role == ClientRole) return true;
            if (role == ServerRole) return false;

            // لا role.txt: نعتمد على وجود ملف إعداد العميل.
            string configFile = Paths.IsUsb ? Paths.ClientConfigFile : Paths.InstallClientConfigFile;
            return File.Exists(configFile);
        }

        /// <summary>مسار client.json الصالح: الفلاشة قبل التثبيت، وجذر التثبيت بعده.</summary>
        public static string ResolveClientConfigFile()
        {
            if (Paths.IsUsb && File.Exists(Paths.ClientConfigFile)) return Paths.ClientConfigFile;
            if (File.Exists(Paths.InstallClientConfigFile)) return Paths.InstallClientConfigFile;
            if (File.Exists(Paths.ClientConfigFile)) return Paths.ClientConfigFile;
            return string.Empty;
        }

        /// <summary>يكتب ملف الدور وملف العميل في جذر التثبيت بعد نجاح نسخ البرنامج.</summary>
        public static void SaveInstalledRole(bool client)
        {
            File.WriteAllText(Paths.InstallRoleFile, client ? ClientRole : ServerRole, Encoding.ASCII);
            if (!client)
            {
                try { if (File.Exists(Paths.InstallClientConfigFile)) File.Delete(Paths.InstallClientConfigFile); } catch { }
                return;
            }
            string source = ResolveClientConfigFile();
            if (!string.IsNullOrEmpty(source))
            {
                File.Copy(source, Paths.InstallClientConfigFile, true);
            }
        }
    }

    /// <summary>إعداد الاتصال بالجهاز الرئيسي، يُنشأ على الخادم ويُنسخ إلى فلاشة العميل.</summary>
    internal class ClientConfig
    {
        public string server { get; set; }
        public int port { get; set; }
        public string database { get; set; }
        public string user { get; set; }
        public string password { get; set; }
        public string shop { get; set; }

        public static ClientConfig Load(string path)
        {
            try
            {
                if (string.IsNullOrEmpty(path) || !File.Exists(path)) return null;
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                ClientConfig config = serializer.Deserialize<ClientConfig>(File.ReadAllText(path, Encoding.UTF8));
                if (config == null || string.IsNullOrEmpty(config.server)) return null;
                if (config.port <= 0 || config.port > 65535) return null;
                config.server = config.server.Trim();
                config.user = (config.user ?? string.Empty).Trim();
                config.password = Util.FromBase64(config.password ?? string.Empty);
                if (config.server.Length == 0 || config.user.Length == 0 || config.password.Length == 0) return null;
                if (string.IsNullOrEmpty(config.database)) config.database = "cosmetic_store";
                return config;
            }
            catch (Exception ex)
            {
                Log.Write("تعذر قراءة client.json: " + ex.Message);
                return null;
            }
        }

        /// <summary>يكتب اتصال العميل على الفلاشة نفسها بعد تجهيز مستخدم الشبكة على الرئيسي.</summary>
        public static bool ExportToUsb(InstallState state, int port, out string error)
        {
            error = string.Empty;
            string server = Util.LocalIPv4Address();
            if (server.Length == 0)
            {
                error = "تعذّر تحديد عنوان الجهاز الرئيسي في الشبكة.";
                return false;
            }
            if (!state.lanUserReady || string.IsNullOrEmpty(state.lanUser) || string.IsNullOrEmpty(state.lanPassword))
            {
                error = "مستخدم الشبكة المحلية غير جاهز بعد.";
                return false;
            }

            try
            {
                ClientConfig config = new ClientConfig();
                config.server = server;
                config.port = port;
                config.database = "cosmetic_store";
                config.user = state.lanUser;
                config.password = Util.Base64(state.lanPassword);
                string json = new JavaScriptSerializer().Serialize(config);
                string temp = Paths.ClientConfigFile + ".tmp";
                File.WriteAllText(temp, json, new UTF8Encoding(false));
                if (File.Exists(Paths.ClientConfigFile)) File.Delete(Paths.ClientConfigFile);
                File.Move(temp, Paths.ClientConfigFile);
                Log.Write("تم تحديث اتصال العميل على الفلاشة | server=" + server + ":" + port);
                return true;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return false;
            }
        }
    }

    internal static class AppSettings
    {
        public static string AppDataFile
        {
            get
            {
                return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Vexnar", "settings.json");
            }
        }

        public static string ProgramDataFile
        {
            get
            {
                return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Vexnar", "settings.json");
            }
        }

        public static Dictionary<string, object> Read(string path)
        {
            try
            {
                if (File.Exists(path))
                {
                    JavaScriptSerializer serializer = new JavaScriptSerializer();
                    Dictionary<string, object> values = serializer.Deserialize<Dictionary<string, object>>(File.ReadAllText(path, Encoding.UTF8));
                    if (values != null) return values;
                }
            }
            catch
            {
            }
            return new Dictionary<string, object>();
        }

        public static void Write(string path, Dictionary<string, object> values)
        {
            string directory = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
            JavaScriptSerializer serializer = new JavaScriptSerializer();
            File.WriteAllText(path, serializer.Serialize(values), new UTF8Encoding(false));
        }

        public static int GetInt(Dictionary<string, object> values, string key, int fallback)
        {
            object raw;
            if (values != null && values.TryGetValue(key, out raw) && raw != null)
            {
                try { return Convert.ToInt32(raw, CultureInfo.InvariantCulture); }
                catch { }
                try { return (int)Math.Round(double.Parse(Convert.ToString(raw, CultureInfo.InvariantCulture), CultureInfo.InvariantCulture)); }
                catch { }
            }
            return fallback;
        }

        public static string GetString(Dictionary<string, object> values, string key)
        {
            object raw;
            if (values != null && values.TryGetValue(key, out raw) && raw != null)
            {
                return Convert.ToString(raw, CultureInfo.InvariantCulture);
            }
            return string.Empty;
        }

        public static void ApplyConnection(int port, InstallState state)
        {
            Dictionary<string, object> values = Read(AppDataFile);
            values["dbHost"] = "127.0.0.1";
            values["dbPort"] = port;
            values["dbName"] = "cosmetic_store";
            values["dbUser"] = state.dbUser;
            values["dbPassword"] = Util.Base64(state.dbPassword);
            values["dbRootPassword"] = Util.Base64(state.rootPassword);
            values["dbRootPasswordSet"] = true;
            values["deviceRole"] = Deployment.ServerRole;
            if (!values.ContainsKey("language")) values["language"] = "ar";
            Write(AppDataFile, values);
        }

        /// <summary>يكتب اتصال العميل بقاعدة الجهاز الرئيسي (لا MySQL محلي).</summary>
        public static void ApplyClientConnection(ClientConfig config)
        {
            Dictionary<string, object> values = Read(AppDataFile);
            values["dbHost"] = config.server;
            values["dbPort"] = config.port;
            values["dbName"] = config.database;
            values["dbUser"] = config.user;
            values["dbPassword"] = Util.Base64(config.password);
            // لا كلمة مرور root على العميل؛ قاعدة البيانات ليست على هذا الجهاز.
            values.Remove("dbRootPassword");
            values["dbRootPasswordSet"] = false;
            values["deviceRole"] = Deployment.ClientRole;
            if (!string.IsNullOrEmpty(config.shop)) values["shopName"] = config.shop;
            if (!values.ContainsKey("language")) values["language"] = "ar";
            Write(AppDataFile, values);
        }
    }

    internal static class MySql
    {
        private const string DatabaseName = "cosmetic_store";

        public static void WriteIni(int port, string bindAddress)
        {
            string basedir = Util.ShortPath(Paths.MysqlDir).Replace('\\', '/');
            string datadir = Util.ShortPath(Paths.DataDir).Replace('\\', '/');
            string errorLog = Path.Combine(Paths.LogsDir, "mysql-error.log").Replace('\\', '/');
            string separator = Environment.NewLine;
            StringBuilder builder = new StringBuilder();
            builder.AppendLine("[mysqld]");
            builder.AppendLine("basedir=" + basedir);
            builder.AppendLine("datadir=" + datadir);
            builder.AppendLine("port=" + port.ToString(CultureInfo.InvariantCulture));
            // الخادم الرئيسي يقبل اتصال العميل من الشبكة المحلية (جدار الحماية يحصره فيها).
            builder.AppendLine("bind-address=" + (string.IsNullOrEmpty(bindAddress) ? "127.0.0.1" : bindAddress));
            builder.AppendLine("skip-log-bin");
            builder.AppendLine("performance_schema=OFF");
            builder.AppendLine("mysqlx=0");
            builder.AppendLine("shared-memory=OFF");
            builder.AppendLine("max_connections=64");
            builder.AppendLine("innodb_buffer_pool_size=96M");
            builder.AppendLine("character-set-server=utf8mb4");
            builder.AppendLine("collation-server=utf8mb4_unicode_ci");
            builder.AppendLine("log-error=" + errorLog);
            File.WriteAllText(Paths.IniFile, builder.ToString(), Encoding.ASCII);
            if (separator.Length == 0) Log.Write("ini written");
        }

        public static Process Start(int port)
        {
            string mysqld = Path.Combine(Paths.MysqlDir, "bin", "mysqld.exe");
            if (!File.Exists(mysqld))
            {
                throw new FileNotFoundException("mysqld.exe غير موجود: " + mysqld);
            }
            ProcessStartInfo info = new ProcessStartInfo(mysqld);
            info.Arguments = "--defaults-file=\"" + Util.ShortPath(Paths.IniFile) + "\"";
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.WorkingDirectory = Path.Combine(Paths.MysqlDir, "bin");
            return Process.Start(info);
        }

        public static bool WaitReady(Process process, int port, int seconds)
        {
            for (int i = 0; i < seconds; i++)
            {
                if (process != null && process.HasExited)
                {
                    Log.Write("mysqld انتهى مبكرًا، رمز الخروج: " + process.ExitCode);
                    return false;
                }
                if (Util.PortOpen(port, 400)) return true;
                System.Threading.Thread.Sleep(1000);
            }
            return false;
        }

        public static RunResult RunSql(int port, string cnfFile, string database, string stdinFile, int timeoutMs)
        {
            string mysql = Path.Combine(Paths.MysqlDir, "bin", "mysql.exe");
            StringBuilder arguments = new StringBuilder();
            if (!string.IsNullOrEmpty(cnfFile))
            {
                arguments.Append("--defaults-extra-file=\"").Append(Util.ShortPath(cnfFile)).Append("\" ");
            }
            else
            {
                arguments.Append("-u root ");
            }
            arguments.Append("-h 127.0.0.1 -P ").Append(port.ToString(CultureInfo.InvariantCulture));
            arguments.Append(" --default-character-set=utf8mb4 --connect-timeout=10");
            if (!string.IsNullOrEmpty(database)) arguments.Append(" ").Append(database);
            return Tool.Run(mysql, arguments.ToString(), Path.Combine(Paths.MysqlDir, "bin"), stdinFile, timeoutMs);
        }

        public static bool RootLoginWorks(int port)
        {
            if (!File.Exists(Paths.RootCnf)) return false;
            RunResult result = RunSql(port, Paths.RootCnf, null, null, 15000);
            return result.ExitCode == 0;
        }

        public static void WriteRootCnf(int port, string rootPassword)
        {
            StringBuilder builder = new StringBuilder();
            builder.AppendLine("[client]");
            builder.AppendLine("user=root");
            builder.AppendLine("password=" + rootPassword);
            builder.AppendLine("host=127.0.0.1");
            builder.AppendLine("port=" + port.ToString(CultureInfo.InvariantCulture));
            File.WriteAllText(Paths.RootCnf, builder.ToString(), Encoding.ASCII);
        }

        public static bool TableExists(int port)
        {
            string sql = "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='" + DatabaseName + "' AND table_name='users';";
            string file = Path.Combine(Paths.InstallRoot, "check-table.sql");
            File.WriteAllText(file, sql, new UTF8Encoding(false));
            RunResult result = RunSql(port, Paths.RootCnf, null, file, 20000);
            try { File.Delete(file); } catch { }
            if (result.ExitCode != 0) return false;
            return result.Output.Trim().EndsWith("1");
        }

        public static void Shutdown(int port, Process process)
        {
            try
            {
                string admin = Path.Combine(Paths.MysqlDir, "bin", "mysqladmin.exe");
                if (File.Exists(admin) && File.Exists(Paths.RootCnf))
                {
                    string arguments = "--defaults-extra-file=\"" + Util.ShortPath(Paths.RootCnf) + "\" shutdown";
                    Tool.Run(admin, arguments, Path.Combine(Paths.MysqlDir, "bin"), null, 30000);
                }
            }
            catch (Exception ex)
            {
                Log.Write("فشل إيقاف MySQL بلطف: " + ex.Message);
            }

            if (process != null)
            {
                try
                {
                    if (!process.HasExited) process.WaitForExit(15000);
                }
                catch
                {
                }
                try
                {
                    if (!process.HasExited) process.Kill();
                }
                catch
                {
                }
            }
        }

        public static bool InitializeDataDir(int timeoutMs)
        {
            try
            {
                if (Directory.Exists(Paths.DataDir))
                {
                    Directory.Delete(Paths.DataDir, true);
                }
                Directory.CreateDirectory(Paths.DataDir);
                string mysqld = Path.Combine(Paths.MysqlDir, "bin", "mysqld.exe");
                string arguments = "--defaults-file=\"" + Util.ShortPath(Paths.IniFile) + "\" --initialize-insecure";
                RunResult result = Tool.Run(mysqld, arguments, Path.Combine(Paths.MysqlDir, "bin"), null, timeoutMs);
                Log.Write("initialize-insecure exit=" + result.ExitCode + " " + result.Output);
                return result.ExitCode == 0;
            }
            catch (Exception ex)
            {
                Log.Write("فشل initialize-insecure: " + ex.Message);
                return false;
            }
        }
    }

    /// <summary>
    /// قاعدة جدار حماية ويندوز لمنفذ قاعدة البيانات على الجهاز الرئيسي.
    /// محصورة بالشبكة المحلية (remoteip=localsubnet) وبمدى المنافذ الذي يستخدمه
    /// المشغّل (3307 وما بعده)، ولا تُفتح للإنترنت.
    /// الإضافة تحتاج موافقة UAC واحدة (تُطلب مرة واحدة عند تجهيز الخادم).
    /// </summary>
    internal static class Firewall
    {
        private const string RuleName = "Vexnar-DB";
        private const int FirstPort = 3307;
        private const int LastPort = 3386;

        public static bool RuleExists()
        {
            try
            {
                ProcessStartInfo info = new ProcessStartInfo("netsh", "advfirewall firewall show rule name=" + RuleName);
                info.UseShellExecute = false;
                info.CreateNoWindow = true;
                info.RedirectStandardOutput = true;
                info.RedirectStandardError = true;
                using (Process process = Process.Start(info))
                {
                    string output = process.StandardOutput.ReadToEnd();
                    process.WaitForExit(8000);
                    return output.IndexOf(RuleName, StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch
            {
                return false;
            }
        }

        /// <summary>يضيف القاعدة بموافقة UAC. يعيد true إذا صارت موجودة.</summary>
        public static bool AllowDatabase()
        {
            if (RuleExists()) return true;
            if (Environment.GetEnvironmentVariable("VEXNAR_NO_FIREWALL") == "1")
            {
                Log.Write("تخطي قاعدة جدار الحماية (وضع الاختبار)");
                return true;
            }

            try
            {
                string arguments = "advfirewall firewall add rule name=" + RuleName +
                    " dir=in action=allow protocol=TCP localport=" + FirstPort + "-" + LastPort +
                    " remoteip=localsubnet profile=any enable=yes";
                ProcessStartInfo info = new ProcessStartInfo("netsh", arguments);
                info.UseShellExecute = true;
                info.Verb = "runas";
                info.WindowStyle = ProcessWindowStyle.Hidden;
                using (Process process = Process.Start(info))
                {
                    if (process != null) process.WaitForExit(90000);
                }
            }
            catch (Exception ex)
            {
                Log.Write("تعذر إضافة قاعدة جدار الحماية (UAC مرفوض؟): " + ex.Message);
            }

            bool exists = RuleExists();
            Log.Write("قاعدة جدار حماية قاعدة البيانات " + RuleName + ": " + (exists ? "موجودة" : "غير مضافة"));
            return exists;
        }
    }

    internal static class Shortcut
    {
        public static void Create(string linkPath, string target, string workingDirectory, string iconPath)
        {
            object shellLink = null;
            try
            {
                shellLink = new ShellLink();
                ((IShellLinkW)shellLink).SetPath(target);
                ((IShellLinkW)shellLink).SetWorkingDirectory(workingDirectory);
                ((IShellLinkW)shellLink).SetArguments(string.Empty);
                ((IShellLinkW)shellLink).SetDescription("Vexnar - برنامج إدارة المحلات");
                ((IShellLinkW)shellLink).SetIconLocation(iconPath, 0);
                ((IPersistFile)shellLink).Save(linkPath, true);
            }
            catch (Exception ex)
            {
                Log.Write("تعذر إنشاء الاختصار " + linkPath + ": " + ex.Message);
            }
            finally
            {
                if (shellLink != null && Marshal.IsComObject(shellLink)) Marshal.ReleaseComObject(shellLink);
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
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, int dwReserved);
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
}
