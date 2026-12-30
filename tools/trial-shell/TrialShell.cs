using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

namespace VexnarTrialShell
{
    /// <summary>
    /// مغلّف النسخة التجريبية: ملف واحد ذاتي الاستخراج (Vexnar-Trial.exe).
    /// يفكّ المشغّل والحمولة وفيديو التدريب إلى مجلد مؤقت، يشغّل مشغّل التجربة
    /// (الذي يثبّت Vexnar ويفتحه تلقائيًا)، ثم ينظّف المجلد المؤقت عند الإغلاق.
    /// </summary>
    internal static class Program
    {
        private class Entry
        {
            public string Resource;
            public string Relative;
        }

        private static readonly Entry[] Entries = new Entry[]
        {
            new Entry { Resource = "trial.launcher", Relative = "Vexnar.exe" },
            new Entry { Resource = "trial.app", Relative = @"payload\app.zip" },
            new Entry { Resource = "trial.mysql", Relative = @"payload\mysql.zip" },
            new Entry { Resource = "trial.template", Relative = @"payload\template.zip" },
            new Entry { Resource = "trial.schema", Relative = @"payload\schema.sql" },
            new Entry { Resource = "trial.version", Relative = @"payload\version.txt" },
            new Entry { Resource = "trial.video", Relative = @"payload\video\Vexnar-Training.mp4" },
            new Entry { Resource = "trial.readme", Relative = @"payload\Vexnar-Readme.txt" },
            new Entry { Resource = "trial.uninstaller", Relative = @"payload\Uninstall.exe" },
        };

        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string temp = Path.Combine(Path.GetTempPath(), "VexnarTrial-" + Guid.NewGuid().ToString("N").Substring(0, 8));
            Exception failure = null;
            using (ExtractForm form = new ExtractForm())
            {
                form.Shown += delegate
                {
                    try
                    {
                        ExtractAll(temp, form);
                    }
                    catch (Exception ex)
                    {
                        failure = ex;
                    }
                    finally
                    {
                        form.Close();
                    }
                };
                Application.Run(form);
            }

            if (failure != null)
            {
                ShowError("تعذّر تجهيز النسخة التجريبية.\n\n" + failure.Message);
                TryDelete(temp);
                return 1;
            }

            try
            {
                ProcessStartInfo info = new ProcessStartInfo(Path.Combine(temp, "Vexnar.exe"));
                info.WorkingDirectory = temp;
                info.UseShellExecute = false;
                using (Process process = Process.Start(info))
                {
                    if (process == null)
                    {
                        ShowError("تعذّر تشغيل النسخة التجريبية.");
                        return 2;
                    }
                    process.WaitForExit();
                    return process.ExitCode;
                }
            }
            catch (Exception ex)
            {
                ShowError("تعذّر تشغيل النسخة التجريبية.\n\n" + ex.Message);
                return 3;
            }
            finally
            {
                TryDelete(temp);
            }
        }

        private static void ExtractAll(string temp, ExtractForm form)
        {
            Assembly assembly = Assembly.GetExecutingAssembly();
            long total = 0;
            foreach (Entry entry in Entries)
            {
                using (Stream probe = assembly.GetManifestResourceStream(entry.Resource))
                {
                    if (probe == null) throw new InvalidOperationException("مورد مفقود داخل الملف: " + entry.Resource);
                    total += probe.Length;
                }
            }

            Directory.CreateDirectory(temp);
            byte[] buffer = new byte[1024 * 1024];
            long done = 0;
            foreach (Entry entry in Entries)
            {
                string target = Path.Combine(temp, entry.Relative);
                string directory = Path.GetDirectoryName(target);
                if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
                using (Stream source = assembly.GetManifestResourceStream(entry.Resource))
                using (FileStream destination = new FileStream(target, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    if (source == null) throw new InvalidOperationException("مورد مفقود داخل الملف: " + entry.Resource);
                    int read;
                    while ((read = source.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        destination.Write(buffer, 0, read);
                        done += read;
                        if (total > 0)
                        {
                            form.SetProgress((int)(done * 100 / total));
                        }
                    }
                }
            }
        }

        private static void TryDelete(string directory)
        {
            for (int attempt = 0; attempt < 8; attempt++)
            {
                try
                {
                    if (Directory.Exists(directory)) Directory.Delete(directory, true);
                    return;
                }
                catch
                {
                    Thread.Sleep(250);
                }
            }
        }

        private static void ShowError(string message)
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

        private class ExtractForm : Form
        {
            private readonly Label _status;
            private readonly ProgressBar _bar;

            public ExtractForm()
            {
                Text = "Vexnar — النسخة التجريبية";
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
                title.Text = "Vexnar — النسخة التجريبية (يوم واحد)";
                title.Font = new Font("Segoe UI", 14F, FontStyle.Bold);
                title.ForeColor = Color.FromArgb(21, 91, 181);
                title.AutoSize = true;
                title.Location = new Point(24, 18);
                Controls.Add(title);

                _status = new Label();
                _status.Text = "جارٍ فكّ ملفات النسخة التجريبية…";
                _status.AutoSize = false;
                _status.Location = new Point(24, 66);
                _status.Size = new Size(432, 26);
                Controls.Add(_status);

                _bar = new ProgressBar();
                _bar.Location = new Point(24, 100);
                _bar.Size = new Size(432, 18);
                _bar.Style = ProgressBarStyle.Continuous;
                _bar.Minimum = 0;
                _bar.Maximum = 100;
                Controls.Add(_bar);

                Label hint = new Label();
                hint.Text = "يستغرق التجهيز نصف دقيقة تقريبًا في المرة الأولى.";
                hint.ForeColor = Color.FromArgb(107, 118, 136);
                hint.AutoSize = false;
                hint.Location = new Point(24, 130);
                hint.Size = new Size(432, 20);
                Controls.Add(hint);
            }

            public void SetProgress(int percent)
            {
                _bar.Value = Math.Max(0, Math.Min(100, percent));
                _status.Text = "جارٍ فكّ ملفات النسخة التجريبية… " + _bar.Value + "%";
                Application.DoEvents();
            }
        }
    }
}
