# Dot-sourced from windows-startup.ps1 ONLY on request in the hosted Windows
# preview test. This file does not grant capture, handle screenshots, use CDP,
# submit a task, inject global input, or enumerate windows outside the app process.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows') { throw 'Preview smoke is only for a disposable hosted Windows VM.' }

Add-Type -ReferencedAssemblies @('System.dll','Accessibility.dll') -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using Accessibility;

public static class ManusWindowPreviewSmokeNative {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }
    private delegate bool EnumerateWindow(IntPtr handle, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumThreadWindows(uint tid, EnumerateWindow callback, IntPtr data);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hwnd, uint command);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")] private static extern int GetWindowLong(IntPtr hwnd, int index);

    [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    private static extern int GetWindowTextW(IntPtr hwnd, StringBuilder text, int capacity);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    private static extern int GetClassNameW(IntPtr hwnd, StringBuilder text, int capacity);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsChild(IntPtr parent, IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetDlgItem(IntPtr hwnd, int id);
    [DllImport("user32.dll", SetLastError=true, ExactSpelling=true)]
    private static extern IntPtr SendMessageTimeoutW(
        IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam,
        uint flags, uint milliseconds, out UIntPtr result);
    [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", CharSet=CharSet.Unicode, SetLastError=true, ExactSpelling=true)]
    private static extern IntPtr SendGetTextTimeout(
        IntPtr hwnd, uint message, IntPtr wparam, [Out] StringBuilder output,
        uint flags, uint milliseconds, out UIntPtr result);

    // Use the standard MSAA object exposed for this exact native ListBox
    // when the hosted UIA client proxy has no List/Selection semantics.
    [DllImport("oleacc.dll", ExactSpelling=true)]
    private static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint objectId, ref Guid interfaceId,
        [MarshalAs(UnmanagedType.Interface)] out IAccessible accessible);
    [DllImport("oleacc.dll", ExactSpelling=true)]
    private static extern int WindowFromAccessibleObject(
        [MarshalAs(UnmanagedType.Interface)] IAccessible accessible, out IntPtr hwnd);

    private static string Text(IntPtr hwnd) {
        var text = new StringBuilder(260);
        return GetWindowTextW(hwnd, text, text.Capacity) > 0 ? text.ToString() : "";
    }

    private static string Class(IntPtr hwnd) {
        var text = new StringBuilder(128);
        return GetClassNameW(hwnd, text, text.Capacity) > 0 ? text.ToString() : "";
    }

    public static bool IsReadyOwner(int appPid, IntPtr owner) {
        uint ownerPid;
        return owner != IntPtr.Zero && IsWindow(owner) && IsWindowVisible(owner) &&
            IsWindowEnabled(owner) && GetWindowThreadProcessId(owner, out ownerPid) != 0 &&
            ownerPid == appPid && GetForegroundWindow() == owner;
    }

    public static bool IsPreviewDialog(int appPid, IntPtr owner, IntPtr dialog) {
        if (owner == IntPtr.Zero || dialog == IntPtr.Zero || owner == dialog ||
            !IsWindowVisible(dialog) || GetWindow(dialog, 4 /* GW_OWNER */) != owner)
            return false;
        uint ownerPid;
        uint dialogPid;
        GetWindowThreadProcessId(owner, out ownerPid);
        GetWindowThreadProcessId(dialog, out dialogPid);
        return ownerPid == appPid && dialogPid == appPid
            && Class(dialog) == "#32770"
            && Text(dialog) == "Manus \u00b7 Windows window preview";
    }

    public static IntPtr[] OwnedDialogs(int appPid, IntPtr owner) {
        var windows = new List<IntPtr>();
        using (var app = Process.GetProcessById(appPid)) {
            foreach (ProcessThread thread in app.Threads) {
                EnumThreadWindows((uint)thread.Id, (hwnd, _) => {
                    if (IsPreviewDialog(appPid, owner, hwnd)) windows.Add(hwnd);
                    return true;
                }, IntPtr.Zero);
            }
        }
        return windows.ToArray();
    }

    public static IntPtr VerifiedDialogControl(int appPid, IntPtr owner, IntPtr dialog, int id) {
        if (!IsPreviewDialog(appPid, owner, dialog) || (id != 2001 && id != 1 && id != 2))
            throw new InvalidOperationException("The native dialog or standard control is not the verified Manus picker.");
        var control = GetDlgItem(dialog, id);
        uint pid;
        string expected = id == 2001 ? "ListBox" : "Button";
        if (control == IntPtr.Zero || !IsChild(dialog, control) ||
            GetWindowThreadProcessId(control, out pid) == 0 || pid != appPid ||
            !IsWindowVisible(control) || !IsWindowEnabled(control) ||
            !String.Equals(Class(control), expected, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("The standard native picker control is not verified.");
        return control;
    }

    public static bool IsForegroundPreviewDialog(int appPid, IntPtr owner, IntPtr dialog) {
        return IsPreviewDialog(appPid, owner, dialog) && IsWindowEnabled(dialog) && GetForegroundWindow() == dialog;
    }

    public static bool VerifiedButtonLabel(int appPid, IntPtr owner, IntPtr dialog, int id, IntPtr button) {
        // WM_GETTEXT is supported for standard child controls across processes;
        // GetWindowTextW alone is only our top-level caption/ownership check.
        // The caller never supplies a label or a generic message to send.
        if ((id != 1 && id != 2) || !IsForegroundPreviewDialog(appPid, owner, dialog) ||
            VerifiedDialogControl(appPid, owner, dialog, id) != button) return false;
        int style = GetWindowLong(button, -16 /* GWL_STYLE */) & 0xf /* BS_TYPEMASK */;
        if (style != 0 /* BS_PUSHBUTTON */ && style != 1 /* BS_DEFPUSHBUTTON */) return false;
        string expected = id == 1 ? "Take one snapshot" : "Cancel";
        const int capacity = 64;
        var label = new StringBuilder(capacity);
        UIntPtr length;
        var delivered = SendGetTextTimeout(button, 0x000d /* WM_GETTEXT */, new IntPtr(capacity), label,
            0x0002 /* SMTO_ABORTIFHUNG */ | 0x0020 /* SMTO_ERRORONEXIT */, 250, out length);
        return delivered != IntPtr.Zero && length.ToUInt64() == (ulong)expected.Length &&
            String.Equals(label.ToString(), expected, StringComparison.Ordinal);
    }

    public static void ActivateVerifiedButton(int appPid, IntPtr owner, IntPtr dialog, int id, IntPtr button) {
        if (!VerifiedButtonLabel(appPid, owner, dialog, id, button))
            throw new InvalidOperationException("The foreground picker button or its exact label was not verified.");
        // Only this owned standard test dialog button receives BM_CLICK. No
        // cursor position, global input, foreground activation, or row mutation.
        UIntPtr ignored;
        var delivered = SendMessageTimeoutW(button, 0x00f5 /* BM_CLICK */, IntPtr.Zero, IntPtr.Zero,
            0x0002 /* SMTO_ABORTIFHUNG */ | 0x0020 /* SMTO_ERRORONEXIT */, 3000, out ignored);
        // A closing button can destroy its HWND while replying. The caller
        // must still observe the independent expected app response afterward.
        if (delivered == IntPtr.Zero && IsWindow(dialog))
            throw new InvalidOperationException("The exact owned standard button did not complete its action.");
    }

    public static bool IsFixtureListLabel(string label) {
        return label != null && label.Length < 260 && Regex.IsMatch(label,
            @"\AMANUS WGC FIXTURE TARGET\s{1,3}\([0-9]{1,5} \u00d7 [0-9]{1,5}, position -?[0-9]{1,10}, -?[0-9]{1,10}\)\z",
            RegexOptions.CultureInvariant);
    }

    // Read-only, bounded standard ListBox queries. The exact app-owned
    // picker holds an immutable catalogue during its modal lifetime.
    private static IntPtr VerifiedSingleList(int appPid, IntPtr owner, IntPtr dialog) {
        if (!IsForegroundPreviewDialog(appPid, owner, dialog))
            throw new InvalidOperationException("The native list no longer belongs to the foreground picker.");
        IntPtr list = VerifiedDialogControl(appPid, owner, dialog, 2001);
        int style = GetWindowLong(list, -16 /* GWL_STYLE */);
        // No sorted/owner-drawn/multi/extended/no-data/no-selection list.
        // Its rows have string labels and one explicit selection.
        if ((style & 0x683a) != 0 || (style & 1 /* LBS_NOTIFY */) == 0)
            throw new InvalidOperationException("The owned picker is not a standard single-selection list.");
        return list;
    }

    private static int ListRead(IntPtr list, uint message, int row) {
        if (message != 0x018b /* LB_GETCOUNT */ && message != 0x0188 /* LB_GETCURSEL */ &&
            message != 0x018a /* LB_GETTEXTLEN */ && message != 0x0199 /* LB_GETITEMDATA */)
            throw new InvalidOperationException("Only read-only native list state queries are supported.");
        UIntPtr result;
        if (SendMessageTimeoutW(list, message, new IntPtr(row), IntPtr.Zero,
            0x0002 /* SMTO_ABORTIFHUNG */ | 0x0020 /* SMTO_ERRORONEXIT */, 250, out result) == IntPtr.Zero)
            throw new InvalidOperationException("The exact native list did not answer a bounded state query.");
        ulong value = result.ToUInt64();
        if (value == UInt64.MaxValue || value == UInt32.MaxValue) return -1; // LB_ERR
        if (value > Int32.MaxValue) throw new InvalidOperationException("The exact native list state was invalid.");
        return (int)value;
    }

    private static int ListCount(IntPtr list) {
        int count = ListRead(list, 0x018b /* LB_GETCOUNT */, 0);
        if (count < 1 || count > 20)
            throw new InvalidOperationException("The native list extent was not verified.");
        return count;
    }

    private static int ListSelection(IntPtr list, int count) {
        int selection = ListRead(list, 0x0188 /* LB_GETCURSEL */, 0);
        if (selection < -1 || selection >= count)
            throw new InvalidOperationException("The native list selection was outside its verified extent.");
        return selection;
    }

    private static string ListLabel(IntPtr list, int row) {
        const int capacity = 260;
        int chars = ListRead(list, 0x018a /* LB_GETTEXTLEN */, row);
        if (chars < 1 || chars >= capacity)
            throw new InvalidOperationException("The native list label extent was not verified.");
        var label = new StringBuilder(capacity);
        UIntPtr length;
        // System message below WM_USER; standard string list, not owner-drawn.
        if (SendGetTextTimeout(list, 0x0189 /* LB_GETTEXT */, new IntPtr(row), label,
            0x0002 | 0x0020, 250, out length) == IntPtr.Zero ||
            length.ToUInt64() != (ulong)chars || label.Length != chars)
            throw new InvalidOperationException("The exact native list label did not match its measured extent.");
        if (ListRead(list, 0x0199 /* LB_GETITEMDATA */, row) != row + 1)
            throw new InvalidOperationException("The native list item did not retain its verified immutable row tag.");
        return label.ToString();
    }

    private static int UniqueNativeFixtureRow(IntPtr list, int count) {
        int row = -1;
        for (int index = 0; index < count; index++) {
            if (!IsFixtureListLabel(ListLabel(list, index))) continue;
            if (row != -1)
                throw new InvalidOperationException("The bounded native list contained ambiguous fixture labels.");
            row = index;
        }
        if (row == -1)
            throw new InvalidOperationException("The bounded native list contained no exact disposable target label.");
        return row;
    }

    public static bool VerifyNativeSelection(int appPid, IntPtr owner, IntPtr dialog, bool selectedTarget) {
        IntPtr list = VerifiedSingleList(appPid, owner, dialog);
        int count = ListCount(list);
        int actual = ListSelection(list, count);
        if (!selectedTarget) return actual == -1;
        int fixtureRow = UniqueNativeFixtureRow(list, count);
        // No setter, index guess, global input or cursor manipulation.
        return actual == fixtureRow && VerifiedSingleList(appPid, owner, dialog) == list
            && ListSelection(list, ListCount(list)) == actual;
    }

    public static bool VerifyUnselectedNativeFixture(int appPid, IntPtr owner, IntPtr dialog) {
        IntPtr list = VerifiedSingleList(appPid, owner, dialog);
        int count = ListCount(list);
        UniqueNativeFixtureRow(list, count);
        return VerifiedSingleList(appPid, owner, dialog) == list && ListSelection(list, ListCount(list)) == -1;
    }

    private static bool HasRole(IAccessible accessible, int child, int expected) {
        object role = accessible.accRole[child];
        return role is int && (int)role == expected;
    }

    private static bool SelectableItem(IAccessible accessible, int child, bool selected) {
        object stateValue = accessible.accState[child];
        if (!(stateValue is int)) return false;
        int state = (int)stateValue;
        return (state & 0x00200000 /* STATE_SYSTEM_SELECTABLE */) != 0
            && (state & 0x03008001 /* not multi/extended selectable, invisible or unavailable */) == 0
            && ((state & 2 /* STATE_SYSTEM_SELECTED */) != 0) == selected;
    }

    public static string VerifyMsaaFixtureSelection(int appPid, IntPtr owner, IntPtr dialog, bool choose) {
        IAccessible accessible = null;
        try {
            IntPtr list = VerifiedSingleList(appPid, owner, dialog);
            int count = ListCount(list);
            int fixtureRow = UniqueNativeFixtureRow(list, count);
            string fixtureLabel = ListLabel(list, fixtureRow);
            Guid iid = typeof(IAccessible).GUID;
            // OBJID_CLIENT; never ask for a desktop/cursor/caret object.
            if (AccessibleObjectFromWindow(list, unchecked((uint)-4), ref iid, out accessible) != 0 ||
                accessible == null) return "msaa-client-unavailable";
            IntPtr source;
            if (WindowFromAccessibleObject(accessible, out source) != 0 || source != list)
                return "msaa-client-owner-mismatch";
            if (!HasRole(accessible, 0, 0x21 /* ROLE_SYSTEM_LIST */)) return "msaa-list-role-unavailable";
            if (accessible.accChildCount != count) return "msaa-list-extent-mismatch";
            int fixtureChild = -1;
            for (int child = 1; child <= count; child++) {
                // The standard ListBox exposes simple child elements. A
                // candidate must have the actual ListItem role and exact
                // same full fixture label as the read-only native row.
                if (!HasRole(accessible, child, 0x22 /* ROLE_SYSTEM_LISTITEM */))
                    return "msaa-listitem-role-unavailable";
                if (!String.Equals(accessible.accName[child], fixtureLabel, StringComparison.Ordinal)) continue;
                if (fixtureChild != -1) return "msaa-fixture-ambiguous";
                fixtureChild = child;
            }
            // MSAA standard ListBox uses one-based child IDs. Require exact
            // full labels and a consistent native row mapping, not a guess.
            if (fixtureChild != fixtureRow + 1) return "msaa-native-row-mismatch";
            int prior = ListSelection(list, count);
            if (choose) {
                if (prior != -1 || accessible.accSelection != null ||
                    !SelectableItem(accessible, fixtureChild, false))
                    return "msaa-unselected-state-mismatch";
                if (VerifiedSingleList(appPid, owner, dialog) != list ||
                    !String.Equals(ListLabel(list, fixtureRow), fixtureLabel, StringComparison.Ordinal) ||
                    !String.Equals(accessible.accName[fixtureChild], fixtureLabel, StringComparison.Ordinal) ||
                    !HasRole(accessible, fixtureChild, 0x22))
                    return "msaa-fixture-changed";
                // Real documented accessibility selection on the exact
                // owned fixture row. No direct LB_SETCURSEL, pointer,
                // keyboard, guessed index, focus stealing or confirm.
                accessible.accSelect(2 /* SELFLAG_TAKESELECTION */, fixtureChild);
            }
            // Independently require the native list, MSAA selection and
            // item-selected state to agree before the separate confirmation.
            object selection = accessible.accSelection;
            if (!(selection is int) || (int)selection != fixtureChild ||
                !SelectableItem(accessible, fixtureChild, true) ||
                VerifiedSingleList(appPid, owner, dialog) != list ||
                ListSelection(list, ListCount(list)) != fixtureRow ||
                !String.Equals(ListLabel(list, fixtureRow), fixtureLabel, StringComparison.Ordinal))
                return "msaa-native-selection-mismatch";
            return "verified-msaa-fixture-selection";
        } catch (COMException) {
            return "msaa-com-operation-failed";
        } finally {
            if (accessible != null && Marshal.IsComObject(accessible)) Marshal.ReleaseComObject(accessible);
        }
    }

    public static RECT VerifiedTargetFixtureBounds(int targetPid, IntPtr target) {
        uint actualPid;
        RECT bounds;
        if (target == IntPtr.Zero || !IsWindow(target) || !IsWindowVisible(target) ||
            GetWindowThreadProcessId(target, out actualPid) == 0 || actualPid != targetPid ||
            Text(target) != "MANUS WGC FIXTURE TARGET" || !GetWindowRect(target, out bounds) ||
            bounds.Right <= bounds.Left || bounds.Bottom <= bounds.Top)
            throw new InvalidOperationException("The exact visible disposable target fixture was not verified.");
        return bounds;
    }

    public static bool DecoyCoversTarget(IntPtr target, IntPtr decoy) {
        RECT a; RECT b;
        return IsWindowVisible(target) && IsWindowVisible(decoy)
            && (GetWindowLong(decoy, -20 /* GWL_EXSTYLE */) & 8 /* WS_EX_TOPMOST */) != 0
            && GetWindowRect(target, out a) && GetWindowRect(decoy, out b)
            && b.Left <= a.Left && b.Right >= a.Right && b.Top <= a.Top && b.Bottom >= a.Bottom;
    }
}
'@

. (Join-Path $PSScriptRoot 'wgc-fixture-start-marker.ps1')

function Stop-ManusPreviewFixtures($fixtures) {
    if ($null -eq $fixtures) { return }
    foreach ($process in @($fixtures.Target, $fixtures.Decoy, $fixtures.Replacement, $fixtures.Duplicate)) {
        if ($null -ne $process -and -not $process.HasExited) {
            [void]$process.CloseMainWindow()
            if (-not $process.WaitForExit(3000)) { $process.Kill(); [void]$process.WaitForExit(3000) }
        }
    }
}

function Start-PreviewFixtureProcess([string]$Role) {
    $script = Join-Path $PSScriptRoot 'windows-preview-fixture.ps1'
    $pwsh = Join-Path $PSHOME 'powershell.exe'
    $quotedScript = '"' + $script + '"'
    # Fixed failure-only parent state and optional child marker in the existing
    # private runner proof directory. The actual process launch, native title/
    # handle oracle, timeout and cleanup remain the same; no activation.
    $attempt = [ordered]@{role=$Role.ToLowerInvariant(); phase='parent-start-process'; child='unknown'}
    $marker = New-WgcFixtureStartMarker $Role
    $arguments = @('-NoProfile','-NonInteractive','-STA','-File',$quotedScript,"-Role",$Role)
    if ($marker) { $arguments += @('-StageName',$marker) }
    $process = $null
    try {
        # Reuse the runner console, not a newly activated PowerShell console.
        # The fixture Form itself also shows without activation.
        $process = Start-Process -FilePath $pwsh -NoNewWindow -ArgumentList $arguments -PassThru
        $attempt.phase = 'parent-await-window'
        $handle = Until {
            $process.Refresh()
            if ($process.HasExited) {
                $attempt.phase = if ($process.ExitCode -eq 0) { 'parent-child-exited-zero' } else { 'parent-child-exited-nonzero' }
                throw 'Owned disposable fixture exited before its window was verified.'
            }
            if ($process.MainWindowHandle -eq [IntPtr]::Zero) {
                $attempt.phase = 'parent-window-missing'
            } elseif ($process.MainWindowTitle -eq "MANUS WGC FIXTURE $($Role.ToUpperInvariant())") {
                $attempt.phase = 'parent-window-verified'
                $process.MainWindowHandle
            } else {
                $attempt.phase = 'parent-title-mismatch'
            }
        } "visible $Role synthetic fixture" 15
        @{Process=$process; Handle=$handle}
    } catch {
        if ($marker) { $attempt.child = Get-WgcFixtureStartMarker $Role $marker }
        # Failed-report only. Do not change the original success receipt schema.
        $report.capture_fixture_start_failure = $attempt
        Stop-ManusPreviewFixtures @{Target=$process}
        throw
    }
}

function Start-ManusPreviewFixtures {
    Set-WgcFixtureStage 'fixture-host-build'
    $build = [int](Get-CimInstance Win32_OperatingSystem).BuildNumber
    $report.capture_windows_build = $build
    if ($build -lt 26100) {
        $report.capture_status='blocked: runner does not expose the Windows 24H2 API build'
        throw 'Runtime preview test needs Windows build 26100 or newer.'
    }
    $fixtures = @{Target=$null; Decoy=$null; Replacement=$null; Duplicate=$null}
    try {
        foreach ($role in @('Target','Decoy')) {
            if ($role -ceq 'Target') { Set-WgcFixtureStage 'fixture-target-start' } else { Set-WgcFixtureStage 'fixture-decoy-start' }
            $fixture = Start-PreviewFixtureProcess $role
            $fixtures[$role] = $fixture.Process
            $fixtures["${role}Handle"] = $fixture.Handle
        }
        Set-WgcFixtureStage 'fixture-cover-check'
        if (-not [ManusWindowPreviewSmokeNative]::DecoyCoversTarget($fixtures.TargetHandle,$fixtures.DecoyHandle)) {
            throw 'The disposable topmost decoy does not physically cover the target.'
        }
        return $fixtures
    } catch {
        Stop-ManusPreviewFixtures $fixtures
        throw
    }
}

function Find-PreviewName($root, [string]$name) {
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$name)
    $root.FindFirst([Windows.Automation.TreeScope]::Descendants,$condition)
}

function Test-ManusNativeWindowPreview($app, [IntPtr]$owner, $root, $fixtures) {
    $report.capture_status = 'running'
    $report.capture_method = 'owned standard Win32 list via UIA or MSAA, native state readback and consent button; real WGC snapshot; packaged local English OCR'
    $report.capture_picker_attempts = @()
    $report.capture_button_paths = @()
    $report.capture_list_paths = @()
    $report.capture_frame = [ordered]@{image_seen=$false; sharing_stopped=$false}
    $report.capture_ocr = [ordered]@{button_invoked=$false; status='not-started'; output_seen=$false;
        output_read_only=$false; value_pattern=$false; value_nonempty=$false; text_pattern=$false;
        text_nonempty=$false; target_marker=$false; decoy_marker=$false}
    # Only the fixed terminal state and synthetic marker booleans belong in
    # evidence; don't return an arbitrary provider exception or OCR text.
    $nativeChoice = 'Choose a Windows window (11 24H2+)'
    $imageName = 'Local snapshot of the chosen window'
    $recognizedName = 'Recognized window text'
    $changedName = 'That window closed, moved, or changed. Choose it again while it is visible.'
    $unsupportedName = 'Native capture needs Windows 11 24H2 or newer and a graphics session that supports single-window sharing.'

    # Report only fixed codes for known app errors. Never enumerate unrelated
    # foreground titles or copy arbitrary accessibility text into the report.
    $pickerErrors = [ordered]@{
        'unsupported-session' = $unsupportedName
        'main-window-not-foreground' = 'Open the local window picker from the focused Manus window.'
        'main-window-unavailable' = 'The Manus window is no longer available.'
        'main-window-handle-unavailable' = 'The Manus window handle is unavailable.'
        'previous-picker-open' = 'Dismiss the previous window picker before trying again.'
        'capture-restart-required' = 'Windows did not confirm capture stopped. Close and reopen Manus before taking another snapshot.'
        'catalog-unavailable' = 'Windows could not list application windows for this picker.'
        'catalog-empty' = 'No visible eligible application window is open.'
        'catalog-invalid-label' = 'An eligible window title could not be displayed safely. Close or rename that window and try again.'
        'catalog-ambiguous-label' = 'Windows found indistinguishable window labels. Close or rename one and try again.'
        'catalog-too-many' = 'Too many eligible application windows are open. Close some and try again.'
        'preview-binding-changed' = 'The Manus preview changed or is no longer visible. No snapshot was kept.'
        'native-dialog-failed' = 'The native window picker could not open.'
        'native-dialog-creation-failed' = 'Windows could not create the native window picker dialog.'
        'native-dialog-owner-rejected' = 'Windows rejected the native picker owner window.'
        'native-list-state-unavailable' = 'The native window picker initialization state was unavailable.'
        'native-list-control-unavailable' = 'Windows could not create the native window picker list.'
        'native-list-rows-unavailable' = 'Windows could not initialize the native picker list rows.'
        'native-list-mapping-invalid' = 'Windows could not verify the native picker list row mapping.'
        'native-list-default-selection-invalid' = 'Windows could not verify the native picker started without a selection.'
        'native-list-selection-inconsistent' = 'The native picker selection was inconsistent. Nothing was captured.'
        'native-dialog-missing-result' = 'The picker closed without a result.'
    }

    function PreviewDialog([ValidateSet('cancel','no-selection','selected-window','closed-target')][string]$case) {
        Set-WgcFixtureStage 'picker-web-control'
        $attempt = [ordered]@{case=$case; phase='waiting-for-web-control'; foreground_owner=$false; pending_ui_seen=$false}
        $report.capture_picker_attempts += $attempt
        $button = Until {
            $candidate = Find-PreviewName $root $nativeChoice
            if ($candidate -and $candidate.Current.IsEnabled) { $candidate }
        } 'enabled Windows window picker after the process status check' 12
        Set-WgcFixtureStage 'picker-foreground-owner'
        $attempt.phase = 'waiting-for-foreground-owner'
        # Focus only the already rooted control. Never activate an arbitrary
        # HWND; the exact visible and enabled Manus owner must be foreground.
        $button.SetFocus()
        [void](Until {
            $attempt.foreground_owner = [ManusWindowPreviewSmokeNative]::IsReadyOwner($app.Id, $owner)
            $attempt.foreground_owner
        } 'exact Manus main window in foreground before opening the picker' 4)
        Set-WgcFixtureStage 'picker-native-dialog'
        $attempt.phase = 'waiting-for-owned-dialog'
        Press $button
        Until {
            $dialogs=@([ManusWindowPreviewSmokeNative]::OwnedDialogs($app.Id, $owner))
            if ($dialogs.Count -gt 1) { throw 'More than one exact owned Manus native task dialog was found.' }
            if ($dialogs.Count -eq 1) {
                $element = [Windows.Automation.AutomationElement]::FromHandle($dialogs[0])
                if ($null -eq $element -or $element.Current.ProcessId -ne $app.Id) {
                    throw 'UI Automation could not verify the owned native dialog belongs to Manus.'
                }
                $attempt.phase = 'verified-owned-dialog'
                return $dialogs[0]
            }
            $pending = Find-PreviewName $root 'Choose one application window in the system picker. To stop before choosing, cancel the picker itself.'
            if ($pending) { $attempt.pending_ui_seen = $true }
            foreach ($entry in $pickerErrors.GetEnumerator()) {
                if (Find-PreviewName $root $entry.Value) {
                    $attempt.phase = $entry.Key
                    if ($entry.Key -eq 'unsupported-session') {
                        $report.capture_status = 'blocked: interactive WGC is unavailable on this hosted image'
                    }
                    throw ('Native picker did not open: ' + $entry.Key)
                }
            }
        } 'owned native consent dialog (or explicit unsupported result)' 14
    }
    function PreviewPress([IntPtr]$dialog, [ValidateSet('cancel','no-selection','selected-window','closed-target')][string]$case) {
        $confirm = $case -cne 'cancel'
        $name = if ($confirm) { 'Take one snapshot' } else { 'Cancel' }
        $id = if ($confirm) { 1 } else { 2 }
        Set-WgcFixtureStage 'picker-button-proof'
        $attempt = [ordered]@{case=$case; outcome='verifying-native-button'; foreground_owned=$false; native_label_match=$false;
            uia_present=$false; uia_process_match=$false; uia_type_match=$false; uia_name_match=$false;
            uia_available=$false; uia_invoke_pattern=$false; selection_rechecked=$false}
        $report.capture_button_paths += $attempt
        $handle = [ManusWindowPreviewSmokeNative]::VerifiedDialogControl($app.Id,$owner,$dialog,$id)
        $attempt.foreground_owned = [ManusWindowPreviewSmokeNative]::IsForegroundPreviewDialog($app.Id,$owner,$dialog)
        $attempt.native_label_match = [ManusWindowPreviewSmokeNative]::VerifiedButtonLabel($app.Id,$owner,$dialog,$id,$handle)
        if (-not $attempt.foreground_owned -or -not $attempt.native_label_match) {
            $attempt.outcome = 'native-button-label-or-foreground-unverified'
            throw 'The foreground owned standard button or its full native label was not verified.'
        }
        $button = [Windows.Automation.AutomationElement]::FromHandle($handle)
        $invoke = $null
        if ($null -ne $button) {
            $attempt.uia_present = $true
            $attempt.uia_process_match = $button.Current.ProcessId -eq $app.Id
            if (-not $attempt.uia_process_match) {
                $attempt.outcome = 'uia-button-process-mismatch'
                throw 'UI Automation disagreed with the exact native button process.'
            }
            $attempt.uia_type_match = $button.Current.ControlType -eq [Windows.Automation.ControlType]::Button
            $attempt.uia_name_match = $button.Current.Name -ceq $name
            $attempt.uia_available = $button.Current.IsEnabled -and -not $button.Current.IsOffscreen
            $attempt.uia_invoke_pattern = $button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)
        }
        if ($confirm) {
            # Independently verify the exact empty/selected state again, just
            # before real confirmation. The native button fallback cannot
            # select an item, mutate the list, or bypass this fixture proof.
            if ($case -ceq 'no-selection') {
                Set-WgcFixtureStage 'picker-confirm-empty'
                if (-not [ManusWindowPreviewSmokeNative]::VerifyNativeSelection($app.Id,$owner,$dialog,$false)) {
                    throw 'The exact native picker was not empty at confirmation.'
                }
            } else {
                Set-WgcFixtureStage 'picker-confirm-target'
                PreviewVerifyTarget $dialog
            }
            $attempt.selection_rechecked = $true
        }
        if (-not [ManusWindowPreviewSmokeNative]::VerifiedButtonLabel($app.Id,$owner,$dialog,$id,$handle)) {
            $attempt.outcome = 'native-button-changed'
            throw 'The exact native button changed before confirmation.'
        }
        Set-WgcFixtureStage 'picker-button-invoke'
        if ($attempt.uia_type_match -and $attempt.uia_name_match -and $attempt.uia_available -and $attempt.uia_invoke_pattern) {
            $attempt.outcome = 'verified-uia-button-dispatched'
            $invoke.Invoke()
        } else {
            # Real native control activation via its HWND, not a physical
            # mouse/Enigo/desktop action. Its actual text and owner were proven.
            $attempt.outcome = 'verified-native-button-dispatched'
            [ManusWindowPreviewSmokeNative]::ActivateVerifiedButton($app.Id,$owner,$dialog,$id,$handle)
        }
    }
    function PreviewList([IntPtr]$dialog) {
        $handle = [ManusWindowPreviewSmokeNative]::VerifiedDialogControl($app.Id,$owner,$dialog,2001)
        $list = [Windows.Automation.AutomationElement]::FromHandle($handle)
        $attempt = [ordered]@{native_list_verified=$true; uia_present=($null -ne $list);
            uia_type_match=$false; uia_selection_pattern=$false; outcome='checking-accessibility-provider'}
        $report.capture_list_paths += $attempt
        $pattern = $null
        if ($null -ne $list) {
            if ($list.Current.ProcessId -ne $app.Id -or -not $list.Current.IsEnabled -or $list.Current.IsOffscreen) {
                throw 'UI Automation disagreed with the exact visible owned native list.'
            }
            $attempt.uia_type_match = $list.Current.ControlType.Id -eq ([Windows.Automation.ControlType]::List).Id
            $attempt.uia_selection_pattern = $list.TryGetCurrentPattern([Windows.Automation.SelectionPattern]::Pattern,[ref]$pattern)
        }
        if ($attempt.uia_type_match -and $attempt.uia_selection_pattern) {
            $attempt.outcome = 'verified-uia-list'
            return $list
        }
        $attempt.outcome = 'uia-list-provider-unavailable'
        return $null
    }
    function PreviewSelection($list) {
        $pattern = $list.GetCurrentPattern([Windows.Automation.SelectionPattern]::Pattern)
        if ($pattern.Current.CanSelectMultiple) { throw 'The native picker list allowed multiple selections.' }
        $pattern
    }
    function PreviewMsaaFixture([IntPtr]$dialog, [bool]$choose) {
        $attempt = [ordered]@{native_list_verified=$true; msaa_action=([string]$choose); outcome='checking-msaa-list'}
        $report.capture_list_paths += $attempt
        $attempt.outcome = [ManusWindowPreviewSmokeNative]::VerifyMsaaFixtureSelection($app.Id,$owner,$dialog,$choose)
        if ($attempt.outcome -cne 'verified-msaa-fixture-selection') {
            throw ('The standard MSAA fixture selection could not be verified: ' + $attempt.outcome)
        }
    }
    function PreviewVerifyTarget([IntPtr]$dialog) {
        if (-not [ManusWindowPreviewSmokeNative]::VerifyNativeSelection($app.Id,$owner,$dialog,$true)) {
            throw 'The verified native list did not select the sole disposable target.'
        }
        $list = PreviewList $dialog
        if ($null -eq $list) {
            PreviewMsaaFixture $dialog $false
            return
        }
        $selected = @((PreviewSelection $list).Current.GetSelection())
        if ($selected.Count -ne 1 -or $selected[0].Current.ProcessId -ne $app.Id -or
            -not [ManusWindowPreviewSmokeNative]::IsFixtureListLabel($selected[0].Current.Name)) {
            throw 'The exact disposable target was not the sole UIA selection.'
        }
        $action = $selected[0].GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
        if (-not $action.Current.IsSelected -or $null -eq $action.Current.SelectionContainer -or
            -not $action.Current.SelectionContainer.Equals($list)) {
            throw 'The selected fixture was not owned by this verified standard list.'
        }
    }
    function PreviewSelectTarget([IntPtr]$dialog) {
        Set-WgcFixtureStage 'picker-list-select'
        if (-not [ManusWindowPreviewSmokeNative]::VerifyUnselectedNativeFixture($app.Id,$owner,$dialog)) {
            throw 'The actual native disposable fixture was not uniquely available without a prior selection.'
        }
        $list = PreviewList $dialog
        if ($null -eq $list) {
            PreviewMsaaFixture $dialog $true
            PreviewVerifyTarget $dialog
            return
        }
        $selection = PreviewSelection $list
        if (@($selection.Current.GetSelection()).Count -ne 0) {
            throw 'UIA reported a preselected window before explicit choice.'
        }
        $condition = [Windows.Automation.PropertyCondition]::new(
            [Windows.Automation.AutomationElement]::ControlTypeProperty,
            [Windows.Automation.ControlType]::ListItem)
        $rows = $list.FindAll([Windows.Automation.TreeScope]::Descendants,$condition)
        if ($rows.Count -lt 1 -or $rows.Count -gt 20) { throw 'The native picker list extent was not verified.' }
        $known = @($rows | Where-Object {
            $_.Current.ProcessId -eq $app.Id -and $_.Current.IsEnabled -and
                [ManusWindowPreviewSmokeNative]::IsFixtureListLabel($_.Current.Name)
        })
        if ($known.Count -ne 1) { throw 'Cannot identify exactly one disposable window in the native list.' }
        $item = $known[0]
        $action = $item.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
        $container = $action.Current.SelectionContainer
        if ($null -eq $container -or -not $container.Equals((PreviewList $dialog)) -or
            $item.Current.ProcessId -ne $app.Id -or -not $item.Current.IsEnabled -or
            -not [ManusWindowPreviewSmokeNative]::IsFixtureListLabel($item.Current.Name)) {
            throw 'The synthetic list item was no longer owned by the verified native selection container.'
        }
        $action.Select()
        [void](Until {
            $selected = @($selection.Current.GetSelection())
            $action.Current.IsSelected -and $selected.Count -eq 1 -and $selected[0].Equals($item)
        } 'exactly one selected disposable window in the standard native list' 6)
        PreviewVerifyTarget $dialog
    }
    function PreviewNoFrame {
        if ((Find-PreviewName $root $imageName) -or (Find-PreviewName $root $recognizedName)) {
            throw 'The refused or cancelled capture displayed a snapshot or extracted text.'
        }
    }
    function PreviewNoRecognizedText {
        if (Find-PreviewName $root $recognizedName) {
            throw 'The frame exposed recognized text before explicit local OCR.'
        }
    }
    function PreviewReadOcr {
        $attempt = $report.capture_ocr
        $output = Find-PreviewName $root $recognizedName
        if ($null -eq $output) { return $false }
        $attempt.output_seen = $true
        $parts = @()
        # The exposed readonly multiline field has a ValuePattern in native
        # WebView2. A TextPattern is also a documented content-reading path.
        # Never treat the accessible label itself as recognized text.
        $value = $null
        $attempt.value_pattern = $output.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$value)
        if ($attempt.value_pattern) {
            $attempt.output_read_only = $value.Current.IsReadOnly
            if (-not $attempt.output_read_only) { throw 'The local OCR value was not exposed as read-only.' }
            $read = [string]$value.Current.Value
            if ($read.Length -gt 6000) { throw 'The recognized value exceeded its local output bound.' }
            $attempt.value_nonempty = -not [string]::IsNullOrWhiteSpace($read)
            if ($attempt.value_nonempty) { $parts += $read }
        }
        $pattern = $null
        $attempt.text_pattern = $output.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern,[ref]$pattern)
        if ($attempt.text_pattern) {
            $read = [string]$pattern.DocumentRange.GetText(6001)
            if ($read.Length -gt 6000) { throw 'The recognized text exceeded its local output bound.' }
            $attempt.text_nonempty = -not [string]::IsNullOrWhiteSpace($read)
            if ($attempt.text_nonempty) { $parts += $read }
        }
        # Inspect actual result content in memory, not the accessible name,
        # fixture title, a mock response, or a screenshot report.
        foreach ($part in $parts) {
            $attempt.target_marker = $attempt.target_marker -or ($part -match 'MANUS\s+TARGET\s+4271')
            $attempt.decoy_marker = $attempt.decoy_marker -or ($part -match 'DECOY|8036')
        }
        if ($attempt.decoy_marker) { throw 'The selected-window frame contained decoy text.' }
        $attempt.target_marker
    }
    function PreviewOcrDone {
        $attempt = $report.capture_ocr
        # Propagate only the known fixed state, not arbitrary UI text.
        if (Find-PreviewName $root 'Local text extraction took too long. Try a clearly readable window.') {
            $attempt.status = 'worker-timeout'
            throw 'The selected-window local OCR worker timed out.'
        }
        if (Find-PreviewName $root 'Local OCR could not verify its bundled assets.') {
            $attempt.status = 'asset-verification-failed'
            throw 'The installed WebView2 could not load and verify its bundled local OCR dependencies.'
        }
        if (Find-PreviewName $root 'Local OCR isolated worker could not start.') {
            $attempt.status = 'isolated-worker-start-failed'
            throw 'The installed WebView2 could not start its isolated local OCR worker.'
        }
        if (Find-PreviewName $root 'Local OCR could not initialize its packaged engine.') {
            $attempt.status = 'engine-init-failed'
            throw 'The installed WebView2 local object-URL OCR engine could not initialize.'
        }
        if (Find-PreviewName $root 'Local OCR could not recognize text in this host.') {
            $attempt.status = 'recognition-failed'
            throw 'The installed WebView2 local OCR engine could not recognize the selected frame.'
        }
        if (Find-PreviewName $root 'Local text extraction could not run in this host.') {
            $attempt.status = 'engine-error'
            throw 'Local OCR could not execute in the installed WebView2 host.'
        }
        if (Find-PreviewName $root 'No snapshot is available to read.') {
            $attempt.status = 'missing-local-snapshot'
            throw 'The selected-window local OCR could not serialize the snapshot.'
        }
        if (Find-PreviewName $root 'The current snapshot could not be read locally.') {
            $attempt.status = 'worker-input-failed'
            throw 'The selected-window OCR worker could not receive the local snapshot.'
        }
        if (Find-PreviewName $root 'No readable English text was found in this snapshot.') {
            $attempt.status = 'empty-result'
            throw 'Local OCR completed on the selected frame but did not recognize text.'
        }
        if (Find-PreviewName $root ('Reading visible English text locally' + [char]0x2026)) {
            $attempt.status = 'reading'
        }
        $target = PreviewReadOcr
        if (Find-PreviewName $root 'Text read locally. Nothing was sent to your chat or model.') {
            $attempt.status = 'text-read-locally'
            # Keep polling only for the actual accessible content when the
            # success state arrived. If the content is available but lacks the
            # target marker, fail rather than accepting any OCR output.
            if ($target) { return $true }
            if ($attempt.value_nonempty -or $attempt.text_nonempty) {
                throw 'Local OCR returned text but not the exact disposable target marker.'
            }
        }
        return $false
    }

    try {
        Set-WgcFixtureStage 'preview-open'
        Press (Button $root 'Window preview')
        $dialog = PreviewDialog 'cancel'
        PreviewPress $dialog 'cancel'
        Set-WgcFixtureStage 'preview-cancel-result'
        [void](Until { Find-PreviewName $root 'Window selection cancelled. Nothing was captured.' } 'local cancellation acknowledgement')
        PreviewNoFrame
        Passed 'WGC cancellation did not create an image or text'

        $dialog = PreviewDialog 'no-selection'
        if (-not [ManusWindowPreviewSmokeNative]::VerifyNativeSelection($app.Id,$owner,$dialog,$false)) {
            throw 'The native picker opened with an implicit window selection.'
        }
        PreviewPress $dialog 'no-selection'
        Set-WgcFixtureStage 'preview-no-selection-result'
        [void](Until { Find-PreviewName $root 'No window was selected. Nothing was captured.' } 'explicit no-selection refusal')
        PreviewNoFrame
        Passed 'WGC confirmation with no chosen window was rejected'

        Set-WgcFixtureStage 'preview-cover-proof'
        if (-not [ManusWindowPreviewSmokeNative]::DecoyCoversTarget($fixtures.TargetHandle,$fixtures.DecoyHandle)) {
            throw 'Cannot prove target is covered by the disposable decoy before capture.'
        }
        $dialog = PreviewDialog 'selected-window'
        PreviewSelectTarget $dialog
        PreviewNoFrame
        if (-not [ManusWindowPreviewSmokeNative]::DecoyCoversTarget($fixtures.TargetHandle,$fixtures.DecoyHandle)) {
            throw 'The target was no longer occluded at capture confirmation.'
        }
        PreviewPress $dialog 'selected-window'
        Set-WgcFixtureStage 'frame-result'
        [void](Until { Find-PreviewName $root $imageName } 'one resulting snapshot in installed Windows WebView2' 14)
        $report.capture_frame.image_seen = $true
        Set-WgcFixtureStage 'frame-sharing-stopped'
        [void](Until { Find-PreviewName $root 'Snapshot ready. Sharing stopped. Click the image to inspect a frame coordinate.' } 'capture completion status')
        $report.capture_frame.sharing_stopped = $true
        Set-WgcFixtureStage 'ocr-before-request'
        PreviewNoRecognizedText
        Press (Button $root 'Read English text locally')
        $report.capture_ocr.button_invoked = $true
        Set-WgcFixtureStage 'ocr-result'
        [void](Until { PreviewOcrDone } 'exact local OCR target marker from the selected native frame' 23)
        if (-not $report.capture_ocr.target_marker -or $report.capture_ocr.decoy_marker -or
            $report.capture_ocr.status -cne 'text-read-locally') {
            throw 'The native frame marker proof was incomplete.'
        }
        Passed 'WGC read the covered target text, not the topmost decoy text'

        # A successful snapshot plus OCR must be cleared on closing/reopening
        # the actual panel, with no retained UI frame or extracted text.
        Set-WgcFixtureStage 'preview-discard-reopen'
        Press (Button $root 'Close preview')
        Press (Button $root 'Window preview')
        PreviewNoFrame
        $report.capture_reopened_without_data = $true
        Passed 'Closing and reopening the native preview discarded the frame and local OCR text'

        $dialog = PreviewDialog 'closed-target'
        PreviewSelectTarget $dialog
        PreviewNoFrame
        # Fixed, sanitized booleans only. The real selected list and modal
        # remain unchanged. Never restore/steal foreground to make a test pass.
        Set-WgcFixtureStage 'stale-target-before-close'
        $stale = [ordered]@{foreground_before_close=$false; target_exited=$false;
            foreground_after_close=$false; replacement_distinct_process=$false;
            replacement_same_bounds=$false; replacement_covered=$false; foreground_after_replacement=$false}
        $report.capture_stale = $stale
        $oldPid = $fixtures.Target.Id
        $bounds = [ManusWindowPreviewSmokeNative]::VerifiedTargetFixtureBounds($oldPid,$fixtures.TargetHandle)
        $stale.foreground_before_close = [ManusWindowPreviewSmokeNative]::IsForegroundPreviewDialog($app.Id,$owner,$dialog)
        if (-not $stale.foreground_before_close) { throw 'The exact picker lost foreground before the stale-target test.' }
        Set-WgcFixtureStage 'stale-target-close'
        [void]$fixtures.Target.CloseMainWindow()
        $stale.target_exited = $fixtures.Target.WaitForExit(5000)
        if (-not $stale.target_exited) { throw 'Fixture target did not close before capture confirmation.' }
        $stale.foreground_after_close = [ManusWindowPreviewSmokeNative]::IsForegroundPreviewDialog($app.Id,$owner,$dialog)
        if (-not $stale.foreground_after_close) { throw 'The exact picker lost foreground when the old fixture closed.' }
        # The same title/content/geometry in a different no-activation
        # fixture process must not become the target of the old grant.
        Set-WgcFixtureStage 'stale-target-replacement'
        $replacement = Start-PreviewFixtureProcess 'Target'
        $fixtures.Replacement = $replacement.Process
        $stale.replacement_distinct_process = $fixtures.Replacement.Id -ne $oldPid
        if (-not $stale.replacement_distinct_process) { throw 'Fixture process identity was not distinct.' }
        $replacementBounds = [ManusWindowPreviewSmokeNative]::VerifiedTargetFixtureBounds($fixtures.Replacement.Id,$replacement.Handle)
        $stale.replacement_same_bounds = $replacementBounds.Left -eq $bounds.Left -and
            $replacementBounds.Top -eq $bounds.Top -and $replacementBounds.Right -eq $bounds.Right -and
            $replacementBounds.Bottom -eq $bounds.Bottom
        $stale.replacement_covered = [ManusWindowPreviewSmokeNative]::DecoyCoversTarget($replacement.Handle,$fixtures.DecoyHandle)
        $stale.foreground_after_replacement = [ManusWindowPreviewSmokeNative]::IsForegroundPreviewDialog($app.Id,$owner,$dialog)
        if (-not $stale.replacement_same_bounds -or -not $stale.replacement_covered) { throw 'The replacement fixture did not preserve the exact covered bounds.' }
        if (-not $stale.foreground_after_replacement) { throw 'The passive replacement fixture interrupted the exact foreground picker.' }
        # Independent native and MSAA selection recheck, and actual
        # separately verified foreground confirmation, still required.
        PreviewPress $dialog 'closed-target'
        Set-WgcFixtureStage 'stale-target-refusal'
        [void](Until { Find-PreviewName $root $changedName } 'closed-target refusal after explicit selection' 14)
        PreviewNoFrame
        Passed 'WGC rejected the expired grant and did not capture a similar replacement or the decoy'

        # Two distinct disposable processes now have exactly the same title
        # and bounds. A real attempt must refuse the ambiguous displayed list
        # before opening a consent dialog, not select either process.
        Set-WgcFixtureStage 'ambiguity-fixture'
        $ambiguous = [ordered]@{foreground=$false; distinct_process=$false; same_bounds=$false;
            covered=$false; refused_without_dialog=$false; recovery_cancelled=$false}
        $report.capture_ambiguous_catalog = $ambiguous
        if (-not [ManusWindowPreviewSmokeNative]::IsReadyOwner($app.Id,$owner)) {
            throw 'The exact Manus owner was not foreground before the duplicate fixture test.'
        }
        $duplicate = Start-PreviewFixtureProcess 'Target'
        $fixtures.Duplicate = $duplicate.Process
        $ambiguous.distinct_process = $fixtures.Duplicate.Id -ne $fixtures.Replacement.Id
        $duplicateBounds = [ManusWindowPreviewSmokeNative]::VerifiedTargetFixtureBounds($fixtures.Duplicate.Id,$duplicate.Handle)
        $ambiguous.same_bounds = $duplicateBounds.Left -eq $replacementBounds.Left -and
            $duplicateBounds.Top -eq $replacementBounds.Top -and $duplicateBounds.Right -eq $replacementBounds.Right -and
            $duplicateBounds.Bottom -eq $replacementBounds.Bottom
        $ambiguous.covered = [ManusWindowPreviewSmokeNative]::DecoyCoversTarget($duplicate.Handle,$fixtures.DecoyHandle)
        $ambiguous.foreground = [ManusWindowPreviewSmokeNative]::IsReadyOwner($app.Id,$owner)
        if (-not $ambiguous.distinct_process -or -not $ambiguous.same_bounds -or -not $ambiguous.covered -or -not $ambiguous.foreground) {
            throw 'The two exact disposable target fixtures or the foreground owner were not verified.'
        }
        Set-WgcFixtureStage 'ambiguity-refusal'
        $button = Until {
            $candidate = Find-PreviewName $root $nativeChoice
            if ($candidate -and $candidate.Current.IsEnabled) { $candidate }
        } 'enabled picker before ambiguous catalogue refusal' 12
        Press $button
        [void](Until {
            $dialogs = @([ManusWindowPreviewSmokeNative]::OwnedDialogs($app.Id,$owner))
            if ($dialogs.Count -ne 0) { throw 'The native picker opened despite indistinguishable fixture labels.' }
            if (Find-PreviewName $root ($pickerErrors['catalog-ambiguous-label'])) { return $true }
            foreach ($entry in $pickerErrors.GetEnumerator()) {
                if ($entry.Key -ne 'catalog-ambiguous-label' -and (Find-PreviewName $root $entry.Value)) {
                    throw ('Duplicate fixture expected ambiguity, got: ' + $entry.Key)
                }
            }
        } 'explicit duplicate label refusal without a native dialog' 14)
        PreviewNoFrame
        $ambiguous.refused_without_dialog = $true
        Passed 'WGC refused indistinguishable visible windows without a picker, frame or OCR'
        Set-WgcFixtureStage 'ambiguity-recovery'
        [void]$fixtures.Duplicate.CloseMainWindow()
        if (-not $fixtures.Duplicate.WaitForExit(5000)) { throw 'The duplicate fixture did not close.' }
        # A new panel rereads the native process gate and removes the earlier
        # fixed error message instead of mistaking it for a fresh refusal.
        Press (Button $root 'Close preview')
        Press (Button $root 'Window preview')
        PreviewNoFrame
        $dialog = PreviewDialog 'cancel'
        PreviewPress $dialog 'cancel'
        [void](Until { Find-PreviewName $root 'Window selection cancelled. Nothing was captured.' } 'recovered picker local cancellation acknowledgement')
        PreviewNoFrame
        $ambiguous.recovery_cancelled = $true
        Passed 'Removing the duplicate restored an explicitly cancellable picker without retained data'
        Set-WgcFixtureStage 'preview-close'
        Press (Button $root 'Close preview')
        $report.capture_status='passed'
    } catch {
        if ($report.capture_status -eq 'running') { $report.capture_status='failed' }
        throw
    }
}
