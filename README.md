![Nocturne](docs/images/banner.png)

Nocturne is a screensaver app for Windows 10 and 11. Every scene is drawn live on your graphics card on a true black background, so on an OLED panel the pixels around the subject stay off.

https://github.com/user-attachments/assets/ea5d0d0b-ad6c-4383-8bc8-090abaf5c501

## Download

Get `Nocturne-1.1.0-win-x64.zip` from the [latest release](../../releases/latest), unzip it anywhere and run `Nocturne.exe`. There is nothing to install.

You need Windows 10 or 11 (64-bit) and a graphics card with WebGL 2 support. Nocturne uses the Microsoft Edge [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/), which comes with Windows 11 and current versions of Windows 10.

## Using it

Pick a scene, adjust its speed and colours, and click **Preview** to see it full screen. Nocturne starts the screensaver after 5 minutes of inactivity and keeps running in the notification area. You can change the delay in **Settings**, or hand the job to Windows with **Set as Windows screensaver**.

With more than one monitor, each display can show its own scene or stay black. **Playlist** rotates through the scenes you choose. **Screen care** shifts the picture slightly over time and can dim it after a while.

The 16 scenes include a starfield, a ringed planet, a portal, a plasma globe, cooling lava, dripping slime, northern lights, a minimal clock, and more. The Video scene plays any MP4 or WebM file you choose.

To remove Nocturne, turn off **Run Nocturne in the tray when Windows starts** (and **Set as Windows screensaver**, if you used it) in Settings, exit it from the tray icon, and delete the folder. Settings are stored in `%APPDATA%\Nocturne`.

## Building

Nocturne is a small C# host (WinForms and WebView2) around HTML and WebGL scenes. It builds with the compiler included in .NET Framework 4.8, so no other tools are needed:

```powershell
git clone https://github.com/Xecli/nocturne.git
cd nocturne
powershell -ExecutionPolicy Bypass -File build.ps1
```

The app is written to `dist\Nocturne` and the release zip to `dist\`. Scenes live in `assets/js`, and the Windows host in `src`.

## License

[MIT](LICENSE). The bundled fonts (Sora, Manrope, JetBrains Mono) are under the SIL Open Font License, included in `assets/fonts`. The WebView2 SDK in `libs/webview2` is distributed under Microsoft's licence.
