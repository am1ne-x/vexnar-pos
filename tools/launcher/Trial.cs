using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace VexnarLauncher
{
    /// <summary>
    /// النسخة التجريبية (يوم واحد، تجربة واحدة لكل حاسوب).
    /// التصريح موقّع بمفتاح RSA خاص لا يوجد إلا في Cloudflare، والتحقق هنا بالمفتاح العام.
    /// يجب أن تطابق الخوارزمية ملف src\main\trial.ts حرفًا بحرف.
    /// </summary>
    internal static class Trial
    {
        public const int Days = 1;
        public const string EditionFileName = "edition.txt";
        public const string RecordFileName = "trial.dat";
        public const string VideoFileName = "Vexnar-Training.mp4";
        public const string OrderUrl = "https://vexnar.pages.dev";
        public const string ContactPhone = "0675129446";
        public const string ContactPhoneDisplay = "0675 12 94 46";
        private const string ClaimUrl = "https://vexnar.pages.dev/api/trial/claim";
        private const string CheckUrl = "https://vexnar.pages.dev/api/trial/check";
        private const int StateVersion = 2;
        private const int TokenVersion = 1;
        private const string TokenType = "vexnar-trial";
        private const string LocalStateKey = "b81e4c7a9d2f6035a1c8e0b4d6f9271358ac0e2d4b6f8917c3e5a7d9b1f02468";
        private const string PublicModulusB64 = "zF4etF60KkN2wSs-Zc2AJn4xvgAQIRqwxI_uuqfjpnG0XY38jKwcaT_e1vNzGTTk8NxuJSR_Cj3avVPgtWusHWJXrvek9rt3eiFM8Mdx5TinCpiiipxmd1KdydSQge_K8ixujtQ7YbUywjMYcLJDXc_INAj9pqYk1sa7zFn6zUmXCFOAS9OFCez_FOAMdcCp2KJH7TxZb2QX6Fn-C9tNCJqEZzA-flc-VQRyENPew2IdqJSIuMecIvFGB-VdNNyTbEYm0VZ9t247T9c7UwRtWOeEDvb9Rdgonu0Qe4u6q6dCdipHSzi1ouf9aRYTzVRWlid-Nn6eebaUjEHL4TkL4Q";
        private const string PublicExponentB64 = "AQAB";
        private const string RegistrySubKey = @"Software\Vexnar\Trial";
        private const string RegistryValueName = "state";
        private const long DurationMs = Days * 24L * 60 * 60 * 1000;
        private const long ClockToleranceMs = 2L * 60 * 1000;
        private const int OnlineTimeoutMs = 6000;
        private static readonly DateTime UnixEpoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);

        public enum State
        {
            Ok = 0,
            Expired = 1,
            Tampered = 2,
            ClockRollback = 3,
            BindingMismatch = 4,
            NeedsInternet = 5,
            Revoked = 6,
            DeviceUnavailable = 7,
        }

        internal class Record
        {
            public int v = StateVersion;
            public string token = string.Empty;
            public string lastSeen = string.Empty;
            public string sig = string.Empty;
        }

        internal class RawCopy
        {
            public string Location = string.Empty;
            public bool Present;
            public bool Valid;
            public Record Record;
        }

        internal class TokenClaims
        {
            public int v = TokenVersion;
            public string typ = TokenType;
            public string did = string.Empty;
            public string hw = string.Empty;
            public string guid = string.Empty;
            public long iat;
            public long exp;
        }

        internal class Status
        {
            public bool Active;
            public State Problem = State.Tampered;
            public Record Record;
            public TokenClaims Claims;
            public long RemainingMs;
            public DateTime StartedAtUtc;
            public DateTime ExpiresAtUtc;
            public DateTime LastSeenUtc;
        }

        private class Identity
        {
            public string DeviceKey = string.Empty;
            public string HwHash = string.Empty;
            public string GuidHash = string.Empty;
        }

        private class ApiResult
        {
            public bool Active;
            public string Reason = string.Empty;
            public string Token = string.Empty;
            public long ServerNowMs;
        }

        private static DateTime FromUnixSeconds(long seconds)
        {
            return UnixEpoch.AddSeconds(seconds);
        }

        private static DateTime FromUnixMilliseconds(long milliseconds)
        {
            return UnixEpoch.AddMilliseconds(milliseconds);
        }

        private static string Iso(DateTime utc)
        {
            return utc.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
        }

        private static bool TryParseIso(string text, out DateTime utc)
        {
            utc = DateTime.MinValue;
            if (string.IsNullOrEmpty(text)) return false;
            DateTime parsed;
            if (!DateTime.TryParse(text, CultureInfo.InvariantCulture,
                DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out parsed)) return false;
            utc = DateTime.SpecifyKind(parsed, DateTimeKind.Utc);
            return true;
        }

        // ---- حالة محلية موقّعة (v2: token + lastSeen) ----

        private static string LocalPayload(Record record)
        {
            return record.v.ToString(CultureInfo.InvariantCulture) + "|" +
                (record.token ?? string.Empty) + "|" + (record.lastSeen ?? string.Empty);
        }

        private static string SignLocal(Record record)
        {
            using (HMACSHA256 hmac = new HMACSHA256(Encoding.UTF8.GetBytes(LocalStateKey)))
            {
                return Hex(hmac.ComputeHash(Encoding.UTF8.GetBytes(LocalPayload(record))));
            }
        }

        private static string Hex(byte[] bytes)
        {
            StringBuilder builder = new StringBuilder(bytes.Length * 2);
            for (int i = 0; i < bytes.Length; i++) builder.Append(bytes[i].ToString("x2"));
            return builder.ToString();
        }

        private static Record NewRecord(string token, DateTime lastSeenUtc)
        {
            Record record = new Record();
            record.v = StateVersion;
            record.token = token ?? string.Empty;
            record.lastSeen = Iso(lastSeenUtc);
            record.sig = SignLocal(record);
            return record;
        }

        public static bool VerifyLocalRecord(Record record)
        {
            if (record == null) return false;
            if (record.v != StateVersion) return false;
            if (string.IsNullOrEmpty(record.token) || string.IsNullOrEmpty(record.lastSeen)) return false;
            if (record.sig == null || record.sig.Length != 64) return false;
            DateTime unused;
            if (!TryParseIso(record.lastSeen, out unused)) return false;
            return record.sig == SignLocal(record);
        }

        public static string SerializeRecord(Record record)
        {
            Dictionary<string, object> map = new Dictionary<string, object>();
            map["v"] = record.v;
            map["token"] = record.token;
            map["lastSeen"] = record.lastSeen;
            map["sig"] = record.sig;
            return new JavaScriptSerializer().Serialize(map);
        }

        public static Record ParseRecord(string json)
        {
            if (string.IsNullOrEmpty(json)) return null;
            try
            {
                Dictionary<string, object> map = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
                if (map == null) return null;
                Record record = new Record();
                record.v = map.ContainsKey("v") && map["v"] != null ? Convert.ToInt32(map["v"]) : 0;
                record.token = map.ContainsKey("token") && map["token"] != null ? map["token"].ToString() : string.Empty;
                record.lastSeen = map.ContainsKey("lastSeen") && map["lastSeen"] != null ? map["lastSeen"].ToString() : string.Empty;
                record.sig = map.ContainsKey("sig") && map["sig"] != null ? map["sig"].ToString() : string.Empty;
                return record;
            }
            catch
            {
                return null;
            }
        }

        // ---- التصريح الموقّع من الخادم (RSA-SHA256) ----

        private static byte[] Base64UrlDecode(string text)
        {
            string value = (text ?? string.Empty).Replace('-', '+').Replace('_', '/');
            switch (value.Length % 4)
            {
                case 2: value += "=="; break;
                case 3: value += "="; break;
                case 1: throw new FormatException("invalid base64url");
            }
            return Convert.FromBase64String(value);
        }

        private static string Base64UrlDecodeText(string text)
        {
            return Encoding.UTF8.GetString(Base64UrlDecode(text));
        }

        private static Dictionary<string, object> ParseMap(string json)
        {
            try
            {
                return new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
            }
            catch
            {
                return null;
            }
        }

        private static string Text(Dictionary<string, object> map, string key)
        {
            if (map == null || !map.ContainsKey(key) || map[key] == null) return string.Empty;
            return map[key].ToString();
        }

        private static long Number(Dictionary<string, object> map, string key)
        {
            if (map == null || !map.ContainsKey(key) || map[key] == null) return -1;
            try { return Convert.ToInt64(map[key], CultureInfo.InvariantCulture); }
            catch { return -1; }
        }

        private static Identity GetIdentity(DeviceBinding.Signals signals)
        {
            Identity identity = new Identity();
            identity.HwHash = string.IsNullOrEmpty(signals.Hw) ? string.Empty : DeviceBinding.HashSignal("hw", signals.Hw);
            identity.GuidHash = string.IsNullOrEmpty(signals.Guid) ? string.Empty : DeviceBinding.HashSignal("guid", signals.Guid);
            identity.DeviceKey = !string.IsNullOrEmpty(identity.HwHash) ? identity.HwHash : identity.GuidHash;
            return string.IsNullOrEmpty(identity.DeviceKey) ? null : identity;
        }

        public static bool VerifyToken(string token, DeviceBinding.Signals signals, out TokenClaims claims, out State problem)
        {
            claims = null;
            problem = State.Tampered;
            Identity identity = GetIdentity(signals);
            if (identity == null)
            {
                problem = State.DeviceUnavailable;
                return false;
            }
            if (string.IsNullOrEmpty(token)) return false;
            string[] parts = token.Split('.');
            if (parts.Length != 3) return false;

            try
            {
                Dictionary<string, object> header = ParseMap(Base64UrlDecodeText(parts[0]));
                Dictionary<string, object> payload = ParseMap(Base64UrlDecodeText(parts[1]));
                if (header == null || payload == null) return false;
                if (Text(header, "alg") != "RS256" || Text(header, "typ") != "VXTR") return false;

                byte[] signature = Base64UrlDecode(parts[2]);
                RSAParameters parameters = new RSAParameters();
                parameters.Modulus = Base64UrlDecode(PublicModulusB64);
                parameters.Exponent = Base64UrlDecode(PublicExponentB64);
                bool valid;
                using (RSACryptoServiceProvider rsa = new RSACryptoServiceProvider())
                {
                    rsa.PersistKeyInCsp = false;
                    rsa.ImportParameters(parameters);
                    valid = rsa.VerifyData(Encoding.ASCII.GetBytes(parts[0] + "." + parts[1]),
                        CryptoConfig.MapNameToOID("SHA256"), signature);
                }
                if (!valid) return false;

                TokenClaims parsed = new TokenClaims();
                parsed.v = (int)Number(payload, "v");
                parsed.typ = Text(payload, "typ");
                parsed.did = Text(payload, "did");
                parsed.hw = Text(payload, "hw");
                parsed.guid = Text(payload, "guid");
                parsed.iat = Number(payload, "iat");
                parsed.exp = Number(payload, "exp");
                if (parsed.v != TokenVersion || parsed.typ != TokenType) return false;
                if (parsed.did.Length != 64 || parsed.iat <= 0 || parsed.exp <= 0) return false;
                if (parsed.exp - parsed.iat != DurationMs / 1000) return false;

                // مرتبط بالعتاد الأساسي؛ تغيّر هوية ويندوز وحدها لا يعطّل التجربة.
                bool bound = !string.IsNullOrEmpty(identity.HwHash)
                    ? parsed.did == identity.HwHash && parsed.hw == identity.HwHash
                    : parsed.did == identity.GuidHash && parsed.guid == identity.GuidHash && string.IsNullOrEmpty(parsed.hw);
                if (!bound)
                {
                    problem = State.BindingMismatch;
                    return false;
                }
                claims = parsed;
                return true;
            }
            catch
            {
                return false;
            }
        }

        // ---- مواضع الحالة: السجل (HKCU) + APPDATA + ProgramData + جذر التثبيت ----

        private static string[] RecordFiles()
        {
            List<string> files = new List<string>();
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            if (!string.IsNullOrEmpty(appData)) files.Add(Path.Combine(appData, "Vexnar", RecordFileName));
            if (!string.IsNullOrEmpty(Paths.InstallRoot)) files.Add(Path.Combine(Paths.InstallRoot, RecordFileName));
            string programData = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);
            if (string.IsNullOrEmpty(programData)) programData = @"C:\ProgramData";
            files.Add(Path.Combine(programData, "Vexnar", RecordFileName));
            return files.ToArray();
        }

        public static string ReadEdition(string root)
        {
            try
            {
                string file = Path.Combine(root, EditionFileName);
                if (!File.Exists(file)) return "full";
                string text = File.ReadAllText(file, Encoding.UTF8).Trim().ToLowerInvariant();
                return text == "trial" ? "trial" : "full";
            }
            catch
            {
                return "full";
            }
        }

        public static void WriteEdition(string edition)
        {
            try
            {
                Directory.CreateDirectory(Paths.InstallRoot);
                File.WriteAllText(Path.Combine(Paths.InstallRoot, EditionFileName),
                    edition == "trial" ? "trial" : "full", new UTF8Encoding(false));
            }
            catch (Exception ex)
            {
                Log.Write("تعذر كتابة edition.txt: " + ex.Message);
            }
        }

        private static string ReadRegistryRecord()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RegistrySubKey))
                {
                    if (key == null) return null;
                    object value = key.GetValue(RegistryValueName);
                    if (value == null) return null;
                    string encoded = value.ToString();
                    if (string.IsNullOrEmpty(encoded)) return null;
                    byte[] bytes = Convert.FromBase64String(encoded);
                    return Encoding.UTF8.GetString(bytes);
                }
            }
            catch
            {
                return "__invalid__";
            }
        }

        private static void WriteRegistryRecord(string json)
        {
            try
            {
                byte[] bytes = Encoding.UTF8.GetBytes(json);
                string encoded = Convert.ToBase64String(bytes);
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(RegistrySubKey))
                {
                    if (key != null) key.SetValue(RegistryValueName, encoded, RegistryValueKind.String);
                }
            }
            catch (Exception ex)
            {
                Log.Write("تعذر حفظ سجل التجربة في السجل: " + ex.Message);
            }
        }

        public static List<RawCopy> ReadCopies()
        {
            List<RawCopy> copies = new List<RawCopy>();
            string regJson = ReadRegistryRecord();
            Record regRecord = regJson != null ? ParseRecord(regJson) : null;
            RawCopy regCopy = new RawCopy();
            regCopy.Location = "HKCU\\" + RegistrySubKey;
            regCopy.Present = regJson != null;
            regCopy.Record = regRecord;
            regCopy.Valid = regCopy.Present && VerifyLocalRecord(regRecord);
            copies.Add(regCopy);

            foreach (string file in RecordFiles())
            {
                RawCopy copy = new RawCopy();
                copy.Location = file;
                try
                {
                    if (File.Exists(file))
                    {
                        string raw = File.ReadAllText(file, Encoding.UTF8);
                        copy.Present = !string.IsNullOrEmpty(raw) && raw.Trim().Length > 0;
                        if (copy.Present)
                        {
                            copy.Record = ParseRecord(raw);
                            copy.Valid = VerifyLocalRecord(copy.Record);
                        }
                    }
                }
                catch
                {
                    copy.Present = true;
                    copy.Valid = false;
                }
                copies.Add(copy);
            }
            return copies;
        }

        private static void AtomicWrite(string file, string content)
        {
            string directory = Path.GetDirectoryName(file);
            if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
            string temp = file + ".tmp";
            File.WriteAllText(temp, content, new UTF8Encoding(false));
            if (File.Exists(file))
            {
                try { File.SetAttributes(file, FileAttributes.Normal); } catch { }
                File.Delete(file);
            }
            File.Move(temp, file);
        }

        public static void SaveAll(Record record)
        {
            string json = SerializeRecord(record);
            foreach (string file in RecordFiles())
            {
                try { AtomicWrite(file, json); }
                catch (Exception ex) { Log.Write("تعذر حفظ سجل التجربة في " + file + ": " + ex.Message); }
            }
            WriteRegistryRecord(json);
        }

        public static Status Compute(List<RawCopy> copies, DeviceBinding.Signals signals, DateTime nowUtc, long toleranceMs)
        {
            Status status = new Status();
            status.Problem = State.Tampered;
            Identity identity = GetIdentity(signals);
            if (identity == null)
            {
                status.Problem = State.DeviceUnavailable;
                return status;
            }

            foreach (RawCopy copy in copies)
            {
                if (copy.Present && !copy.Valid)
                {
                    status.Problem = State.Tampered;
                    return status;
                }
            }

            List<Record> valid = new List<Record>();
            foreach (RawCopy copy in copies)
            {
                if (copy.Record != null && copy.Valid) valid.Add(copy.Record);
            }
            if (valid.Count == 0)
            {
                status.Problem = State.Tampered;
                return status;
            }

            List<Record> records = new List<Record>();
            List<TokenClaims> claims = new List<TokenClaims>();
            DateTime maxLastSeen = DateTime.MinValue;
            foreach (Record record in valid)
            {
                TokenClaims token;
                State tokenProblem;
                if (!VerifyToken(record.token, signals, out token, out tokenProblem))
                {
                    status.Problem = tokenProblem;
                    return status;
                }
                DateTime seen;
                if (!TryParseIso(record.lastSeen, out seen)) { status.Problem = State.Tampered; return status; }
                records.Add(record);
                claims.Add(token);
                if (seen > maxLastSeen) maxLastSeen = seen;
            }

            int chosenIndex = 0;
            for (int i = 1; i < claims.Count; i++)
            {
                if (claims[i].exp < claims[chosenIndex].exp) chosenIndex = i;
            }
            Record chosenRecord = records[chosenIndex];
            TokenClaims chosen = claims[chosenIndex];

            status.Record = chosenRecord;
            status.Claims = chosen;
            status.StartedAtUtc = FromUnixSeconds(chosen.iat);
            status.ExpiresAtUtc = FromUnixSeconds(chosen.exp);
            status.LastSeenUtc = maxLastSeen;

            if (nowUtc < maxLastSeen.AddMilliseconds(-toleranceMs))
            {
                status.Problem = State.ClockRollback;
                return status;
            }

            status.RemainingMs = Math.Max(0L, (long)(status.ExpiresAtUtc - nowUtc).TotalMilliseconds);
            if (nowUtc < status.ExpiresAtUtc)
            {
                status.Active = true;
                status.Problem = State.Ok;
            }
            else
            {
                status.Active = false;
                status.Problem = State.Expired;
            }
            return status;
        }

        public static Status Inspect()
        {
            return Compute(ReadCopies(), DeviceBinding.ReadSignals(), DateTime.UtcNow, ClockToleranceMs);
        }

        /// <summary>يحدّث آخر وقت تشغيل ولا يسمح له بالرجوع إلى الوراء أبدًا.</summary>
        public static void TouchLastSeen()
        {
            DateTime now = DateTime.UtcNow;
            List<RawCopy> copies = ReadCopies();
            Status status = Compute(copies, DeviceBinding.ReadSignals(), now, ClockToleranceMs);
            if (status.Record == null || status.Problem != State.Ok) return;
            DateTime previous;
            TryParseIso(status.Record.lastSeen, out previous);
            DateTime next = previous > now ? previous : now;
            Record updated = NewRecord(status.Record.token, next);
            SaveAll(updated);
        }

        // ---- الاتصال بالخادم (مرة عند أول تشغيل + فحص صامت) ----

        private static ApiResult PostJson(string url, object payload)
        {
            try
            {
                ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;
                ServicePointManager.Expect100Continue = false;
                string body = new JavaScriptSerializer().Serialize(payload);
                byte[] bytes = Encoding.UTF8.GetBytes(body);
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
                request.Method = "POST";
                request.ContentType = "application/json";
                request.UserAgent = "VexnarTrial/2";
                request.Timeout = OnlineTimeoutMs;
                request.ReadWriteTimeout = OnlineTimeoutMs;
                request.ContentLength = bytes.Length;
                using (Stream stream = request.GetRequestStream())
                {
                    stream.Write(bytes, 0, bytes.Length);
                }
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                {
                    if ((int)response.StatusCode != 200) return null;
                    using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                    {
                        Dictionary<string, object> map = ParseMap(reader.ReadToEnd());
                        if (map == null) return null;
                        if (Text(map, "ok") != "True" && Text(map, "ok") != "true") return null;
                        ApiResult result = new ApiResult();
                        result.Active = Text(map, "active") == "True" || Text(map, "active") == "true";
                        result.Reason = Text(map, "reason");
                        result.Token = Text(map, "token");
                        result.ServerNowMs = Number(map, "serverNow");
                        if (string.IsNullOrEmpty(result.Token) || result.ServerNowMs <= 0) return null;
                        return result;
                    }
                }
            }
            catch (Exception ex)
            {
                Log.Write("تعذر الاتصال بخادم التجربة: " + ex.Message);
                return null;
            }
        }

        /// <summary>
        /// عند كل تشغيل: يسأل الخادم عن حالة هذا الحاسوب (تدقيق/تجديد التصريح)،
        /// وإن تعذّر الاتصال يكمل بالتصريح المحلي الصالح فقط. لا يبدأ تجربة جديدة محليًا أبدًا.
        /// </summary>
        public static Status SyncOnLaunch()
        {
            DeviceBinding.Signals signals = DeviceBinding.ReadSignals();
            Identity identity = GetIdentity(signals);
            Status status = new Status();
            if (identity == null)
            {
                status.Problem = State.DeviceUnavailable;
                return status;
            }

            Status local = Compute(ReadCopies(), signals, DateTime.UtcNow, ClockToleranceMs);
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["v"] = 1;
            payload["deviceKey"] = identity.DeviceKey;
            payload["hwHash"] = identity.HwHash;
            payload["guidHash"] = identity.GuidHash;
            payload["platform"] = "win32";
            ApiResult api = PostJson(ClaimUrl, payload);

            if (api == null)
            {
                if (local.Problem == State.Ok) return local;
                if (local.Problem == State.Expired) return local;
                if (local.Problem == State.ClockRollback) return local;
                if (local.Problem == State.DeviceUnavailable) return local;
                Status offline = new Status();
                offline.Problem = State.NeedsInternet;
                return offline;
            }

            TokenClaims claims;
            State tokenProblem;
            if (!VerifyToken(api.Token, signals, out claims, out tokenProblem))
            {
                Status invalid = new Status();
                invalid.Problem = tokenProblem;
                return invalid;
            }

            Record record = NewRecord(api.Token, FromUnixMilliseconds(api.ServerNowMs));
            SaveAll(record);

            if (!api.Active)
            {
                Status inactive = new Status();
                inactive.Record = record;
                inactive.Claims = claims;
                inactive.Problem = api.Reason == "revoked" ? State.Revoked : State.Expired;
                inactive.StartedAtUtc = FromUnixSeconds(claims.iat);
                inactive.ExpiresAtUtc = FromUnixSeconds(claims.exp);
                inactive.LastSeenUtc = FromUnixMilliseconds(api.ServerNowMs);
                return inactive;
            }

            return Compute(ReadCopies(), signals, DateTime.UtcNow, ClockToleranceMs);
        }

        public static string Message(State state)
        {
            switch (state)
            {
                case State.Expired:
                    return "انتهت مدة النسخة التجريبية (يوم واحد).";
                case State.ClockRollback:
                    return "تم تغيير تاريخ ويندوز إلى الوراء.\nأعد ضبط التاريخ الصحيح ثم أعد تشغيل البرنامج.";
                case State.BindingMismatch:
                    return "هذه النسخة التجريبية مربوطة بحاسوب آخر.";
                case State.NeedsInternet:
                    return "يلزم اتصال بالإنترنت لتسجيل النسخة التجريبية عند أول تشغيل.\nاتصل بالإنترنت ثم أعد تشغيل Vexnar.";
                case State.Revoked:
                    return "أُلغيت صلاحية هذه النسخة التجريبية.";
                case State.DeviceUnavailable:
                    return "تعذّر التعرف على هذا الحاسوب لتسجيل النسخة التجريبية.\nتواصل مع دعم Vexnar.";
                default:
                    return "تعذّر التحقق من مدة النسخة التجريبية.\nأعد التثبيت أو تواصل مع دعم Vexnar.";
            }
        }

        /// <summary>يعرض رسالة رفض النسخة التجريبية مع زر فتح صفحة الطلب. يعيد true إن طلب الزبون فتح الصفحة.</summary>
        public static bool ShowBlockedDialog(State problem)
        {
            string title = problem == State.Expired ? "انتهت مدة النسخة التجريبية" : "تعذّر تشغيل النسخة التجريبية";
            using (BlockedForm form = new BlockedForm(title, Message(problem)))
            {
                Application.Run(form);
                return form.OpenOrder;
            }
        }

        /// <summary>حذف كل آثار النسخة التجريبية عند تثبيت النسخة الكاملة فوقها.</summary>
        public static bool ResetTrialInstall(out string error)
        {
            error = string.Empty;
            try
            {
                if (Directory.Exists(Paths.InstallRoot))
                {
                    Directory.Delete(Paths.InstallRoot, true);
                }
            }
            catch (Exception ex)
            {
                error = "تعذر حذف تثبيت النسخة التجريبية. أغلق البرنامج ثم أعد المحاولة.\n" + ex.Message;
                return false;
            }

            try
            {
                string appDataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Vexnar");
                if (Directory.Exists(appDataDir)) Directory.Delete(appDataDir, true);
            }
            catch (Exception ex)
            {
                Log.Write("تعذر حذف إعدادات التجربة: " + ex.Message);
            }

            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RegistrySubKey, true))
                {
                    if (key != null) key.DeleteValue(RegistryValueName, false);
                }
                Registry.CurrentUser.DeleteSubKeyTree(RegistrySubKey, false);
            }
            catch (Exception ex)
            {
                Log.Write("تعذر حذف سجل التجربة من الريجستري: " + ex.Message);
            }

            try
            {
                string programData = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);
                if (string.IsNullOrEmpty(programData)) programData = @"C:\ProgramData";
                string file = Path.Combine(programData, "Vexnar", RecordFileName);
                if (File.Exists(file)) File.Delete(file);
            }
            catch (Exception ex)
            {
                Log.Write("تعذر حذف سجل التجربة من ProgramData: " + ex.Message);
            }

            // آثار سطح المكتب من التجربة
            try
            {
                string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                string videoLink = Path.Combine(desktop, "فيديو تدريب Vexnar.lnk");
                if (File.Exists(videoLink)) File.Delete(videoLink);
                string readme = Path.Combine(desktop, "Vexnar-Readme.txt");
                if (File.Exists(readme)) File.Delete(readme);
                string trialUninstaller = Path.Combine(desktop, "إزالة-Vexnar.exe");
                if (File.Exists(trialUninstaller)) File.Delete(trialUninstaller);
            }
            catch (Exception ex)
            {
                Log.Write("تعذر حذف اختصارات التجربة: " + ex.Message);
            }
            return true;
        }

        private class BlockedForm : Form
        {
            public bool OpenOrder;

            public BlockedForm(string title, string message)
            {
                Text = "Vexnar";
                RightToLeft = RightToLeft.Yes;
                RightToLeftLayout = true;
                FormBorderStyle = FormBorderStyle.FixedDialog;
                StartPosition = FormStartPosition.CenterScreen;
                MaximizeBox = false;
                MinimizeBox = false;
                ControlBox = false;
                ClientSize = new Size(520, 264);
                BackColor = Color.FromArgb(246, 248, 252);
                Font = new Font("Segoe UI", 9.5F);

                Label heading = new Label();
                heading.Text = title;
                heading.Font = new Font("Segoe UI", 13F, FontStyle.Bold);
                heading.ForeColor = Color.FromArgb(21, 91, 181);
                heading.AutoSize = false;
                heading.Location = new Point(24, 18);
                heading.Size = new Size(472, 30);
                Controls.Add(heading);

                Label body = new Label();
                body.Text = message + "\n\nأو عبر الموقع: vexnar.pages.dev — إنستقرام: @vexnarr";
                body.AutoSize = false;
                body.Location = new Point(24, 56);
                body.Size = new Size(472, 96);
                Controls.Add(body);

                Label phone = new Label();
                phone.Text = "للطلب هاتفيًا: " + ContactPhoneDisplay;
                phone.Font = new Font("Segoe UI", 12F, FontStyle.Bold);
                phone.ForeColor = Color.FromArgb(15, 63, 127);
                phone.AutoSize = false;
                phone.Location = new Point(24, 160);
                phone.Size = new Size(472, 28);
                Controls.Add(phone);

                Button close = new Button();
                close.Text = "إغلاق";
                close.Size = new Size(140, 36);
                close.Location = new Point(24, 208);
                close.DialogResult = DialogResult.Cancel;
                Controls.Add(close);

                Button order = new Button();
                order.Text = "اطلب النسخة الكاملة";
                order.Size = new Size(180, 36);
                order.Location = new Point(316, 208);
                order.BackColor = Color.FromArgb(21, 91, 181);
                order.ForeColor = Color.White;
                order.FlatStyle = FlatStyle.Flat;
                order.Click += delegate
                {
                    OpenOrder = true;
                    Close();
                };
                Controls.Add(order);

                AcceptButton = order;
                CancelButton = close;
            }
        }
    }
}
