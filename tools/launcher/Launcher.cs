using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace VexnarLauncher
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            try
            {
                Paths.Prepare();
            }
            catch (Exception ex)
            {
                ShowError("تعذر تجهيز مجلد البرنامج:\n" + Paths.InstallRoot + "\n\n" + ex.Message);
                return 2;
            }

            Log.Init(Paths.LogsDir);
            Log.Write("بدء المشغّل | USB=" + Paths.IsUsb + " | install=" + Paths.InstallRoot + " | exe=" + Paths.ExePath);

            bool createdNew;
            using (Mutex mutex = new Mutex(true, "Global\\VexnarLauncher", out createdNew))
            {
                if (!createdNew)
                {
                    Log.Write("نسخة أخرى من المشغّل تعمل — خروج");
                    return 0;
                }

                try
                {
                    if (!Paths.IsUsb && !File.Exists(Paths.AppExe))
                    {
                        ShowError("لم يتم العثور على نسخة Vexnar المثبتة.\n\nشغّل Vexnar.exe من فلاشة Vexnar أولًا.");
                        return 3;
                    }

                    // سكربتات الاختبار تشغّل النسخة من مجلد مؤقت عبر VEXNAR_INSTALL_DIR
                    bool testMode = !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("VEXNAR_INSTALL_DIR"));

#if TRIAL
                    return RunTrial(Paths.IsUsb, testMode);
#else
                    // نسخة كاملة فوق تثبيت تجريبي: تثبيت كامل جديد (مسح التجربة أولًا كما اختار المستخدم).
                    if (Trial.ReadEdition(Paths.InstallRoot) == "trial")
                    {
                        if (IsAppRunning())
                        {
                            ShowError("أغلق النسخة التجريبية من Vexnar أولًا ثم أعد المحاولة.");
                            return 12;
                        }
                        string resetError;
                        if (!Trial.ResetTrialInstall(out resetError))
                        {
                            Log.Write("تعذر حذف تثبيت النسخة التجريبية: " + resetError);
                            ShowError(resetError);
                            return 13;
                        }
                        Log.Write("حُذف تثبيت النسخة التجريبية استعدادًا لتثبيت النسخة الكاملة");
                    }

                    if (Paths.IsUsb)
                    {
                        string serial;
                        bool portable;
                        bool dual;
                        bool dualClient;
                        DeviceBinding.State state = DeviceBinding.ValidateUsb(out serial, out portable, out dual, out dualClient);
                        if (state != DeviceBinding.State.Ok)
                        {
                            Log.Write("رُفضت الفلاشة: " + state);
                            ShowError(DeviceBinding.Message(state));
                            return 5;
                        }

                        // في الفلاشة الثنائية يحدد الربط الدور تلقائيًا، لا role.txt القابل للتغيير.
                        Deployment.ConfigureDualUsb(dual, dualClient);
                        if (Installer.NeedsInstall())
                        {
                            if (!Installer.Run()) return 4;
                        }

                        // يُحفظ أي ربط ناقص حتى عندما تكون أحدث نسخة مثبتة مسبقًا.
                        string bindWarning;
                        bool usbClient = Deployment.IsClient();
                        if (!DeviceBinding.Bind(serial, portable, usbClient, out bindWarning))
                        {
                            Log.Write("فشل ربط الفلاشة بالجهاز: " + bindWarning);
                            ShowError(bindWarning);
                            return 6;
                        }
                        if (bindWarning.Length > 0)
                        {
                            Log.Write("تحذير ربط الفلاشة: " + bindWarning);
                        }
                        Log.Write(portable
                            ? "ربط محلي فقط (فلاشة محمولة) | serial=" + serial
                            : "رُبطت النسخة بالجهاز الحالي | serial=" + serial);

                        // تحديث دور النسخة من الفلاشة حتى لو كان البرنامج مثبتا سابقا.
                        Deployment.SaveInstalledRole(usbClient);
                        Log.Write("دور الفلاشة: " + (usbClient ? "عميل" : "خادم") + (dual ? " | فلاشة ثنائية" : string.Empty));
                    }
                    else if (!testMode)
                    {
                        string bindingMessage;
                        if (!DeviceBinding.ValidateInstall(out bindingMessage))
                        {
                            Log.Write("رُفض تشغيل النسخة المثبتة: " + bindingMessage);
                            ShowError(bindingMessage);
                            return 7;
                        }
                    }
                    else if (!File.Exists(Paths.InstallBindingFile))
                    {
                        Log.Write("وضع الاختبار: كتابة ربط محلي للجهاز الحالي");
                        DeviceBinding.BindLocal();
                    }

                    if (IsAppRunning())
                    {
                        Log.Write("التطبيق يعمل بالفعل — خروج");
                        return 0;
                    }

                    return RuntimeRunner.Run();
#endif
                }
                catch (Exception ex)
                {
                    Log.Write("خطأ غير متوقع: " + ex);
                    ShowError("حدث خطأ غير متوقع.\n\n" + ex.Message + "\n\nالسجل:\n" + Path.Combine(Paths.LogsDir, "launcher.log"));
                    return 9;
                }
            }
        }

        public static bool IsAppRunning()
        {
            try
            {
                string target = Path.GetFullPath(Paths.AppExe).ToLowerInvariant();
                Process[] processes = Process.GetProcessesByName("Vexnar");
                foreach (Process process in processes)
                {
                    try
                    {
                        string file = process.MainModule.FileName;
                        if (file != null && Path.GetFullPath(file).ToLowerInvariant() == target) return true;
                    }
                    catch
                    {
                    }
                    finally
                    {
                        try { process.Dispose(); } catch { }
                    }
                }
            }
            catch
            {
            }
            return false;
        }

        public static void ShowError(string message)
        {
            try
            {
                MessageBox.Show(
                    message,
                    "Vexnar",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error,
                    MessageBoxDefaultButton.Button1,
                    MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
            }
            catch
            {
            }
        }

#if TRIAL
        /// <summary>مسار النسخة التجريبية (يوم واحد) بلا فحص فلاشة؛ يسجّل/يتحقق مع الخادم ثم يثبّت أو يشغّل.</summary>
        private static int RunTrial(bool fromPackage, bool testMode)
        {
            if (fromPackage)
            {
                bool installed = File.Exists(Paths.AppExe);
                string edition = Trial.ReadEdition(Paths.InstallRoot);
                if (installed && edition == "full")
                {
                    ShowError("النسخة الكاملة من Vexnar مثبتة بالفعل على هذا الحاسوب.\nشغّل Vexnar من اختصار سطح المكتب.");
                    return 10;
                }

                // الخادم هو المرجع: يسجّل أول تجربة لهذا الحاسوب ويعيد نفس التصريح دائمًا.
                // إن انقطع الإنترنت يكمل بالتصريح المحلي الصالح فقط.
                Log.Write("التحقق من تجربة هذا الحاسوب مع الخادم");
                Trial.Status status = Trial.SyncOnLaunch();
                if (status.Problem != Trial.State.Ok)
                {
                    Log.Write("رُفض تشغيل التجربة: " + status.Problem);
                    if (Trial.ShowBlockedDialog(status.Problem)) OpenOrderPage();
                    return 11;
                }

                if (!installed || edition != "trial" || Installer.NeedsInstall())
                {
                    if (!Installer.Run()) return 4;
                    Trial.WriteEdition("trial");
                    string ignoredBinding;
                    if (!DeviceBinding.ValidateInstall(out ignoredBinding)) DeviceBinding.BindLocal();
                    // Installer قد ينشئ مجلد التثبيت من جديد؛ نعيد كتابة النسخ الأربع بعدها.
                    if (status.Record != null) Trial.SaveAll(status.Record);
                }
                else
                {
                    Trial.WriteEdition("trial");
                    Log.Write("نسخة تجريبية مثبتة مسبقًا — التصريح صالح");
                }
                Trial.TouchLastSeen();
            }
            else
            {
                if (Trial.ReadEdition(Paths.InstallRoot) != "trial")
                {
                    ShowError("النسخة الكاملة من Vexnar مثبتة بالفعل على هذا الحاسوب.\nشغّل Vexnar من اختصار سطح المكتب.");
                    return 10;
                }
                if (!testMode)
                {
                    string bindingMessage;
                    if (!DeviceBinding.ValidateInstall(out bindingMessage))
                    {
                        Log.Write("رُفض تشغيل النسخة التجريبية: " + bindingMessage);
                        ShowError(bindingMessage);
                        return 7;
                    }
                }
                else if (!File.Exists(Paths.InstallBindingFile))
                {
                    DeviceBinding.BindLocal();
                }
                Trial.Status status = Trial.SyncOnLaunch();
                if (status.Problem != Trial.State.Ok)
                {
                    Log.Write("رُفض تشغيل التجربة: " + status.Problem);
                    if (Trial.ShowBlockedDialog(status.Problem)) OpenOrderPage();
                    return 11;
                }
                Trial.TouchLastSeen();
            }

            if (IsAppRunning())
            {
                Log.Write("التطبيق يعمل بالفعل — خروج");
                return 0;
            }
            return RuntimeRunner.Run();
        }

        private static void OpenOrderPage()
        {
            try { Process.Start(new ProcessStartInfo(Trial.OrderUrl) { UseShellExecute = true }); } catch { }
        }
#endif
    }

    internal class ProgressForm : Form
    {
        private readonly Label _status;
        private readonly ProgressBar _bar;

        public ProgressForm()
        {
            Text = "Vexnar";
            RightToLeft = RightToLeft.Yes;
            RightToLeftLayout = true;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            StartPosition = FormStartPosition.CenterScreen;
            MaximizeBox = false;
            MinimizeBox = false;
            ControlBox = false;
            ClientSize = new Size(480, 176);
            BackColor = Color.FromArgb(246, 248, 252);
            Font = new Font("Segoe UI", 9F);

            Label title = new Label();
            title.Text = "Vexnar";
            title.Font = new Font("Segoe UI", 16F, FontStyle.Bold);
            title.ForeColor = Color.FromArgb(21, 91, 181);
            title.AutoSize = true;
            title.Location = new Point(24, 18);
            Controls.Add(title);

            _status = new Label();
            _status.Text = "جارٍ التجهيز...";
            _status.AutoSize = false;
            _status.Location = new Point(24, 66);
            _status.Size = new Size(432, 26);
            Controls.Add(_status);

            _bar = new ProgressBar();
            _bar.Location = new Point(24, 100);
            _bar.Size = new Size(432, 18);
            _bar.Style = ProgressBarStyle.Marquee;
            _bar.MarqueeAnimationSpeed = 30;
            Controls.Add(_bar);

            Label hint = new Label();
            hint.Text = "قد يستغرق التجهيز دقيقة واحدة في المرة الأولى.";
            hint.ForeColor = Color.FromArgb(107, 118, 136);
            hint.AutoSize = false;
            hint.Location = new Point(24, 130);
            hint.Size = new Size(432, 20);
            Controls.Add(hint);
        }

        public void SetStatus(string text)
        {
            _status.Text = text;
            Application.DoEvents();
        }

        public void SetPercent(int percent)
        {
            if (percent < 0)
            {
                _bar.Style = ProgressBarStyle.Marquee;
            }
            else
            {
                _bar.Style = ProgressBarStyle.Continuous;
                _bar.Value = Math.Max(0, Math.Min(100, percent));
            }
            Application.DoEvents();
        }
    }

    internal static class Installer
    {
        public static bool NeedsInstall()
        {
            if (!File.Exists(Paths.AppExe)) return true;
            string payloadVersion = Util.ReadText(Path.Combine(Paths.PayloadDir, "version.txt"));
            string installedVersion = Util.ReadText(Paths.InstalledVersionFile);
            if (string.IsNullOrEmpty(payloadVersion)) return false;
            return payloadVersion != installedVersion;
        }

        public static bool Run()
        {
            if (!CheckPrerequisites()) return false;

            bool success = false;
            using (ProgressForm form = new ProgressForm())
            {
                form.Shown += delegate
                {
                    try
                    {
                        DoInstall(form);
                        success = true;
                    }
                    catch (Exception ex)
                    {
                        Log.Write("فشل التجهيز: " + ex);
                        Program.ShowError("تعذر تجهيز Vexnar.\n\n" + ex.Message + "\n\nالسجل:\n" + Path.Combine(Paths.LogsDir, "launcher.log"));
                    }
                    finally
                    {
                        form.Close();
                    }
                };
                Application.Run(form);
            }
            Log.Write("انتهى التجهيز: " + success);
            return success;
        }

        private static bool CheckPrerequisites()
        {
            if (!Environment.Is64BitOperatingSystem)
            {
                Program.ShowError("يتطلب Vexnar نسخة ويندوز 64-bit.");
                return false;
            }
            if (Util.WindowsMajorVersion() < 10)
            {
                Program.ShowError("يتطلب Vexnar ويندوز 10 أو أحدث.");
                return false;
            }

            try
            {
                string root = Path.GetPathRoot(Paths.InstallRoot);
                DriveInfo drive = new DriveInfo(root);
                // العميل ينسخ البرنامج فقط (بلا MySQL ولا قاعدة)، فيكفيه 1.5GB.
                long required = Deployment.IsClient() ? 1536L * 1024 * 1024 : 3L * 1024 * 1024 * 1024;
                if (drive.AvailableFreeSpace < required)
                {
                    Program.ShowError("المساحة الحرة غير كافية على " + root + ".\nالمطلوب " + (Deployment.IsClient() ? "1.5GB" : "3GB") + " تقريبًا.");
                    return false;
                }
            }
            catch
            {
            }
            return true;
        }

        private static void DoInstall(ProgressForm form)
        {
            bool client = Deployment.IsClient();
            string appZip = Path.Combine(Paths.PayloadDir, "app.zip");
            string mysqlZip = Path.Combine(Paths.PayloadDir, "mysql.zip");
            string templateZip = Path.Combine(Paths.PayloadDir, "template.zip");
            string schema = Path.Combine(Paths.PayloadDir, "schema.sql");
            string versionFile = Path.Combine(Paths.PayloadDir, "version.txt");

            if (!File.Exists(appZip)) throw new FileNotFoundException("ملف البرنامج غير موجود في الحزمة: " + appZip);
            if (client && string.IsNullOrEmpty(Deployment.ResolveClientConfigFile()))
            {
                throw new FileNotFoundException("هذه فلاشة عميل بلا ملف اتصال client.json. جهّز الفلاشة من الجهاز الرئيسي.");
            }

            form.SetPercent(-1);
            form.SetStatus("تجهيز المجلدات...");
            Directory.CreateDirectory(Paths.AppDir);
            Directory.CreateDirectory(Paths.LogsDir);
            Directory.CreateDirectory(Paths.DataDir);

            long total = 0;
            using (ZipArchive archive = ZipFile.OpenRead(appZip))
            {
                foreach (ZipArchiveEntry entry in archive.Entries) total += entry.Length;
            }

            form.SetStatus("نسخ ملفات البرنامج...");
            long done = 0;
            DateTime lastUpdate = DateTime.MinValue;
            Zip.Extract(appZip, Paths.AppDir, delegate(long length)
            {
                done += length;
                if ((DateTime.Now - lastUpdate).TotalMilliseconds > 150)
                {
                    lastUpdate = DateTime.Now;
                    int percent = total > 0 ? (int)(done * 100 / total) : 0;
                    form.SetPercent(percent);
                    form.SetStatus("نسخ ملفات البرنامج... " + percent + "%");
                }
            });
            form.SetPercent(100);

            if (!client)
            {
                string mysqld = Path.Combine(Paths.MysqlDir, "bin", "mysqld.exe");
                if (!File.Exists(mysqld))
                {
                    form.SetPercent(-1);
                    form.SetStatus("تجهيز قاعدة البيانات...");
                    if (!File.Exists(mysqlZip)) throw new FileNotFoundException("ملف MySQL غير موجود في الحزمة: " + mysqlZip);
                    Zip.Extract(mysqlZip, Paths.InstallRoot, null);
                }

                if (!File.Exists(Path.Combine(Paths.DataDir, "mysql.ibd")))
                {
                    form.SetStatus("تجهيز ملفات قاعدة البيانات...");
                    if (Directory.Exists(Paths.DataDir)) Directory.Delete(Paths.DataDir, true);
                    Directory.CreateDirectory(Paths.DataDir);
                    if (!File.Exists(templateZip)) throw new FileNotFoundException("قالب البيانات غير موجود: " + templateZip);
                    Zip.Extract(templateZip, Paths.DataDir, null);
                }
            }

            form.SetStatus("إنهاء الإعداد...");
            if (!client && File.Exists(schema)) File.Copy(schema, Paths.SchemaFile, true);
            if (!string.Equals(Path.GetFullPath(Paths.ExePath), Path.GetFullPath(Paths.InstalledLauncher), StringComparison.OrdinalIgnoreCase))
            {
                File.Copy(Paths.ExePath, Paths.InstalledLauncher, true);
            }
            if (File.Exists(versionFile)) File.Copy(versionFile, Paths.InstalledVersionFile, true);
            Deployment.SaveInstalledRole(client);
#if TRIAL
            string videoSource = Path.Combine(Paths.PayloadDir, "video", Trial.VideoFileName);
            if (File.Exists(videoSource))
            {
                form.SetStatus("نسخ فيديو التدريب...");
                string videoDir = Path.Combine(Paths.InstallRoot, "video");
                Directory.CreateDirectory(videoDir);
                File.Copy(videoSource, Path.Combine(videoDir, Trial.VideoFileName), true);
            }
            if (Environment.GetEnvironmentVariable("VEXNAR_NO_SHORTCUTS") != "1")
            {
                string readmeSource = Path.Combine(Paths.PayloadDir, "Vexnar-Readme.txt");
                if (File.Exists(readmeSource))
                {
                    try
                    {
                        string desktopDir = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                        File.Copy(readmeSource, Path.Combine(desktopDir, "Vexnar-Readme.txt"), true);
                    }
                    catch (Exception ex)
                    {
                        Log.Write("تعذر نسخ دليل التجربة إلى سطح المكتب: " + ex.Message);
                    }
                }
                string uninstallerSource = Path.Combine(Paths.PayloadDir, "Uninstall.exe");
                if (File.Exists(uninstallerSource))
                {
                    try
                    {
                        string desktopDir = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                        File.Copy(uninstallerSource, Path.Combine(desktopDir, "إزالة-Vexnar.exe"), true);
                    }
                    catch (Exception ex)
                    {
                        Log.Write("تعذر نسخ أداة الإزالة إلى سطح المكتب: " + ex.Message);
                    }
                }
            }
            Trial.WriteEdition("trial");
#else
            Trial.WriteEdition("full");
#endif
            form.SetPercent(100);
        }
    }

    internal static class RuntimeRunner
    {
        public static int Run()
        {
#if !TRIAL
            if (Deployment.IsClient()) return RunClient();
#endif

            InstallState state = InstallState.Load();
            Process mysqldProcess = null;
            bool startedByUs = false;

            if (TryReuseInstalled())
            {
                Log.Write("قاعدة بيانات مثبتة سابقًا تعمل — إعادة استخدامها");
            }
            else
            {
                int port = Util.FindFreePort(3307);

                if (state.lastPort > 0 && Util.PortOpen(state.lastPort, 400) && MySql.RootLoginWorks(state.lastPort))
                {
                    port = state.lastPort;
                    startedByUs = true;
                    Log.Write("قاعدة بيانات هذا التثبيت تعمل مسبقًا على المنفذ " + port);
                }
                else
                {
                    // الخادم الرئيسي يستمع على كل بطاقات الشبكة ليتصل به جهاز المحل الثاني.
                    // في النسخة التجريبية يقبل الاتصال المحلي فقط (بلا شبكة ولا جدار حماية).
#if TRIAL
                    MySql.WriteIni(port, "127.0.0.1");
#else
                    MySql.WriteIni(port, "0.0.0.0");
#endif
                    mysqldProcess = MySql.Start(port);
                    if (!MySql.WaitReady(mysqldProcess, port, 120))
                    {
                        MySql.Shutdown(port, mysqldProcess);
                        Program.ShowError("تعذر تشغيل قاعدة البيانات.\n\nراجع السجل:\n" + Path.Combine(Paths.LogsDir, "mysql-error.log"));
                        return 5;
                    }
                    startedByUs = true;

                    string setupError;
                    if (!SetupDatabase(state, port, ref mysqldProcess, out setupError))
                    {
                        MySql.Shutdown(port, mysqldProcess);
                        Program.ShowError("تعذر تجهيز قاعدة البيانات.\n\n" + setupError + "\n\nالسجل:\n" + Path.Combine(Paths.LogsDir, "launcher.log"));
                        return 6;
                    }
                }
            }

            // جهّز مستخدم الشبكة المحلية (للعميل) وافتح منفذ قاعدة البيانات على الشبكة المحلية.
            // فشل هذين لا يمنع تشغيل الخادم نفسه.
            if (state.lastPort <= 0)
            {
                // حالة إعادة استخدام قاعدة تعمل: المنفذ محفوظ في settings.json لا في install-state.
                int savedPort = AppSettings.GetInt(AppSettings.Read(AppSettings.AppDataFile), "dbPort", 0);
                if (savedPort > 0) state.lastPort = savedPort;
            }
#if !TRIAL
            if (state.lastPort > 0)
            {
                string lanError;
                if (!EnsureLanAccess(state, state.lastPort, out lanError))
                {
                    Log.Write("تعذر تجهيز مستخدم الشبكة: " + lanError);
                }
                if (Deployment.IsDualUsb() && state.lanUserReady)
                {
                    string exportError;
                    if (!ClientConfig.ExportToUsb(state, state.lastPort, out exportError))
                    {
                        Log.Write("تعذر كتابة اتصال العميل على الفلاشة: " + exportError);
                    }
                }
                if (!state.lanConfigured)
                {
                    if (Firewall.AllowDatabase()) state.lanConfigured = true;
                    state.Save();
                }
            }
#endif

            CreateShortcuts();

            Process app = null;
            try
            {
                app = LaunchApp(Deployment.ServerRole);
            }
            catch (Exception ex)
            {
                Log.Write("تعذر تشغيل التطبيق: " + ex.Message);
            }

            if (app == null)
            {
                if (startedByUs) MySql.Shutdown(state.lastPort, mysqldProcess);
                Program.ShowError("تعذر تشغيل البرنامج.\n" + Paths.AppExe);
                return 7;
            }

            Log.Write("تم تشغيل التطبيق، pid=" + app.Id);
            Application.Run(new AppMonitor(app, mysqldProcess, startedByUs, state.lastPort));
            Log.Write("انتهى التشغيل");
            return 0;
        }

        /// <summary>
        /// وضع العميل: برنامج سطح مكتب كامل، لكن قاعدة البيانات على الجهاز الرئيسي.
        /// لا يشغّل MySQL محليا؛ يتحقق من الوصول إلى الرئيسي ثم يفتح البرنامج.
        /// </summary>
        private static int RunClient()
        {
            ClientConfig config = ClientConfig.Load(Deployment.ResolveClientConfigFile());
            if (config == null)
            {
                Program.ShowError("ملف اتصال الجهاز الرئيسي (client.json) مفقود أو غير صالح.\n\nجهّز فلاشة العميل من الجهاز الرئيسي مرة أخرى، أو تواصل مع دعم Vexnar.");
                return 8;
            }

            Log.Write("وضع العميل | server=" + config.server + ":" + config.port + " | user=" + config.user);
            AppSettings.ApplyClientConnection(config);

            if (!Util.TcpReachable(config.server, config.port, 1500))
            {
                Log.Write("الجهاز الرئيسي غير متاح: " + config.server + ":" + config.port);
                Program.ShowError(
                    "تعذر الوصول إلى الجهاز الرئيسي في المحل.\n\n" +
                    "الجهاز الرئيسي: " + config.server + ":" + config.port + "\n\n" +
                    "تأكد من:\n" +
                    "- أن الجهاز الرئيسي يعمل وبرنامج Vexnar مفتوح عليه.\n" +
                    "- أن الجهازين على نفس شبكة الراوتر.\n" +
                    "- أن كابل الشبكة أو الواي فاي متصل.");
                return 9;
            }

            CreateShortcuts();

            Process app = null;
            try
            {
                app = LaunchApp(Deployment.ClientRole);
            }
            catch (Exception ex)
            {
                Log.Write("تعذر تشغيل التطبيق: " + ex.Message);
            }

            if (app == null)
            {
                Program.ShowError("تعذر تشغيل البرنامج.\n" + Paths.AppExe);
                return 7;
            }

            Log.Write("تم تشغيل تطبيق العميل، pid=" + app.Id);
            Application.Run(new AppMonitor(app, null, false, 0));
            Log.Write("انتهى تشغيل العميل");
            return 0;
        }

        /// <summary>
        /// ينشئ مستخدم MySQL خاصا بالشبكة المحلية (vexnar_lan) بصلاحيات قاعدة المتجر فقط،
        /// بلا صلاحية إيقاف الخادم. آمِن للتكرار.
        /// </summary>
        private static bool EnsureLanAccess(InstallState state, int port, out string error)
        {
            error = string.Empty;
            if (state.lanUserReady && !string.IsNullOrEmpty(state.lanUser)) return true;

            if (string.IsNullOrEmpty(state.rootPassword))
            {
                error = "كلمة مرور root غير محفوظة في هذا التثبيت.";
                return false;
            }

            MySql.WriteRootCnf(port, state.rootPassword);
            if (!MySql.RootLoginWorks(port))
            {
                error = "تعذر الدخول إلى قاعدة البيانات بحساب root.";
                return false;
            }

            if (string.IsNullOrEmpty(state.lanUser)) state.lanUser = "vexnar_lan";
            if (string.IsNullOrEmpty(state.lanPassword)) state.lanPassword = Util.RandomSecret(24);
            state.Save();

            string sqlFile = Path.Combine(Paths.InstallRoot, "setup-lan.sql");
            StringBuilder sql = new StringBuilder();
            sql.AppendLine("CREATE USER IF NOT EXISTS '" + state.lanUser + "'@'%' IDENTIFIED BY '" + state.lanPassword + "';");
            sql.AppendLine("ALTER USER '" + state.lanUser + "'@'%' IDENTIFIED BY '" + state.lanPassword + "';");
            sql.AppendLine("GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES ON `cosmetic_store`.* TO '" + state.lanUser + "'@'%';");
            sql.AppendLine("FLUSH PRIVILEGES;");
            File.WriteAllText(sqlFile, sql.ToString(), new UTF8Encoding(false));

            RunResult result = MySql.RunSql(port, Paths.RootCnf, null, sqlFile, 60000);
            try { File.Delete(sqlFile); } catch { }
            if (result.ExitCode != 0)
            {
                Log.Write("setup-lan.sql فشل: " + result.Output);
                error = "فشل إنشاء مستخدم الشبكة (" + result.ExitCode + ").";
                return false;
            }
            Log.Write("مستخدم الشبكة جاهز: " + state.lanUser);
            state.lanUserReady = true;
            state.Save();
            return true;
        }

        private static bool SetupDatabase(InstallState state, int port, ref Process mysqldProcess, out string error)
        {
            error = string.Empty;

            if (string.IsNullOrEmpty(state.dbUser)) state.dbUser = "vexnar_app";
            if (string.IsNullOrEmpty(state.dbPassword)) state.dbPassword = Util.RandomSecret(18);
            if (string.IsNullOrEmpty(state.rootPassword)) state.rootPassword = Util.RandomSecret(18);
            state.Save();

            bool passwordless = false;
            bool loggedIn = false;

            if (state.initialized && !string.IsNullOrEmpty(state.rootPassword))
            {
                MySql.WriteRootCnf(port, state.rootPassword);
                loggedIn = MySql.RootLoginWorks(port);
            }

            if (!loggedIn)
            {
                passwordless = WaitPasswordless(port, 5);
                loggedIn = passwordless;
            }

            if (!passwordless && !loggedIn && !state.initialized)
            {
                Log.Write("تعذر الدخول لكلمة سر root غير المعروفة — إعادة تهيئة مجلد البيانات");
                MySql.Shutdown(port, mysqldProcess);
                Thread.Sleep(2000);
                if (!MySql.InitializeDataDir(600000))
                {
                    error = "فشلت تهيئة مجلد البيانات.";
                    return false;
                }
                mysqldProcess = MySql.Start(port);
                if (!MySql.WaitReady(mysqldProcess, port, 120))
                {
                    error = "تعذر تشغيل قاعدة البيانات بعد التهيئة.";
                    return false;
                }
                passwordless = WaitPasswordless(port, 10);
                loggedIn = passwordless;
            }

            if (!passwordless && !loggedIn)
            {
                error = "لا يمكن الدخول إلى قاعدة البيانات بالكلمات المحفوظة.";
                return false;
            }

            string setupFile = Path.Combine(Paths.InstallRoot, "setup.sql");
            StringBuilder setup = new StringBuilder();
            if (passwordless)
            {
                setup.AppendLine("ALTER USER 'root'@'localhost' IDENTIFIED BY '" + state.rootPassword + "';");
            }
            setup.AppendLine("CREATE DATABASE IF NOT EXISTS `cosmetic_store` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;");
            setup.AppendLine("CREATE USER IF NOT EXISTS '" + state.dbUser + "'@'127.0.0.1' IDENTIFIED BY '" + state.dbPassword + "';");
            setup.AppendLine("ALTER USER '" + state.dbUser + "'@'127.0.0.1' IDENTIFIED BY '" + state.dbPassword + "';");
            setup.AppendLine("GRANT ALL PRIVILEGES ON `cosmetic_store`.* TO '" + state.dbUser + "'@'127.0.0.1';");
            setup.AppendLine("GRANT SHUTDOWN ON *.* TO '" + state.dbUser + "'@'127.0.0.1';");
            setup.AppendLine("FLUSH PRIVILEGES;");
            File.WriteAllText(setupFile, setup.ToString(), new UTF8Encoding(false));

            RunResult applied = passwordless
                ? MySql.RunSql(port, null, null, setupFile, 60000)
                : MySql.RunSql(port, Paths.RootCnf, null, setupFile, 60000);
            if (applied.ExitCode != 0)
            {
                Log.Write("setup.sql فشل: " + applied.Output);
                error = "فشل إنشاء قاعدة البيانات والمستخدم (" + applied.ExitCode + ").";
                return false;
            }
            try { File.Delete(setupFile); } catch { }

            MySql.WriteRootCnf(port, state.rootPassword);

            if (!MySql.TableExists(port))
            {
                if (!File.Exists(Paths.SchemaFile))
                {
                    error = "ملف المخطط (schema.sql) غير موجود.";
                    return false;
                }
                RunResult import = MySql.RunSql(port, Paths.RootCnf, "cosmetic_store", Paths.SchemaFile, 180000);
                if (import.ExitCode != 0)
                {
                    Log.Write("فشل استيراد المخطط: " + import.Output);
                    error = "فشل استيراد مخطط قاعدة البيانات (" + import.ExitCode + ").";
                    return false;
                }
            }

            state.initialized = true;
            state.lastPort = port;
            state.Save();
            AppSettings.ApplyConnection(port, state);
            Log.Write("اكتمل تجهيز قاعدة البيانات على المنفذ " + port);
            return true;
        }

        private static bool WaitPasswordless(int port, int attempts)
        {
            for (int i = 0; i < attempts; i++)
            {
                RunResult result = MySql.RunSql(port, null, null, null, 15000);
                if (result.ExitCode == 0) return true;
                Thread.Sleep(1000);
            }
            return false;
        }

        private static bool TryReuseInstalled()
        {
            string[] candidates = new string[] { AppSettings.AppDataFile, AppSettings.ProgramDataFile };
            foreach (string path in candidates)
            {
                Dictionary<string, object> values = AppSettings.Read(path);
                if (values.Count == 0) continue;
                int port = AppSettings.GetInt(values, "dbPort", 0);
                string user = AppSettings.GetString(values, "dbUser");
                string password = Util.FromBase64(AppSettings.GetString(values, "dbPassword"));
                if (string.IsNullOrEmpty(user) || port <= 0) continue;
                if (!Util.PortOpen(port, 600)) continue;
                if (!LoginWorks(port, user, password)) continue;

                if (!File.Exists(AppSettings.AppDataFile))
                {
                    AppSettings.Write(AppSettings.AppDataFile, values);
                    Log.Write("نُسخت إعدادات الاتصال من " + path);
                }
                return true;
            }
            return false;
        }

        private static bool LoginWorks(int port, string user, string password)
        {
            string cnf = Path.Combine(Paths.InstallRoot, "probe.cnf");
            try
            {
                StringBuilder builder = new StringBuilder();
                builder.AppendLine("[client]");
                builder.AppendLine("user=" + user);
                builder.AppendLine("password=" + password);
                builder.AppendLine("host=127.0.0.1");
                builder.AppendLine("port=" + port);
                File.WriteAllText(cnf, builder.ToString(), Encoding.ASCII);
                RunResult result = MySql.RunSql(port, cnf, null, null, 20000);
                return result.ExitCode == 0;
            }
            catch
            {
                return false;
            }
            finally
            {
                try { File.Delete(cnf); } catch { }
            }
        }

        private static void CreateShortcuts()
        {
            if (Environment.GetEnvironmentVariable("VEXNAR_NO_SHORTCUTS") == "1")
            {
                Log.Write("تم تخطي إنشاء الاختصارات (وضع الاختبار)");
                return;
            }
            try
            {
                string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                string programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                string desktopLink = Path.Combine(desktop, "Vexnar.lnk");
                string startLink = Path.Combine(programs, "Vexnar.lnk");

                if (!File.Exists(desktopLink)) Shortcut.Create(desktopLink, Paths.InstalledLauncher, Paths.InstallRoot, Paths.InstalledLauncher);
                if (!File.Exists(startLink)) Shortcut.Create(startLink, Paths.InstalledLauncher, Paths.InstallRoot, Paths.InstalledLauncher);
#if TRIAL
                string video = Path.Combine(Paths.InstallRoot, "video", Trial.VideoFileName);
                string videoLink = Path.Combine(desktop, "فيديو تدريب Vexnar.lnk");
                if (File.Exists(video) && !File.Exists(videoLink))
                {
                    Shortcut.Create(videoLink, video, Path.Combine(Paths.InstallRoot, "video"), video);
                }
#endif
            }
            catch (Exception ex)
            {
                Log.Write("تعذر إنشاء الاختصارات: " + ex.Message);
            }
        }

        private static Process LaunchApp(string role)
        {
#if TRIAL
            role = Deployment.ServerRole;
#endif
            ProcessStartInfo info = new ProcessStartInfo(Paths.AppExe);
            info.WorkingDirectory = Paths.AppDir;
            info.UseShellExecute = false;
            info.EnvironmentVariables["VEXNAR_PORTABLE"] = "1";
            info.EnvironmentVariables["VEXNAR_LAUNCHER"] = Paths.InstalledLauncher;
            info.EnvironmentVariables["VEXNAR_ROLE"] = role;
#if TRIAL
            info.EnvironmentVariables["HOST"] = "127.0.0.1";
#endif
            return Process.Start(info);
        }
    }

    internal class AppMonitor : ApplicationContext
    {
        private readonly Process _app;
        private readonly Process _mysql;
        private readonly bool _stopMysql;
        private readonly int _port;
        private readonly Form _window;

        public AppMonitor(Process app, Process mysql, bool stopMysql, int port)
        {
            _app = app;
            _mysql = mysql;
            _stopMysql = stopMysql;
            _port = port;

            _window = new Form();
            _window.ShowInTaskbar = false;
            _window.FormBorderStyle = FormBorderStyle.None;
            _window.Opacity = 0;
            _window.Size = new Size(1, 1);
            _window.StartPosition = FormStartPosition.Manual;
            _window.Location = new Point(-2000, -2000);
            _window.Show();
            _window.Hide();

            try
            {
                SystemEvents.SessionEnding += OnSessionEnding;
            }
            catch
            {
            }

            if (_app != null)
            {
                _app.EnableRaisingEvents = true;
                _app.Exited += OnAppExited;
                if (_app.HasExited) OnAppExited(_app, EventArgs.Empty);
            }
        }

        private void OnAppExited(object sender, EventArgs e)
        {
            try
            {
                _window.BeginInvoke(new Action(Finish));
            }
            catch
            {
                Finish();
            }
        }

        private void OnSessionEnding(object sender, SessionEndingEventArgs e)
        {
            Finish();
        }

        private void Finish()
        {
            try { SystemEvents.SessionEnding -= OnSessionEnding; } catch { }

            if (_stopMysql)
            {
                Log.Write("إيقاف MySQL قبل الخروج");
                MySql.Shutdown(_port, _mysql);
            }
            ExitThread();
        }
    }
}
