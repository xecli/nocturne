using System;
using System.Runtime.InteropServices;

namespace Nocturne
{
    internal static class Native
    {
        [StructLayout(LayoutKind.Sequential)]
        public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT { public int X; public int Y; }

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

        [StructLayout(LayoutKind.Sequential)]
        public struct KBDLLHOOKSTRUCT { public uint vkCode; public uint scanCode; public uint flags; public uint time; public IntPtr dwExtraInfo; }

        [StructLayout(LayoutKind.Sequential)]
        public struct MSLLHOOKSTRUCT { public POINT pt; public uint mouseData; public uint flags; public uint time; public IntPtr dwExtraInfo; }

        public delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool CloseDesktop(IntPtr hDesktop);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        public static extern IntPtr SetParent(IntPtr hWndChild, IntPtr hWndNewParent);

        [DllImport("user32.dll")]
        public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);

        [DllImport("user32.dll")]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
        public static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
        public static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll")]
        public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
        public static extern IntPtr GetModuleHandle(string lpModuleName);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
        public struct DEVMODE
        {
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
            public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra; public int dmFields;
            public int dmPositionX; public int dmPositionY; public int dmDisplayOrientation; public int dmDisplayFixedOutput;
            public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
            public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight; public int dmDisplayFlags; public int dmDisplayFrequency;
            public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType; public int dmReserved1; public int dmReserved2; public int dmPanningWidth; public int dmPanningHeight;
        }

        [DllImport("user32.dll", CharSet = CharSet.Ansi)]
        public static extern bool EnumDisplaySettings(string deviceName, int modeNum, ref DEVMODE devMode);

        /* Current refresh rate of one output (e.g. "\\.\DISPLAY1"); 59.94 Hz and 119.88 Hz are reported as 60 / 120. */
        public static int DisplayRefreshHz(string deviceName)
        {
            try
            {
                DEVMODE dm = new DEVMODE();
                dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
                if (EnumDisplaySettings(deviceName, -1, ref dm) && dm.dmDisplayFrequency > 0)
                {
                    int hz = dm.dmDisplayFrequency;
                    if (hz == 59 || hz == 60) return 60;
                    if (hz == 119 || hz == 120) return 120;
                    if (hz == 143 || hz == 144) return 144;
                    if (hz == 164 || hz == 165) return 165;
                    return hz;
                }
            }
            catch { }
            return 0;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct XINPUT_GAMEPAD
        {
            public ushort wButtons; public byte bLeftTrigger; public byte bRightTrigger;
            public short sThumbLX; public short sThumbLY; public short sThumbRX; public short sThumbRY;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct XINPUT_STATE { public uint dwPacketNumber; public XINPUT_GAMEPAD Gamepad; }

        [DllImport("powrprof.dll")]
        private static extern uint CallNtPowerInformation(int level, IntPtr inBuf, uint inLen, out uint state, uint outLen);

        [DllImport("shell32.dll")]
        private static extern int SHQueryUserNotificationState(out int state);

        [DllImport("xinput1_4.dll", EntryPoint = "XInputGetState")]
        private static extern int XInputGetState14(uint dwUserIndex, out XINPUT_STATE pState);

        [DllImport("xinput9_1_0.dll", EntryPoint = "XInputGetState")]
        private static extern int XInputGetState910(uint dwUserIndex, out XINPUT_STATE pState);

        private static int xinputMode; // 0 = unknown, 1 = xinput1_4, 2 = xinput9_1_0, -1 = unavailable

        private static int ReadController(uint index, out XINPUT_STATE state)
        {
            state = new XINPUT_STATE();
            if (xinputMode == 0)
            {
                try { XInputGetState14(0, out state); xinputMode = 1; }
                catch { try { XInputGetState910(0, out state); xinputMode = 2; } catch { xinputMode = -1; } }
            }
            if (xinputMode == 1) { try { return XInputGetState14(index, out state); } catch { return -1; } }
            if (xinputMode == 2) { try { return XInputGetState910(index, out state); } catch { return -1; } }
            return -1;
        }

        /* True while something needs the display or is being played: video, slideshow, full-screen app,
           presentation mode or an active gamepad. GetLastInputInfo sees none of those, so without this an
           idle launch would cut into playback. */
        public static bool IsSessionBusy()
        {
            try
            {
                uint es;
                if (CallNtPowerInformation(16, IntPtr.Zero, 0, out es, 4) == 0 && (es & 0x2) != 0) return true; // ES_DISPLAY_REQUIRED
            }
            catch { }
            try
            {
                int q;
                if (SHQueryUserNotificationState(out q) == 0 && q >= 2 && q <= 4) return true; // busy / full-screen / presenting
            }
            catch { }
            for (uint i = 0; i < 4; i++)
            {
                XINPUT_STATE st;
                if (ReadController(i, out st) != 0) continue;
                XINPUT_GAMEPAD g = st.Gamepad;
                if (g.wButtons != 0) return true;
                if (g.bLeftTrigger > 30 || g.bRightTrigger > 30) return true;
                if (Math.Abs((int)g.sThumbLX) > 12000 || Math.Abs((int)g.sThumbLY) > 12000 || Math.Abs((int)g.sThumbRX) > 12000 || Math.Abs((int)g.sThumbRY) > 12000) return true;
            }
            return false;
        }

        [DllImport("user32.dll")]
        public static extern bool LockWorkStation();

        [StructLayout(LayoutKind.Sequential)]
        public struct SYSTEM_POWER_STATUS { public byte ACLineStatus; public byte BatteryFlag; public byte BatteryLifePercent; public byte SystemStatusFlag; public int BatteryLifeTime; public int BatteryFullLifeTime; }

        [DllImport("kernel32.dll")]
        private static extern bool GetSystemPowerStatus(out SYSTEM_POWER_STATUS status);

        /* True when the machine is running on battery (no AC line). */
        public static bool OnBattery()
        {
            try
            {
                SYSTEM_POWER_STATUS s;
                if (GetSystemPowerStatus(out s)) return s.ACLineStatus == 0;
            }
            catch { }
            return false;
        }

        public static bool IsWorkstationLocked()
        {
            IntPtr h = OpenInputDesktop(0, false, 0x0100);
            if (h == IntPtr.Zero) return true;
            CloseDesktop(h);
            return false;
        }

        public static long IdleMilliseconds()
        {
            LASTINPUTINFO l = new LASTINPUTINFO();
            l.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
            if (!GetLastInputInfo(ref l)) return 0;
            uint now = unchecked((uint)Environment.TickCount);
            uint idle = unchecked(now - l.dwTime);
            return (long)idle;
        }

        public static void ApplyDarkTitle(IntPtr hwnd)
        {
            try
            {
                int on = 1;
                DwmSetWindowAttribute(hwnd, 20, ref on, 4); // DWMWA_USE_IMMERSIVE_DARK_MODE
                DwmSetWindowAttribute(hwnd, 19, ref on, 4); // older builds
                int round = 2;
                DwmSetWindowAttribute(hwnd, 33, ref round, 4); // corner preference (Win11)
                int caption = 0x000D0807; // COLORREF 0x00BBGGRR -> #07080D
                DwmSetWindowAttribute(hwnd, 35, ref caption, 4);
            }
            catch { }
        }

        public static void ForceForeground(IntPtr hwnd)
        {
            try
            {
                ShowWindowAsync(hwnd, 9);
                IntPtr fg = GetForegroundWindow();
                uint pid;
                uint tid = GetWindowThreadProcessId(fg, out pid);
                uint cur = GetCurrentThreadId();
                if (fg != IntPtr.Zero && tid != cur)
                {
                    AttachThreadInput(cur, tid, true);
                    SetForegroundWindow(hwnd);
                    AttachThreadInput(cur, tid, false);
                }
                else
                {
                    SetForegroundWindow(hwnd);
                }
            }
            catch { }
        }
    }
}
