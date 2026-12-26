using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Nocturne
{
    internal static class WebRuntime
    {
        public static async Task<CoreWebView2Environment> CreateEnvironmentAsync(string userDataFolder, bool vsyncOff)
        {
            Directory.CreateDirectory(userDataFolder);
            // --force_high_performance_gpu makes Chromium's GPU process pick the discrete NVIDIA/AMD
            // adapter on Optimus / hybrid laptops even when the desktop is driven by the iGPU.
            string args = "--autoplay-policy=no-user-gesture-required --disable-features=msWebOOUI,msPdfOOUI --enable-gpu-rasterization --ignore-gpu-blocklist --force_high_performance_gpu";
            if (vsyncOff)
            {
                args += " --disable-gpu-vsync --disable-frame-rate-limit";
            }
            string dbgPort = Environment.GetEnvironmentVariable("NOCTURNE_DEBUG_PORT");
            if (!string.IsNullOrEmpty(dbgPort)) args += " --remote-debugging-port=" + dbgPort;
            CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions();
            options.AdditionalBrowserArguments = args;
            return await CoreWebView2Environment.CreateAsync(null, userDataFolder, options);
        }

        public static void ConfigureCore(CoreWebView2 core)
        {
            if (core == null) return;
            try
            {
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.IsSwipeNavigationEnabled = false;
                core.Settings.IsPasswordAutosaveEnabled = false;
            }
            catch (Exception ex) { Log.Write("ConfigureCore settings: " + ex.Message); }

            Directory.CreateDirectory(AppPaths.BackgroundsDir);
            Directory.CreateDirectory(AppPaths.VideosDir);
            core.SetVirtualHostNameToFolderMapping("nocturne.local", AppPaths.AssetsDir, CoreWebView2HostResourceAccessKind.Allow);
            core.SetVirtualHostNameToFolderMapping("nocturne-bg.local", AppPaths.BackgroundsDir, CoreWebView2HostResourceAccessKind.Allow);
            core.SetVirtualHostNameToFolderMapping("nocturne-video.local", AppPaths.VideosDir, CoreWebView2HostResourceAccessKind.Allow);
            try { core.Profile.PreferredColorScheme = CoreWebView2PreferredColorScheme.Dark; } catch { }

            // Mirror the local art packs (%APPDATA%\Nocturne\art) into assets\art so the nocturne.local mapping
            // serves them same-origin as art/<pack>/... (WebGL texture upload needs same-origin).
            ArtPacks.SyncToAssets();
        }

        public static async Task InjectBootAsync(CoreWebView2 core, Dictionary<string, object> boot)
        {
            string json = Json.Serializer.Serialize(boot);
            string script = "window.__NOCTURNE_BOOT__ = " + json + ";";
            await core.AddScriptToExecuteOnDocumentCreatedAsync(script);
        }

        public static WebView2 CreateView()
        {
            WebView2 wv = new WebView2();
            wv.Dock = System.Windows.Forms.DockStyle.Fill;
            wv.DefaultBackgroundColor = Color.FromArgb(255, 5, 6, 10);
            return wv;
        }

        public static string BrowserVersionSafe()
        {
            try { return CoreWebView2Environment.GetAvailableBrowserVersionString(); }
            catch { return ""; }
        }

        public static bool RuntimeAvailable()
        {
            string v = BrowserVersionSafe();
            return !string.IsNullOrEmpty(v);
        }
    }
}
