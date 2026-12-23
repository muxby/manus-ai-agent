// Probe and exercise actual Win32 non-client controls on the installed test HWND.
// No global mouse/keyboard input, no style-bit-only assertions.
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class ManusNativeCaption {
    [StructLayout(LayoutKind.Sequential)]
    private struct Rect {
        public int Left, Top, Right, Bottom;
        public bool HasArea { get { return Right > Left && Bottom > Top; } }
        public override string ToString() { return string.Format("{0},{1},{2},{3}", Left, Top, Right, Bottom); }
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)]
    private struct TitleInfo {
        public uint Size;
        public Rect Title;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 6)]
        public uint[] State;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 6)]
        public Rect[] Buttons;
    }

    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd, out Rect bounds);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hwnd, uint command);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, EntryPoint="GetWindowTextLengthW")]
    private static extern int GetWindowTextLength(IntPtr hwnd);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, EntryPoint="GetWindowTextW")]
    private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int maxCount);

    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromPoint(Point point, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern IntPtr GetSystemMenu(IntPtr hwnd, bool revert);
    [DllImport("user32.dll")] private static extern uint GetMenuState(IntPtr menu, uint id, uint flags);
    [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", SetLastError=true)]
    private static extern IntPtr SendPoint(IntPtr hwnd, uint msg, UIntPtr w, IntPtr l, uint flags, uint timeout, out UIntPtr result);
    [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", SetLastError=true)]
    private static extern IntPtr SendTitleInfo(IntPtr hwnd, uint msg, UIntPtr w, ref TitleInfo l, uint flags, uint timeout, out UIntPtr result);
    [DllImport("user32.dll", EntryPoint="PostMessageW", SetLastError=true)]
    private static extern bool PostMessage(IntPtr hwnd, uint msg, UIntPtr w, IntPtr l);
    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr hwnd, uint attr, out Rect rect, int size);

    private static void OwnsWindow(IntPtr hwnd, uint expectedPid) {
        uint actualPid;
        if (hwnd == IntPtr.Zero || expectedPid == 0 ||
            GetWindowThreadProcessId(hwnd, out actualPid) == 0 || actualPid != expectedPid) {
            throw new InvalidOperationException("Window no longer belongs to the installed Manus process.");
        }
    }

    // Probe only the hosted test process's candidate MainWindowHandle. No
    // desktop enumeration, no raw title, HWND, PID or coordinates in evidence.
    public sealed class StartupIdentity {
        public bool Owned, TopLevel, Visible, NormalBounds, ExactTitle;
    }
    public static StartupIdentity ProbeStartupIdentity(IntPtr hwnd, uint expectedPid) {
        var evidence = new StartupIdentity();
        uint actualPid;
        if (hwnd == IntPtr.Zero || GetWindowThreadProcessId(hwnd, out actualPid) == 0 || actualPid != expectedPid)
            return evidence;
        evidence.Owned = true;
        evidence.TopLevel = GetAncestor(hwnd, 2) == hwnd && GetWindow(hwnd, 4) == IntPtr.Zero;
        evidence.Visible = IsWindowVisible(hwnd) && !IsIconic(hwnd);
        Rect bounds;
        evidence.NormalBounds = GetWindowRect(hwnd, out bounds) && bounds.HasArea;
        int length = GetWindowTextLength(hwnd);
        // Only the fixed application title is recognized. Other titles are
        // never retained, rendered or emitted to the diagnostic artifact.
        if (length == "Manus Agent".Length) {
            var title = new StringBuilder(length+1);
            evidence.ExactTitle = GetWindowText(hwnd, title, title.Capacity) == length &&
                String.Equals(title.ToString(), "Manus Agent", StringComparison.Ordinal);
        }
        return evidence;
    }

    private static bool Enabled(IntPtr hwnd, uint command) {
        IntPtr menu = GetSystemMenu(hwnd, false);
        if (menu == IntPtr.Zero) return false;
        uint state = GetMenuState(menu, command, 0); // MF_BYCOMMAND
        return state != uint.MaxValue && (state & 3) == 0; // MF_GRAYED | MF_DISABLED
    }

    private static int Hit(IntPtr hwnd, int x, int y) {
        if (x < short.MinValue || x > short.MaxValue || y < short.MinValue || y > short.MaxValue) return -1;
        Point point = new Point { X = x, Y = y };
        if (MonitorFromPoint(point, 0) == IntPtr.Zero) return -1; // MONITOR_DEFAULTTONULL
        IntPtr topmost = WindowFromPoint(point);
        if (topmost == IntPtr.Zero || GetAncestor(topmost, 2) != hwnd) return -1; // GA_ROOT
        int packed = ((y & 0xffff) << 16) | (x & 0xffff);
        UIntPtr hit;
        if (SendPoint(hwnd, 0x0084, UIntPtr.Zero, new IntPtr(packed), 2, 300, out hit) == IntPtr.Zero) {
            throw new InvalidOperationException("Timed out hit-testing the installed Manus window.");
        }
        return unchecked((int)hit.ToUInt64());
    }

    public sealed class Evidence {
        public bool Found;
        public string Method;
        public string WindowBounds;
        public string TitleBounds;
        public string ButtonBounds;
        public string DwmBounds;
        public int X, Y, HitCode;
        public uint CaptionState;
        public bool MenuEnabled;
    }
    private static Evidence Found(Evidence evidence, string method, int x, int y, int hit) {
        evidence.Found = true; evidence.Method = method;
        evidence.X = x; evidence.Y = y; evidence.HitCode = hit;
        return evidence;
    }

    public static Evidence Locate(IntPtr hwnd, uint pid, int index, uint command, int expectedHit) {
        OwnsWindow(hwnd, pid);
        var evidence = new Evidence();
        if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) return evidence;
        IntPtr oldDpi = SetThreadDpiAwarenessContext(new IntPtr(-4)); // PER_MONITOR_AWARE_V2
        try {
            if (!Enabled(hwnd, command)) return evidence;
            evidence.MenuEnabled = true;
            Rect window;
            if (!GetWindowRect(hwnd, out window) || !window.HasArea) return evidence;
            evidence.WindowBounds = window.ToString();
            var title = new TitleInfo {
                Size = (uint)Marshal.SizeOf(typeof(TitleInfo)), State = new uint[6], Buttons = new Rect[6],
            };
            UIntPtr ignored;
            var queried = SendTitleInfo(hwnd, 0x033F, UIntPtr.Zero, ref title, 2, 500, out ignored);
            if (queried != IntPtr.Zero) {
                evidence.TitleBounds = title.Title.ToString();
                Rect button = title.Buttons[index];
                evidence.ButtonBounds = button.ToString();
                evidence.CaptionState = title.State[index];
                // STATE_SYSTEM_UNAVAILABLE | STATE_SYSTEM_INVISIBLE | STATE_SYSTEM_OFFSCREEN.
                if (button.HasArea && (evidence.CaptionState & 0x18001) == 0) {
                    int x = button.Left + (button.Right - button.Left) / 2;
                    int y = button.Top + (button.Bottom - button.Top) / 2;
                    if (Hit(hwnd, x, y) == expectedHit) return Found(evidence, "TITLEBARINFOEX + WM_NCHITTEST", x, y, expectedHit);
                }
            }
            // Some UIA providers omit all non-client descendants, and some Win32
            // windows return empty individual TitleBarInfoEx rectangles. DWM can
            // provide the actual button strip; each fallback still demands the
            // correct hit code at a visible point owned by this exact HWND.
            Rect dwm;
            if (DwmGetWindowAttribute(hwnd, 5, out dwm, Marshal.SizeOf(typeof(Rect))) != 0 || !dwm.HasArea) return evidence;
            evidence.DwmBounds = dwm.ToString();
            int width = dwm.Right - dwm.Left, height = dwm.Bottom - dwm.Top;
            if (width > 700 || height > 200) return evidence;
            foreach (int yp in new int[] { 2, 1, 3 }) {
                int y = window.Top + dwm.Top + height * yp / 4;
                for (int dx = 2; dx < width; dx += 4) {
                    int x = window.Left + dwm.Left + dx;
                    if (Hit(hwnd, x, y) == expectedHit) return Found(evidence, "DWM caption strip + WM_NCHITTEST", x, y, expectedHit);
                }
            }
            return evidence;
        } finally { if (oldDpi != IntPtr.Zero) SetThreadDpiAwarenessContext(oldDpi); }
    }

    public static string State(IntPtr hwnd, uint pid) {
        OwnsWindow(hwnd, pid);
        return IsIconic(hwnd) ? "Minimized" : IsZoomed(hwnd) ? "Maximized" : IsWindowVisible(hwnd) ? "Normal" : "Hidden";
    }
    public static void Command(IntPtr hwnd, uint pid, uint command) {
        if (command != 0xF020 && command != 0xF030 && command != 0xF120 && command != 0xF060) {
            throw new ArgumentOutOfRangeException("command");
        }
        OwnsWindow(hwnd, pid);
        if (!Enabled(hwnd, command) || !PostMessage(hwnd, 0x0112, new UIntPtr(command), IntPtr.Zero)) {
            throw new InvalidOperationException("The installed Manus window did not accept the native system command.");
        }
    }
}
