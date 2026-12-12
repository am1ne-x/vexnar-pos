using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace VexnarLauncher
{
    /// <summary>
    /// ربط نسخة Vexnar بالحاسوب الذي ثُبّتت عليه.
    ///
    /// يُكتب عند التثبيت ملفان بالبصمة نفسها:
    ///  - binding.dat على الفلاشة: يمنع استخدام الفلاشة على حاسوب آخر.
    ///  - device.binding في جذر التثبيت: يفحصه التطبيق في كل تشغيل.
    ///
    /// البصمة من سجل ويندوز: ComputerHardwareId (عتاد) وMachineGuid (هوية ويندوز).
    /// يكفي تطابق إحداهما، فيبقى البرنامج صالحًا بعد إعادة تثبيت ويندوز.
    ///
    /// يجب أن تطابق هذه الخوارزمية ملف src\main\deviceBinding.ts حرفًا بحرف.
    /// </summary>
    internal static class DeviceBinding
    {
        public const string BindingFileName = "device.binding";
        public const string SerialFileName = "serial.txt";
        public const string UsbBindingFileName = "binding.dat";

        private const int Version = 1;
        private const string SigningKey = "7f3c9a1e5b2d8460c1f7a9e3d5b8042618cf3ae7d9b1524c6e8a0f3b7d1c5e92";

        /// <summary>
        /// وضع الفلاشة المحمولة: تُقبل على أي حاسوب ولا تُختم بجهاز.
        /// للدعم والاختبار فقط، ولا تُجهَّز بها فلاشات البيع.
        /// </summary>
        public const string PortableMode = "portable";
        /// <summary>فلاشة محل واحد: أول جهاز خادم، والثاني عميل، ولا جهاز ثالث.</summary>
        public const string DualMode = "dual";

        private const string HwKey = @"SYSTEM\CurrentControlSet\Control\SystemInformation";
        private const string HwName = "ComputerHardwareId";
        private const string GuidKey = @"SOFTWARE\Microsoft\Cryptography";
        private const string GuidName = "MachineGuid";

        internal class Record
        {
            public int v = Version;
            public string hw = string.Empty;
            public string guid = string.Empty;
            public string serial = string.Empty;
            public string boundAt = string.Empty;
            /// <summary>فارغ = جهاز واحد، portable = دعم محمول، dual = خادم وعميل.</summary>
            public string mode = string.Empty;
            public string clientHw = string.Empty;
            public string clientGuid = string.Empty;
            public string clientBoundAt = string.Empty;
            public string sig = string.Empty;
        }

        internal class Signals
        {
            public string Hw = string.Empty;
            public string Guid = string.Empty;
        }

        /// <summary>حالة فحص الربط.</summary>
        internal enum State
        {
            Ok = 0,
            NoSerial = 1,
            BadSerial = 2,
            Tampered = 3,
            WrongMachine = 4,
        }

        public static Signals ReadSignals()
        {
            Signals signals = new Signals();
            signals.Hw = Normalize(ReadValue(HwKey, HwName));
            signals.Guid = Normalize(ReadValue(GuidKey, GuidName));
            return signals;
        }

        private static string ReadValue(string keyPath, string valueName)
        {
            try
            {
                using (RegistryKey baseKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64))
                {
                    using (RegistryKey sub = baseKey.OpenSubKey(keyPath))
                    {
                        if (sub == null) return string.Empty;
                        object value = sub.GetValue(valueName);
                        return value == null ? string.Empty : value.ToString();
                    }
                }
            }
            catch
            {
                return string.Empty;
            }
        }

        public static string Normalize(string value)
        {
            if (string.IsNullOrEmpty(value)) return string.Empty;
            return value.Trim().Trim('{', '}').Trim().ToUpperInvariant();
        }

        public static string HashSignal(string kind, string value)
        {
            string text = "vexnar:" + kind + ":" + Normalize(value);
            using (SHA256 sha = SHA256.Create())
            {
                return ToHex(sha.ComputeHash(Encoding.UTF8.GetBytes(text)));
            }
        }

        private static string Payload(Record record)
        {
            string basePayload = record.v + "|" + record.hw + "|" + record.guid + "|" + record.serial + "|" + record.boundAt;
            // السجلات القديمة (بلا mode) والمحمولة تبقى بصيغتها الأصلية.
            // الوضع الثنائي يوقّع بصمة العميل أيضًا، فلا يمكن نقله أو إضافة جهاز ثالث بتعديل الملف.
            if (record.mode == DualMode)
            {
                return basePayload + "|" + record.mode + "|" + record.clientHw + "|" + record.clientGuid + "|" + record.clientBoundAt;
            }
            return string.IsNullOrEmpty(record.mode) ? basePayload : basePayload + "|" + record.mode;
        }

        private static string Sign(Record record)
        {
            using (HMACSHA256 hmac = new HMACSHA256(Encoding.UTF8.GetBytes(SigningKey)))
            {
                return ToHex(hmac.ComputeHash(Encoding.UTF8.GetBytes(Payload(record))));
            }
        }

        private static string ToHex(byte[] bytes)
        {
            StringBuilder builder = new StringBuilder(bytes.Length * 2);
            for (int i = 0; i < bytes.Length; i++) builder.Append(bytes[i].ToString("x2"));
            return builder.ToString();
        }

        public static Record CreateRecord(Signals signals, string serial)
        {
            Record record = new Record();
            record.v = Version;
            record.hw = string.IsNullOrEmpty(signals.Hw) ? string.Empty : HashSignal("hw", signals.Hw);
            record.guid = string.IsNullOrEmpty(signals.Guid) ? string.Empty : HashSignal("guid", signals.Guid);
            record.serial = (serial ?? string.Empty).Trim();
            record.boundAt = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ");
            record.sig = Sign(record);
            return record;
        }

        public static string Serialize(Record record)
        {
            Dictionary<string, object> map = new Dictionary<string, object>();
            map["v"] = record.v;
            map["hw"] = record.hw;
            map["guid"] = record.guid;
            map["serial"] = record.serial;
            map["boundAt"] = record.boundAt;
            if (!string.IsNullOrEmpty(record.mode)) map["mode"] = record.mode;
            if (record.mode == DualMode)
            {
                map["clientHw"] = record.clientHw;
                map["clientGuid"] = record.clientGuid;
                map["clientBoundAt"] = record.clientBoundAt;
            }
            map["sig"] = record.sig;
            return new JavaScriptSerializer().Serialize(map);
        }

        public static Record Parse(string json)
        {
            try
            {
                Dictionary<string, object> map = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
                if (map == null) return null;
                Record record = new Record();
                record.v = map.ContainsKey("v") ? Convert.ToInt32(map["v"]) : 0;
                record.hw = AsText(map, "hw");
                record.guid = AsText(map, "guid");
                record.serial = AsText(map, "serial");
                record.boundAt = AsText(map, "boundAt");
                record.mode = AsText(map, "mode");
                record.clientHw = AsText(map, "clientHw");
                record.clientGuid = AsText(map, "clientGuid");
                record.clientBoundAt = AsText(map, "clientBoundAt");
                record.sig = AsText(map, "sig");
                return record;
            }
            catch
            {
                return null;
            }
        }

        private static string AsText(Dictionary<string, object> map, string key)
        {
            if (!map.ContainsKey(key) || map[key] == null) return string.Empty;
            return map[key].ToString();
        }

        public static bool VerifySignature(Record record)
        {
            if (record == null) return false;
            if (record.v != Version) return false;
            if (record.sig == null || record.sig.Length != 64) return false;
            if (record.mode.Length > 0 && record.mode != PortableMode && record.mode != DualMode) return false;
            if (record.mode == DualMode && IsClientBound(record) && !IsBound(record)) return false;
            return record.sig == Sign(record);
        }

        /// <summary>هل السجل مربوط فعلًا بجهاز (لا نسخة غير مربوطة جديدة)؟</summary>
        public static bool IsBound(Record record)
        {
            if (record == null) return false;
            return record.hw.Length > 0 || record.guid.Length > 0;
        }

        /// <summary>هل السجل فلاشة محمولة تعمل على أي حاسوب؟</summary>
        public static bool IsPortable(Record record)
        {
            return record != null && record.mode == PortableMode;
        }

        public static bool IsDual(Record record)
        {
            return record != null && record.mode == DualMode;
        }

        public static bool IsClientBound(Record record)
        {
            return record != null && (record.clientHw.Length > 0 || record.clientGuid.Length > 0);
        }

        public static bool Matches(Record record, Signals current)
        {
            return MatchesSignals(record == null ? string.Empty : record.hw,
                record == null ? string.Empty : record.guid, current);
        }

        public static bool MatchesClient(Record record, Signals current)
        {
            return MatchesSignals(record == null ? string.Empty : record.clientHw,
                record == null ? string.Empty : record.clientGuid, current);
        }

        private static bool MatchesSignals(string expectedHw, string expectedGuid, Signals current)
        {
            string hw = Normalize(current.Hw);
            string guid = Normalize(current.Guid);
            if (expectedHw.Length > 0 && hw.Length > 0 && expectedHw == HashSignal("hw", hw)) return true;
            if (expectedGuid.Length > 0 && guid.Length > 0 && expectedGuid == HashSignal("guid", guid)) return true;
            return false;
        }

        public static string SerialChecksum(string serial)
        {
            using (SHA256 sha = SHA256.Create())
            {
                string text = "vexnar-serial:" + (serial ?? string.Empty).Trim().ToUpperInvariant();
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes(text));
                StringBuilder builder = new StringBuilder(16);
                for (int i = 0; i < 8; i++) builder.Append(hash[i].ToString("x2"));
                return builder.ToString().ToUpperInvariant();
            }
        }

        /// <summary>يقرأ serial.txt: السطر الأول الرقم والثاني بصمة التحقق.</summary>
        public static string ReadSerial()
        {
            try
            {
                if (!File.Exists(Paths.UsbSerialFile)) return string.Empty;
                string text = File.ReadAllText(Paths.UsbSerialFile, Encoding.UTF8).Replace("\r\n", "\n");
                string[] lines = text.Split('\n');
                if (lines.Length == 0) return string.Empty;
                string serial = lines[0].Trim();
                string checksum = lines.Length > 1 ? lines[1].Trim() : string.Empty;
                if (serial.Length == 0) return string.Empty;
                if (checksum.Length == 0 || SerialChecksum(serial) != checksum.ToUpperInvariant()) return string.Empty;
                return serial;
            }
            catch
            {
                return string.Empty;
            }
        }

        /// <summary>رسالة عربية لكل حالة رفض.</summary>
        public static string Message(State state)
        {
            switch (state)
            {
                case State.NoSerial:
                    return "هذه الفلاشة غير معروفة.\nاستخدم فلاشة Vexnar الأصلية.";
                case State.BadSerial:
                    return "بيانات هذه الفلاشة غير صالحة.\nتواصل مع دعم Vexnar.";
                case State.Tampered:
                    return "ملف ربط هذه الفلاشة مفقود أو تعرّض للتعديل.\nتواصل مع دعم Vexnar.";
                case State.WrongMachine:
                    return "هذه النسخة مربوطة بحاسوب آخر، أو استُخدمت الفلاشة على أكثر من جهازين.\nللانتقال إلى حاسوب جديد تواصل مع دعم Vexnar.";
                default:
                    return string.Empty;
            }
        }

        /// <summary>فحص الفلاشة قبل التثبيت أو التشغيل منها (توافق مع الاستدعاء القديم).</summary>
        public static State ValidateUsb(out string serial, out bool portable)
        {
            bool dual;
            bool client;
            return ValidateUsb(out serial, out portable, out dual, out client);
        }

        /// <summary>يحدد أيضًا ما إذا كانت الفلاشة ثنائية ودور الجهاز الحالي فيها.</summary>
        public static State ValidateUsb(out string serial, out bool portable, out bool dual, out bool client)
        {
            portable = false;
            dual = false;
            client = false;
            serial = ReadSerial();
            if (serial.Length == 0) return State.NoSerial;

            if (!File.Exists(Paths.UsbBindingFile)) return State.Tampered;
            Record record = Parse(File.ReadAllText(Paths.UsbBindingFile, Encoding.UTF8));
            if (record == null || !VerifySignature(record)) return State.Tampered;
            if (record.serial.Length > 0 && record.serial != serial) return State.Tampered;

            // فلاشة محمولة: تعمل على أي حاسوب، ولا تُختم بجهاز.
            if (IsPortable(record))
            {
                portable = true;
                return State.Ok;
            }

            Signals current = ReadSignals();
            if (IsDual(record))
            {
                dual = true;
                if (!IsBound(record) && IsClientBound(record)) return State.Tampered;
                // أول بصمة فارغة هي للخادم. بعد حفظها، أي جهاز مختلف هو العميل الوحيد.
                if (!IsBound(record) || Matches(record, current))
                {
                    client = false;
                    return State.Ok;
                }
                if (!IsClientBound(record) || MatchesClient(record, current))
                {
                    client = true;
                    return State.Ok;
                }
                return State.WrongMachine;
            }

            // نسخة قديمة أحادية الجهاز: لا بصمة فيها فتُربط بأول جهاز.
            if (!IsBound(record)) return State.Ok;
            if (!Matches(record, current)) return State.WrongMachine;
            return State.Ok;
        }

        /// <summary>فحص الربط عند تشغيل النسخة المثبتة.</summary>
        public static bool ValidateInstall(out string message)
        {
            message = string.Empty;
            Record record = LoadInstallRecord();
            if (record == null || !VerifySignature(record))
            {
                message = "ملف ربط هذه النسخة مفقود أو غير صالح.\nأعد تثبيت Vexnar من فلاشة Vexnar على هذا الحاسوب.";
                return false;
            }
            if (!IsBound(record) || !Matches(record, ReadSignals()))
            {
                message = Message(State.WrongMachine);
                return false;
            }
            return true;
        }

        private static Record LoadInstallRecord()
        {
            try
            {
                if (!File.Exists(Paths.InstallBindingFile)) return null;
                return Parse(File.ReadAllText(Paths.InstallBindingFile, Encoding.UTF8));
            }
            catch
            {
                return null;
            }
        }

        /// <summary>
        /// يربط التثبيت بالجهاز الحالي، ويكتب الربط على الفلاشة إن كانت عادية.
        /// الفلاشة المحمولة لا تُكتب أبدًا، فتبقى صالحة لكل حاسوب.
        /// في الفلاشة العادية والثنائية يجب نجاح حجز الجهاز على الفلاشة أولًا؛
        /// أي فشل في الكتابة يوقف التثبيت بدل السماح بإنشاء أجهزة إضافية.
        /// </summary>
        public static bool Bind(string serial, bool portable, out string warning)
        {
            return Bind(serial, portable, false, out warning);
        }

        public static bool Bind(string serial, bool portable, bool client, out string warning)
        {
            warning = string.Empty;
            Signals signals = ReadSignals();
            if (string.IsNullOrEmpty(signals.Hw) && string.IsNullOrEmpty(signals.Guid))
            {
                warning = "تعذّر قراءة بصمة هذا الحاسوب.\nتواصل مع دعم Vexnar.";
                return false;
            }

            // سجل التثبيت يبقى عاديًا (بلا mode) حتى يتحقق منه التطبيق بالطريقة نفسها.
            Record local = CreateRecord(signals, serial);
            if (!portable)
            {
                try
                {
                    Record usb = Parse(File.ReadAllText(Paths.UsbBindingFile, Encoding.UTF8));
                    if (usb == null || !VerifySignature(usb))
                    {
                        warning = "ملف ربط الفلاشة غير صالح. لم يُحجز هذا الجهاز.";
                        return false;
                    }

                    bool reserve = false;
                    if (IsDual(usb))
                    {
                        if (client)
                        {
                            if (!IsBound(usb) || (IsClientBound(usb) && !MatchesClient(usb, signals)))
                            {
                                warning = "تعذّر تثبيت العميل: الفلاشة لم تُجهَّز على الجهاز الرئيسي أو استُخدمت على جهاز ثالث.";
                                return false;
                            }
                            if (!IsClientBound(usb))
                            {
                                usb.clientHw = local.hw;
                                usb.clientGuid = local.guid;
                                usb.clientBoundAt = local.boundAt;
                                reserve = true;
                            }
                        }
                        else
                        {
                            if (IsBound(usb) && !Matches(usb, signals))
                            {
                                warning = "تعذّر تثبيت الجهاز الرئيسي: الفلاشة مربوطة بجهاز آخر.";
                                return false;
                            }
                            if (!IsBound(usb))
                            {
                                usb.hw = local.hw;
                                usb.guid = local.guid;
                                usb.boundAt = local.boundAt;
                                reserve = true;
                            }
                        }
                        usb.serial = serial;
                        usb.sig = Sign(usb);
                        if (reserve) WriteAtomic(Paths.UsbBindingFile, Serialize(usb));
                    }
                    else
                    {
                        if (IsBound(usb) && !Matches(usb, signals))
                        {
                            warning = "هذه الفلاشة مربوطة بحاسوب آخر.";
                            return false;
                        }
                        if (!IsBound(usb)) WriteAtomic(Paths.UsbBindingFile, Serialize(local));
                    }
                }
                catch (Exception ex)
                {
                    warning = "تعذّر حجز هذا الجهاز على الفلاشة. لم يُكمل التثبيت.\n" + ex.Message;
                    return false;
                }
            }

            try
            {
                WriteAtomic(Paths.InstallBindingFile, Serialize(local));
                return true;
            }
            catch (Exception ex)
            {
                warning = "تعذّر حفظ ربط النسخة في مجلد التثبيت.\n" + ex.Message;
                return false;
            }
        }

        /// <summary>يكتب ربطًا محليًا للجهاز الحالي (وضع الاختبار والبناء).</summary>
        public static void BindLocal()
        {
            try
            {
                Record record = CreateRecord(ReadSignals(), "DEV");
                WriteAtomic(Paths.InstallBindingFile, Serialize(record));
            }
            catch (Exception ex)
            {
                Log.Write("تعذر كتابة ربط محلي: " + ex.Message);
            }
        }

        private static void WriteAtomic(string path, string content)
        {
            string temp = path + ".tmp";
            File.WriteAllText(temp, content, new UTF8Encoding(false));
            if (File.Exists(path))
            {
                try { File.SetAttributes(path, FileAttributes.Normal); } catch { }
                File.Delete(path);
            }
            File.Move(temp, path);
            try { File.SetAttributes(path, FileAttributes.Hidden); } catch { }
        }
    }
}
