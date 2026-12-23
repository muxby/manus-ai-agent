# Dot-sourced from windows-startup.ps1 ONLY on request in the hosted Windows
# preview test. This file does not grant capture, handle screenshots, use CDP,
# submit a task, inject input, or enumerate windows outside the app process.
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
    [DllImport("user32.dll")] private static extern uint IsDlgButtonChecked(IntPtr hwnd, int id);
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

    public static void ActivatePreviewButton(int appPid, IntPtr owner, IntPtr dialog, bool confirm) {
        // The only allowed controls are IDCANCEL and the fixed application
        // confirm button from TaskDialogIndirect. No pointer payloads or input.
        SendPreviewMessage(appPid, owner, dialog, 1126 /* TDM_CLICK_BUTTON */,
            confirm ? 100 : 2, true);
    }

    public static bool IsFixtureRadioLabel(string label) {
        return label != null && label.Length < 260 && Regex.IsMatch(label,
            @"\AMANUS WGC FIXTURE TARGET\s{1,3}\([0-9]{1,5} \u00d7 [0-9]{1,5}, position -?[0-9]{1,10}, -?[0-9]{1,10}\)\z",
            RegexOptions.CultureInvariant);
    }

    private static bool IsOwnedRadio(int appPid, IntPtr dialog, int id, IntPtr option) {
        uint pid;
        if (id < 1000 || id >= 1020 || option == IntPtr.Zero || !IsChild(dialog, option) ||
            GetWindowThreadProcessId(option, out pid) == 0 || pid != appPid || Class(option) != "Button" ||
            !IsWindowVisible(option) || !IsWindowEnabled(option))
            return false;
        int type = GetWindowLong(option, -16 /* GWL_STYLE */) & 0xf /* BS_TYPEMASK */;
        return type == 4 /* BS_RADIOBUTTON */ || type == 9 /* BS_AUTORADIOBUTTON */;
    }

    private static string ReadOwnedRadioLabel(int appPid, IntPtr owner, IntPtr dialog, int id, IntPtr option) {
        if (!IsPreviewDialog(appPid, owner, dialog) || GetDlgItem(dialog, id) != option ||
            !IsOwnedRadio(appPid, dialog, id, option))
            return "";
        // GetWindowTextW cannot read a child control in another process.
        // Read the bounded label only on this verified hosted fixture dialog.
        const int capacity = 260;
        var label = new StringBuilder(capacity);
        UIntPtr length;
        var delivered = SendGetTextTimeout(option, 0x000d /* WM_GETTEXT */, new IntPtr(capacity), label,
            0x0002 /* SMTO_ABORTIFHUNG */ | 0x0020 /* SMTO_ERRORONEXIT */, 250, out length);
        return delivered != IntPtr.Zero && length.ToUInt64() > 0 && length.ToUInt64() < capacity
            ? label.ToString() : "";
    }

    public static string SelectVerifiedFixtureRadio(int appPid, IntPtr owner, IntPtr dialog) {
        if (!IsPreviewDialog(appPid, owner, dialog))
            throw new InvalidOperationException("The native task dialog is not owned by the exact Manus window.");
        int targetId = 0, candidates = 0, readable = 0;
        var target = IntPtr.Zero;
        for (int id = 1000; id < 1020; id++) {
            var option = GetDlgItem(dialog, id);
            if (!IsOwnedRadio(appPid, dialog, id, option)) continue;
            candidates++;
            string text = ReadOwnedRadioLabel(appPid, owner, dialog, id, option);
            if (text.Length > 0) readable++;
            if (!IsFixtureRadioLabel(text)) continue;
            if (targetId != 0)
                throw new InvalidOperationException("More than one radio matched the disposable target.");
            targetId = id;
            target = option;
        }
        if (targetId == 0) {
            if (candidates == 0) return "native-radio-control-not-available";
            if (readable < candidates) return "native-radio-label-unavailable";
            return "native-radio-fixture-not-listed";
        }
        if (!IsFixtureRadioLabel(ReadOwnedRadioLabel(appPid, owner, dialog, targetId, target)))
            return "native-radio-target-changed";
        SendPreviewMessage(appPid, owner, dialog, 1134 /* TDM_CLICK_RADIO_BUTTON */, targetId, false);
        if (!IsPreviewDialog(appPid, owner, dialog) || GetDlgItem(dialog, targetId) != target ||
            !IsOwnedRadio(appPid, dialog, targetId, target))
            return "native-radio-target-changed";
        return IsDlgButtonChecked(dialog, targetId) == 1 ? "verified-native-radio" : "native-radio-not-checked";
    }

    private static void SendPreviewMessage(
        int appPid, IntPtr owner, IntPtr dialog, uint message, int id, bool closesDialog) {
        if (!IsPreviewDialog(appPid, owner, dialog))
            throw new InvalidOperationException("The native task dialog is not owned by the exact Manus window.");
        UIntPtr ignored;
        var delivered = SendMessageTimeoutW(dialog, message, new IntPtr(id), IntPtr.Zero,
            0x0002 /* SMTO_ABORTIFHUNG */ | 0x0020 /* SMTO_ERRORONEXIT */, 3000, out ignored);
        // Closing buttons can destroy the dialog while replying. The caller
        // still has to prove the expected status in the actual app.
        if (delivered == IntPtr.Zero && (!closesDialog || IsWindow(dialog)))
            throw new InvalidOperationException("The owned native task dialog did not handle the expected control.");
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
    $report.capture_method = 'app-owned Windows modal UIA; real WGC snapshot; packaged local English OCR'
    $report.capture_picker_attempts = @()
    $report.capture_radio_paths = @()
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
    function PreviewPress([IntPtr]$dialog, [bool]$confirm) {
        [ManusWindowPreviewSmokeNative]::ActivatePreviewButton($app.Id,$owner,$dialog,$confirm)
    }
    function PreviewSelectTarget([IntPtr]$dialog) {
        if (-not [ManusWindowPreviewSmokeNative]::IsPreviewDialog($app.Id,$owner,$dialog)) {
            throw 'The native task dialog is not owned by the exact Manus window.'
        }
        $element = [Windows.Automation.AutomationElement]::FromHandle($dialog)
        if ($null -eq $element -or $element.Current.ProcessId -ne $app.Id) {
            throw 'UI Automation could not verify the owned native radio belongs to Manus.'
        }
        $condition = [Windows.Automation.PropertyCondition]::new(
            [Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::RadioButton)
        $rows = @($element.FindAll([Windows.Automation.TreeScope]::Descendants,$condition) |
            Where-Object { $_.Current.ProcessId -eq $app.Id -and $_.Current.IsEnabled -and
                [ManusWindowPreviewSmokeNative]::IsFixtureRadioLabel($_.Current.Name) })
        if ($rows.Count -gt 1) { throw 'More than one UIA radio matched the disposable target.' }
        if ($rows.Count -eq 1) {
            $selection = $null
            if ($rows[0].TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern, [ref]$selection)) {
                $selection.Select()
                [void](Until { $selection.Current.IsSelected } 'selected native UIA radio for the disposable target' 6)
                $report.capture_radio_paths += 'verified-uia-radio'
                return
            }
        }
        # When UIA cannot provide selection, use exact native child control
        # text plus checked state in the same already verified modal. Never
        # guess a radio ID or address an unrelated desktop window.
        $result = [ManusWindowPreviewSmokeNative]::SelectVerifiedFixtureRadio($app.Id,$owner,$dialog)
        $report.capture_radio_paths += $result
        if ($result -cne 'verified-native-radio') {
            throw ('Not verified: disposable target radio could not be selected (' + $result + ').')
        }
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
        PreviewPress $dialog $false
        [void](Until { Find-PreviewName $root 'Window selection cancelled. Nothing was captured.' } 'local cancellation acknowledgement')
        PreviewNoFrame
        Passed 'WGC cancellation did not create an image or text'

        $dialog = PreviewDialog 'no-selection'
        PreviewPress $dialog $true
        [void](Until { Find-PreviewName $root 'No window was selected. Nothing was captured.' } 'explicit no-selection refusal')
        PreviewNoFrame
        Passed 'WGC confirmation with no chosen window was rejected'

        if (-not [ManusWindowPreviewSmokeNative]::DecoyCoversTarget($fixtures.TargetHandle,$fixtures.DecoyHandle)) {
            throw 'Cannot prove target is covered by the disposable decoy before capture.'
        }
        $dialog = PreviewDialog 'selected-window'
        PreviewSelectTarget $dialog
        if (-not [ManusWindowPreviewSmokeNative]::DecoyCoversTarget($fixtures.TargetHandle,$fixtures.DecoyHandle)) {
            throw 'The target was no longer occluded at capture confirmation.'
        }
        PreviewPress $dialog $true
        [void](Until { Find-PreviewName $root $imageName } 'one resulting snapshot in installed Windows WebView2' 14)
        [void](Until { Find-PreviewName $root 'Snapshot ready. Sharing stopped. Click the image to inspect a frame coordinate.' } 'capture completion status')
        Press (Button $root 'Read English text locally')
        $proof = Until { $text = PreviewReadOcr; if ($text -match 'MANUS\s+TARGET\s+4271') { $text } } 'local OCR from the selected native frame' 23
        if ($proof -match 'DECOY|8036') { throw 'The selected-window frame contained decoy text.' }
        Passed 'WGC read the covered target text, not the topmost decoy text'

        $dialog = PreviewDialog 'closed-target'
        PreviewSelectTarget $dialog
        [void]$fixtures.Target.CloseMainWindow()
        if (-not $fixtures.Target.WaitForExit(5000)) { throw 'Fixture target did not close before capture confirmation.' }
        # Same title/content/geometry in a different fixture process must not
        # become the target of a grant the user selected for the old window.
        $replacement = Start-PreviewFixtureProcess 'Target'
        $fixtures.Replacement = $replacement.Process
        if ($fixtures.Replacement.Id -eq $fixtures.Target.Id) {
            throw 'Fixture process identity was not distinct.'
        }
        PreviewPress $dialog $true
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
