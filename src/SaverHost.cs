using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Nocturne
{
    internal class SaverForm : Form
    {
        public WebView2 View;
        public int MonitorIndex;
        public int RefreshHz;
        public bool PreviewLaunch;
        private int processFailures;
        private Screen screen;

        public SaverForm(Screen screen, int index, bool previewLaunch)
        {
            this.screen = screen;
            this.MonitorIndex = index;
            this.PreviewLaunch = previewLaunch;
            RefreshHz = Native.DisplayRefreshHz(screen.DeviceName);
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            Bounds = screen.Bounds;
            TopMost = true;
            BackColor = Color.Black;
            Text = "Nocturne";
            KeyPreview = true;
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW
                cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
                return cp;
            }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            try { Bounds = screen.Bounds; } catch { }
            Cursor.Hide();
        }

        public async Task InitAsync(CoreWebView2Environment env, Dictionary<string, object> settings, int count)
        {
            View = WebRuntime.CreateView();
            View.DefaultBackgroundColor = Color.Black;
            Controls.Add(View);
            await View.EnsureCoreWebView2Async(env);
            CoreWebView2 core = View.CoreWebView2;
            WebRuntime.ConfigureCore(core);
            Dictionary<string, object> boot = new Dictionary<string, object>();
            boot["settings"] = settings;
            boot["mode"] = "saver";
            boot["monitorIndex"] = MonitorIndex;
            boot["monitorCount"] = count;
            boot["refreshHz"] = RefreshHz;
            boot["previewLaunch"] = PreviewLaunch;
            boot["onBattery"] = Native.OnBattery();
            boot["version"] = "1.1.0";
            boot["artPacks"] = ArtPacks.Scan();
            await WebRuntime.InjectBootAsync(core, boot);
            // Saver-side diagnostics (scene errors, fallback switches) end up in native.log.
            core.WebMessageReceived += delegate(object s3, CoreWebView2WebMessageReceivedEventArgs e3)
            {
                try
                {
                    string msg = e3.WebMessageAsJson;
                    if (!string.IsNullOrEmpty(msg))
                    {
                        if (msg.Length > 600) msg = msg.Substring(0, 600);
                        Log.Write("Saver[" + MonitorIndex + "] message: " + msg);
                    }
                }
                catch { }
            };
            core.ProcessFailed += delegate(object s, CoreWebView2ProcessFailedEventArgs e)
            {
                Log.Write("Saver WebView process failed: " + e.ProcessFailedKind.ToString() + " reason=" + e.Reason.ToString());
                try
                {
                    // Recovery: one reload attempt for render / GPU process failures; after that the window simply
                    // stays black (its BackColor) instead of showing a browser error page.
                    if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited)
                    {
                        BeginInvoke((MethodInvoker)delegate
                        {
                            try
                            {
                                processFailures++;
                                if (processFailures <= 1 && View != null && View.CoreWebView2 != null) View.Reload();
                                else { try { View.DefaultBackgroundColor = Color.Black; } catch { } }
                            }
                            catch { }
                        });
                    }
                }
                catch { }
            };
            View.Source = new Uri("https://nocturne.local/saver.html?monitor=" + MonitorIndex);
        }
    }

    internal class PreviewPaneForm : Form
    {
        private IntPtr parentHwnd;
        private System.Windows.Forms.Timer resizeTimer;
        private WebView2 View;
        public bool Failed;

        public PreviewPaneForm(IntPtr parent)
        {
            parentHwnd = parent;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            BackColor = Color.Black;
            Size = new Size(320, 180);
            Text = "Nocturne Preview";
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            try
            {
                Native.SetParent(this.Handle, parentHwnd);
                SyncToParent();
            }
            catch (Exception ex) { Log.Write("PreviewPane SetParent failed: " + ex.Message); }
            resizeTimer = new System.Windows.Forms.Timer();
            resizeTimer.Interval = 200;
            resizeTimer.Tick += delegate
            {
                if (!Native.IsWindow(parentHwnd)) { Close(); return; }
                SyncToParent();
            };
            resizeTimer.Start();
        }

        private void SyncToParent()
        {
            try
            {
                Native.RECT r;
                if (!Native.GetClientRect(parentHwnd, out r)) return;
                int w = Math.Max(1, r.Right - r.Left), h = Math.Max(1, r.Bottom - r.Top);
                if (Width != w || Height != h || Left != 0 || Top != 0)
                {
                    Native.MoveWindow(this.Handle, 0, 0, w, h, true);
                }
            }
            catch { }
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            try { if (resizeTimer != null) { resizeTimer.Stop(); resizeTimer.Dispose(); } } catch { }
            base.OnFormClosed(e);
        }

        public async Task InitAsync(CoreWebView2Environment env, Dictionary<string, object> settings)
        {
            View = WebRuntime.CreateView();
            View.DefaultBackgroundColor = Color.Black;
            Controls.Add(View);
            await View.EnsureCoreWebView2Async(env);
            CoreWebView2 core = View.CoreWebView2;
            WebRuntime.ConfigureCore(core);
            Dictionary<string, object> boot = new Dictionary<string, object>();
            boot["settings"] = settings;
            boot["mode"] = "pane";
            boot["monitorIndex"] = 0;
            boot["monitorCount"] = 1;
            boot["artPacks"] = ArtPacks.Scan();
            await WebRuntime.InjectBootAsync(core, boot);
            View.Source = new Uri("https://nocturne.local/saver.html?pane=1");
        }
    }

    internal class SaverContext : ApplicationContext
    {
        private readonly bool vsyncOff;
        private readonly bool previewLaunch;
        private readonly IntPtr paneHandle;
        private readonly Dictionary<string, object> settings;
        private readonly List<Form> forms = new List<Form>();
        private System.Windows.Forms.Timer armTimer;
        private IntPtr hKbd = IntPtr.Zero, hMouse = IntPtr.Zero;
        private Native.HookProc kbdProc, mouseProc; // keep delegates alive
        private DateTime armedAt = DateTime.MaxValue;
        private Native.POINT baseCursor;
        private bool exiting;
        private SynchronizationContext sync;

        public SaverContext(bool vsyncOff, IntPtr paneHandle, bool previewLaunch)
        {
            this.vsyncOff = vsyncOff;
            this.paneHandle = paneHandle;
            this.previewLaunch = previewLaunch;
            this.settings = SettingsStore.LoadObject();
            sync = SynchronizationContext.Current;

            if (paneHandle != IntPtr.Zero)
            {
                StartPane();
            }
            else
            {
                StartFullscreen();
            }
        }

        private void StartPane()
        {
            try
            {
                PreviewPaneForm pf = new PreviewPaneForm(paneHandle);
                forms.Add(pf);
                pf.Show();
                InitPaneAsync(pf);
            }
            catch (Exception ex)
            {
                Log.Write("StartPane failed: " + ex.ToString());
                ExitSaver();
            }
        }

        private async void InitPaneAsync(PreviewPaneForm pf)
        {
            try
            {
                CoreWebView2Environment env = await WebRuntime.CreateEnvironmentAsync(AppPaths.WebViewSaverDir, false);
                await pf.InitAsync(env, settings);
            }
            catch (Exception ex)
            {
                Log.Write("PreviewPane init failed: " + ex.ToString());
                pf.Failed = true;
                try { pf.Close(); } catch { }
                ExitSaver();
            }
        }

        private void StartFullscreen()
        {
            try
            {
                List<Screen> screens = new List<Screen>();
                Screen primary = Screen.PrimaryScreen;
                if (primary != null) screens.Add(primary);
                foreach (Screen s in Screen.AllScreens) if (s != primary) screens.Add(s);

                int count = screens.Count;
                for (int i = 0; i < count; i++)
                {
                    SaverForm f = new SaverForm(screens[i], i, previewLaunch);
                    forms.Add(f);
                    f.Show();
                }
                try { Cursor.Hide(); } catch { }

                // Install low-level input hooks shortly after the windows appear, then arm them.
                armTimer = new System.Windows.Forms.Timer();
                armTimer.Interval = 620;
                armTimer.Tick += delegate
                {
                    armTimer.Stop();
                    InstallHooks();
                };
                armTimer.Start();

                InitSaverAsync();
            }
            catch (Exception ex)
            {
                Log.Write("StartFullscreen failed: " + ex.ToString());
                ExitSaver();
            }
        }

        private async void InitSaverAsync()
        {
            try
            {
                CoreWebView2Environment env = await WebRuntime.CreateEnvironmentAsync(AppPaths.WebViewSaverDir, vsyncOff);
                int count = forms.Count;
                for (int i = 0; i < count; i++)
                {
                    SaverForm sf = forms[i] as SaverForm;
                    if (sf != null)
                    {
                        try { await sf.InitAsync(env, settings, count); }
                        catch (Exception ex) { Log.Write("SaverForm init failed on monitor " + i + ": " + ex.ToString()); }
                    }
                }
            }
            catch (Exception ex)
            {
                Log.Write("InitSaverAsync failed: " + ex.ToString());
                ExitSaver();
            }
        }

        private void InstallHooks()
        {
            if (exiting || paneHandle != IntPtr.Zero) return;
            kbdProc = new Native.HookProc(KeyboardProc);
            mouseProc = new Native.HookProc(MouseProc);
            IntPtr hMod = Native.GetModuleHandle(null);
            hKbd = Native.SetWindowsHookEx(13, kbdProc, hMod, 0); // WH_KEYBOARD_LL
            hMouse = Native.SetWindowsHookEx(14, mouseProc, hMod, 0); // WH_MOUSE_LL
            if (hKbd == IntPtr.Zero || hMouse == IntPtr.Zero)
            {
                Log.Write("Low-level hook install failed: kbd=" + hKbd.ToInt64() + " mouse=" + hMouse.ToInt64() + " err=" + Marshal.GetLastWin32Error());
            }
            Native.POINT p;
            if (Native.GetCursorPos(out p)) baseCursor = p;
            armedAt = DateTime.UtcNow.AddMilliseconds(450);
        }

        private void Unhook()
        {
            try { if (hKbd != IntPtr.Zero) Native.UnhookWindowsHookEx(hKbd); } catch { }
            try { if (hMouse != IntPtr.Zero) Native.UnhookWindowsHookEx(hMouse); } catch { }
            hKbd = IntPtr.Zero; hMouse = IntPtr.Zero;
        }

        private bool Armed { get { return DateTime.UtcNow >= armedAt; } }

        private IntPtr KeyboardProc(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0)
            {
                int msg = wParam.ToInt32();
                if ((msg == 0x0100 || msg == 0x0104) && Armed) // WM_KEYDOWN / WM_SYSKEYDOWN
                {
                    BeginExit();
                }
            }
            return Native.CallNextHookEx(hKbd, nCode, wParam, lParam);
        }

        private IntPtr MouseProc(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0 && Armed)
            {
                int msg = wParam.ToInt32();
                if (msg == 0x0200) // WM_MOUSEMOVE
                {
                    Native.MSLLHOOKSTRUCT m = (Native.MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(Native.MSLLHOOKSTRUCT));
                    int dx = m.pt.X - baseCursor.X, dy = m.pt.Y - baseCursor.Y;
                    if (dx * dx + dy * dy > 144) BeginExit();
                }
                else if (msg == 0x0201 || msg == 0x0202 || msg == 0x0204 || msg == 0x0205 || msg == 0x0207 || msg == 0x0208 || msg == 0x020A || msg == 0x020B || msg == 0x020E)
                {
                    BeginExit();
                }
            }
            return Native.CallNextHookEx(hMouse, nCode, wParam, lParam);
        }

        private void BeginExit()
        {
            if (exiting) return;
            try
            {
                if (sync != null) sync.Post(delegate(object st) { ExitSaver(); }, null);
                else ExitSaver();
            }
            catch { ExitSaver(); }
        }

        private void ExitSaver()
        {
            if (exiting) return;
            exiting = true;
            Unhook();
            try { Cursor.Show(); } catch { }
            try { if (armTimer != null) armTimer.Stop(); } catch { }
            for (int i = forms.Count - 1; i >= 0; i--)
            {
                try { forms[i].Close(); forms[i].Dispose(); } catch { }
            }
            forms.Clear();
            if (paneHandle == IntPtr.Zero && LockOnExit())
            {
                try { Native.LockWorkStation(); } catch { }
            }
            try { ExitThread(); } catch { }
            try { Application.Exit(); } catch { }
        }

        private bool LockOnExit()
        {
            try
            {
                object sysObj;
                if (!settings.TryGetValue("system", out sysObj)) return false;
                Dictionary<string, object> sys = sysObj as Dictionary<string, object>;
                if (sys == null) return false;
                object v;
                if (!sys.TryGetValue("lockOnExit", out v) || v == null) return false;
                return Convert.ToBoolean(v);
            }
            catch { return false; }
        }
    }
}
