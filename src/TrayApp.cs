using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;

namespace Nocturne
{
    internal class TrayApp : ApplicationContext
    {
        public const string ShowEventName = "Local\\NocturneShowManager_v1";
        private readonly Mutex appMutex;
        private NotifyIcon tray;
        private Icon trayIcon;
        private ContextMenuStrip menu;
        private ToolStripMenuItem pauseItem;
        private System.Windows.Forms.Timer timer;
        private EventWaitHandle showEvent;
        private ManagerForm manager;
        private bool exiting;
        private bool paused;
        private bool hintShown;
        private DateTime lastLaunch = DateTime.MinValue;
        private string lastTrayText = "";

        public TrayApp(Mutex appMutex, bool showManager)
        {
            this.appMutex = appMutex;
            AppPaths.EnsureDirectories();
            SettingsStore.LoadRaw();

            bool created;
            showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ShowEventName, out created);

            try { trayIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { trayIcon = null; }
            if (trayIcon == null) trayIcon = SystemIcons.Application;

            menu = new ContextMenuStrip();
            menu.Renderer = new DarkRenderer();
            menu.ShowImageMargin = false;
            menu.ShowCheckMargin = false;
            menu.BackColor = Color.FromArgb(17, 20, 29);
            menu.ForeColor = Color.FromArgb(225, 228, 238);
            menu.Font = new Font("Segoe UI", 9.5f);
            menu.Padding = new Padding(4, 5, 4, 5);

            ToolStripMenuItem preview = new ToolStripMenuItem("Preview");
            preview.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            preview.Click += delegate { LaunchSaver("--preview"); };
            ToolStripMenuItem settings = new ToolStripMenuItem("Settings…");
            settings.Click += delegate { ShowManager(); };
            pauseItem = new ToolStripMenuItem("Pause");
            pauseItem.Click += delegate { TogglePause(); };
            ToolStripMenuItem exit = new ToolStripMenuItem("Exit");
            exit.Click += delegate { ExitApp(); };

            menu.Items.Add(preview);
            menu.Items.Add(settings);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(pauseItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(exit);

            tray = new NotifyIcon();
            tray.Icon = trayIcon;
            tray.Text = "Nocturne";
            tray.ContextMenuStrip = menu;
            tray.Visible = true;
            tray.DoubleClick += delegate { ShowManager(); };

            // Keep the sign-in entry pointing at the current install path when enabled.
            try
            {
                SystemIntegration.ApplyGpuPreference();
                Dictionary<string, object> cfg = SettingsStore.LoadObject();
                SystemIntegration.ApplyLaunchAtLogin(SettingsStore.LaunchAtLogin(cfg));
            }
            catch (Exception ex) { Log.Write("Startup apply failed: " + ex.Message); }

            timer = new System.Windows.Forms.Timer();
            timer.Interval = 300;
            timer.Tick += OnTick;
            timer.Start();
            Log.Write("Tray agent started. exe=" + AppPaths.TrayExePath);

            if (showManager) ShowManager();
        }

        private void UpdateTrayText()
        {
            string text;
            if (paused) text = "Nocturne (paused)";
            else if (SystemIntegration.IsWindowsScreensaverRegistered()) text = "Nocturne";
            else text = "Nocturne";
            if (text.Length > 62) text = text.Substring(0, 62);
            if (text != lastTrayText)
            {
                lastTrayText = text;
                try { tray.Text = text; } catch { }
            }
        }

        private void OnTick(object sender, EventArgs e)
        {
            if (exiting) return;
            try
            {
                if (showEvent != null && showEvent.WaitOne(0)) ShowManager();
                UpdateTrayText();
                if (paused) return;
                Dictionary<string, object> settings = SettingsStore.LoadObject();
                if (!SettingsStore.IdleEnabled(settings)) return;
                if (Native.IsWorkstationLocked()) return;
                if (SaverMutexExists()) return;
                double mins = SettingsStore.IdleMinutes(settings);
                long threshold = (long)Math.Round(mins * 60.0 * 1000.0);
                long idle = Native.IdleMilliseconds();
                if (idle < threshold) return;
                // Windows' own screensaver does not reliably fire, so the tray always watches idle itself.
                // A Windows registration is harmless: the saver mutex makes whichever starts second exit.
                // Stand down while something is playing or needs the display (video, full-screen app, gamepad).
                if (Native.IsSessionBusy()) return;
                if ((DateTime.UtcNow - lastLaunch).TotalSeconds > 8.0)
                {
                    LaunchSaver("--saver");
                }
            }
            catch (Exception ex)
            {
                Log.Write("Tray tick error: " + ex.Message);
            }
        }

        private bool SaverMutexExists()
        {
            try
            {
                Mutex m;
                if (Mutex.TryOpenExisting("Local\\NocturneSaver_v1", out m))
                {
                    try { m.Dispose(); } catch { }
                    return true;
                }
            }
            catch { }
            return false;
        }

        public void LaunchSaver(string args)
        {
            try
            {
                if (SaverMutexExists()) return;
                // small guard: don't spam launches if a saver exits immediately
                lastLaunch = DateTime.UtcNow;
                string exe = AppPaths.TrayExePath;
                ProcessStartInfo psi = new ProcessStartInfo(exe, args);
                psi.UseShellExecute = false;
                psi.WorkingDirectory = AppPaths.ExeDir;
                Process.Start(psi);
            }
            catch (Exception ex) { Log.Write("LaunchSaver failed: " + ex.Message); }
        }

        public void ShowManager()
        {
            if (exiting) return;
            try
            {
                if (manager == null || manager.IsDisposed)
                {
                    manager = new ManagerForm(this);
                    manager.Show();
                }
                if (!manager.Visible) manager.Show();
                if (manager.WindowState == FormWindowState.Minimized) manager.WindowState = FormWindowState.Normal;
                manager.Activate();
                manager.BringToFront();
                Native.ForceForeground(manager.Handle);
            }
            catch (Exception ex) { Log.Write("ShowManager failed: " + ex.Message); }
        }

        public void NotifyMinimized()
        {
            if (hintShown || exiting) return;
            hintShown = true;
            try
            {
                tray.BalloonTipTitle = "Nocturne is still running";
                tray.BalloonTipText = "It keeps running in the notification area. Right-click its icon to preview, open settings or exit.";
                tray.BalloonTipIcon = ToolTipIcon.Info;
                tray.ShowBalloonTip(3500);
            }
            catch { }
        }

        private void TogglePause()
        {
            paused = !paused;
            pauseItem.Checked = paused;
            pauseItem.Text = paused ? "Resume" : "Pause";
            if (!paused) lastLaunch = DateTime.UtcNow;
            UpdateTrayText();
        }

        public Dictionary<string, object> GetStateDict()
        {
            Dictionary<string, object> st = new Dictionary<string, object>();
            st["windowsRegistered"] = SystemIntegration.IsWindowsScreensaverRegistered();
            st["trayPaused"] = paused;
            st["startupEnabled"] = SystemIntegration.IsLaunchAtLoginEnabled();
            st["appVersion"] = "1.1.0";
            st["dataDir"] = AppPaths.DataDir;
            st["backgroundsDir"] = AppPaths.BackgroundsDir;
            st["monitors"] = Screen.AllScreens.Length;
            // same order the saver uses: the primary display first, then the others
            List<object> displays = new List<object>();
            List<Screen> order = new List<Screen>();
            if (Screen.PrimaryScreen != null) order.Add(Screen.PrimaryScreen);
            foreach (Screen sc in Screen.AllScreens) if (sc != Screen.PrimaryScreen) order.Add(sc);
            for (int i = 0; i < order.Count; i++)
            {
                Dictionary<string, object> d = new Dictionary<string, object>();
                d["index"] = i;
                d["primary"] = order[i].Primary;
                d["width"] = order[i].Bounds.Width;
                d["height"] = order[i].Bounds.Height;
                displays.Add(d);
            }
            st["displays"] = displays;
            st["webviewVersion"] = WebRuntime.BrowserVersionSafe();
            st["scrPath"] = AppPaths.ScrPath;
            return st;
        }

        public bool SaveSettings(string json, out string error)
        {
            error = null;
            try
            {
                if (!SettingsStore.SaveRaw(json, out error)) return false;
                Dictionary<string, object> cfg = SettingsStore.LoadObject();
                SystemIntegration.ApplyLaunchAtLogin(SettingsStore.LaunchAtLogin(cfg));
                if (SystemIntegration.IsWindowsScreensaverRegistered())
                {
                    SystemIntegration.UpdateWindowsTimeout(SettingsStore.IdleMinutes(cfg));
                }
                return true;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                Log.Write("SaveSettings failed: " + ex.ToString());
                return false;
            }
        }

        public bool SetWindowsScreensaver(bool enable, double idleMinutes)
        {
            bool ok = SystemIntegration.RegisterWindowsScreensaver(enable, idleMinutes);
            UpdateTrayText();
            return ok;
        }

        public void ExitApp()
        {
            if (exiting) return;
            exiting = true;
            try { if (timer != null) { timer.Stop(); timer.Dispose(); } } catch { }
            try
            {
                if (manager != null && !manager.IsDisposed)
                {
                    manager.PrepareForExit();
                    manager.Close();
                    manager.Dispose();
                }
            }
            catch { }
            try { if (tray != null) { tray.Visible = false; tray.Dispose(); } } catch { }
            try { if (menu != null) menu.Dispose(); } catch { }
            try { if (showEvent != null) showEvent.Dispose(); } catch { }
            try { if (appMutex != null) appMutex.ReleaseMutex(); } catch { }
            Log.Write("Tray agent exiting");
            try { ExitThread(); } catch { }
        }

        private class DarkTable : ProfessionalColorTable
        {
            public override Color ToolStripDropDownBackground { get { return Color.FromArgb(17, 20, 29); } }
            public override Color ImageMarginGradientBegin { get { return Color.FromArgb(17, 20, 29); } }
            public override Color ImageMarginGradientMiddle { get { return Color.FromArgb(17, 20, 29); } }
            public override Color ImageMarginGradientEnd { get { return Color.FromArgb(17, 20, 29); } }
            public override Color MenuBorder { get { return Color.FromArgb(55, 60, 78); } }
            public override Color MenuItemBorder { get { return Color.FromArgb(64, 70, 94); } }
            public override Color MenuItemSelected { get { return Color.FromArgb(36, 41, 58); } }
            public override Color MenuItemSelectedGradientBegin { get { return Color.FromArgb(36, 41, 58); } }
            public override Color MenuItemSelectedGradientEnd { get { return Color.FromArgb(36, 41, 58); } }
            public override Color MenuItemPressedGradientBegin { get { return Color.FromArgb(42, 47, 66); } }
            public override Color MenuItemPressedGradientMiddle { get { return Color.FromArgb(42, 47, 66); } }
            public override Color MenuItemPressedGradientEnd { get { return Color.FromArgb(42, 47, 66); } }
            public override Color SeparatorDark { get { return Color.FromArgb(48, 53, 70); } }
            public override Color SeparatorLight { get { return Color.FromArgb(48, 53, 70); } }
        }

        private class DarkRenderer : ToolStripProfessionalRenderer
        {
            public DarkRenderer() : base(new DarkTable()) { RoundedEdges = false; }
            protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
            {
                if (e.Item.Enabled) e.TextColor = e.Item.Selected ? Color.White : Color.FromArgb(224, 227, 237);
                else e.TextColor = Color.FromArgb(108, 113, 130);
                base.OnRenderItemText(e);
            }
            protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e)
            {
                Rectangle r = new Rectangle(0, 0, e.ToolStrip.Width - 1, e.ToolStrip.Height - 1);
                using (Pen p = new Pen(Color.FromArgb(60, 66, 86))) e.Graphics.DrawRectangle(p, r);
            }
        }
    }
}
