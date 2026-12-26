using System;
using System.Collections.Generic;
using System.Globalization;
using System.Threading;
using System.Windows.Forms;

namespace Nocturne
{
    internal static class Program
    {
        private static Mutex trayMutex;
        private static Mutex saverMutex;

        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                AppPaths.EnsureDirectories();
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
                Application.ThreadException += delegate(object s, ThreadExceptionEventArgs e) { Log.Write("ThreadException: " + e.Exception.ToString()); };
                AppDomain.CurrentDomain.UnhandledException += delegate(object s, UnhandledExceptionEventArgs e) { Log.Write("UnhandledException: " + Convert.ToString(e.ExceptionObject)); };
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                bool noArgs = args.Length == 0;
                bool isScr = AppPaths.LaunchPath.EndsWith(".scr", StringComparison.OrdinalIgnoreCase);
                bool saver = false, preview = false, config = false, trayOnly = false, pane = false;
                IntPtr paneHwnd = IntPtr.Zero;

                for (int i = 0; i < args.Length; i++)
                {
                    string raw = (args[i] ?? "").Trim().Trim('"');
                    string a = raw.ToLowerInvariant();
                    if (a == "" ) continue;
                    if (a == "/s" || a == "-s" || a == "--saver" || a == "/s:" || a == "-s:") { saver = true; }
                    else if (a == "--preview") { preview = true; saver = true; }
                    else if (a == "/p" || a == "-p" || a == "--pane")
                    {
                        pane = true;
                        if (i + 1 < args.Length) { paneHwnd = ParseHandle(args[++i]); }
                    }
                    else if (a.StartsWith("/p:") || a.StartsWith("-p:") || a.StartsWith("--pane=") || a.StartsWith("--pane:"))
                    {
                        pane = true;
                        int idx = raw.IndexOf(':');
                        if (idx < 0) idx = raw.IndexOf('=');
                        if (idx >= 0) paneHwnd = ParseHandle(raw.Substring(idx + 1));
                    }
                    else if (a == "/c" || a == "-c" || a == "--settings" || a == "--config" || a.StartsWith("/c:") || a.StartsWith("-c:")) { config = true; }
                    else if (a == "--tray") { trayOnly = true; }
                }
                if (noArgs)
                {
                    if (isScr) config = true;
                    else { trayOnly = true; config = true; }
                }

                if (pane)
                {
                    if (paneHwnd == IntPtr.Zero || !Native.IsWindow(paneHwnd)) return 0;
                    Application.Run(new SaverContext(false, paneHwnd, false));
                    return 0;
                }

                if (saver)
                {
                    bool created;
                    saverMutex = new Mutex(true, "Local\\NocturneSaver_v1", out created);
                    if (!created) return 0;
                    Dictionary<string, object> cfg = SettingsStore.LoadObject();
                    bool vsyncOff = !SettingsStore.Vsync(cfg);
                    Log.Write("Saver start (preview=" + preview + ", vsyncOff=" + vsyncOff + ")");
                    Application.Run(new SaverContext(vsyncOff, IntPtr.Zero, preview));
                    GC.KeepAlive(saverMutex);
                    return 0;
                }

                // Tray / manager instance
                bool trayCreated;
                trayMutex = new Mutex(true, "Local\\NocturneTrayApp_v1", out trayCreated);
                if (!trayCreated)
                {
                    // Ask the already-running tray agent to surface its Studio window.
                    for (int attempt = 0; attempt < 6; attempt++)
                    {
                        try
                        {
                            using (EventWaitHandle ev = EventWaitHandle.OpenExisting(TrayApp.ShowEventName))
                            {
                                ev.Set();
                                return 0;
                            }
                        }
                        catch { Thread.Sleep(120); }
                    }
                    return 0;
                }

                bool showManager = !(trayOnly && !config);
                // Double-clicking Nocturne.exe sets both trayOnly and config, so Studio opens.
                if (!trayOnly && !config) showManager = true;
                Application.Run(new TrayApp(trayMutex, showManager));
                GC.KeepAlive(trayMutex);
                return 0;
            }
            catch (Exception ex)
            {
                Log.Write("Fatal: " + ex.ToString());
                return 1;
            }
        }

        private static IntPtr ParseHandle(string s)
        {
            if (string.IsNullOrEmpty(s)) return IntPtr.Zero;
            s = s.Trim().Trim('"');
            long v = 0;
            if (s.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
            {
                long.TryParse(s.Substring(2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out v);
            }
            else if (!long.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out v))
            {
                long.TryParse(s, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out v);
            }
            try { return new IntPtr(v); } catch { return IntPtr.Zero; }
        }
    }
}
