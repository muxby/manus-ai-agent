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

    // Standard dialog commit ID only. These APIs inspect the already
    // verified app-owned common-item dialog and its direct child controls.
    [DllImport("user32.dll")] private static extern IntPtr GetDlgItem(IntPtr dialog, int id);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr control);
    [DllImport("user32.dll")] private static extern IntPtr GetParent(IntPtr control);
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")] private static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
    private static extern IntPtr ReadTextTimeout(IntPtr hwnd, uint message, IntPtr wparam,
        [Out] StringBuilder output, uint flags, uint milliseconds, out UIntPtr result);

    // Only the fixed standard owned Select Folder button invocation below
    // can send this native control message. No cursor or keyboard input.
    [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", ExactSpelling=true, SetLastError=true)]
    private static extern IntPtr SendControlTimeout(IntPtr hwnd, uint message, IntPtr wparam,
        IntPtr lparam, uint flags, uint milliseconds, out UIntPtr result);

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

    // IFileDialog with FOS_PICKFOLDERS presents an Open dialog. Its
    // documented commit role is IDOK (the Open/OK control). The test only
    // accepts the existing exact Select Folder label or the documented Open
    // label, with standard mnemonic markup. Never accept arbitrary text.
    // https://learn.microsoft.com/windows/win32/api/shobjidl_core/ne-shobjidl_core-_fileopendialogoptions
    // https://learn.microsoft.com/windows/win32/api/shobjidl_core/nf-shobjidl_core-ifiledialog-setokbuttonlabel
    // https://learn.microsoft.com/en-us/cpp/windows/win32-predefined-symbols
    public static int FolderCommitLabel(string text) {
        if (text == "Select Folder" || text == "&Select Folder" || text == "Select &Folder") return 1;
        if (text == "Open" || text == "&Open") return 2;
        return 0;
    }
    public sealed class FolderCommitEvidence {
        public bool DialogExact, IdokPresent, UniqueDirectIdok, SameOwnerProcess, DirectChild,
            ExactControlId, StandardButtonClass, PushButtonStyle, VisibleEnabled;
        public int DirectIdokCount, LabelKind;
        public IntPtr Match;
        public bool Verified {
            get { return DialogExact && IdokPresent && UniqueDirectIdok && DirectIdokCount == 1 &&
                SameOwnerProcess && DirectChild && ExactControlId && StandardButtonClass &&
                PushButtonStyle && VisibleEnabled && (LabelKind == 1 || LabelKind == 2); }
        }
    }

    // 0 = refuse; 1 = original exact UIA button route; 2 = actual observed
    // structural provider mismatch on the exact native Select Folder role.
    // A failed/missing query, identity-exact disabled/hidden UIA control,
    // missing InvokePattern or wrong accessible label cannot use route 2.
    public static int FolderCommitProviderRoute(FolderCommitEvidence native, bool queried, bool pidExact,
        bool hwndExact, bool buttonType, bool visible, bool enabled) {
        if (native == null || !native.Verified || !queried) return 0;
        if (pidExact && hwndExact && buttonType) return visible && enabled ? 1 : 0;
        return native.LabelKind == 1 ? 2 : 0; // only exact Select Folder, not Open
    }

    // Pure preflight: no HWNDs, no Win32 calls or input in these checks.
    // The hosted compiler also proves the P/Invoke declarations compile.
    public static void AssertFolderCommitPolicy() {
        if (FolderCommitLabel("Select Folder") != 1 || FolderCommitLabel("&Select Folder") != 1 ||
            FolderCommitLabel("Select &Folder") != 1 || FolderCommitLabel("Open") != 2 || FolderCommitLabel("&Open") != 2)
            throw new InvalidOperationException("Exact folder commit labels rejected.");
        foreach (string invalid in new string[] { null, "", "OK", "Save", "Cancel", "Yes", "Select", "open",
            "Select folder", "Open file", "Open...", "Open ", " Open", "&&Open", "Open\r\n", "Folder" }) {
            if (FolderCommitLabel(invalid) != 0) throw new InvalidOperationException("Unexpected folder commit label accepted.");
        }
        // Actual predicate: every native property independently required,
        // exactly one standard ID and a recognized semantic label.
        for (int mask = 0; mask < 512; mask++) {
            for (int count = 0; count <= 2; count++) {
                for (int label = 0; label <= 3; label++) {
                    var e = new FolderCommitEvidence {
                        DialogExact = (mask & 1) != 0, IdokPresent = (mask & 2) != 0,
                        UniqueDirectIdok = (mask & 4) != 0, SameOwnerProcess = (mask & 8) != 0,
                        DirectChild = (mask & 16) != 0, ExactControlId = (mask & 32) != 0,
                        StandardButtonClass = (mask & 64) != 0, PushButtonStyle = (mask & 128) != 0,
                        VisibleEnabled = (mask & 256) != 0, DirectIdokCount = count, LabelKind = label
                    };
                    if (e.Verified != (mask == 511 && count == 1 && (label == 1 || label == 2)))
                        throw new InvalidOperationException("Incorrect folder commit property gate.");
                    int expectedNative = mask == 511 && count == 1 && label == 1 ? 2 : 0;
                    if (FolderCommitProviderRoute(e, true, true, false, true, true, true) != expectedNative ||
                        FolderCommitProviderRoute(e, false, true, false, true, true, true) != 0)
                        throw new InvalidOperationException("Incorrect native provider mismatch gate.");
                }
            }
        }
    }

    // Additional pure route tests cover all typed UIA property combinations.
    // No query/selection/control/window operation is performed here.
    public static void AssertFolderCommitProviderPolicy() {
        for (int kind = 0; kind <= 3; kind++) {
            var e = new FolderCommitEvidence { DialogExact=true, IdokPresent=true,
                UniqueDirectIdok=true, DirectIdokCount=1, SameOwnerProcess=true,
                DirectChild=true, ExactControlId=true, StandardButtonClass=true,
                PushButtonStyle=true, VisibleEnabled=true, LabelKind=kind };
            for (int mask = 0; mask < 64; mask++) {
                bool queried=(mask & 1)!=0, pid=(mask & 2)!=0, hwnd=(mask & 4)!=0,
                    type=(mask & 8)!=0, visible=(mask & 16)!=0, enabled=(mask & 32)!=0;
                int expected=0;
                if (queried && (kind == 1 || kind == 2)) {
                    if (pid && hwnd && type) { if (visible && enabled) expected=1; }
                    else if (kind == 1) expected=2;
                }
                if (FolderCommitProviderRoute(e,queried,pid,hwnd,type,visible,enabled)!=expected)
                    throw new InvalidOperationException("Incorrect exact folder commit provider route.");
            }
        }
    }

    private static bool IsUniqueDirectIdok(IntPtr dialog, IntPtr button, out int count) {
        count = 0;
        if (button == IntPtr.Zero) return false;
        var visited = new HashSet<IntPtr>();
        IntPtr sole = IntPtr.Zero;
        for (var child = GetWindow(dialog, 5 /* GW_CHILD */); child != IntPtr.Zero;
             child = GetWindow(child, 2 /* GW_HWNDNEXT */)) {
            if (visited.Count >= 128 || !visited.Add(child) || GetParent(child) != dialog) return false;
            if (GetDlgCtrlID(child) == 1 /* IDOK */) {
                count++;
                sole = child;
            }
        }
        return count == 1 && sole == button;
    }
    private static void InspectCommitButton(FolderCommitEvidence result, IntPtr button, IntPtr dialog, uint pid) {
        result.SameOwnerProcess = SameProcess(button, pid);
        result.DirectChild = GetParent(button) == dialog && GetAncestor(button, 2 /* GA_ROOT */) == dialog;
        result.ExactControlId = GetDlgCtrlID(button) == 1 /* IDOK */;
        result.StandardButtonClass = result.PushButtonStyle = result.VisibleEnabled = false;
        if (!result.SameOwnerProcess || !result.DirectChild || !result.ExactControlId) return;
        var className = new StringBuilder(16);
        result.StandardButtonClass = ClassName(button, className, className.Capacity) == 6 &&
            String.Equals(className.ToString(), "Button", StringComparison.OrdinalIgnoreCase);
        if (!result.StandardButtonClass) return;
        int style = GetWindowLong(button, -16 /* GWL_STYLE */) & 0xf /* BS_TYPEMASK */;
        result.PushButtonStyle = style == 0 /* BS_PUSHBUTTON */ || style == 1 /* BS_DEFPUSHBUTTON */;
        result.VisibleEnabled = VisibleArea(button) && IsWindowEnabled(button);
    }

    // Only inspect IDOK in the exact visible, foreground, same-PID owned
    // output folder dialog. No generic title/id, click, or arbitrary window
    // supplied by a caller. Return fixed flags and an internal handle only.
    public static FolderCommitEvidence ProbeFolderCommit(IntPtr main, uint pid, IntPtr dialog) {
        var result = new FolderCommitEvidence();
        var native = Probe(main, pid, "Choose a folder for new Manus text files");
        result.DialogExact = native.MainVerified && native.ExactVisibleMatches == 1 &&
            native.ForegroundExact && native.Match == dialog && IsWindowEnabled(dialog);
        if (!result.DialogExact) return result;

        const int IDOK = 1;
        var button = GetDlgItem(dialog, IDOK);
        result.IdokPresent = button != IntPtr.Zero;
        // GetDlgItem uses a unique child identifier. Verify actual uniqueness
        // in this exact dialog's direct child chain, bounded and fail-closed.
        result.UniqueDirectIdok = IsUniqueDirectIdok(dialog, button, out result.DirectIdokCount);
        if (!result.UniqueDirectIdok) return result;
        InspectCommitButton(result, button, dialog, pid);
        if (!result.SameOwnerProcess || !result.DirectChild || !result.ExactControlId ||
            !result.StandardButtonClass || !result.PushButtonStyle || !result.VisibleEnabled) return result;

        // WM_GETTEXT is read-only, bounded and supports exact standard child
        // window text across processes. Expose only the known label category.
        const int capacity = 64;
        var caption = new StringBuilder(capacity);
        UIntPtr length;
        var delivered = ReadTextTimeout(button, 0x000d /* WM_GETTEXT */, new IntPtr(capacity), caption,
            0x0002 /* SMTO_ABORTIFHUNG */ | 0x0020 /* SMTO_ERRORONEXIT */, 250, out length);
        if (delivered != IntPtr.Zero && length.ToUInt64() > 0 && length.ToUInt64() < capacity &&
            (ulong)caption.Length == length.ToUInt64()) result.LabelKind = FolderCommitLabel(caption.ToString());
        // Verify the exact dialog, direct child and ID still match after the
        // bounded text query; never return a stale handle to the UIA caller.
        var latest = Probe(main, pid, "Choose a folder for new Manus text files");
        result.DialogExact = latest.MainVerified && latest.ExactVisibleMatches == 1 &&
            latest.ForegroundExact && latest.Match == dialog && IsWindowEnabled(dialog);
        if (!result.DialogExact) return result;
        result.IdokPresent = GetDlgItem(dialog, IDOK) == button;
        result.UniqueDirectIdok = IsUniqueDirectIdok(dialog, button, out result.DirectIdokCount);
        if (!result.IdokPresent || !result.UniqueDirectIdok) return result;
        InspectCommitButton(result, button, dialog, pid);
        if (result.Verified) result.Match = button;
        return result;
    }

    // Test harness only, fixed BM_CLICK to this one verified output picker
    // commit control. Prior a82f hosted receipt established exact native
    // Select Folder IDOK while UIA FromHandle failed its identity proof.
    // https://learn.microsoft.com/windows/win32/controls/bm-click
    // https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-sendmessagetimeoutw
    // Caller must freshly verify the exact selected synthetic child/container
    // and same structural mismatch; native identity/label is re-proved here.
    // No generic message, target switch, activation, keyboard/pointer events,
    // or retry on failure. A failed return remains a failed gate.
    public static void InvokeVerifiedNativeFolderCommit(IntPtr main, uint pid, IntPtr dialog, IntPtr expectedButton,
        bool queried, bool pidExact, bool hwndExact, bool buttonType, bool visible, bool enabled) {
        if (Environment.GetEnvironmentVariable("GITHUB_ACTIONS") != "true" ||
            Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT") != "github-hosted" ||
            Environment.GetEnvironmentVariable("RUNNER_OS") != "Windows" ||
            Environment.GetEnvironmentVariable("GITHUB_EVENT_NAME") != "pull_request" ||
            Environment.GetEnvironmentVariable("GITHUB_REPOSITORY") != "muxby/manus-ai-agent" ||
            Environment.GetEnvironmentVariable("MANUS_NATIVE_WINDOWS_WORKSPACE") != "true")
            throw new InvalidOperationException("Native folder commit is restricted to the exact hosted workspace fixture.");
        var native=ProbeFolderCommit(main, pid, dialog);
        if (expectedButton == IntPtr.Zero || native.Match != expectedButton || native.LabelKind != 1 ||
            FolderCommitProviderRoute(native,queried,pidExact,hwndExact,buttonType,visible,enabled) != 2 ||
            GetForegroundWindow() != dialog)
            throw new InvalidOperationException("Exact native Select Folder commit identity or provider mismatch no longer verified.");
        UIntPtr ignored;
        var delivered=SendControlTimeout(native.Match, 0x00f5 /* BM_CLICK */, IntPtr.Zero, IntPtr.Zero,
            0x0002 /* SMTO_ABORTIFHUNG */ | 0x0020 /* SMTO_ERRORONEXIT */, 3000, out ignored);
        if (delivered == IntPtr.Zero)
            throw new InvalidOperationException("Verified native Select Folder commit did not return successfully.");
    }
}
