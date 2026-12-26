using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Nocturne
{
    internal class ManagerForm : Form
    {
        private readonly TrayApp owner;
        private WebView2 webView;
        private bool initialized;
        private bool exitRequested;
        private int managerFailures;

        public ManagerForm(TrayApp owner)
        {
            this.owner = owner;
            Text = "Nocturne";
            StartPosition = FormStartPosition.Manual;
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            int cw = Math.Min(1460, Math.Max(1180, wa.Width - 80));
            int ch = Math.Min(900, Math.Max(700, wa.Height - 80));
            ClientSize = new Size(cw, ch);
            Location = new Point(wa.Left + Math.Max(0, (wa.Width - cw) / 2), wa.Top + Math.Max(0, (wa.Height - ch) / 2));
            MinimumSize = new Size(1180, 720);
            BackColor = Color.FromArgb(6, 7, 11);
            AutoScaleMode = AutoScaleMode.Dpi;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            webView = WebRuntime.CreateView();
            webView.DefaultBackgroundColor = Color.FromArgb(255, 6, 7, 11);
            Controls.Add(webView);
            Load += OnLoadAsync;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            Native.ApplyDarkTitle(this.Handle);
        }

        private Dictionary<string, object> BuildBoot()
        {
            Dictionary<string, object> b = new Dictionary<string, object>();
            b["settings"] = SettingsStore.LoadObject();
            b["state"] = owner.GetStateDict();
            b["artPacks"] = ArtPacks.Scan();
            return b;
        }

        private async void OnLoadAsync(object sender, EventArgs e)
        {
            if (initialized) return;
            initialized = true;
            try
            {
                if (!WebRuntime.RuntimeAvailable()) throw new Exception("Microsoft Edge WebView2 Runtime was not found on this computer.");
                CoreWebView2Environment env = await WebRuntime.CreateEnvironmentAsync(AppPaths.WebViewManagerDir, false);
                if (exitRequested || IsDisposed) return;
                await webView.EnsureCoreWebView2Async(env);
                if (exitRequested || IsDisposed) return;
                CoreWebView2 core = webView.CoreWebView2;
                WebRuntime.ConfigureCore(core);
                core.WebMessageReceived += OnWebMessage;
                core.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs ev)
                {
                    if (ev.IsSuccess) Log.Write("Manager page loaded (ok)");
                    else Log.Write("Manager navigation failed: " + ev.WebErrorStatus.ToString());
                };
                core.ProcessFailed += delegate(object s, CoreWebView2ProcessFailedEventArgs ev)
                {
                    Log.Write("Manager WebView process failed: " + ev.ProcessFailedKind.ToString() + " reason=" + ev.Reason.ToString());
                    try
                    {
                        // Studio and the live preview iframe share one renderer process. If it dies, or the GPU process
                        // is reset, reload the page so the Studio comes back on its own (boot data re-injects settings)
                        // instead of staying on a blank window; stop after 3 reloads in one session.
                        if (ev.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited)
                        {
                            BeginInvoke((MethodInvoker)delegate
                            {
                                try
                                {
                                    managerFailures++;
                                    if (managerFailures <= 3 && !exitRequested && !IsDisposed && webView != null && webView.CoreWebView2 != null)
                                    {
                                        Log.Write("Manager reload after process failure (" + managerFailures + "/3)");
                                        webView.CoreWebView2.Reload();
                                    }
                                }
                                catch (Exception ex2) { Log.Write("Manager reload failed: " + ex2.Message); }
                            });
                        }
                    }
                    catch { }
                };
                await WebRuntime.InjectBootAsync(core, BuildBoot());
                webView.Source = new Uri("https://nocturne.local/manager.html");
            }
            catch (Exception ex)
            {
                Log.Write("Manager init failed: " + ex.ToString());
                MessageBox.Show(this,
                    "Nocturne could not start its studio interface.\n\n" +
                    "Microsoft Edge WebView2 Runtime is required. Install it from Microsoft, then launch Nocturne again.\n\n" +
                    ex.Message,
                    "Nocturne", MessageBoxButtons.OK, MessageBoxIcon.Error);
                exitRequested = true;
                BeginInvoke((Action)delegate { owner.ExitApp(); });
            }
        }

        public void PrepareForExit()
        {
            exitRequested = true;
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!exitRequested && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
                owner.NotifyMinimized();
                return;
            }
            base.OnFormClosing(e);
        }

        private void Send(Dictionary<string, object> msg)
        {
            try
            {
                if (webView != null && webView.CoreWebView2 != null)
                    webView.CoreWebView2.PostWebMessageAsJson(Json.Serializer.Serialize(msg));
            }
            catch (Exception ex) { Log.Write("Manager Send failed: " + ex.Message); }
        }

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                string raw = e.WebMessageAsJson;
                Dictionary<string, object> msg = Json.Serializer.DeserializeObject(raw) as Dictionary<string, object>;
                if (msg == null) return;
                string type = Json.GetString(msg, "type", "");
                if (type == "saveSettings")
                {
                    string json = Json.Serializer.Serialize(msg["settings"]);
                    string error;
                    bool ok = owner.SaveSettings(json, out error);
                    Dictionary<string, object> resp = new Dictionary<string, object>();
                    resp["type"] = "settingsSaved";
                    resp["ok"] = ok;
                    if (!ok) resp["error"] = error;
                    resp["state"] = owner.GetStateDict();
                    Send(resp);
                }
                else if (type == "settingsReset")
                {
                    // The Studio has already swapped in FX.defaultSettings() and posts the full tree with the reset,
                    // so write it atomically here (settings.json + sign-in entry + Windows timeout) and confirm with
                    // the same response saveSettings uses. Without a payload fall back to the built-in minimal defaults.
                    object resetObj;
                    string resetJson = msg.TryGetValue("settings", out resetObj) && resetObj != null ? Json.Serializer.Serialize(resetObj) : SettingsStore.DefaultRaw();
                    string resetError;
                    bool resetOk = owner.SaveSettings(resetJson, out resetError);
                    Dictionary<string, object> resetResp = new Dictionary<string, object>();
                    resetResp["type"] = "settingsSaved";
                    resetResp["ok"] = resetOk;
                    if (!resetOk) resetResp["error"] = resetError;
                    resetResp["state"] = owner.GetStateDict();
                    Log.Write("Settings reset to defaults (" + (resetOk ? "ok" : resetError) + ")");
                    Send(resetResp);
                }
                else if (type == "preview")
                {
                    owner.LaunchSaver("--preview");
                }
                else if (type == "chooseBackground")
                {
                    HandleChooseBackground();
                }
                else if (type == "chooseVideo")
                {
                    HandleChooseVideo();
                }
                else if (type == "setWindowsScreensaver")
                {
                    bool enable = Json.GetBool(msg, "enable", false);
                    double mins = Json.GetDouble(msg, "idleMinutes", 5.0);
                    bool ok = owner.SetWindowsScreensaver(enable, mins);
                    Dictionary<string, object> resp = new Dictionary<string, object>();
                    resp["type"] = "systemState";
                    resp["ok"] = ok;
                    resp["state"] = owner.GetStateDict();
                    if (ok) resp["toast"] = enable ? "Nocturne is now your Windows screensaver" : "Nocturne is no longer your Windows screensaver";
                    else resp["toast"] = "Could not change the Windows screensaver setting";
                    Send(resp);
                }
                else if (type == "openDataFolder")
                {
                    try
                    {
                        AppPaths.EnsureDirectories();
                        Process.Start(new ProcessStartInfo("explorer.exe", "\"" + AppPaths.DataDir + "\"") { UseShellExecute = true });
                    }
                    catch (Exception ex) { Log.Write("openDataFolder failed: " + ex.Message); }
                }
                else if (type == "debugLog")
                {
                    Log.Write("UI " + Json.GetString(msg, "level", "info") + ": " + Json.GetString(msg, "message", ""));
                }
            }
            catch (Exception ex)
            {
                Log.Write("OnWebMessage failed: " + ex.ToString());
            }
        }

        private void HandleChooseBackground()
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            resp["type"] = "backgroundChosen";
            try
            {
                using (OpenFileDialog dlg = new OpenFileDialog())
                {
                    dlg.Title = "Choose a background image";
                    dlg.Filter = "Images (*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif)|*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif";
                    dlg.CheckFileExists = true;
                    dlg.Multiselect = false;
                    dlg.RestoreDirectory = true;
                    if (dlg.ShowDialog(this) != DialogResult.OK)
                    {
                        resp["ok"] = false; resp["canceled"] = true;
                        Send(resp); return;
                    }
                    FileInfo fi = new FileInfo(dlg.FileName);
                    if (!fi.Exists) { resp["ok"] = false; resp["error"] = "File not found"; Send(resp); return; }
                    if (fi.Length > 40L * 1024L * 1024L) { resp["ok"] = false; resp["error"] = "Image is larger than 40 MB"; Send(resp); return; }
                    string ext = Path.GetExtension(fi.Name).ToLowerInvariant();
                    if (ext != ".png" && ext != ".jpg" && ext != ".jpeg" && ext != ".webp" && ext != ".bmp" && ext != ".gif")
                    { resp["ok"] = false; resp["error"] = "Unsupported image type"; Send(resp); return; }
                    AppPaths.EnsureDirectories();
                    string file = "bg_" + Guid.NewGuid().ToString("N").Substring(0, 12) + ext;
                    File.Copy(fi.FullName, Path.Combine(AppPaths.BackgroundsDir, file), true);
                    resp["ok"] = true;
                    resp["file"] = file;
                    resp["name"] = fi.Name;
                    Send(resp);
                }
            }
            catch (Exception ex)
            {
                Log.Write("ChooseBackground failed: " + ex.Message);
                resp["ok"] = false; resp["error"] = ex.Message;
                Send(resp);
            }
        }

        /* Pick a local clip for the Video scene. The file is copied into %APPDATA%\Nocturne\videos and
           served to the saver from https://nocturne-video.local/<file>. */
        private void HandleChooseVideo()
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            resp["type"] = "videoChosen";
            try
            {
                using (OpenFileDialog dlg = new OpenFileDialog())
                {
                    dlg.Title = "Choose a video for the screensaver";
                    dlg.Filter = "Videos (*.mp4;*.webm;*.m4v;*.mov;*.ogv)|*.mp4;*.webm;*.m4v;*.mov;*.ogv|All files (*.*)|*.*";
                    dlg.CheckFileExists = true;
                    dlg.Multiselect = false;
                    dlg.RestoreDirectory = true;
                    if (dlg.ShowDialog(this) != DialogResult.OK)
                    {
                        resp["ok"] = false; resp["canceled"] = true;
                        Send(resp); return;
                    }
                    FileInfo fi = new FileInfo(dlg.FileName);
                    if (!fi.Exists) { resp["ok"] = false; resp["error"] = "File not found"; Send(resp); return; }
                    if (fi.Length > 3000L * 1024L * 1024L) { resp["ok"] = false; resp["error"] = "Video is larger than 3 GB"; Send(resp); return; }
                    string ext = Path.GetExtension(fi.Name).ToLowerInvariant();
                    if (ext != ".mp4" && ext != ".webm" && ext != ".m4v" && ext != ".mov" && ext != ".ogv")
                    { resp["ok"] = false; resp["error"] = "Unsupported video type (MP4, WebM, M4V, MOV or OGV)"; Send(resp); return; }
                    AppPaths.EnsureDirectories();
                    string file = "vid_" + Guid.NewGuid().ToString("N").Substring(0, 12) + ext;
                    string dest = Path.Combine(AppPaths.VideosDir, file);
                    File.Copy(fi.FullName, dest, true);
                    resp["ok"] = true;
                    resp["file"] = file;
                    resp["name"] = fi.Name;
                    resp["size"] = fi.Length;
                    Send(resp);
                    // remove older clips that are no longer referenced by the settings file
                    try
                    {
                        string keep = AppPaths.SettingsRawOrEmpty();
                        foreach (string old in Directory.GetFiles(AppPaths.VideosDir, "vid_*"))
                        {
                            string n = Path.GetFileName(old);
                            if (n != file && keep.IndexOf(n, StringComparison.OrdinalIgnoreCase) < 0)
                            {
                                try { File.Delete(old); } catch { }
                            }
                        }
                    }
                    catch (Exception ex2) { Log.Write("video cleanup: " + ex2.Message); }
                }
            }
            catch (Exception ex)
            {
                Log.Write("ChooseVideo failed: " + ex.Message);
                resp["ok"] = false; resp["error"] = ex.Message;
                Send(resp);
            }
        }
    }
}
