using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace Nocturne
{
    internal static class AppPaths
    {
        public static string LaunchPath = Application.ExecutablePath;
        public static string ExeDir = Path.GetDirectoryName(Application.ExecutablePath);
        public static string DataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Nocturne");
        public static string SettingsFile = Path.Combine(DataDir, "settings.json");
        public static string BackgroundsDir = Path.Combine(DataDir, "backgrounds");
        public static string VideosDir = Path.Combine(DataDir, "videos");
        /* Local art packs (one folder per pack: scene.json + layers + thumb.jpg). Never part of the repo. */
        public static string ArtDir = Path.Combine(DataDir, "art");
        public static string LocalDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Nocturne");
        public static string LogDir = Path.Combine(LocalDir, "logs");
        public static string LogFile = Path.Combine(LogDir, "native.log");
        public static string WebViewManagerDir = Path.Combine(LocalDir, "WebView2", "Manager");
        public static string WebViewSaverDir = Path.Combine(LocalDir, "WebView2", "Saver");
        public static string AssetsDir = Path.Combine(ExeDir, "assets");

        public static string TrayExePath
        {
            get
            {
                string p = Path.Combine(ExeDir, "Nocturne.exe");
                if (File.Exists(p)) return p;
                if (LaunchPath.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) return LaunchPath;
                return LaunchPath;
            }
        }

        public static string ScrPath
        {
            get
            {
                string p = Path.Combine(ExeDir, "Nocturne.scr");
                if (File.Exists(p)) return p;
                return Path.ChangeExtension(LaunchPath, ".scr");
            }
        }

        /* Raw text of the current settings file (empty when missing/unreadable). Used to keep referenced media. */
        public static string SettingsRawOrEmpty()
        {
            try
            {
                if (File.Exists(SettingsFile)) return File.ReadAllText(SettingsFile, Encoding.UTF8);
            }
            catch { }
            return "";
        }

        public static void EnsureDirectories()
        {
            Directory.CreateDirectory(DataDir);
            Directory.CreateDirectory(BackgroundsDir);
            Directory.CreateDirectory(VideosDir);
            Directory.CreateDirectory(ArtDir);
            Directory.CreateDirectory(LocalDir);
            Directory.CreateDirectory(LogDir);
            Directory.CreateDirectory(WebViewManagerDir);
            Directory.CreateDirectory(WebViewSaverDir);
        }

        public static string EnsureScrExists()
        {
            string scr = Path.Combine(ExeDir, "Nocturne.scr");
            if (!File.Exists(scr))
            {
                string src = TrayExePath;
                if (File.Exists(src)) File.Copy(src, scr, true);
            }
            return scr;
        }
    }

    /* Art packs: each folder in %APPDATA%\Nocturne\art is a pack with a scene.json manifest, PNG/WebP layers
       and a thumb.jpg. The manifests are handed to the Studio and the saver in the boot object; the assets are
       served same-origin from https://nocturne.local/art/<folder>/ by WebRuntime. */
    internal static class ArtPacks
    {
        /* The pages load art layers as WebGL textures, which needs same-origin: packs live in
           %APPDATA%\Nocturne\art (the canonical user copy, surviving reinstalls) and are mirrored into
           <install>\assets\art, which the nocturne.local virtual host serves as art/<pack>/... */
        public static void SyncToAssets()
        {
            try
            {
                string src = AppPaths.ArtDir, dst = Path.Combine(AppPaths.AssetsDir, "art");
                Directory.CreateDirectory(src);
                Directory.CreateDirectory(dst);
                Dictionary<string, bool> keep = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
                foreach (string dir in Directory.GetDirectories(src))
                {
                    string name = Path.GetFileName(dir), dd = Path.Combine(dst, name);
                    Directory.CreateDirectory(dd);
                    foreach (string f in Directory.GetFiles(dir, "*", SearchOption.AllDirectories))
                    {
                        string rel = f.Substring(dir.Length + 1);
                        string target = Path.Combine(dd, rel);
                        keep[name + "\\" + rel] = true;
                        Directory.CreateDirectory(Path.GetDirectoryName(target));
                        FileInfo fi = new FileInfo(f), ti = new FileInfo(target);
                        if (!ti.Exists || ti.Length != fi.Length || ti.LastWriteTimeUtc != fi.LastWriteTimeUtc)
                        {
                            File.Copy(f, target, true);
                            File.SetLastWriteTimeUtc(target, fi.LastWriteTimeUtc);
                        }
                    }
                }
                // prune mirrored files whose source pack or file no longer exists
                foreach (string f in Directory.GetFiles(dst, "*", SearchOption.AllDirectories))
                {
                    string rel = f.Substring(dst.Length + 1);
                    if (!keep.ContainsKey(rel)) { try { File.Delete(f); } catch { } }
                }
                foreach (string dir in Directory.GetDirectories(dst))
                {
                    try { if (Directory.GetFiles(dir, "*", SearchOption.AllDirectories).Length == 0) Directory.Delete(dir, true); } catch { }
                }
            }
            catch (Exception ex) { Log.Write("Art sync failed: " + ex.Message); }
        }

        public static List<object> Scan()
        {
            List<object> list = new List<object>();
            try
            {
                string root = AppPaths.ArtDir;
                if (!Directory.Exists(root)) return list;
                List<string> dirs = new List<string>(Directory.GetDirectories(root));
                dirs.Sort(StringComparer.OrdinalIgnoreCase);
                foreach (string dir in dirs)
                {
                    string manifest = Path.Combine(dir, "scene.json");
                    if (!File.Exists(manifest)) continue;
                    string name = Path.GetFileName(dir);
                    try
                    {
                        Dictionary<string, object> pack = Json.Serializer.DeserializeObject(File.ReadAllText(manifest, Encoding.UTF8)) as Dictionary<string, object>;
                        if (pack == null || pack["id"] == null) { Log.Write("Art pack skipped (no id): " + name); continue; }
                        pack["base"] = "art/" + Uri.EscapeDataString(name) + "/";
                        list.Add(pack);
                    }
                    catch (Exception ex) { Log.Write("Art pack skipped (" + name + "): " + ex.Message); }
                }
            }
            catch (Exception ex) { Log.Write("ArtPacks.Scan failed: " + ex.Message); }
            return list;
        }
    }

    internal static class Log
    {
        private static readonly object gate = new object();
        public static void Write(string message)
        {
            try
            {
                lock (gate)
                {
                    Directory.CreateDirectory(AppPaths.LogDir);
                    string line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff", CultureInfo.InvariantCulture) + "  " + message + Environment.NewLine;
                    File.AppendAllText(AppPaths.LogFile, line, Encoding.UTF8);
                }
            }
            catch { }
        }
    }

    internal static class Json
    {
        public static readonly JavaScriptSerializer Serializer = Create();
        private static JavaScriptSerializer Create()
        {
            JavaScriptSerializer s = new JavaScriptSerializer();
            s.MaxJsonLength = int.MaxValue;
            s.RecursionLimit = 100;
            return s;
        }
        public static Dictionary<string, object> AsDict(object o)
        {
            return o as Dictionary<string, object>;
        }
        public static Dictionary<string, object> GetDict(Dictionary<string, object> d, string key)
        {
            if (d == null) return null;
            object v;
            if (!d.TryGetValue(key, out v)) return null;
            return v as Dictionary<string, object>;
        }
        public static double GetDouble(Dictionary<string, object> d, string key, double fallback)
        {
            if (d == null) return fallback;
            object v;
            if (!d.TryGetValue(key, out v) || v == null) return fallback;
            try
            {
                if (v is double) return (double)v;
                if (v is float) return (double)(float)v;
                if (v is decimal) return (double)(decimal)v;
                if (v is int) return (double)(int)v;
                if (v is long) return (double)(long)v;
                double r;
                if (double.TryParse(Convert.ToString(v, CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture, out r)) return r;
            }
            catch { }
            return fallback;
        }
        public static bool GetBool(Dictionary<string, object> d, string key, bool fallback)
        {
            if (d == null) return fallback;
            object v;
            if (!d.TryGetValue(key, out v) || v == null) return fallback;
            if (v is bool) return (bool)v;
            try
            {
                bool r;
                if (bool.TryParse(Convert.ToString(v, CultureInfo.InvariantCulture), out r)) return r;
            }
            catch { }
            return fallback;
        }
        public static string GetString(Dictionary<string, object> d, string key, string fallback)
        {
            if (d == null) return fallback;
            object v;
            if (!d.TryGetValue(key, out v) || v == null) return fallback;
            return Convert.ToString(v, CultureInfo.InvariantCulture);
        }
    }

    internal static class SettingsStore
    {
        private const string DefaultJson = "{\"version\":1,\"effectId\":\"starfield\",\"presetId\":\"midnight-oled\",\"render\":{\"fpsLimit\":60,\"vsync\":true,\"quality\":\"high\",\"showHud\":false},\"background\":{\"mode\":\"none\",\"image\":\"\"},\"post\":{\"enabled\":true},\"system\":{\"idleEnabled\":true,\"idleMinutes\":5,\"launchAtLogin\":true}}";

        public static Dictionary<string, object> DefaultObject()
        {
            return Json.Serializer.DeserializeObject(DefaultJson) as Dictionary<string, object>;
        }

        public static string DefaultRaw() { return DefaultJson; }

        public static string LoadRaw()
        {
            try
            {
                AppPaths.EnsureDirectories();
                if (!File.Exists(AppPaths.SettingsFile))
                {
                    File.WriteAllText(AppPaths.SettingsFile, DefaultJson, new UTF8Encoding(false));
                    return DefaultJson;
                }
                string raw = File.ReadAllText(AppPaths.SettingsFile, Encoding.UTF8);
                // sanity: must parse
                Json.Serializer.DeserializeObject(raw);
                return raw;
            }
            catch (Exception ex)
            {
                Log.Write("SettingsStore.LoadRaw failed: " + ex.Message);
                return DefaultJson;
            }
        }

        public static Dictionary<string, object> LoadObject()
        {
            try
            {
                string raw = LoadRaw();
                Dictionary<string, object> d = Json.Serializer.DeserializeObject(raw) as Dictionary<string, object>;
                return d ?? DefaultObject();
            }
            catch
            {
                return DefaultObject();
            }
        }

        public static bool SaveRaw(string raw, out string error)
        {
            error = null;
            try
            {
                if (string.IsNullOrWhiteSpace(raw)) { error = "Empty settings payload"; return false; }
                Json.Serializer.DeserializeObject(raw); // validate
                AppPaths.EnsureDirectories();
                string tmp = AppPaths.SettingsFile + ".tmp";
                File.WriteAllText(tmp, raw, new UTF8Encoding(false));
                if (File.Exists(AppPaths.SettingsFile))
                {
                    try { File.Replace(tmp, AppPaths.SettingsFile, null); }
                    catch { File.Copy(tmp, AppPaths.SettingsFile, true); File.Delete(tmp); }
                }
                else
                {
                    File.Move(tmp, AppPaths.SettingsFile);
                }
                return true;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                Log.Write("SettingsStore.SaveRaw failed: " + ex.ToString());
                return false;
            }
        }

        public static Dictionary<string, object> SystemSection(Dictionary<string, object> settings)
        {
            Dictionary<string, object> sy = Json.GetDict(settings, "system");
            return sy ?? new Dictionary<string, object>();
        }
        public static bool IdleEnabled(Dictionary<string, object> settings)
        {
            return Json.GetBool(SystemSection(settings), "idleEnabled", true);
        }
        public static double IdleMinutes(Dictionary<string, object> settings)
        {
            double m = Json.GetDouble(SystemSection(settings), "idleMinutes", 5.0);
            if (m < 0.5) m = 0.5;
            if (m > 240) m = 240;
            return m;
        }
        public static bool LaunchAtLogin(Dictionary<string, object> settings)
        {
            return Json.GetBool(SystemSection(settings), "launchAtLogin", true);
        }
        public static bool Vsync(Dictionary<string, object> settings)
        {
            Dictionary<string, object> r = Json.GetDict(settings, "render");
            return Json.GetBool(r, "vsync", true);
        }
    }

    internal static class SystemIntegration
    {
        private const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string DesktopKeyPath = @"Control Panel\Desktop";
        private const string RunValueName = "Nocturne";

        // Tells Windows Graphics Settings to run Nocturne on the high-performance GPU (discrete NVIDIA/AMD).
        // Chromium's --force_high_performance_gpu flag does the real work for WebView2; this is a belt-and-braces preference.
        public static void ApplyGpuPreference()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\DirectX\UserGpuPreferences"))
                {
                    if (key == null) return;
                    string pref = "GpuPreference=2;";
                    key.SetValue(AppPaths.TrayExePath, pref, RegistryValueKind.String);
                    if (File.Exists(AppPaths.ScrPath)) key.SetValue(AppPaths.ScrPath, pref, RegistryValueKind.String);
                }
            }
            catch (Exception ex) { Log.Write("ApplyGpuPreference failed: " + ex.Message); }
        }

        public static void ApplyLaunchAtLogin(bool enable)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunKeyPath, true))
                {
                    if (key == null) return;
                    if (enable)
                    {
                        string exe = AppPaths.TrayExePath;
                        if (!File.Exists(exe)) exe = Application.ExecutablePath;
                        key.SetValue(RunValueName, "\"" + exe + "\" --tray", RegistryValueKind.String);
                    }
                    else
                    {
                        key.DeleteValue(RunValueName, false);
                    }
                }
            }
            catch (Exception ex) { Log.Write("ApplyLaunchAtLogin failed: " + ex.Message); }
        }

        public static bool IsLaunchAtLoginEnabled()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunKeyPath, false))
                {
                    if (key == null) return false;
                    object v = key.GetValue(RunValueName);
                    return v != null && Convert.ToString(v).Length > 0;
                }
            }
            catch { return false; }
        }

        private static string NormalizePath(string p)
        {
            try
            {
                if (string.IsNullOrEmpty(p)) return "";
                p = p.Trim().Trim('"');
                if (p.IndexOf('%') >= 0) p = Environment.ExpandEnvironmentVariables(p);
                return Path.GetFullPath(p).TrimEnd('\\').ToLowerInvariant();
            }
            catch { return (p ?? "").Trim().ToLowerInvariant(); }
        }

        public static bool IsWindowsScreensaverRegistered()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(DesktopKeyPath, false))
                {
                    if (key == null) return false;
                    string val = Convert.ToString(key.GetValue("SCRNSAVE.EXE", ""));
                    if (string.IsNullOrEmpty(val)) return false;
                    string cur = NormalizePath(val);
                    string scr = NormalizePath(AppPaths.ScrPath);
                    string exeAsScr = NormalizePath(Path.ChangeExtension(AppPaths.TrayExePath, ".scr"));
                    return cur == scr || cur == exeAsScr;
                }
            }
            catch { return false; }
        }

        public static bool RegisterWindowsScreensaver(bool enable, double idleMinutes)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(DesktopKeyPath, true))
                {
                    if (key == null) return false;
                    if (enable)
                    {
                        string scr = AppPaths.EnsureScrExists();
                        if (string.IsNullOrEmpty(scr) || !File.Exists(scr)) return false;
                        int secs = (int)Math.Round(idleMinutes * 60.0);
                        if (secs < 30) secs = 30;
                        key.SetValue("SCRNSAVE.EXE", scr, RegistryValueKind.String);
                        key.SetValue("ScreenSaveActive", "1", RegistryValueKind.String);
                        key.SetValue("ScreenSaveTimeOut", secs.ToString(CultureInfo.InvariantCulture), RegistryValueKind.String);
                        return true;
                    }
                    else
                    {
                        key.SetValue("SCRNSAVE.EXE", "", RegistryValueKind.String);
                        key.SetValue("ScreenSaveActive", "0", RegistryValueKind.String);
                        return true;
                    }
                }
            }
            catch (Exception ex)
            {
                Log.Write("RegisterWindowsScreensaver failed: " + ex.Message);
                return false;
            }
        }

        public static void UpdateWindowsTimeout(double idleMinutes)
        {
            try
            {
                if (!IsWindowsScreensaverRegistered()) return;
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(DesktopKeyPath, true))
                {
                    if (key == null) return;
                    int secs = (int)Math.Round(idleMinutes * 60.0);
                    if (secs < 30) secs = 30;
                    key.SetValue("ScreenSaveTimeOut", secs.ToString(CultureInfo.InvariantCulture), RegistryValueKind.String);
                }
            }
            catch (Exception ex) { Log.Write("UpdateWindowsTimeout failed: " + ex.Message); }
        }
    }
}
