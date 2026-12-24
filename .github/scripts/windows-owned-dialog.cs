// Isolated hosted Windows test: inspect only top-level windows attached to the
// exact installed Manus process's own threads. No global desktop enumeration,
// input injection, arbitrary titles, raw HWNDs or file paths in evidence.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class ManusOwnedDialogProbe {
    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }
    private delegate bool EnumThreadProc(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint id, EnumThreadProc callback, IntPtr data);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hwnd, uint command);
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, EntryPoint="GetWindowTextLengthW")]
    private static extern int TextLength(IntPtr hwnd);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, EntryPoint="GetWindowTextW")]
    private static extern int Text(IntPtr hwnd, StringBuilder buffer, int capacity);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, EntryPoint="GetClassNameW")]
    private static extern int ClassName(IntPtr hwnd, StringBuilder buffer, int capacity);

    private static bool SameProcess(IntPtr hwnd, uint pid) {
        uint actual;
        return hwnd != IntPtr.Zero && pid != 0 && GetWindowThreadProcessId(hwnd, out actual) != 0 && actual == pid;
    }
    private static bool ExactTitle(IntPtr hwnd, string expected) {
        if (TextLength(hwnd) != expected.Length) return false;
        var s = new StringBuilder(expected.Length + 1);
        return Text(hwnd, s, s.Capacity) == expected.Length && String.Equals(s.ToString(), expected, StringComparison.Ordinal);
    }
    private static bool DialogClass(IntPtr hwnd) {
        var s = new StringBuilder(16);
        return ClassName(hwnd, s, s.Capacity) == 6 && String.Equals(s.ToString(), "#32770", StringComparison.Ordinal);
    }
    private static bool VisibleArea(IntPtr hwnd) {
        Rect r;
        return IsWindowVisible(hwnd) && !IsIconic(hwnd) && GetWindowRect(hwnd, out r) && r.Right > r.Left && r.Bottom > r.Top;
    }
    public static bool VerifyMain(IntPtr hwnd, uint pid) {
        return SameProcess(hwnd, pid) && GetAncestor(hwnd, 2) == hwnd && GetWindow(hwnd, 4) == IntPtr.Zero &&
            VisibleArea(hwnd) && ExactTitle(hwnd, "Manus Agent");
    }
    private static bool FixedDialogTitle(string title) {
        return title == "Choose a folder for new Manus text files" || title == "Confirm new text file in Manus" || title == "Select Folder";
    }
    public sealed class Evidence {
        public bool MainVerified, MainEnabled, ForegroundExact;
        public int TitleInProcess, DirectOwned, OwnedDialogClass, OwnedVisibleDialog, OwnedExactTitle, ExactVisibleMatches;
        // Strictly internal to the calling probe. The PowerShell reporter projects
        // only the fixed Boolean/count members above, never this handle.
        public IntPtr Match;
    }
    public static Evidence Probe(IntPtr main, uint pid, string expectedTitle) {
        if (!FixedDialogTitle(expectedTitle)) throw new ArgumentException("Unexpected test dialog title.");
        var evidence = new Evidence();
        evidence.MainVerified = VerifyMain(main, pid);
        if (!evidence.MainVerified) return evidence;
        evidence.MainEnabled = IsWindowEnabled(main);
        var visited = new HashSet<IntPtr>();
        using (var app = Process.GetProcessById((int)pid)) {
            foreach (ProcessThread thread in app.Threads) {
                EnumThreadWindows((uint)thread.Id, delegate(IntPtr hwnd, IntPtr unused) {
                    if (hwnd == main || !visited.Add(hwnd) || !SameProcess(hwnd, pid) || GetAncestor(hwnd, 2) != hwnd) return true;
                    // Only compare the known expected caption, never collect other titles.
                    bool title = ExactTitle(hwnd, expectedTitle);
                    if (title) evidence.TitleInProcess++;
                    if (GetWindow(hwnd, 4) != main) return true;
                    evidence.DirectOwned++;
                    bool common = DialogClass(hwnd);
                    if (common) evidence.OwnedDialogClass++;
                    bool visible = VisibleArea(hwnd);
                    if (common && visible) evidence.OwnedVisibleDialog++;
                    if (title) evidence.OwnedExactTitle++;
                    if (common && title && visible) {
                        evidence.ExactVisibleMatches++;
                        evidence.Match = hwnd;
                    }
                    return true;
                }, IntPtr.Zero);
            }
        }
        if (evidence.ExactVisibleMatches != 1) evidence.Match = IntPtr.Zero;
        evidence.ForegroundExact = evidence.Match != IntPtr.Zero && GetForegroundWindow() == evidence.Match;
        return evidence;
    }
}
