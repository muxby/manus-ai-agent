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
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, EnumerateWindow callback, IntPtr data);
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
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr hwnd);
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

    public sealed class RadioReport {
        public string Outcome;
        public int OwnedChildCount, KnownIdCount, StyledRadioCount, ReadableLabelCount, FixtureMatchCount;
    }

    private static bool IsOwnedDialogChild(int appPid, IntPtr dialog, IntPtr child) {
        uint pid;
        return child != IntPtr.Zero && IsChild(dialog, child) &&
            GetWindowThreadProcessId(child, out pid) != 0 && pid == appPid;
    }

    private static bool IsKnownRadioId(int id) { return id >= 1000 && id < 1020; }

    private static bool IsOwnedRadio(int appPid, IntPtr dialog, int id, IntPtr option) {
        if (!IsKnownRadioId(id) || !IsOwnedDialogChild(appPid, dialog, option) ||
            GetDlgCtrlID(option) != id || Class(option) != "Button" ||
            !IsWindowVisible(option) || !IsWindowEnabled(option))
            return false;
        int type = GetWindowLong(option, -16 /* GWL_STYLE */) & 0xf /* BS_TYPEMASK */;
        return type == 4 /* BS_RADIOBUTTON */ || type == 9 /* BS_AUTORADIOBUTTON */;
    }

    private static string ReadOwnedRadioLabel(int appPid, IntPtr owner, IntPtr dialog, int id, IntPtr option) {
        if (!IsPreviewDialog(appPid, owner, dialog) || !IsOwnedRadio(appPid, dialog, id, option)) return "";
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

    public static RadioReport SelectVerifiedFixtureRadio(int appPid, IntPtr owner, IntPtr dialog) {
        if (!IsPreviewDialog(appPid, owner, dialog))
            throw new InvalidOperationException("The native task dialog is not owned by the exact Manus window.");
        var report = new RadioReport();
        var children = new List<IntPtr>();
        // Task Dialog may place a radio inside another child container. Read
        // only this modal's descendants, not arbitrary or top-level HWNDs.
        bool reachedLimit = false;
        EnumChildWindows(dialog, (candidate, _) => {
            if (children.Count == 128) { reachedLimit = true; return false; }
            children.Add(candidate);
            return true;
        }, IntPtr.Zero);
        if (reachedLimit) { report.Outcome = "native-child-limit"; return report; }
        int targetId = 0;
        var target = IntPtr.Zero;
        var idCounts = new Dictionary<int,int>();
        foreach (var option in children) {
            if (!IsOwnedDialogChild(appPid, dialog, option)) continue;
            report.OwnedChildCount++;
            int id = GetDlgCtrlID(option);
            if (!IsKnownRadioId(id)) continue;
            report.KnownIdCount++;
            int prior;
            idCounts.TryGetValue(id, out prior);
            idCounts[id] = prior + 1;
            if (!IsOwnedRadio(appPid, dialog, id, option)) continue;
            report.StyledRadioCount++;
            string label = ReadOwnedRadioLabel(appPid, owner, dialog, id, option);
            if (label.Length > 0) report.ReadableLabelCount++;
            if (!IsFixtureRadioLabel(label)) continue;
            report.FixtureMatchCount++;
            targetId = id;
            target = option;
        }
        if (report.FixtureMatchCount > 1 || (targetId != 0 && idCounts[targetId] != 1)) {
            report.Outcome = "native-radio-target-ambiguous";
            return report;
        }
        if (targetId == 0) {
            report.Outcome = report.KnownIdCount == 0 ? "native-radio-id-not-exposed" :
                report.StyledRadioCount == 0 ? "native-radio-style-unavailable" :
                report.ReadableLabelCount < report.StyledRadioCount ? "native-radio-label-unavailable" :
                "native-radio-fixture-not-listed";
            return report;
        }
        if (!IsFixtureRadioLabel(ReadOwnedRadioLabel(appPid, owner, dialog, targetId, target))) {
            report.Outcome = "native-radio-target-changed";
            return report;
        }
        SendPreviewMessage(appPid, owner, dialog, 1134 /* TDM_CLICK_RADIO_BUTTON */, targetId, false);
        if (!IsPreviewDialog(appPid, owner, dialog) || !IsOwnedRadio(appPid, dialog, targetId, target)) {
            report.Outcome = "native-radio-target-changed";
            return report;
        }
        UIntPtr state;
        var delivered = SendMessageTimeoutW(target, 0x00f0 /* BM_GETCHECK */, IntPtr.Zero, IntPtr.Zero,
            0x0002 /* SMTO_ABORTIFHUNG */ | 0x0020 /* SMTO_ERRORONEXIT */, 250, out state);
        report.Outcome = delivered != IntPtr.Zero && state.ToUInt64() == 1 /* BST_CHECKED */
            ? "verified-native-radio" : "native-radio-not-checked";
        return report;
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
    function PreviewIsOwnedUiaPath($node, $ancestor, $walker, [int]$limit) {
        for ($depth=0; $depth -le $limit; $depth++) {
            if ($null -eq $node -or $node.Current.ProcessId -ne $app.Id) { return $false }
            if ($node.Equals($ancestor)) { return $true }
            $node = $walker.GetParent($node)
        }
        return $false
    }
    function PreviewSelectTarget([IntPtr]$dialog) {
        if (-not [ManusWindowPreviewSmokeNative]::IsPreviewDialog($app.Id,$owner,$dialog)) {
            throw 'The native task dialog is not owned by the exact Manus window.'
        }
        $element = [Windows.Automation.AutomationElement]::FromHandle($dialog)
        if ($null -eq $element -or $element.Current.ProcessId -ne $app.Id) {
            throw 'UI Automation could not verify the owned native radio belongs to Manus.'
        }
        $attempt = [ordered]@{outcome='reading-owned-uia'; visited=0; radios=0; fixture_labels=0; fixture_radios=0; selectable_owned=0}
        $report.capture_radio_paths += $attempt
        $walker = [Windows.Automation.TreeWalker]::RawViewWalker
        $pending = New-Object 'System.Collections.Generic.Queue[object]'
        $pending.Enqueue($element)
        $fixtureMatches = @()
        while ($pending.Count -gt 0) {
            $parent = $pending.Dequeue()
            $child = $walker.GetFirstChild($parent)
            while ($null -ne $child) {
                if ($attempt.visited -ge 128) {
                    $attempt.outcome = 'uia-child-limit'
                    throw 'Not verified: owned native UI Automation subtree exceeded its bound.'
                }
                $attempt.visited++
                if ($child.Current.ProcessId -eq $app.Id) {
                    $fixtureLabel = [ManusWindowPreviewSmokeNative]::IsFixtureRadioLabel($child.Current.Name)
                    if ($fixtureLabel) {
                        $attempt.fixture_labels++
                        $fixtureMatches += $child
                    }
                    if ($child.Current.ControlType -eq [Windows.Automation.ControlType]::RadioButton) {
                        $attempt.radios++
                        if ($fixtureLabel) { $attempt.fixture_radios++ }
                    }
                    $pending.Enqueue($child)
                }
                $child = $walker.GetNextSibling($child)
            }
        }
        if ($fixtureMatches.Count -gt 1) {
            $attempt.outcome = 'uia-fixture-label-ambiguous'
            throw 'More than one owned UI Automation element matched the disposable target label.'
        }
        if ($fixtureMatches.Count -eq 1) {
            # On Server 2025 the published label can be a text/presentation
            # node, not RadioButton. That node alone grants no input action.
            $anchor = $fixtureMatches[0]
            $attempt.anchor_is_text = $anchor.Current.ControlType -eq [Windows.Automation.ControlType]::Text
            $node = $anchor
            $choices = @()
            for ($depth=0; $depth -le 3; $depth++) {
                if ($null -eq $node -or $node.Equals($element) -or
                    $node.Current.ProcessId -ne $app.Id -or -not $node.Current.IsEnabled -or
                    $node.Current.IsOffscreen) { break }
                $name = $node.Current.Name
                if ($name -and -not [ManusWindowPreviewSmokeNative]::IsFixtureRadioLabel($name)) { break }
                $selection = $null
                if ($node.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern, [ref]$selection)) {
                    $attempt.selectable_owned++
                    $container = $selection.Current.SelectionContainer
                    if (PreviewIsOwnedUiaPath $container $element $walker 12) {
                        $choices += [pscustomobject]@{target=$node; pattern=$selection; depth=$depth}
                    }
                }
                $node = $walker.GetParent($node)
            }
            $attempt.verified_containers = $choices.Count
            if ($choices.Count -gt 1) {
                $attempt.outcome = 'uia-selection-owner-ambiguous'
                throw 'More than one eligible owned selection item covered the disposable target label.'
            }
            if ($choices.Count -eq 1) {
                $choice = $choices[0]
                $target = $choice.target
                $selection = $choice.pattern
                if (-not [ManusWindowPreviewSmokeNative]::IsPreviewDialog($app.Id,$owner,$dialog) -or
                    -not (PreviewIsOwnedUiaPath $anchor $target $walker 3) -or
                    -not (PreviewIsOwnedUiaPath $target $element $walker 12) -or
                    -not (PreviewIsOwnedUiaPath $selection.Current.SelectionContainer $element $walker 12) -or
                    -not [ManusWindowPreviewSmokeNative]::IsFixtureRadioLabel($anchor.Current.Name) -or
                    -not $target.Current.IsEnabled -or $target.Current.IsOffscreen -or
                    ($target.Current.Name -and -not [ManusWindowPreviewSmokeNative]::IsFixtureRadioLabel($target.Current.Name))) {
                    $attempt.outcome = 'uia-selection-owner-changed'
                    throw 'The owned fixture label or its selection item changed before selection.'
                }
                $attempt.selection_depth = $choice.depth
                $selection.Select()
                [void](Until {
                    [ManusWindowPreviewSmokeNative]::IsPreviewDialog($app.Id,$owner,$dialog) -and
                        (PreviewIsOwnedUiaPath $anchor $target $walker 3) -and $selection.Current.IsSelected
                } 'selected native UI Automation item for the exact disposable target' 6)
                $attempt.outcome = 'verified-uia-selection-item'
                return
            }
            $attempt.uia_block = if ($attempt.selectable_owned -eq 0) { 'no-selection-item-pattern' }
                else { 'selection-container-not-owned' }
        }
        $nativeProof = [ManusWindowPreviewSmokeNative]::SelectVerifiedFixtureRadio($app.Id,$owner,$dialog)
        $attempt.native_children = $nativeProof.OwnedChildCount
        $attempt.native_known_ids = $nativeProof.KnownIdCount
        $attempt.native_styled_radios = $nativeProof.StyledRadioCount
        $attempt.native_readable_labels = $nativeProof.ReadableLabelCount
        $attempt.native_fixture_matches = $nativeProof.FixtureMatchCount
        $attempt.native_outcome = $nativeProof.Outcome
        if ($nativeProof.Outcome -cne 'verified-native-radio' -and $attempt.uia_block) {
            $attempt.outcome = $attempt.uia_block
            throw ('Not verified: exact owned fixture label has no verifiable selection owner (' + $attempt.uia_block + ').')
        }
        $attempt.outcome = $nativeProof.Outcome
        if ($nativeProof.Outcome -cne 'verified-native-radio') {
            throw ('Not verified: disposable target radio could not be selected (' + $nativeProof.Outcome + ').')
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
