// Vexnar — أداة تجهيز الطابعات (Windows)
// تُصرَّف بـcsc وتُشحن مع البرنامج. لا اعتماديات خارجية.
//
// الأوامر:
//   list                     كشف الطوابير وأجهزة USB من فئة الطابعات (JSON)
//   provision <deviceId>     إنشاء طابور «Generic / Text Only» للجهاز
//   provision-all            تجهيز كل الأجهزة الموصولة بلا طابور (للمهمة المجدولة)
//   watch                    مراقبة وصل/فصل الأجهزة (سطر JSON لكل تغيير)
//   install-task             تسجيل مهمة مجدولة عالية الصلاحيات للتجهيز الصامت
//   diag                     تقرير تشخيص كامل (طوابير، أجهزة، منافذ، تعريفات، سجل)
//   version                  إصدار الأداة
//
// provision خيارات:
//   --out <file>      كتابة نتيجة JSON في ملف (وإلا last-provision.json في ProgramData)
//   --name <queue>    اسم الطابور المطلوب
//   --port <USB00x>   فرض المنفذ
//   --no-elevate      لا تحاول رفع الصلاحيات (تشخيص فقط)
//   --elevated        علامة داخلية للعملية المرفوعة

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;
using System.Management;

namespace Vexnar.PrinterAgent
{
    internal sealed class PrinterInfo
    {
        public string Name;
        public string DriverName;
        public string PortName;
        public bool IsDefault;
        public bool Offline;
        public List<string> PaperNames = new List<string>();
    }

    internal sealed class DeviceInfo
    {
        public string DeviceId;
        public string Name;
        public string Manufacturer;
        public string Vid;
        public string Pid;
        public string Serial;
        public string Service;
        public string Status;
        public bool HasQueue;
        public string QueueName;
        public string PortName;
    }

    internal sealed class PortInfo
    {
        public string Name;
        public string Description;
        public List<string> DeviceIds = new List<string>();
    }

    internal sealed class Result
    {
        public bool Ok;
        public string Error;
        public string Message;
        public string QueueName;
        public string PortName;
        public string DeviceId;
        public bool Created;
        /// <summary>"running" أثناء العمل، و"done" عند كتابة النتيجة النهائية</summary>
        public string State;
        /// <summary>آخر خطوة بدأت — تُقرأ بعد انهيار أصلي لا يلتقطه catch</summary>
        public string Step;
        /// <summary>نص تقني من ويندوز يظهر في نافذة الخطأ</summary>
        public string Detail;
    }

    internal static class Program
    {
        private const string AgentVersion = "1.3";
        private const string GenericDriver = "Generic / Text Only";
        private const string UsbPortsKey = @"SYSTEM\CurrentControlSet\Control\Print\Monitors\USB Monitor\Ports";
        private const string TaskName = "VexnarPrinterSetup";

        [STAThread]
        private static int Main(string[] args)
        {
            TrySetUtf8();
            string outFile = args != null ? GetOption(args, "--out") : null;
            currentOutFile = outFile;
            AppDomain.CurrentDomain.UnhandledException += OnUnhandledException;
            Application.ThreadException += OnThreadException;
            try
            {
                if (args == null || args.Length == 0)
                {
                    PrintHelp();
                    return 2;
                }

                string command = (args[0] ?? string.Empty).ToLowerInvariant();
                Log("command=" + command + " args=" + string.Join(" ", args));
                switch (command)
                {
                    case "list":
                        return CmdList();
                    case "ports":
                        return CmdPorts();
                    case "provision":
                        return CmdProvision(args);
                    case "provision-all":
                        return CmdProvisionAll(args);
                    case "watch":
                        return CmdWatch();
                    case "install-task":
                        return CmdInstallTask();
                    case "diag":
                        return CmdDiag();
                    case "version":
                        Console.WriteLine("{\"ok\":true,\"version\":\"" + AgentVersion + "\"}");
                        return 0;
                    default:
                        PrintHelp();
                        return 2;
                }
            }
            catch (Exception ex)
            {
                Log("FATAL " + ex.GetType().Name + ": " + ex.Message + "\n" + ex.StackTrace);
                WriteResult(outFile, new Result { Ok = false, Error = "exception", Message = ex.Message });
                return 1;
            }
        }

        private static void TrySetUtf8()
        {
            try { Console.OutputEncoding = Encoding.UTF8; }
            catch { /* الإخراج موجّه إلى أنبوب — لا مشكلة */ }
        }

        private static void PrintHelp()
        {
            Console.WriteLine("Vexnar printer agent " + AgentVersion);
            Console.WriteLine("  list");
            Console.WriteLine("  provision <deviceId> [--out file] [--name queue] [--port USB00x] [--no-elevate]");
            Console.WriteLine("  provision-all [--out file]");
            Console.WriteLine("  watch");
            Console.WriteLine("  install-task");
            Console.WriteLine("  version");
        }

        // ---------------------------------------------------------------- list

        private static int CmdList()
        {
            List<PrinterInfo> printers = GetPrinters();
            Dictionary<string, string> portMap = ReadUsbPortMap();
            List<DeviceInfo> devices = GetDevices(printers, portMap);

            StringBuilder sb = new StringBuilder();
            sb.Append("{\"ok\":true,\"version\":\"").Append(AgentVersion).Append("\",\"printers\":");
            AppendPrintersJson(sb, printers);
            sb.Append(",\"devices\":");
            AppendDevicesJson(sb, devices);
            sb.Append('}');

            Console.WriteLine(sb.ToString());
            return 0;
        }

        private static void AppendPrintersJson(StringBuilder sb, List<PrinterInfo> printers)
        {
            sb.Append('[');
            for (int i = 0; i < printers.Count; i++)
            {
                if (i > 0) sb.Append(',');
                PrinterInfo p = printers[i];
                sb.Append('{');
                AppendPair(sb, "name", p.Name, true);
                AppendPair(sb, "driverName", p.DriverName, false);
                AppendPair(sb, "portName", p.PortName, false);
                sb.Append(",\"isDefault\":").Append(p.IsDefault ? "true" : "false");
                sb.Append(",\"offline\":").Append(p.Offline ? "true" : "false");
                sb.Append(",\"paperNames\":[");
                for (int j = 0; j < p.PaperNames.Count; j++)
                {
                    if (j > 0) sb.Append(',');
                    sb.Append(Quote(p.PaperNames[j]));
                }
                sb.Append("]}");
            }
            sb.Append(']');
        }

        private static void AppendDevicesJson(StringBuilder sb, List<DeviceInfo> devices)
        {
            sb.Append('[');
            for (int i = 0; i < devices.Count; i++)
            {
                if (i > 0) sb.Append(',');
                DeviceInfo d = devices[i];
                sb.Append('{');
                AppendPair(sb, "deviceId", d.DeviceId, true);
                AppendPair(sb, "name", d.Name, false);
                AppendPair(sb, "manufacturer", d.Manufacturer, false);
                AppendPair(sb, "vid", d.Vid, false);
                AppendPair(sb, "pid", d.Pid, false);
                AppendPair(sb, "serial", d.Serial, false);
                AppendPair(sb, "service", d.Service, false);
                AppendPair(sb, "status", d.Status, false);
                AppendPair(sb, "queueName", d.QueueName, false);
                AppendPair(sb, "portName", d.PortName, false);
                sb.Append(",\"hasQueue\":").Append(d.HasQueue ? "true" : "false");
                sb.Append('}');
            }
            sb.Append(']');
        }

        /// <summary>
        /// تشخيص: يعرض منافذ USB وخريطة معرّفات الأجهزة المرتبطة بها.
        /// يفيد الدعم في معرفة سبب فشل التجهيز بدقة.
        /// </summary>
        private static int CmdPorts()
        {
            Dictionary<string, string> map = ReadUsbPortMap();
            List<PortInfo> ports = ReadUsbPorts(map);
            StringBuilder sb = new StringBuilder();
            sb.Append("{\"ok\":true,\"ports\":");
            AppendPortsJson(sb, ports);
            sb.Append('}');
            Console.WriteLine(sb.ToString());
            return 0;
        }

        private static void AppendPortsJson(StringBuilder sb, List<PortInfo> ports)
        {
            sb.Append('[');
            for (int i = 0; i < ports.Count; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append('{');
                AppendPair(sb, "name", ports[i].Name, true);
                AppendPair(sb, "description", ports[i].Description, false);
                sb.Append(",\"deviceIds\":[");
                for (int j = 0; j < ports[i].DeviceIds.Count; j++)
                {
                    if (j > 0) sb.Append(',');
                    sb.Append(Quote(ports[i].DeviceIds[j]));
                }
                sb.Append("]}");
            }
            sb.Append(']');
        }

        /// <summary>
        /// تقرير تشخيص كامل يُصدَّر من زر «تشخيص الطابعات».
        /// لا يقرر شيئًا، يجمع الحقائق فقط حتى لا نبقى نخمّن من صورة.
        /// </summary>
        private static int CmdDiag()
        {
            List<PrinterInfo> printers = GetPrinters();
            Dictionary<string, string> portMap = ReadUsbPortMap();
            List<PortInfo> ports = ReadUsbPorts(portMap);
            List<DeviceInfo> devices = GetDevices(printers, portMap);
            List<string> drivers = new List<string>();
            try { drivers = EnumPrinterDriverNames(); } catch (Exception ex) { Log("diag drivers: " + ex.Message); }

            StringBuilder sb = new StringBuilder();
            sb.Append("{\"ok\":true,\"version\":\"").Append(AgentVersion).Append("\"");
            sb.Append(",\"elevated\":").Append(IsAdministrator() ? "true" : "false");
            sb.Append(",\"os\":").Append(Quote(Environment.OSVersion.VersionString));
            sb.Append(",\"machine\":").Append(Quote(Environment.MachineName));
            sb.Append(",\"spooler\":").Append(SpoolerRunning() ? "true" : "false");
            sb.Append(",\"genericDriver\":").Append(Quote(ResolveGenericDriver()));
            sb.Append(",\"dataDir\":").Append(Quote(DataDir()));
            sb.Append(",\"logPath\":").Append(Quote(Path.Combine(DataDir(), "printer-agent.log")));
            sb.Append(",\"lastResultPath\":").Append(Quote(Path.Combine(DataDir(), "last-provision.json")));

            sb.Append(",\"drivers\":[");
            for (int i = 0; i < drivers.Count; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append(Quote(drivers[i]));
            }
            sb.Append(']');

            sb.Append(",\"portMap\":{");
            bool firstMap = true;
            foreach (KeyValuePair<string, string> pair in portMap)
            {
                if (!firstMap) sb.Append(',');
                firstMap = false;
                sb.Append(Quote(pair.Key)).Append(':').Append(Quote(pair.Value));
            }
            sb.Append('}');

            sb.Append(",\"printers\":");
            AppendPrintersJson(sb, printers);
            sb.Append(",\"devices\":");
            AppendDevicesJson(sb, devices);
            sb.Append(",\"ports\":");
            AppendPortsJson(sb, ports);
            sb.Append('}');

            Console.WriteLine(sb.ToString());
            Console.Out.Flush();
            return 0;
        }

        // ------------------------------------------------------------- printers

        /// <summary>
        /// طوابير ويندوز عبر EnumPrinters مباشرة (سريع وموثوق ولا يعتمد على WMI).
        /// مقاسات الورق تُجلب بعدها من WMI في خيط محمي بمهلة: إن تعطّل WMI لا نفقد
        /// قائمة الطابعات نفسها، وهذا سبب سابق لاختفاء طابعة مثبتة من البرنامج.
        /// </summary>
        private static List<PrinterInfo> GetPrinters()
        {
            List<PrinterInfo> list = new List<PrinterInfo>();
            try { list = EnumPrintersCore(); }
            catch (Exception ex) { Log("EnumPrinters: " + ex.Message); }

            if (list.Count > 0)
            {
                Dictionary<string, List<string>> papers =
                    Guard("GetPaperNames", 5000, null, delegate { return GetPaperNamesViaWmi(); });
                if (papers != null)
                {
                    for (int i = 0; i < list.Count; i++)
                    {
                        List<string> names;
                        if (papers.TryGetValue(list[i].Name.ToLowerInvariant(), out names) && names.Count > 0)
                            list[i].PaperNames = names;
                    }
                }
                return list;
            }

            // احتياط: WMI إن فشل EnumPrinters كليًا
            List<PrinterInfo> wmi = Guard("GetPrintersViaWmi", 8000, null, delegate { return GetPrintersViaWmi(); });
            return wmi ?? list;
        }

        private const uint PRINTER_ENUM_LOCAL = 2;
        private const uint PRINTER_ENUM_CONNECTIONS = 4;
        private const uint PRINTER_ATTRIBUTE_WORK_OFFLINE = 0x00000400;

        private static List<PrinterInfo> EnumPrintersCore()
        {
            List<PrinterInfo> list = new List<PrinterInfo>();
            uint needed;
            uint returned;
            EnumPrinters(PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS, null, 2, IntPtr.Zero, 0, out needed, out returned);
            if (needed == 0) return list;

            IntPtr buffer = Marshal.AllocHGlobal((int)needed);
            try
            {
                if (!EnumPrinters(PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS, null, 2, buffer, needed, out needed, out returned))
                {
                    Log("EnumPrinters failed: " + Marshal.GetLastWin32Error().ToString(CultureInfo.InvariantCulture));
                    return list;
                }
                string def = GetDefaultPrinterName();
                int size = Marshal.SizeOf(typeof(PRINTER_INFO_2));
                for (int i = 0; i < returned; i++)
                {
                    IntPtr item = new IntPtr(buffer.ToInt64() + i * size);
                    PRINTER_INFO_2 raw = (PRINTER_INFO_2)Marshal.PtrToStructure(item, typeof(PRINTER_INFO_2));
                    if (raw == null || string.IsNullOrEmpty(raw.pPrinterName)) continue;
                    PrinterInfo p = new PrinterInfo();
                    p.Name = raw.pPrinterName;
                    p.DriverName = raw.pDriverName;
                    p.PortName = raw.pPortName;
                    p.Offline = (raw.Attributes & PRINTER_ATTRIBUTE_WORK_OFFLINE) != 0;
                    p.IsDefault = !string.IsNullOrEmpty(def) && string.Equals(def, p.Name, StringComparison.OrdinalIgnoreCase);
                    list.Add(p);
                }
            }
            finally { Marshal.FreeHGlobal(buffer); }
            return list;
        }

        private static string GetDefaultPrinterName()
        {
            try
            {
                uint size = 0;
                GetDefaultPrinter(null, ref size);
                if (size == 0) return null;
                StringBuilder sb = new StringBuilder((int)size);
                return GetDefaultPrinter(sb, ref size) ? sb.ToString() : null;
            }
            catch { return null; }
        }

        /// <summary>مقاسات الورق من WMI فقط — لا تُستخدم لتعداد الطابعات نفسه.</summary>
        private static Dictionary<string, List<string>> GetPaperNamesViaWmi()
        {
            Dictionary<string, List<string>> map =
                new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
            using (ManagementObjectSearcher searcher = new ManagementObjectSearcher(
                "SELECT Name,PrinterPaperNames FROM Win32_Printer"))
            {
                foreach (ManagementBaseObject item in searcher.Get())
                {
                    using (item)
                    {
                        string name = AsString(item["Name"]);
                        if (string.IsNullOrEmpty(name)) continue;
                        string[] arr = item["PrinterPaperNames"] as string[];
                        if (arr == null || arr.Length == 0) continue;
                        List<string> papers = new List<string>();
                        for (int i = 0; i < arr.Length && papers.Count < 80; i++)
                            if (!string.IsNullOrEmpty(arr[i])) papers.Add(arr[i]);
                        map[name.ToLowerInvariant()] = papers;
                    }
                }
            }
            return map;
        }

        /// <summary>احتياط قديم: تعداد الطابعات عبر WMI (يُستدعى فقط إن فشل EnumPrinters).</summary>
        private static List<PrinterInfo> GetPrintersViaWmi()
        {
            List<PrinterInfo> list = new List<PrinterInfo>();
            using (ManagementObjectSearcher searcher = new ManagementObjectSearcher(
                "SELECT Name,DriverName,PortName,Default,WorkOffline,PrinterPaperNames FROM Win32_Printer"))
            {
                foreach (ManagementBaseObject item in searcher.Get())
                {
                    using (item)
                    {
                        PrinterInfo p = new PrinterInfo();
                        p.Name = AsString(item["Name"]);
                        p.DriverName = AsString(item["DriverName"]);
                        p.PortName = AsString(item["PortName"]);
                        p.IsDefault = AsBool(item["Default"]);
                        p.Offline = AsBool(item["WorkOffline"]);
                        object papers = item["PrinterPaperNames"];
                        string[] arr = papers as string[];
                        if (arr != null)
                        {
                            for (int i = 0; i < arr.Length; i++)
                            {
                                if (!string.IsNullOrEmpty(arr[i])) p.PaperNames.Add(arr[i]);
                            }
                        }
                        if (!string.IsNullOrEmpty(p.Name)) list.Add(p);
                    }
                }
            }
            return list;
        }

        /// <summary>أجهزة فئة الطابعات — محمية بمهلة حتى لا يعلّق WMI كل الكشف.</summary>
        private static List<DeviceInfo> GetDevices(List<PrinterInfo> printers, Dictionary<string, string> portMap)
        {
            return Guard("GetDevices", 8000, new List<DeviceInfo>(), delegate
            {
                return GetDevicesCore(printers, portMap);
            });
        }

        private static List<DeviceInfo> GetDevicesCore(List<PrinterInfo> printers, Dictionary<string, string> portMap)
        {
            List<DeviceInfo> devices = new List<DeviceInfo>();
            try
            {
                using (ManagementObjectSearcher searcher = new ManagementObjectSearcher(
                    "SELECT DeviceID,Name,Manufacturer,Service,PNPClass,Status FROM Win32_PnPEntity"))
                {
                    foreach (ManagementBaseObject item in searcher.Get())
                    {
                        using (item)
                        {
                            string deviceId = AsString(item["DeviceID"]);
                            string service = AsString(item["Service"]);
                            string pnpClass = AsString(item["PNPClass"]);
                            if (!IsPrinterDevice(deviceId, service, pnpClass)) continue;

                            DeviceInfo d = new DeviceInfo();
                            d.DeviceId = deviceId;
                            d.Name = AsString(item["Name"]);
                            d.Manufacturer = AsString(item["Manufacturer"]);
                            d.Service = service;
                            d.Status = AsString(item["Status"]);
                            ExtractHardwareIds(deviceId, d);
                            MatchQueue(d, printers, portMap);
                            devices.Add(d);
                        }
                    }
                }
            }
            catch (Exception ex) { Log("GetDevices: " + ex.Message); }

            devices = Deduplicate(devices);
            devices.Sort(delegate(DeviceInfo a, DeviceInfo b)
            {
                if (a.HasQueue != b.HasQueue) return a.HasQueue ? 1 : -1;
                return string.Compare(a.Name, b.Name, StringComparison.OrdinalIgnoreCase);
            });
            return devices;
        }

        private static bool IsPrinterDevice(string deviceId, string service, string pnpClass)
        {
            if (string.IsNullOrEmpty(deviceId)) return false;
            if (string.Equals(pnpClass, "Printer", StringComparison.OrdinalIgnoreCase)) return true;
            if (string.Equals(service, "usbprint", StringComparison.OrdinalIgnoreCase)) return true;
            return deviceId.StartsWith("USBPRINT\\", StringComparison.OrdinalIgnoreCase);
        }

        private static void ExtractHardwareIds(string deviceId, DeviceInfo d)
        {
            string[] parts = deviceId.Split('\\');
            if (parts.Length >= 2) d.Serial = parts[parts.Length - 1];
            string hardware = parts.Length >= 2 ? parts[1] : deviceId;
            string[] tokens = hardware.Split('&');
            for (int i = 0; i < tokens.Length; i++)
            {
                string t = tokens[i];
                if (t.StartsWith("VID_", StringComparison.OrdinalIgnoreCase) && t.Length >= 8)
                    d.Vid = t.Substring(4, 4).ToUpperInvariant();
                else if (t.StartsWith("PID_", StringComparison.OrdinalIgnoreCase) && t.Length >= 8)
                    d.Pid = t.Substring(4, 4).ToUpperInvariant();
            }
        }

        private static void MatchQueue(DeviceInfo d, List<PrinterInfo> printers, Dictionary<string, string> portMap)
        {
            string port;
            if (portMap.TryGetValue(d.DeviceId, out port) && !string.IsNullOrEmpty(port))
            {
                d.PortName = port;
                for (int i = 0; i < printers.Count; i++)
                {
                    if (string.Equals(printers[i].PortName, port, StringComparison.OrdinalIgnoreCase))
                    {
                        d.HasQueue = true;
                        d.QueueName = printers[i].Name;
                        return;
                    }
                }
            }

            if (!string.IsNullOrEmpty(d.Name))
            {
                // مطابقة تامة للاسم أولًا
                for (int i = 0; i < printers.Count; i++)
                {
                    if (string.Equals(printers[i].Name, d.Name, StringComparison.OrdinalIgnoreCase))
                    {
                        d.HasQueue = true;
                        d.QueueName = printers[i].Name;
                        if (string.IsNullOrEmpty(d.PortName)) d.PortName = printers[i].PortName;
                        return;
                    }
                }
                // ثم مطابقة مطبّعة (تتجاهل الفواصل والمسافات واختلاف اللغة):
                // «XP80-FATURA» تساوي «XP80 FATURA» وتحتوي «XP80».
                string dn = NormalizeName(d.Name);
                if (!string.IsNullOrEmpty(dn))
                {
                    for (int i = 0; i < printers.Count; i++)
                    {
                        string pn = NormalizeName(printers[i].Name);
                        if (string.IsNullOrEmpty(pn)) continue;
                        if (pn == dn || pn.Contains(dn) || dn.Contains(pn))
                        {
                            d.HasQueue = true;
                            d.QueueName = printers[i].Name;
                            if (string.IsNullOrEmpty(d.PortName)) d.PortName = printers[i].PortName;
                            return;
                        }
                    }
                }
            }
        }

        /// <summary>
        /// الجهاز الواحد يظهر ككيانين (USB وUSBPRINT) ويتشاركان مقطع الموقع الأخير
        /// في المعرّف. اسم الجهاز لا يصلح مفتاحًا: الطابعة الواحدة تظهر بأسماء مختلفة،
        /// وطابعتان متطابقتان تفترقان بمقطع الموقع. نبقي الكيان الأغنى بالبيانات.
        /// </summary>
        private static List<DeviceInfo> Deduplicate(List<DeviceInfo> devices)
        {
            List<DeviceInfo> result = new List<DeviceInfo>();
            Dictionary<string, List<DeviceInfo>> groups = new Dictionary<string, List<DeviceInfo>>(StringComparer.OrdinalIgnoreCase);
            List<DeviceInfo> noKey = new List<DeviceInfo>();

            for (int i = 0; i < devices.Count; i++)
            {
                DeviceInfo d = devices[i];
                if (string.IsNullOrEmpty(d.Vid) || string.IsNullOrEmpty(d.Pid))
                {
                    noKey.Add(d);
                    continue;
                }
                string key = d.Vid + ":" + d.Pid + ":" + InstanceKey(d.DeviceId);
                List<DeviceInfo> group;
                if (!groups.TryGetValue(key, out group))
                {
                    group = new List<DeviceInfo>();
                    groups[key] = group;
                }
                group.Add(d);
            }

            foreach (KeyValuePair<string, List<DeviceInfo>> pair in groups)
            {
                List<DeviceInfo> group = pair.Value;
                if (group.Count == 1)
                {
                    result.Add(group[0]);
                    continue;
                }
                DeviceInfo best = group[0];
                int bestScore = DeviceScore(best);
                for (int i = 1; i < group.Count; i++)
                {
                    int score = DeviceScore(group[i]);
                    if (score > bestScore) { best = group[i]; bestScore = score; }
                }
                result.Add(best);
            }
            result.AddRange(noKey);
            return result;
        }

        private static string InstanceKey(string deviceId)
        {
            if (string.IsNullOrEmpty(deviceId)) return string.Empty;
            int i = deviceId.LastIndexOf('\\');
            string tail = i >= 0 && i < deviceId.Length - 1 ? deviceId.Substring(i + 1) : deviceId;
            return tail.ToUpperInvariant();
        }

        /// <summary>يرجّح الكيان الأغنى بالبيانات عند دمج وصفين للجهاز نفسه.</summary>
        private static int DeviceScore(DeviceInfo d)
        {
            int score = 0;
            if (d.HasQueue) score += 100;
            if (!string.IsNullOrEmpty(d.PortName)) score += 40;
            if (!string.IsNullOrEmpty(d.DeviceId) &&
                d.DeviceId.StartsWith("USBPRINT\\", StringComparison.OrdinalIgnoreCase)) score += 20;
            string n = NormalizeName(d.Name);
            if (!string.IsNullOrEmpty(n) && n != "usbprintingsupport") score += 5;
            return score;
        }

        private static string NormalizeName(string value)
        {
            if (string.IsNullOrEmpty(value)) return string.Empty;
            StringBuilder sb = new StringBuilder(value.Length);
            for (int i = 0; i < value.Length; i++)
            {
                char c = value[i];
                if (char.IsLetterOrDigit(c)) sb.Append(char.ToLowerInvariant(c));
            }
            return sb.ToString();
        }

        // ----------------------------------------------------------- port maps

        /// <summary>
        /// يقرأ كل قيم منفذ USB (Parent Device Id وDevice Id وDevice Path)
        /// ويبني خريطة معرّف الجهاز ← المنفذ. قراءة قيمة واحدة كانت سبب فشل التجهيز.
        /// </summary>
        private static Dictionary<string, string> ReadUsbPortMap()
        {
            Dictionary<string, string> map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            try
            {
                using (RegistryKey ports = Registry.LocalMachine.OpenSubKey(UsbPortsKey))
                {
                    if (ports == null) { Log("USB port key not found"); return map; }
                    string[] names = ports.GetSubKeyNames();
                    for (int i = 0; i < names.Length; i++)
                    {
                        using (RegistryKey key = ports.OpenSubKey(names[i]))
                        {
                            if (key == null) continue;
                            string[] valueNames = key.GetValueNames();
                            for (int v = 0; v < valueNames.Length; v++)
                            {
                                string value = key.GetValue(valueNames[v]) as string;
                                if (string.IsNullOrEmpty(value)) continue;
                                string id = null;
                                string trimmed = value.Trim();
                                if (trimmed.StartsWith("USB\\", StringComparison.OrdinalIgnoreCase) ||
                                    trimmed.StartsWith("USBPRINT\\", StringComparison.OrdinalIgnoreCase))
                                {
                                    id = trimmed;
                                }
                                else if (trimmed.StartsWith(@"\\?\usb#", StringComparison.OrdinalIgnoreCase))
                                {
                                    id = NormalizeDevicePath(trimmed);
                                }
                                if (!string.IsNullOrEmpty(id) && !map.ContainsKey(id))
                                    map[id] = names[i];
                            }
                        }
                    }
                }
            }
            catch (Exception ex) { Log("ReadUsbPortMap: " + ex.Message); }
            return map;
        }

        /// <summary>
        /// \\?\usb#vid_6868&pid_0500&mi_00#6&13de843e&0&0000#{guid}
        ///   ← USB\VID_6868&PID_0500&MI_00\6&13DE843E&0&0000
        /// </summary>
        private static string NormalizeDevicePath(string path)
        {
            string s = path.Trim();
            const string prefix = @"\\?\usb#";
            if (!s.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return null;
            s = s.Substring(prefix.Length);
            int lastHash = s.LastIndexOf('#');
            if (lastHash > 0) s = s.Substring(0, lastHash);
            string[] segments = s.Split('#');
            if (segments.Length < 2) return null;
            StringBuilder sb = new StringBuilder("USB\\");
            sb.Append(segments[0].ToUpperInvariant());
            for (int i = 1; i < segments.Length; i++) sb.Append('\\').Append(segments[i].ToUpperInvariant());
            return sb.ToString();
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private sealed class PORT_INFO_2
        {
            public string pPortName;
            public string pMonitorName;
            public string pDescription;
            public uint fPortType;
            public uint Reserved;
        }

        [DllImport("winspool.drv", EntryPoint = "EnumPortsW", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool EnumPorts(string pName, uint level, IntPtr pPorts, uint cbBuf, out uint pcbNeeded, out uint pcReturned);

        /// <summary>منافذ USB من ويندوز — محمية بمهلة حتى لا يعلّق مراقب المنافذ الكشف كله.</summary>
        private static List<PortInfo> ReadUsbPorts(Dictionary<string, string> portMap)
        {
            return Guard("ReadUsbPorts", 6000, new List<PortInfo>(), delegate
            {
                return ReadUsbPortsCore(portMap);
            });
        }

        private static List<PortInfo> ReadUsbPortsCore(Dictionary<string, string> portMap)
        {
            List<PortInfo> list = new List<PortInfo>();
            Dictionary<string, PortInfo> byName = new Dictionary<string, PortInfo>(StringComparer.OrdinalIgnoreCase);

            try
            {
                uint needed;
                uint returned;
                EnumPorts(null, 2, IntPtr.Zero, 0, out needed, out returned);
                if (needed == 0) return list;
                IntPtr buffer = Marshal.AllocHGlobal((int)needed);
                try
                {
                    if (EnumPorts(null, 2, buffer, needed, out needed, out returned))
                    {
                        int size = Marshal.SizeOf(typeof(PORT_INFO_2));
                        for (int i = 0; i < returned; i++)
                        {
                            IntPtr item = new IntPtr(buffer.ToInt64() + i * size);
                            PORT_INFO_2 raw = (PORT_INFO_2)Marshal.PtrToStructure(item, typeof(PORT_INFO_2));
                            if (raw == null || string.IsNullOrEmpty(raw.pPortName)) continue;
                            if (!raw.pPortName.StartsWith("USB", StringComparison.OrdinalIgnoreCase)) continue;
                            PortInfo port = new PortInfo();
                            port.Name = raw.pPortName;
                            port.Description = raw.pDescription;
                            list.Add(port);
                            byName[port.Name] = port;
                        }
                    }
                }
                finally { Marshal.FreeHGlobal(buffer); }
            }
            catch (Exception ex) { Log("EnumPorts: " + ex.Message); }

            // نضيف معرّفات الأجهزة من الخريطة إلى كل منفذ
            foreach (KeyValuePair<string, string> pair in portMap)
            {
                PortInfo port;
                if (byName.TryGetValue(pair.Value, out port)) port.DeviceIds.Add(pair.Key);
            }

            // إن فشل EnumPorts نكمل بأسماء المنافذ من السجل
            if (list.Count == 0)
            {
                foreach (KeyValuePair<string, string> pair in portMap)
                {
                    if (!byName.ContainsKey(pair.Value))
                    {
                        PortInfo port = new PortInfo();
                        port.Name = pair.Value;
                        list.Add(port);
                        byName[port.Name] = port;
                    }
                    byName[pair.Value].DeviceIds.Add(pair.Key);
                }
            }

            return list;
        }

        private static bool SameHardware(string deviceId, DeviceInfo device)
        {
            if (string.IsNullOrEmpty(deviceId)) return false;
            string vid;
            string pid;
            ParseHardware(deviceId, out vid, out pid);
            return !string.IsNullOrEmpty(vid) && vid == device.Vid && pid == device.Pid;
        }

        private static void ParseHardware(string text, out string vid, out string pid)
        {
            vid = null;
            pid = null;
            if (string.IsNullOrEmpty(text)) return;
            int v = text.IndexOf("VID_", StringComparison.OrdinalIgnoreCase);
            if (v >= 0 && text.Length >= v + 8) vid = text.Substring(v + 4, 4).ToUpperInvariant();
            int p = text.IndexOf("PID_", StringComparison.OrdinalIgnoreCase);
            if (p >= 0 && text.Length >= p + 8) pid = text.Substring(p + 4, 4).ToUpperInvariant();
        }

        // ------------------------------------------------------- provision steps

        private static string currentOutFile;
        private static string currentStep = "start";

        /// <summary>
        /// علامة خطوة تُكتب قبل كل عمل خطر. الانهيار الأصلي (Access Violation مثلًا)
        /// لا يلتقطه catch ولا يكتب نتيجة، فتبقى آخر خطوة في السجل وملف النتيجة
        /// ونعرف موضع العطل بدل «لم تُرجع نتيجة» بلا سبب.
        /// </summary>
        private static void SetStep(string step)
        {
            currentStep = step;
            Log("step=" + step);
            if (string.IsNullOrEmpty(currentOutFile)) return;
            Result running = new Result
            {
                Ok = false,
                Error = "running",
                State = "running",
                Step = step,
                Message = "الأداة ما زالت تعمل — الخطوة: " + DescribeStep(step)
            };
            WriteResult(currentOutFile, running, false);
            WriteCanonicalResult(running);
        }

        private static string DescribeStep(string step)
        {
            if (step == "spooler") return "فحص خدمة الطباعة";
            if (step == "driver") return "اختيار تعريف الطباعة";
            if (step == "create") return "إنشاء الطابور في ويندوز";
            if (step == "verify") return "التحقق من الطابور";
            return "بدء التجهيز";
        }

        private static void OnUnhandledException(object sender, UnhandledExceptionEventArgs e)
        {
            CrashResult("unhandled", e == null ? null : e.ExceptionObject as Exception);
        }

        private static void OnThreadException(object sender, System.Threading.ThreadExceptionEventArgs e)
        {
            CrashResult("thread", e == null ? null : e.Exception);
        }

        private static void CrashResult(string kind, Exception ex)
        {
            try
            {
                string message = ex == null ? "انهيار غير معروف" : ex.GetType().Name + ": " + ex.Message;
                Log("CRASH kind=" + kind + " step=" + currentStep + " " + message +
                    (ex == null ? string.Empty : "\n" + ex.StackTrace));
                Result crashed = new Result
                {
                    Ok = false,
                    Error = "agent_crashed",
                    State = "done",
                    Step = currentStep,
                    Message = "انهارت أداة التجهيز عند خطوة: " + DescribeStep(currentStep),
                    Detail = message
                };
                WriteResult(currentOutFile, crashed, false);
                WriteCanonicalResult(crashed);
            }
            catch { /* لا شيء نفعله أثناء الانهيار */ }
        }

        // ----------------------------------------------------------- provision

        private static int CmdProvision(string[] args)
        {
            string outFile = GetOption(args, "--out");
            if (string.IsNullOrEmpty(outFile)) outFile = Path.Combine(DataDir(), "last-provision.json");
            string deviceId = args.Length > 1 ? args[1] : string.Empty;
            Log("provision request device=" + deviceId + " out=" + outFile);
            if (string.IsNullOrEmpty(deviceId) || deviceId.StartsWith("--"))
            {
                Result missing = new Result { Ok = false, Error = "missing_device", Message = "لم يُحدَّد الجهاز" };
                WriteResult(outFile, missing);
                WriteCanonicalResult(missing);
                return 2;
            }

            bool alreadyElevated = HasFlag(args, "--elevated");
            bool noElevate = HasFlag(args, "--no-elevate");
            if (!IsAdministrator() && !noElevate && !alreadyElevated)
                return RelaunchElevated(args, outFile);

            DateTime started = DateTime.Now;
            Result result = Provision(deviceId, GetOption(args, "--port"), GetOption(args, "--name"), false);
            Log("provision done ok=" + (result.Ok ? "true" : "false") +
                " error=" + (result.Error ?? "-") +
                " queue=" + (result.QueueName ?? "-") +
                " ms=" + ((int)(DateTime.Now - started).TotalMilliseconds).ToString(CultureInfo.InvariantCulture));

            // النتيجة تُكتب أولًا. إنشاء مهمة schtasks قد يعلّق على أجهزة مقيدة،
            // وكان يحدث قبل كتابة النتيجة فتظهر للمستخدم «لم تصل نتيجة».
            WriteResult(outFile, result);
            WriteCanonicalResult(result);
            if (result.Ok && result.Created) EnsureProvisionTask();
            return result.Ok ? 0 : 1;
        }

        private static int CmdProvisionAll(string[] args)
        {
            string outFile = GetOption(args, "--out");
            if (!IsAdministrator())
            {
                Result denied = new Result { Ok = false, Error = "not_elevated", Message = "التجهيز الصامت يحتاج صلاحية مدير" };
                WriteResult(outFile, denied);
                WriteCanonicalResult(denied);
                return 5;
            }

            List<PrinterInfo> printers = GetPrinters();
            Dictionary<string, string> portMap = ReadUsbPortMap();
            List<DeviceInfo> devices = GetDevices(printers, portMap);
            int created = 0;
            int failed = 0;
            StringBuilder log = new StringBuilder();
            for (int i = 0; i < devices.Count; i++)
            {
                DeviceInfo d = devices[i];
                if (d.HasQueue) continue;
                Result r = Provision(d.DeviceId, null, null, true);
                if (r.Ok) created++; else failed++;
                log.Append(DateTime.Now.ToString("HH:mm:ss")).Append(' ')
                   .Append(d.Name).Append(" => ").Append(r.Ok ? "ok " + r.QueueName : r.Error).Append('\n');
            }
            Log("provision-all: created=" + created + " failed=" + failed + "\n" + log);

            Result summary = new Result
            {
                Ok = true,
                Message = "created=" + created.ToString(CultureInfo.InvariantCulture) +
                          " failed=" + failed.ToString(CultureInfo.InvariantCulture)
            };
            WriteResult(outFile, summary);
            WriteCanonicalResult(summary);
            return 0;
        }

        private static int RelaunchElevated(string[] args, string outFile)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = Application.ExecutablePath;
                psi.Arguments = BuildArgs(args, "--elevated");
                psi.Verb = "runas";
                psi.UseShellExecute = true;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                using (Process process = Process.Start(psi))
                {
                    if (process == null) throw new InvalidOperationException("لم تبدأ العملية المرفوعة");
                    // النتيجة تُكتب من العملية المرفوعة؛ لا ننتظرها إلى الأبد إن علقت.
                    if (!process.WaitForExit(90000))
                    {
                        Log("elevated child timeout");
                        return 6;
                    }
                    Log("elevated exit=" + process.ExitCode);
                    return process.ExitCode;
                }
            }
            catch (Exception ex)
            {
                Log("elevation failed: " + ex.Message);
                Result cancelled = new Result
                {
                    Ok = false,
                    Error = "elevation_cancelled",
                    Message = "لم يُسمح بتجهيز الطابعة (أُلغيت نافذة صلاحيات Windows)",
                    DeviceId = args.Length > 1 ? args[1] : null
                };
                WriteResult(outFile, cancelled);
                WriteCanonicalResult(cancelled);
                return 5;
            }
        }

        private static string BuildArgs(string[] args, string extra)
        {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < args.Length; i++)
            {
                if (i > 0) sb.Append(' ');
                string a = args[i] ?? string.Empty;
                sb.Append('"').Append(a.Replace("\"", "\\\"")).Append('"');
            }
            sb.Append(' ').Append(extra);
            return sb.ToString();
        }

        private static Result Provision(string deviceId, string forcedPort, string forcedName, bool silent)
        {
            List<PrinterInfo> printers = GetPrinters();
            Dictionary<string, string> portMap = ReadUsbPortMap();
            List<PortInfo> usbPorts = ReadUsbPorts(portMap);
            List<DeviceInfo> devices = GetDevices(printers, portMap);

            DeviceInfo device = null;
            for (int i = 0; i < devices.Count; i++)
            {
                if (string.Equals(devices[i].DeviceId, deviceId, StringComparison.OrdinalIgnoreCase))
                {
                    device = devices[i];
                    break;
                }
            }
            if (device == null)
            {
                Log("device not found: " + deviceId);
                return new Result { Ok = false, Error = "device_not_found", Message = "الجهاز غير موصول الآن", DeviceId = deviceId };
            }

            if (device.HasQueue && !string.IsNullOrEmpty(device.QueueName))
                return new Result { Ok = true, Created = false, QueueName = device.QueueName, PortName = device.PortName, DeviceId = deviceId };

            string error = null;
            string port = string.IsNullOrEmpty(forcedPort) ? ResolvePort(device, printers, portMap, usbPorts, out error) : forcedPort.Trim();
            if (string.IsNullOrEmpty(port))
            {
                Log("port resolve failed for " + deviceId + " error=" + error);
                return new Result
                {
                    Ok = false,
                    Error = string.IsNullOrEmpty(error) ? "no_port" : error,
                    Message = DescribePortError(error),
                    DeviceId = deviceId
                };
            }

            string queue = string.IsNullOrEmpty(forcedName) ? BuildQueueName(device.Name) : forcedName.Trim();

            for (int i = 0; i < printers.Count; i++)
            {
                if (string.Equals(printers[i].Name, queue, StringComparison.OrdinalIgnoreCase))
                    return new Result { Ok = true, Created = false, QueueName = printers[i].Name, PortName = printers[i].PortName, DeviceId = deviceId };
            }

            SetStep("spooler");
            if (!SpoolerRunning())
                return new Result
                {
                    Ok = false,
                    Error = "spooler_off",
                    Message = "خدمة الطباعة في ويندوز متوقفة — شغّلها ثم أعد المحاولة",
                    DeviceId = deviceId
                };

            SetStep("driver");
            string driver = ResolveGenericDriver();

            SetStep("create");
            Log("use driver=" + driver + " port=" + port + " queue=" + queue);
            string createError;
            string createDetail;
            bool created = AddGenericQueue(queue, port, driver, out createError, out createDetail);
            if (!created)
            {
                Log("create queue failed error=" + (createError ?? "-") + " detail=" + (createDetail ?? "-"));
                return new Result
                {
                    Ok = false,
                    Error = string.IsNullOrEmpty(createError) ? "add_printer_failed" : createError,
                    Message = createError == "no_driver"
                        ? "تعريف النص العام غير متوفر أو غير متوافق على هذا الجهاز — ثبّت تعريف الشركة ثم أعد المحاولة"
                        : "تعذر إنشاء الطابور — ثبّت تعريف الشركة ثم أعد المحاولة",
                    Detail = createDetail,
                    QueueName = queue,
                    PortName = port,
                    DeviceId = deviceId
                };
            }

            SetStep("verify");
            Log("created queue=" + queue + " port=" + port + " device=" + deviceId);
            return new Result { Ok = true, Created = true, QueueName = queue, PortName = port, DeviceId = deviceId };
        }

        private static string DescribePortError(string error)
        {
            if (error == "port_ambiguous")
                return "وُجد أكثر من منفذ USB محتمل — أعد توصيل الطابعة وحدها ثم أعد المحاولة";
            if (error == "task_failed")
                return "تعذر التشغيل الصامت — جرّب زر التجهيز مرة أخرى";
            return "لم نجد منفذ USB لهذا الجهاز — ثبّت تعريف الشركة أو أعد توصيل الطابعة";
        }

        /// <summary>
        /// يختار منفذ الجهاز بترتيب موثوق، لا بتخمين «أول منفذ حر»:
        /// 1) معرّف الجهاز نفسه (بما فيه Device Path المطبَّع).
        /// 2) نفس VID/PID إن كان مرشحًا واحدًا.
        /// 3) وصف المنفذ يطابق اسم الجهاز.
        /// 4) المنفذ الوحيد غير المستخدم.
        /// </summary>
        private static string ResolvePort(DeviceInfo device, List<PrinterInfo> printers, Dictionary<string, string> portMap, List<PortInfo> usbPorts, out string error)
        {
            error = null;

            string mapped;
            if (portMap.TryGetValue(device.DeviceId, out mapped) && !string.IsNullOrEmpty(mapped)) return mapped;

            List<string> sameHardware = new List<string>();
            foreach (KeyValuePair<string, string> pair in portMap)
            {
                if (SameHardware(pair.Key, device) && !sameHardware.Contains(pair.Value)) sameHardware.Add(pair.Value);
            }
            if (sameHardware.Count == 1) return sameHardware[0];

            string normalizedDeviceName = NormalizeName(device.Name);
            if (!string.IsNullOrEmpty(normalizedDeviceName))
            {
                List<string> byDescription = new List<string>();
                for (int i = 0; i < usbPorts.Count; i++)
                {
                    string desc = NormalizeName(usbPorts[i].Description);
                    if (string.IsNullOrEmpty(desc)) continue;
                    if (desc.Contains(normalizedDeviceName) || normalizedDeviceName.Contains(desc))
                    {
                        if (!byDescription.Contains(usbPorts[i].Name)) byDescription.Add(usbPorts[i].Name);
                    }
                }
                if (byDescription.Count == 1) return byDescription[0];
                if (byDescription.Count > 1) { error = "port_ambiguous"; return null; }
            }

            HashSet<string> used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < printers.Count; i++)
            {
                string p = printers[i].PortName;
                if (!string.IsNullOrEmpty(p)) used.Add(p.Trim());
            }

            List<string> free = new List<string>();
            for (int i = 0; i < usbPorts.Count; i++)
            {
                if (!used.Contains(usbPorts[i].Name)) free.Add(usbPorts[i].Name);
            }
            free.Sort(ComparePortNames);

            if (free.Count == 1) return free[0];
            if (free.Count == 0)
            {
                error = "no_port";
                return null;
            }

            List<string> freeSameHardware = new List<string>();
            for (int i = 0; i < usbPorts.Count; i++)
            {
                if (!free.Contains(usbPorts[i].Name)) continue;
                for (int j = 0; j < usbPorts[i].DeviceIds.Count; j++)
                {
                    if (SameHardware(usbPorts[i].DeviceIds[j], device))
                    {
                        freeSameHardware.Add(usbPorts[i].Name);
                        break;
                    }
                }
            }
            if (freeSameHardware.Count == 1) return freeSameHardware[0];

            error = "port_ambiguous";
            return null;
        }

        private static int ComparePortNames(string a, string b)
        {
            int na = ParseTrailingNumber(a);
            int nb = ParseTrailingNumber(b);
            if (na != nb) return na.CompareTo(nb);
            return string.Compare(a, b, StringComparison.OrdinalIgnoreCase);
        }

        private static int ParseTrailingNumber(string value)
        {
            int i = value.Length - 1;
            while (i >= 0 && char.IsDigit(value[i])) i--;
            int n;
            if (i < value.Length - 1 && int.TryParse(value.Substring(i + 1), out n)) return n;
            return 0;
        }

        private static string BuildQueueName(string deviceName)
        {
            string name = string.IsNullOrEmpty(deviceName) ? "USB Printer" : deviceName.Trim();
            if (name.Length > 54) name = name.Substring(0, 54).Trim();
            char[] invalid = new char[] { '\\', '/', ':', '*', '?', '"', '<', '>', '|', ',' };
            for (int i = 0; i < invalid.Length; i++) name = name.Replace(invalid[i], ' ');
            name = name.Replace("  ", " ").Trim();
            return "Vexnar - " + name;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private sealed class PRINTER_INFO_2
        {
            public string pServerName;
            public string pPrinterName;
            public string pShareName;
            public string pPortName;
            public string pDriverName;
            public string pComment;
            public string pLocation;
            public IntPtr pDevMode;
            public string pSepFile;
            public string pPrintProcessor;
            public string pDatatype;
            public string pParameters;
            public IntPtr pSecurityDescriptor;
            public uint Attributes;
            public uint Priority;
            public uint DefaultPriority;
            public uint StartTime;
            public uint UntilTime;
            public uint Status;
            public uint cJobs;
            public uint AveragePPM;
        }

        [DllImport("winspool.drv", EntryPoint = "EnumPrintersW", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool EnumPrinters(uint Flags, string Name, uint Level, IntPtr pPrinterEnum,
            uint cbBuf, out uint pcbNeeded, out uint pcReturned);

        [DllImport("winspool.drv", EntryPoint = "GetDefaultPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool GetDefaultPrinter(StringBuilder pszBuffer, ref uint pcchBuffer);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private sealed class DRIVER_INFO_2
        {
            public uint cVersion;
            public string pName;
            public string pEnvironment;
            public string pDriverPath;
            public string pDataFile;
            public string pConfigFile;
        }

        [DllImport("winspool.drv", EntryPoint = "EnumPrinterDriversW", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool EnumPrinterDrivers(string pName, string pEnvironment, uint Level,
            IntPtr pDriverInfo, uint cbBuf, out uint pcbNeeded, out uint pcReturned);

        /// <summary>
        /// إنشاء الطابور عبر مسار ويندوز المدعوم: Add-Printer ثم prnmngr.vbs الاحتياطي.
        ///
        /// لماذا لا ننادي AddPrinter من عمليتنا؟ سجل جهاز زبون أثبت أن النداء ينهي الأداة
        /// بانهيار أصلي 0xC0000005 (Access Violation) قبل إنشاء الطابور وبعد نجاح كل
        /// الكشف والمنفذ والتعريف. تنفيذ الإنشاء في عملية ويندوز مستقلة يعني أن أي عطل
        /// فيها يعود كرمز خروج ورسالة مفهومة، ولا يضيّع التجهيز كله.
        /// </summary>
        private static bool AddGenericQueue(string queueName, string portName, string driverName, out string errorKey, out string detail)
        {
            errorKey = null;
            detail = null;

            // 1) Add-Printer — الأمر الرسمي في PrintManagement (ويندوز 8+)، ورسائله مفهومة.
            try
            {
                string script =
                    "try{[Console]::OutputEncoding=[Text.Encoding]::UTF8}catch{};" +
                    "$ErrorActionPreference='Stop';" +
                    "if (Get-Printer -Name '" + PsQuote(queueName) + "' -ErrorAction SilentlyContinue) { 'EXISTS'; exit 0 };" +
                    "Add-Printer -Name '" + PsQuote(queueName) + "' -DriverName '" + PsQuote(driverName) +
                    "' -PortName '" + PsQuote(portName) + "' -ErrorAction Stop;" +
                    "'OK'; exit 0";
                string output;
                int exit = RunPowerShell(script, 60000, out output);
                Log("add-printer exit=" + exit.ToString(CultureInfo.InvariantCulture) + " out=" + Shorten(output, 400));
                if (QueueExists(queueName)) return true;
                detail = "Add-Printer: " + (string.IsNullOrEmpty(output) ? "exit=" + exit.ToString(CultureInfo.InvariantCulture) : Shorten(output, 600));
            }
            catch (Exception ex) { detail = "Add-Printer: " + ex.Message; }

            // 2) prnmngr.vbs — أداة ويندوز القديمة (cscript) بنفس واجهة الإنشاء.
            try
            {
                string script = FindPrnmngr();
                if (!string.IsNullOrEmpty(script))
                {
                    string args = "//nologo \"" + script + "\" -a -p \"" + queueName + "\" -m \"" + driverName + "\" -r \"" + portName + "\"";
                    string output2;
                    int exit2 = RunProcess(Path.Combine(Environment.SystemDirectory, "cscript.exe"), args, 60000, out output2);
                    Log("prnmngr exit=" + exit2.ToString(CultureInfo.InvariantCulture) + " out=" + Shorten(output2, 300));
                    if (QueueExists(queueName)) return true;
                    if (!string.IsNullOrEmpty(output2))
                        detail = (detail ?? string.Empty) + " | prnmngr: " + Shorten(output2, 400);
                }
            }
            catch (Exception ex) { detail = (detail ?? string.Empty) + " | prnmngr: " + ex.Message; }

            errorKey = LooksLikeDriverProblem(detail) ? "no_driver" : "add_printer_failed";
            return false;
        }

        private static bool QueueExists(string name)
        {
            try
            {
                List<PrinterInfo> list = EnumPrintersCore();
                for (int i = 0; i < list.Count; i++)
                {
                    if (string.Equals(list[i].Name, name, StringComparison.OrdinalIgnoreCase)) return true;
                }
            }
            catch (Exception ex) { Log("QueueExists: " + ex.Message); }
            return false;
        }

        private static string FindPrnmngr()
        {
            try
            {
                string root = Path.Combine(Environment.SystemDirectory, "Printing_Admin_Scripts");
                if (!Directory.Exists(root)) return null;
                string[] dirs = Directory.GetDirectories(root);
                for (int i = 0; i < dirs.Length; i++)
                {
                    string candidate = Path.Combine(dirs[i], "prnmngr.vbs");
                    if (File.Exists(candidate)) return candidate;
                }
                string direct = Path.Combine(root, "prnmngr.vbs");
                return File.Exists(direct) ? direct : null;
            }
            catch { return null; }
        }

        private static bool LooksLikeDriverProblem(string text)
        {
            if (string.IsNullOrEmpty(text)) return false;
            string value = text.ToLowerInvariant();
            return value.Contains("driver") || value.Contains("1793") || value.Contains("pilote") ||
                   value.Contains("تعريف") || value.Contains("introuvable") || value.Contains("unknown");
        }

        private static string PsQuote(string value)
        {
            return (value ?? string.Empty).Replace("'", "''");
        }

        private static string Shorten(string text, int max)
        {
            string value = (text ?? string.Empty).Replace("\r", " ").Replace("\n", " ").Trim();
            if (value.Length <= max) return value;
            return value.Substring(0, max) + "…";
        }

        private static int RunPowerShell(string script, int timeoutMs, out string output)
        {
            string exe = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
            string encoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(script ?? string.Empty));
            return RunProcess(exe, "-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand " + encoded, timeoutMs, out output);
        }

        /// <summary>تشغيل أمر ويندوز بلا نافذة مع مهلة، وإرجاع رمز الخروج وخرجيه.</summary>
        private static int RunProcess(string file, string arguments, int timeoutMs, out string output)
        {
            output = string.Empty;
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = file;
                psi.Arguments = arguments;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;
                using (Process process = Process.Start(psi))
                {
                    if (process == null) return -1;
                    StringBuilder outBuf = new StringBuilder();
                    StringBuilder errBuf = new StringBuilder();
                    System.Threading.Thread outThread = new System.Threading.Thread(delegate()
                    {
                        try { outBuf.Append(process.StandardOutput.ReadToEnd()); }
                        catch { /* الأنبوب أُغلق */ }
                    });
                    System.Threading.Thread errThread = new System.Threading.Thread(delegate()
                    {
                        try { errBuf.Append(process.StandardError.ReadToEnd()); }
                        catch { /* الأنبوب أُغلق */ }
                    });
                    outThread.IsBackground = true;
                    errThread.IsBackground = true;
                    outThread.Start();
                    errThread.Start();

                    bool exited = process.WaitForExit(timeoutMs);
                    if (!exited)
                    {
                        try { process.Kill(); } catch { }
                        outThread.Join(2000);
                        errThread.Join(2000);
                        output = "انتهت المهلة";
                        return -2;
                    }
                    outThread.Join(3000);
                    errThread.Join(3000);

                    string text = outBuf.ToString().Trim();
                    string error = errBuf.ToString().Trim();
                    if (error.Length > 0) text = (text + " " + error).Trim();
                    output = text;
                    return process.ExitCode;
                }
            }
            catch (Exception ex)
            {
                output = ex.Message;
                return -1;
            }
        }

        // -------------------------------------------------------- scheduled task

        /// <summary>
        /// مهمة مجدولة عالية الصلاحيات تسمح بتجهيز أي طابعة جديدة لاحقًا
        /// بلا نافذة UAC. تُنشأ مرة واحدة أثناء أول تجهيز مرفوع.
        /// </summary>
        private static int CmdInstallTask()
        {
            if (!IsAdministrator())
            {
                Console.WriteLine("{\"ok\":false,\"error\":\"not_elevated\"}");
                return 5;
            }
            bool ok = EnsureProvisionTask();
            Console.WriteLine(ok ? "{\"ok\":true}" : "{\"ok\":false,\"error\":\"task_create_failed\"}");
            return ok ? 0 : 1;
        }

        private static bool EnsureProvisionTask()
        {
            try
            {
                string exe = Application.ExecutablePath;
                if (string.IsNullOrEmpty(exe)) return false;
                string action = "\"" + exe + "\" provision-all --silent";
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = Path.Combine(Environment.SystemDirectory, "schtasks.exe");
                psi.Arguments = "/Create /TN " + TaskName + " /TR \"" + action.Replace("\"", "\\\"") + "\" /SC ONCE /ST 23:59 /RL HIGHEST /F";
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                using (Process p = Process.Start(psi))
                {
                    if (p == null) return false;
                    // بلا Redirect: ReadToEnd كان ينتظر خروج العملية بلا سقف زمني.
                    if (!p.WaitForExit(15000))
                    {
                        try { p.Kill(); } catch { }
                        Log("schtasks create TIMEOUT");
                        return false;
                    }
                    if (p.ExitCode != 0) Log("schtasks create failed exit=" + p.ExitCode.ToString(CultureInfo.InvariantCulture));
                    return p.ExitCode == 0;
                }
            }
            catch (Exception ex)
            {
                Log("EnsureProvisionTask: " + ex.Message);
                return false;
            }
        }

        private static bool IsAdministrator()
        {
            try
            {
                using (WindowsIdentity identity = WindowsIdentity.GetCurrent())
                {
                    WindowsPrincipal principal = new WindowsPrincipal(identity);
                    return principal.IsInRole(WindowsBuiltInRole.Administrator);
                }
            }
            catch { return false; }
        }

        // --------------------------------------------------------------- watch

        private sealed class WatchWindow : NativeWindow
        {
            public event EventHandler Changed;

            public WatchWindow()
            {
                CreateParams cp = new CreateParams();
                CreateHandle(cp);
            }

            protected override void WndProc(ref Message m)
            {
                if (m.Msg == 0x0219 /* WM_DEVICECHANGE */ && Changed != null)
                    Changed(this, EventArgs.Empty);
                base.WndProc(ref m);
            }
        }

        private static int CmdWatch()
        {
            WatchWindow window = new WatchWindow();
            Timer debounce = new Timer();
            debounce.Interval = 900;
            debounce.Tick += delegate
            {
                debounce.Stop();
                Console.WriteLine("{\"event\":\"devices-changed\"}");
                Console.Out.Flush();
            };
            window.Changed += delegate
            {
                debounce.Stop();
                debounce.Start();
            };

            Console.WriteLine("{\"event\":\"ready\"}");
            Console.Out.Flush();

            Application.Run();
            return 0;
        }

        // ----------------------------------------------------------- utilities

        /// <summary>
        /// يشغّل عملية ثقيلة (WMI غالبًا) في خيط خلفي بمهلة. عند التجاوز يعيد البديل
        /// ويسجّل السبب، فلا تُبتلع نتيجة التجهيز كلها بسبب استعلام معلّق.
        /// </summary>
        private static T Guard<T>(string label, int timeoutMs, T fallback, Func<T> work) where T : class
        {
            T result = fallback;
            bool done = false;
            System.Threading.Thread thread = new System.Threading.Thread(delegate()
            {
                try { result = work(); done = true; }
                catch (Exception ex) { Log(label + ": " + ex.Message); }
            });
            thread.IsBackground = true;
            thread.Start();
            if (!thread.Join(timeoutMs))
            {
                Log(label + " TIMEOUT after " + timeoutMs.ToString(CultureInfo.InvariantCulture) + "ms");
                return fallback;
            }
            return done ? result : fallback;
        }

        private static List<string> EnumPrinterDriverNames()
        {
            List<string> names = new List<string>();
            uint needed;
            uint returned;
            EnumPrinterDrivers(null, null, 2, IntPtr.Zero, 0, out needed, out returned);
            if (needed == 0) return names;
            IntPtr buffer = Marshal.AllocHGlobal((int)needed);
            try
            {
                if (!EnumPrinterDrivers(null, null, 2, buffer, needed, out needed, out returned)) return names;
                int size = Marshal.SizeOf(typeof(DRIVER_INFO_2));
                for (int i = 0; i < returned; i++)
                {
                    IntPtr item = new IntPtr(buffer.ToInt64() + i * size);
                    DRIVER_INFO_2 d = (DRIVER_INFO_2)Marshal.PtrToStructure(item, typeof(DRIVER_INFO_2));
                    if (d != null && !string.IsNullOrEmpty(d.pName)) names.Add(d.pName);
                }
            }
            finally { Marshal.FreeHGlobal(buffer); }
            return names;
        }

        private static string cachedGenericDriver;

        /// <summary>
        /// اسم تعريف «نص فقط» كما هو مثبّت فعلًا في ويندوز (قد يكون مترجمًا).
        /// الاعتماد على اسم إنجليزي ثابت كان يُفشل الإنشاء على ويندوز بلغة أخرى.
        /// </summary>
        private static string ResolveGenericDriver()
        {
            if (cachedGenericDriver != null) return cachedGenericDriver;
            try
            {
                List<string> drivers = EnumPrinterDriverNames();
                for (int i = 0; i < drivers.Count; i++)
                {
                    string n = drivers[i].ToLowerInvariant();
                    if (n.Contains("generic / text") || n.Contains("generic/text") ||
                        n.Contains("texte seul") || n.Contains("générique") || n.Contains("generique"))
                    {
                        cachedGenericDriver = drivers[i];
                        return cachedGenericDriver;
                    }
                }
            }
            catch (Exception ex) { Log("EnumPrinterDrivers: " + ex.Message); }
            cachedGenericDriver = GenericDriver;
            return cachedGenericDriver;
        }

        private static bool SpoolerRunning()
        {
            try { return Process.GetProcessesByName("spoolsv").Length > 0; }
            catch { return false; }
        }

        private static string DataDir()
        {
            try
            {
                string dir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Vexnar");
                if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
                return dir;
            }
            catch
            {
                string fallback = Path.Combine(Path.GetTempPath(), "Vexnar");
                try { if (!Directory.Exists(fallback)) Directory.CreateDirectory(fallback); } catch { }
                return fallback;
            }
        }

        private static void Log(string message)
        {
            try
            {
                string file = Path.Combine(DataDir(), "printer-agent.log");
                if (File.Exists(file) && new FileInfo(file).Length > 1024 * 1024) File.Delete(file);
                File.AppendAllText(file,
                    DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + message + Environment.NewLine,
                    new UTF8Encoding(false));
            }
            catch { /* التسجيل لا يجب أن يُفشل التجهيز */ }
        }

        private static string ResultJson(Result result)
        {
            StringBuilder sb = new StringBuilder();
            sb.Append('{');
            sb.Append("\"ok\":").Append(result.Ok ? "true" : "false");
            AppendPair(sb, "error", result.Error, false);
            AppendPair(sb, "message", result.Message, false);
            AppendPair(sb, "queueName", result.QueueName, false);
            AppendPair(sb, "portName", result.PortName, false);
            AppendPair(sb, "deviceId", result.DeviceId, false);
            AppendPair(sb, "state", string.IsNullOrEmpty(result.State) ? "done" : result.State, false);
            AppendPair(sb, "step", result.Step, false);
            AppendPair(sb, "detail", result.Detail, false);
            sb.Append(",\"created\":").Append(result.Created ? "true" : "false");
            sb.Append('}');
            return sb.ToString();
        }

        /// <summary>نسخة موحّدة يقرأها البرنامج دائمًا: %ProgramData%\Vexnar\last-provision.json</summary>
        private static void WriteCanonicalResult(Result result)
        {
            try
            {
                string path = Path.Combine(DataDir(), "last-provision.json");
                File.WriteAllText(path, ResultJson(result), new UTF8Encoding(false));
            }
            catch (Exception ex) { Log("WriteCanonicalResult failed: " + ex.Message); }
        }

        private static void WriteResult(string outFile, Result result, bool echo = true)
        {
            string json = ResultJson(result);
            if (!string.IsNullOrEmpty(outFile))
            {
                try { File.WriteAllText(outFile, json, new UTF8Encoding(false)); }
                catch (Exception ex) { Log("WriteResult file failed (" + outFile + "): " + ex.Message); }
            }
            if (echo)
            {
                try { Console.WriteLine(json); Console.Out.Flush(); }
                catch { /* بلا مخرج قياسي */ }
            }
        }

        private static void AppendPair(StringBuilder sb, string key, string value, bool first)
        {
            if (string.IsNullOrEmpty(value)) return;
            if (!first) sb.Append(',');
            sb.Append(Quote(key)).Append(':').Append(Quote(value));
        }

        private static string Quote(string value)
        {
            if (value == null) return "null";
            StringBuilder sb = new StringBuilder(value.Length + 2);
            sb.Append('"');
            for (int i = 0; i < value.Length; i++)
            {
                char c = value[i];
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < ' ') sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
            return sb.ToString();
        }

        private static string AsString(object value)
        {
            if (value == null) return null;
            return Convert.ToString(value, CultureInfo.InvariantCulture);
        }

        private static bool AsBool(object value)
        {
            if (value == null) return false;
            try { return Convert.ToBoolean(value, CultureInfo.InvariantCulture); }
            catch { return false; }
        }

        private static bool HasFlag(string[] args, string flag)
        {
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], flag, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static string GetOption(string[] args, string option)
        {
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (string.Equals(args[i], option, StringComparison.OrdinalIgnoreCase)) return args[i + 1];
            }
            return null;
        }
    }
}
