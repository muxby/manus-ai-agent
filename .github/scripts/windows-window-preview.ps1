# Dot-sourced from windows-startup.ps1 ONLY on request in the hosted Windows
# preview test. This file does not grant capture, handle screenshots, use CDP,
# submit a task, inject global input, or enumerate windows outside the app process.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows') { throw 'Preview smoke is only for a disposable hosted Windows VM.' }

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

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

    public static bool DecoyCoversTarget(IntPtr target, IntPtr decoy) {
        RECT a; RECT b;
        return IsWindowVisible(target) && IsWindowVisible(decoy)
            && (GetWindowLong(decoy, -20 /* GWL_EXSTYLE */) & 8 /* WS_EX_TOPMOST */) != 0
            && GetWindowRect(target, out a) && GetWindowRect(decoy, out b)
            && b.Left <= a.Left && b.Right >= a.Right && b.Top <= a.Top && b.Bottom >= a.Bottom;
    }
}
'@

function Stop-ManusPreviewFixtures($fixtures) {
    if ($null -eq $fixtures) { return }
    foreach ($process in @($fixtures.Target, $fixtures.Decoy, $fixtures.Replacement)) {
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
    $process = Start-Process -FilePath $pwsh -ArgumentList @(
        '-NoProfile','-NonInteractive','-STA','-File',$quotedScript,"-Role",$Role
    ) -PassThru
    try {
        $handle = Until {
            $process.Refresh()
            if ($process.MainWindowHandle -ne [IntPtr]::Zero -and
                $process.MainWindowTitle -eq "MANUS WGC FIXTURE $($Role.ToUpperInvariant())") { $process.MainWindowHandle }
        } "visible $Role synthetic fixture" 15
        @{Process=$process; Handle=$handle}
    } catch {
        Stop-ManusPreviewFixtures @{Target=$process}
        throw
    }
}

function Start-ManusPreviewFixtures {
    $build = [int](Get-CimInstance Win32_OperatingSystem).BuildNumber
    $report.capture_windows_build = $build
    if ($build -lt 26100) {
        $report.capture_status='blocked: runner does not expose the Windows 24H2 API build'
        throw 'Runtime preview test needs Windows build 26100 or newer.'
    }
    $fixtures = @{Target=$null; Decoy=$null; Replacement=$null}
    try {
        foreach ($role in @('Target','Decoy')) {
            $fixture = Start-PreviewFixtureProcess $role
            $fixtures[$role] = $fixture.Process
            $fixtures["${role}Handle"] = $fixture.Handle
        }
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
    $report.capture_method = 'owned standard Win32 list and buttons via UIA; real WGC snapshot; packaged local English OCR'
    $report.capture_picker_attempts = @()
    $report.capture_button_paths = @()
    $report.capture_list_paths = @()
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
        $attempt = [ordered]@{case=$case; phase='waiting-for-web-control'; foreground_owner=$false; pending_ui_seen=$false}
        $report.capture_picker_attempts += $attempt
        $button = Until {
            $candidate = Find-PreviewName $root $nativeChoice
            if ($candidate -and $candidate.Current.IsEnabled) { $candidate }
        } 'enabled Windows window picker after the process status check' 12
        $attempt.phase = 'waiting-for-foreground-owner'
        # Focus only the already rooted control. Never activate an arbitrary
        # HWND; the exact visible and enabled Manus owner must be foreground.
        $button.SetFocus()
        [void](Until {
            $attempt.foreground_owner = [ManusWindowPreviewSmokeNative]::IsReadyOwner($app.Id, $owner)
            $attempt.foreground_owner
        } 'exact Manus main window in foreground before opening the picker' 4)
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
    function PreviewOwnedControl([IntPtr]$dialog, [int]$id) {
        $handle = [ManusWindowPreviewSmokeNative]::VerifiedDialogControl($app.Id,$owner,$dialog,$id)
        $control = [Windows.Automation.AutomationElement]::FromHandle($handle)
        if ($null -eq $control -or $control.Current.ProcessId -ne $app.Id -or
            -not $control.Current.IsEnabled -or $control.Current.IsOffscreen) {
            throw 'UI Automation could not verify the visible native picker control.'
        }
        $control
    }
    function PreviewPress([IntPtr]$dialog, [ValidateSet('cancel','no-selection','selected-window','closed-target')][string]$case) {
        $confirm = $case -cne 'cancel'
        $name = if ($confirm) { 'Take one snapshot' } else { 'Cancel' }
        $id = if ($confirm) { 1 } else { 2 }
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
            $list = PreviewList $dialog
            $selected = @((PreviewSelection $list).Current.GetSelection())
            if ($case -ceq 'no-selection') {
                if ($selected.Count -ne 0) { throw 'The picker was not empty at confirmation.' }
            } else {
                if ($selected.Count -ne 1 -or $selected[0].Current.ProcessId -ne $app.Id -or
                    -not [ManusWindowPreviewSmokeNative]::IsFixtureListLabel($selected[0].Current.Name)) {
                    throw 'The exact disposable target was not the sole selection at confirmation.'
                }
                $item = $selected[0].GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern)
                if (-not $item.Current.IsSelected -or $null -eq $item.Current.SelectionContainer -or
                    -not $item.Current.SelectionContainer.Equals($list)) {
                    throw 'The selected fixture was not owned by this verified standard list.'
                }
            }
            $attempt.selection_rechecked = $true
        }
        if (-not [ManusWindowPreviewSmokeNative]::VerifiedButtonLabel($app.Id,$owner,$dialog,$id,$handle)) {
            $attempt.outcome = 'native-button-changed'
            throw 'The exact native button changed before confirmation.'
        }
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
        $list = PreviewOwnedControl $dialog 2001
        $pattern = $null
        $attempt = [ordered]@{native_list_verified=$true;
            uia_type_match=($list.Current.ControlType -eq [Windows.Automation.ControlType]::List);
            uia_selection_pattern=$list.TryGetCurrentPattern([Windows.Automation.SelectionPattern]::Pattern,[ref]$pattern)}
        $report.capture_list_paths += $attempt
        if (-not $attempt.uia_type_match) {
            throw 'The picker window list did not expose a standard accessible List.'
        }
        if (-not $attempt.uia_selection_pattern) {
            throw 'The verified native list did not expose a SelectionPattern.'
        }
        $list
    }
    function PreviewSelection($list) {
        $pattern = $list.GetCurrentPattern([Windows.Automation.SelectionPattern]::Pattern)
        if ($pattern.Current.CanSelectMultiple) { throw 'The native picker list allowed multiple selections.' }
        $pattern
    }
    function PreviewSelectTarget([IntPtr]$dialog) {
        $list = PreviewList $dialog
        $selection = PreviewSelection $list
        if (@($selection.Current.GetSelection()).Count -ne 0) {
            throw 'The native picker preselected a window before explicit choice.'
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
    }
    function PreviewNoFrame {
        if ((Find-PreviewName $root $imageName) -or (Find-PreviewName $root $recognizedName)) {
            throw 'The refused or cancelled capture displayed a snapshot or extracted text.'
        }
    }
    function PreviewReadOcr {
        $label = Find-PreviewName $root $recognizedName
        if ($null -eq $label) { return '' }
        $parts = @()
        try { $parts += $label.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(300) } catch {}
        $condition = [Windows.Automation.PropertyCondition]::new(
            [Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Text)
        foreach ($node in $label.FindAll([Windows.Automation.TreeScope]::Descendants,$condition)) {
            $parts += $node.Current.Name
        }
        $parts -join ' '
    }

    try {
        Press (Button $root 'Window preview')
        $dialog = PreviewDialog 'cancel'
        PreviewPress $dialog 'cancel'
        [void](Until { Find-PreviewName $root 'Window selection cancelled. Nothing was captured.' } 'local cancellation acknowledgement')
        PreviewNoFrame
        Passed 'WGC cancellation did not create an image or text'

        $dialog = PreviewDialog 'no-selection'
        $emptyList = PreviewList $dialog
        $emptySelection = PreviewSelection $emptyList
        if (@($emptySelection.Current.GetSelection()).Count -ne 0) {
            throw 'The native picker opened with an implicit window selection.'
        }
        PreviewPress $dialog 'no-selection'
        [void](Until { Find-PreviewName $root 'No window was selected. Nothing was captured.' } 'explicit no-selection refusal')
        PreviewNoFrame
        Passed 'WGC confirmation with no chosen window was rejected'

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
        [void](Until { Find-PreviewName $root $imageName } 'one resulting snapshot in installed Windows WebView2' 14)
        [void](Until { Find-PreviewName $root 'Snapshot ready. Sharing stopped. Click the image to inspect a frame coordinate.' } 'capture completion status')
        Press (Button $root 'Read English text locally')
        $proof = Until { $text = PreviewReadOcr; if ($text -match 'MANUS\s+TARGET\s+4271') { $text } } 'local OCR from the selected native frame' 23
        if ($proof -match 'DECOY|8036') { throw 'The selected-window frame contained decoy text.' }
        Passed 'WGC read the covered target text, not the topmost decoy text'

        $dialog = PreviewDialog 'closed-target'
        PreviewSelectTarget $dialog
        PreviewNoFrame
        [void]$fixtures.Target.CloseMainWindow()
        if (-not $fixtures.Target.WaitForExit(5000)) { throw 'Fixture target did not close before capture confirmation.' }
        # Same title/content/geometry in a different fixture process must not
        # become the target of a grant the user selected for the old window.
        $replacement = Start-PreviewFixtureProcess 'Target'
        $fixtures.Replacement = $replacement.Process
        if ($fixtures.Replacement.Id -eq $fixtures.Target.Id) {
            throw 'Fixture process identity was not distinct.'
        }
        PreviewPress $dialog 'closed-target'
        [void](Until { Find-PreviewName $root $changedName } 'closed-target refusal after explicit selection' 14)
        PreviewNoFrame
        Passed 'WGC rejected the expired grant and did not capture a similar replacement or the decoy'
        Press (Button $root 'Close preview')
        $report.capture_status='passed'
    } catch {
        if ($report.capture_status -eq 'running') { $report.capture_status='failed' }
        throw
    }
}
