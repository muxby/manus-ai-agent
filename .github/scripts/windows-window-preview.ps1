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

    public static IntPtr[] OwnedDialogs(int appPid, IntPtr owner) {
        var windows = new List<IntPtr>();
        using (var app = Process.GetProcessById(appPid)) {
            foreach (ProcessThread thread in app.Threads) {
                EnumThreadWindows((uint)thread.Id, (hwnd, _) => {
                    uint pid;
                    GetWindowThreadProcessId(hwnd, out pid);
                    if (pid == appPid && IsWindowVisible(hwnd) && GetWindow(hwnd, 4 /* GW_OWNER */) == owner)
                        windows.Add(hwnd);
                    return true;
                }, IntPtr.Zero);
            }
        }
        return windows.ToArray();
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
    $nativeChoice = 'Choose a Windows window (11 24H2+)'
    $imageName = 'Local snapshot of the chosen window'
    $recognizedName = 'Recognized window text'
    $changedName = 'That window closed, moved, or changed. Choose it again while it is visible.'
    $unsupportedName = 'Native capture needs Windows 11 24H2 or newer and a graphics session that supports single-window sharing.'

    function PreviewDialog {
        $button = Button $root $nativeChoice
        $button.SetFocus() # UIA for this one owned button; no pointer, keystrokes or global injection.
        Press $button
        Until {
            if (Find-PreviewName $root $unsupportedName) {
                $report.capture_status = 'blocked: interactive WGC is unavailable on this hosted image'
                throw $unsupportedName
            }
            foreach ($handle in [ManusWindowPreviewSmokeNative]::OwnedDialogs($app.Id, $owner)) {
                $element = [Windows.Automation.AutomationElement]::FromHandle($handle)
                # The label is a known constant from the native preview implementation.
                if ($element.Current.ProcessId -eq $app.Id -and $element.Current.Name -like 'Manus*Windows window preview') {
                    return $element
                }
            }
        } 'owned native consent dialog (or explicit unsupported result)' 14
    }
    function PreviewSelectTarget($dialog) {
        $condition = [Windows.Automation.PropertyCondition]::new(
            [Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::RadioButton)
        $radio = Until {
            foreach ($row in $dialog.FindAll([Windows.Automation.TreeScope]::Descendants,$condition)) {
                if ($row.Current.Name -like 'MANUS WGC FIXTURE TARGET (*') { return $row }
            }
        } 'radio option for the exact disposable target' 6
        $radio.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select()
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
        $dialog = PreviewDialog
        Press (Button $dialog 'Cancel')
        [void](Until { Find-PreviewName $root 'Window selection cancelled. Nothing was captured.' } 'local cancellation acknowledgement')
        PreviewNoFrame
        Passed 'WGC cancellation did not create an image or text'

        $dialog = PreviewDialog
        Press (Button $dialog 'Take one snapshot')
        [void](Until { Find-PreviewName $root 'No window was selected. Nothing was captured.' } 'explicit no-selection refusal')
        PreviewNoFrame
        Passed 'WGC confirmation with no chosen window was rejected'

        if (-not [ManusWindowPreviewSmokeNative]::DecoyCoversTarget($fixtures.TargetHandle,$fixtures.DecoyHandle)) {
            throw 'Cannot prove target is covered by the disposable decoy before capture.'
        }
        $dialog = PreviewDialog
        PreviewSelectTarget $dialog
        if (-not [ManusWindowPreviewSmokeNative]::DecoyCoversTarget($fixtures.TargetHandle,$fixtures.DecoyHandle)) {
            throw 'The target was no longer occluded at capture confirmation.'
        }
        Press (Button $dialog 'Take one snapshot')
        [void](Until { Find-PreviewName $root $imageName } 'one resulting snapshot in installed Windows WebView2' 14)
        [void](Until { Find-PreviewName $root 'Snapshot ready. Sharing stopped. Click the image to inspect a frame coordinate.' } 'capture completion status')
        Press (Button $root 'Read English text locally')
        $proof = Until { $text = PreviewReadOcr; if ($text -match 'MANUS\s+TARGET\s+4271') { $text } } 'local OCR from the selected native frame' 23
        if ($proof -match 'DECOY|8036') { throw 'The selected-window frame contained decoy text.' }
        Passed 'WGC read the covered target text, not the topmost decoy text'

        $dialog = PreviewDialog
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
        Press (Button $dialog 'Take one snapshot')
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
