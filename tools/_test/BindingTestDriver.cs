using System;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using VexnarLauncher;

// بدائل مختصرة لبقية المشغّل، حتى نصرّف DeviceBinding.cs وحده في الاختبار.
namespace VexnarLauncher
{
    internal static class Paths
    {
        public static string UsbSerialFile = string.Empty;
        public static string UsbBindingFile = string.Empty;
        public static string InstallBindingFile = string.Empty;
    }

    internal static class Log
    {
        public static void Write(string message) { }
    }
}

namespace BindingChecks
{
    internal static class Program
    {
        private const string Serial = "VX-CHECK-0001";
        private static int passed;
        private static int failed;
        private static string usbDir;
        private static string installDir;

        private static int Main(string[] args)
        {
            if (args.Length < 4)
            {
                Console.WriteLine("usage: BindingChecks.exe <normal-binding.dat> <portable-binding.dat> <dual-binding.dat> <workdir>");
                return 2;
            }

            string normalTemplate = args[0];
            string portableTemplate = args[1];
            string dualTemplate = args[2];
            string work = args[3];

            usbDir = Path.Combine(work, "usb");
            installDir = Path.Combine(work, "install");
            Directory.CreateDirectory(usbDir);
            Directory.CreateDirectory(installDir);

            Paths.UsbSerialFile = Path.Combine(usbDir, "serial.txt");
            Paths.UsbBindingFile = Path.Combine(usbDir, "binding.dat");
            Paths.InstallBindingFile = Path.Combine(installDir, "device.binding");

            string normal = File.ReadAllText(normalTemplate, Encoding.UTF8);
            string portable = File.ReadAllText(portableTemplate, Encoding.UTF8);
            string dual = File.ReadAllText(dualTemplate, Encoding.UTF8);

            DeviceBinding.Record normalRecord = DeviceBinding.Parse(normal);
            Check("01 normal template verifies", normalRecord != null && DeviceBinding.VerifySignature(normalRecord));
            Check("02 normal template is unbound and not portable",
                normalRecord != null && !DeviceBinding.IsBound(normalRecord) && !DeviceBinding.IsPortable(normalRecord));
            Check("03 normal json keeps old format (no mode key)", !normal.Contains("\"mode\""));

            DeviceBinding.Record portableRecord = DeviceBinding.Parse(portable);
            Check("04 portable template verifies", portableRecord != null && DeviceBinding.VerifySignature(portableRecord));
            Check("05 portable template is marked portable", DeviceBinding.IsPortable(portableRecord));
            Check("06 portable template has no machine hashes", !DeviceBinding.IsBound(portableRecord));

            WriteSerial(Serial);
            WriteUsb(normal);
            string serial;
            bool portableFlag;
            Check("07 fresh normal usb accepted",
                DeviceBinding.ValidateUsb(out serial, out portableFlag) == DeviceBinding.State.Ok
                && !portableFlag && serial == Serial);

            WriteUsb(portable);
            Check("08 portable usb accepted",
                DeviceBinding.ValidateUsb(out serial, out portableFlag) == DeviceBinding.State.Ok
                && portableFlag && serial == Serial);

            // فلاشة محمولة تحمل بصمات جهاز آخر: تُقبل لأنها تتخطى المطابقة أصلًا.
            string portableForeign = Mint(DeviceBinding.PortableMode,
                DeviceBinding.HashSignal("hw", "FAKE-HW-A"),
                DeviceBinding.HashSignal("guid", "FAKE-GUID-A"), Serial);
            WriteUsb(portableForeign);
            Check("09 portable ignores machine hashes",
                DeviceBinding.ValidateUsb(out serial, out portableFlag) == DeviceBinding.State.Ok && portableFlag);

            string foreign = DeviceBinding.Serialize(
                DeviceBinding.CreateRecord(new DeviceBinding.Signals { Hw = "FAKE-HW-A", Guid = "FAKE-GUID-A" }, Serial));
            WriteUsb(foreign);
            Check("10 normal usb bound to another machine rejected",
                DeviceBinding.ValidateUsb(out serial, out portableFlag) == DeviceBinding.State.WrongMachine && !portableFlag);

            File.Delete(Paths.UsbBindingFile);
            Check("11 missing binding rejected",
                DeviceBinding.ValidateUsb(out serial, out portableFlag) == DeviceBinding.State.Tampered);

            WriteUsb(portable.Replace(portableRecord.sig, new string('0', 64)));
            Check("12 tampered signature rejected",
                DeviceBinding.ValidateUsb(out serial, out portableFlag) == DeviceBinding.State.Tampered);

            WriteUsb(DeviceBinding.Serialize(DeviceBinding.CreateRecord(new DeviceBinding.Signals(), "VX-OTHER")));
            Check("13 serial mismatch rejected",
                DeviceBinding.ValidateUsb(out serial, out portableFlag) == DeviceBinding.State.Tampered);

            WriteUsb(Mint("free", string.Empty, string.Empty, Serial));
            Check("14 unknown mode rejected",
                DeviceBinding.ValidateUsb(out serial, out portableFlag) == DeviceBinding.State.Tampered);

            File.WriteAllText(Paths.UsbSerialFile, Serial + "\nDEADBEEFDEADBEEF\n", new UTF8Encoding(false));
            WriteUsb(portable);
            Check("15 bad serial checksum rejected",
                DeviceBinding.ValidateUsb(out serial, out portableFlag) == DeviceBinding.State.NoSerial);
            WriteSerial(Serial);

            WriteUsb(portable);
            string before = File.ReadAllText(Paths.UsbBindingFile, Encoding.UTF8);
            string warning;
            bool bound = DeviceBinding.Bind(Serial, true, out warning);
            Check("16 portable bind succeeds without warning", bound && warning.Length == 0);
            Check("17 portable bind writes install binding", File.Exists(Paths.InstallBindingFile));

            DeviceBinding.Record installRecord = DeviceBinding.Parse(File.ReadAllText(Paths.InstallBindingFile, Encoding.UTF8));
            Check("18 install binding is standard bound v1",
                installRecord != null && DeviceBinding.VerifySignature(installRecord)
                && !DeviceBinding.IsPortable(installRecord) && DeviceBinding.IsBound(installRecord)
                && DeviceBinding.Matches(installRecord, DeviceBinding.ReadSignals()));
            Check("19 portable bind leaves usb binding untouched",
                File.ReadAllText(Paths.UsbBindingFile, Encoding.UTF8) == before);

            WriteUsb(normal);
            File.Delete(Paths.InstallBindingFile);
            bound = DeviceBinding.Bind(Serial, false, out warning);
            Check("20 normal bind succeeds without warning", bound && warning.Length == 0);

            DeviceBinding.Record usbRecord = DeviceBinding.Parse(File.ReadAllText(Paths.UsbBindingFile, Encoding.UTF8));
            Check("21 normal bind writes usb binding for this machine",
                usbRecord != null && DeviceBinding.VerifySignature(usbRecord) && DeviceBinding.IsBound(usbRecord)
                && DeviceBinding.Matches(usbRecord, DeviceBinding.ReadSignals()));
            Check("22 normal bind writes install binding", File.Exists(Paths.InstallBindingFile));

            Check("23 wrong-machine message mentions the other computer",
                DeviceBinding.Message(DeviceBinding.State.WrongMachine).Contains("حاسوب آخر"));

            DeviceBinding.Record dualRecord = DeviceBinding.Parse(dual);
            Check("24 dual template verifies and is unbound",
                dualRecord != null && DeviceBinding.VerifySignature(dualRecord)
                && DeviceBinding.IsDual(dualRecord) && !DeviceBinding.IsBound(dualRecord)
                && !DeviceBinding.IsClientBound(dualRecord));

            WriteUsb(dual);
            bool dualFlag;
            bool clientFlag;
            Check("25 fresh dual usb selects server",
                DeviceBinding.ValidateUsb(out serial, out portableFlag, out dualFlag, out clientFlag) == DeviceBinding.State.Ok
                && dualFlag && !clientFlag);
            bound = DeviceBinding.Bind(Serial, false, false, out warning);
            DeviceBinding.Record dualServer = DeviceBinding.Parse(File.ReadAllText(Paths.UsbBindingFile, Encoding.UTF8));
            Check("26 dual server bind stores only server fingerprints",
                bound && warning.Length == 0 && dualServer != null && DeviceBinding.VerifySignature(dualServer)
                && DeviceBinding.Matches(dualServer, DeviceBinding.ReadSignals()) && !DeviceBinding.IsClientBound(dualServer));
            Check("27 bound dual usb recognizes server again",
                DeviceBinding.ValidateUsb(out serial, out portableFlag, out dualFlag, out clientFlag) == DeviceBinding.State.Ok
                && dualFlag && !clientFlag);

            // خادم أجنبي ومكان عميل فارغ: الجهاز الحالي يجب أن يُقبل كعميل فقط.
            WriteUsb(MintDual(DeviceBinding.HashSignal("hw", "FAKE-SERVER-HW"),
                DeviceBinding.HashSignal("guid", "FAKE-SERVER-GUID"), string.Empty, string.Empty));
            Check("28 second machine selects client",
                DeviceBinding.ValidateUsb(out serial, out portableFlag, out dualFlag, out clientFlag) == DeviceBinding.State.Ok
                && dualFlag && clientFlag);
            bound = DeviceBinding.Bind(Serial, false, true, out warning);
            DeviceBinding.Record dualClient = DeviceBinding.Parse(File.ReadAllText(Paths.UsbBindingFile, Encoding.UTF8));
            Check("29 dual client bind preserves server and stores client",
                bound && warning.Length == 0 && dualClient != null && DeviceBinding.VerifySignature(dualClient)
                && dualClient.hw == DeviceBinding.HashSignal("hw", "FAKE-SERVER-HW")
                && DeviceBinding.MatchesClient(dualClient, DeviceBinding.ReadSignals()));
            Check("30 registered client is recognized again",
                DeviceBinding.ValidateUsb(out serial, out portableFlag, out dualFlag, out clientFlag) == DeviceBinding.State.Ok
                && dualFlag && clientFlag);

            WriteUsb(MintDual(DeviceBinding.HashSignal("hw", "FAKE-SERVER-HW"),
                DeviceBinding.HashSignal("guid", "FAKE-SERVER-GUID"),
                DeviceBinding.HashSignal("hw", "FAKE-CLIENT-HW"), DeviceBinding.HashSignal("guid", "FAKE-CLIENT-GUID")));
            Check("31 third machine rejected",
                DeviceBinding.ValidateUsb(out serial, out portableFlag, out dualFlag, out clientFlag) == DeviceBinding.State.WrongMachine);

            DeviceBinding.Record tamperedDual = DeviceBinding.Parse(dual);
            tamperedDual.clientHw = DeviceBinding.HashSignal("hw", "ATTACKER");
            WriteUsb(DeviceBinding.Serialize(tamperedDual));
            Check("32 modified dual client fingerprint rejected",
                DeviceBinding.ValidateUsb(out serial, out portableFlag) == DeviceBinding.State.Tampered);

            // فشل حجز الفلاشة يجب أن يمنع إنشاء ربط محلي صالح.
            string validUsbPath = Paths.UsbBindingFile;
            WriteUsb(dual);
            File.Delete(Paths.InstallBindingFile);
            Paths.UsbBindingFile = usbDir;
            bound = DeviceBinding.Bind(Serial, false, false, out warning);
            Paths.UsbBindingFile = validUsbPath;
            Check("33 dual server reservation failure blocks local binding", !bound && !File.Exists(Paths.InstallBindingFile));

            WriteUsb(MintDual(DeviceBinding.HashSignal("hw", "FAKE-SERVER-HW"),
                DeviceBinding.HashSignal("guid", "FAKE-SERVER-GUID"), string.Empty, string.Empty));
            Paths.UsbBindingFile = usbDir;
            bound = DeviceBinding.Bind(Serial, false, true, out warning);
            Paths.UsbBindingFile = validUsbPath;
            Check("34 dual client reservation failure blocks local binding", !bound && !File.Exists(Paths.InstallBindingFile));

            WriteUsb(MintDual(string.Empty, string.Empty,
                DeviceBinding.HashSignal("hw", "FAKE-CLIENT-HW"), DeviceBinding.HashSignal("guid", "FAKE-CLIENT-GUID")));
            Check("35 dual client without server rejected",
                DeviceBinding.ValidateUsb(out serial, out portableFlag) == DeviceBinding.State.Tampered);

            Console.WriteLine();
            Console.WriteLine(failed == 0
                ? "RESULT: " + passed + " checks passed"
                : "RESULT: " + failed + " failed, " + passed + " passed");
            return failed == 0 ? 0 : 1;
        }

        private static void Check(string name, bool ok)
        {
            if (ok)
            {
                passed++;
                Console.WriteLine("PASS " + name);
            }
            else
            {
                failed++;
                Console.WriteLine("FAIL " + name);
            }
        }

        private static void WriteUsb(string content)
        {
            if (File.Exists(Paths.UsbBindingFile)) File.SetAttributes(Paths.UsbBindingFile, FileAttributes.Normal);
            File.WriteAllText(Paths.UsbBindingFile, content, new UTF8Encoding(false));
        }

        private static void WriteSerial(string value)
        {
            File.WriteAllText(Paths.UsbSerialFile,
                value + "\n" + DeviceBinding.SerialChecksum(value) + "\n", new UTF8Encoding(false));
        }

        private static string MintDual(string serverHw, string serverGuid, string clientHw, string clientGuid)
        {
            string boundAt = "2026-01-01T00:00:00.000Z";
            string clientBoundAt = clientHw.Length > 0 || clientGuid.Length > 0 ? boundAt : string.Empty;
            string payload = "1|" + serverHw + "|" + serverGuid + "|" + Serial + "|" + boundAt
                + "|dual|" + clientHw + "|" + clientGuid + "|" + clientBoundAt;
            FieldInfo field = typeof(DeviceBinding).GetField("SigningKey", BindingFlags.NonPublic | BindingFlags.Static);
            string key = (string)field.GetValue(null);
            byte[] hash;
            using (HMACSHA256 hmac = new HMACSHA256(Encoding.UTF8.GetBytes(key)))
            {
                hash = hmac.ComputeHash(Encoding.UTF8.GetBytes(payload));
            }
            StringBuilder sig = new StringBuilder(hash.Length * 2);
            foreach (byte b in hash) sig.Append(b.ToString("x2"));

            DeviceBinding.Record record = new DeviceBinding.Record();
            record.v = 1;
            record.hw = serverHw;
            record.guid = serverGuid;
            record.serial = Serial;
            record.boundAt = boundAt;
            record.mode = DeviceBinding.DualMode;
            record.clientHw = clientHw;
            record.clientGuid = clientGuid;
            record.clientBoundAt = clientBoundAt;
            record.sig = sig.ToString();
            return DeviceBinding.Serialize(record);
        }

        /// <summary>ينشئ سجلًا موقّعًا بmode مخصص (لا يستطيع Bind إنشاءه).</summary>
        private static string Mint(string mode, string hw, string guid, string serialValue)
        {
            string boundAt = "2026-01-01T00:00:00.000Z";
            string payload = "1|" + hw + "|" + guid + "|" + serialValue + "|" + boundAt;
            if (mode.Length > 0) payload += "|" + mode;

            FieldInfo field = typeof(DeviceBinding).GetField("SigningKey", BindingFlags.NonPublic | BindingFlags.Static);
            string key = (string)field.GetValue(null);
            byte[] hash;
            using (HMACSHA256 hmac = new HMACSHA256(Encoding.UTF8.GetBytes(key)))
            {
                hash = hmac.ComputeHash(Encoding.UTF8.GetBytes(payload));
            }
            StringBuilder sig = new StringBuilder(hash.Length * 2);
            foreach (byte b in hash) sig.Append(b.ToString("x2"));

            DeviceBinding.Record record = new DeviceBinding.Record();
            record.v = 1;
            record.hw = hw;
            record.guid = guid;
            record.serial = serialValue;
            record.boundAt = boundAt;
            record.mode = mode;
            record.sig = sig.ToString();
            return DeviceBinding.Serialize(record);
        }
    }
}
