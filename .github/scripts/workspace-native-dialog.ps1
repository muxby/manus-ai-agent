[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateRange(1, 2147483647)][int]$OwnerPid,
    [Parameter(Mandatory)][string]$InstalledExe,
    [Parameter(Mandatory)][ValidateSet('pick', 'pick-read', 'yes', 'no', 'assert-none')][string]$Action,
    [long]$OwnerHwnd = 0,
    [string]$EvidencePath = '',
    [string]$Target,
    [string]$Text,
    [ValidateSet('none','absent','baseline')][string]$ExpectedFileState = 'none',
    [string]$BaselineBase64 = ''
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'This native UI test only runs on a disposable GitHub-hosted Windows runner.'
}
$cmp = [StringComparison]::OrdinalIgnoreCase
$runnerRoot = [IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\')
# Optional diagnostic file is a fresh GUID name only in the caller's isolated
# hosted test directory. Never emit raw titles, handles, targets or content.
if ($EvidencePath) {
    $EvidencePath = [IO.Path]::GetFullPath($EvidencePath)
    $evidenceParent = [IO.Path]::GetDirectoryName($EvidencePath)
    if (-not [string]::Equals([IO.Path]::GetDirectoryName($evidenceParent),$runnerRoot,$cmp) -or
        (Split-Path -Leaf $evidenceParent) -cnotmatch '^manus-native-[a-f0-9]+$' -or
        (Split-Path -Leaf $EvidencePath) -cnotmatch '^dialog-evidence-[a-f0-9]{32}\.json$' -or
        -not (Test-Path -LiteralPath $evidenceParent -PathType Container) -or
        ((Get-Item -LiteralPath $evidenceParent).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Test-Path -LiteralPath $EvidencePath)) { throw 'Invalid isolated native dialog evidence destination.' }
}
$diag = [ordered]@{action=$Action; status='running'; phase='initialize'; main_verified=$false;
    native_dialog_verified=$false; native_foreground_exact=$false; uia_root_exact=$false; uia_title_exact=$false;
    field_anchors=0; field_candidates=0; field_nested_edit=$false; field_actionable=$false; field_value_exact=$false;
    button_candidates=0; button_actionable=$false; button_invoked=$false; dialog_dismissed=$false;
    confirmation_text_exact=$false; file_boundary_exact=$false; transient_unavailable=0}
function Save-Probe { if ($EvidencePath) { $diag | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $EvidencePath -Encoding UTF8 } }
function Stage([string]$name) { $diag.phase=$name; Save-Probe }
$pick = 'Choose a folder for new Manus text files'
$confirm = 'Confirm new text file in Manus'
try {
    Stage 'load-native-probe'
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    Add-Type -Path (Join-Path $PSScriptRoot 'windows-owned-dialog.cs')
    $ae = [System.Windows.Automation.AutomationElement]
    $scope = [System.Windows.Automation.TreeScope]
    $ct = [System.Windows.Automation.ControlType]
    Stage 'verify-original-main'
    $expectedExe = [IO.Path]::GetFullPath($InstalledExe)
    $app = Get-Process -Id $OwnerPid
    if (-not [string]::Equals([IO.Path]::GetFullPath($app.Path), $expectedExe, $cmp)) {
        throw 'Native app PID does not match the installed executable.'
    }
    # The native workspace harness passes the HWND proven at startup. Other
    # callers may only use the app's exact ownerless MainWindowHandle.
    $mainHwnd = if ($OwnerHwnd -ne 0) {[IntPtr]$OwnerHwnd} else {$app.MainWindowHandle}
    $diag.main_verified = [ManusOwnedDialogProbe]::VerifyMain($mainHwnd,[uint32]$OwnerPid)
    if (!$diag.main_verified) { throw 'Original installed main HWND not verified.' }
    $deadline = [DateTime]::UtcNow.AddSeconds(21)
    function Condition($Property, $Value) {
        [System.Windows.Automation.PropertyCondition]::new($Property, $Value)
    }
    function Unique($Items) {
        $values = @($Items | Where-Object { $null -ne $_ })
        if ($values.Count -gt 1) { throw 'Ambiguous native control; no action was taken.' }
        if ($values.Count -eq 1) { return $values[0] }
    }
    function Wait-Control([scriptblock]$Probe) {
        do {
            try {
                $value = & $Probe
                if ($null -ne $value) { return $value }
            } catch [Windows.Automation.ElementNotAvailableException] {
                $diag.transient_unavailable++
            } catch [Runtime.InteropServices.COMException] {
                $diag.transient_unavailable++
            }
            Start-Sleep -Milliseconds 180
        } while ([DateTime]::UtcNow -lt $deadline)
        throw 'The expected app-owned dialog or control was not available.'
    }
    function Inspect-Native([string]$Title) {
        $native = [ManusOwnedDialogProbe]::Probe($mainHwnd,[uint32]$OwnerPid,$Title)
        if (!$native.MainVerified) { throw 'Original installed main HWND no longer verified.' }
        $diag.native = [ordered]@{main_enabled=[bool]$native.MainEnabled;
            title_in_process=[int]$native.TitleInProcess; direct_owned=[int]$native.DirectOwned;
            owned_dialog_class=[int]$native.OwnedDialogClass; owned_visible_dialog=[int]$native.OwnedVisibleDialog;
            owned_exact_title=[int]$native.OwnedExactTitle; exact_visible_matches=[int]$native.ExactVisibleMatches;
            foreground_exact=[bool]$native.ForegroundExact}
        if ($native.ExactVisibleMatches -gt 1) { throw 'Ambiguous exact native dialog.' }
        $native
    }
    function Verify-DialogRoot($Dialog,[IntPtr]$Handle,[string]$Title) {
        $info = $Dialog.Current
        $diag.uia_title_exact = $info.Name -ceq $Title
        # Win32 has already verified the exact title, #32770 class, top-level
        # visibility, direct owner and installed PID. UIA's root may be named
        # differently; it must be the same actual native dialog HWND and PID.
        $diag.uia_root_exact = $info.ProcessId -eq $OwnerPid -and
            ([IntPtr]$info.NativeWindowHandle -eq $Handle) -and $info.ControlType -eq $ct::Window -and -not $info.IsOffscreen
        $diag.uia_root_exact
    }
    function Owned-Dialog([string]$Title) {
        Stage 'wait-native-dialog'
        Wait-Control {
            $native = Inspect-Native $Title
            if ($native.ExactVisibleMatches -ne 1 -or !$native.ForegroundExact) { return }
            $diag.native_dialog_verified = $true
            $diag.native_foreground_exact = $true
            $candidate = [Windows.Automation.AutomationElement]::FromHandle($native.Match)
            if (Verify-DialogRoot $candidate $native.Match $Title) { $candidate }
        }
    }
    function Assert-Dialog($Dialog,[string]$Title) {
        $native = Inspect-Native $Title
        if ($native.ExactVisibleMatches -ne 1 -or !$native.ForegroundExact -or
            -not (Verify-DialogRoot $Dialog $native.Match $Title)) {
            throw 'Exact foreground native dialog changed before action.'
        }
    }
    function Find-PathEdit($Dialog) {
        # Windows Common Item Dialog exposes the filename/folder field at
        # exact AutomationId 1148; on some layouts this is a ComboBox containing
        # the single actual Edit. No arbitrary edit, focus or key fallback.
        $anchorCondition = [Windows.Automation.AndCondition]::new([Windows.Automation.Condition[]]@(
            (Condition $ae::AutomationIdProperty '1148'), (Condition $ae::ProcessIdProperty $OwnerPid)))
        $anchors = @($Dialog.FindAll($scope::Descendants,$anchorCondition))
        $diag.field_anchors = $anchors.Count
        $edits = @{}
        foreach ($anchor in $anchors) {
            if ($anchor.Current.ControlType -eq $ct::Edit) {
                $edits[($anchor.GetRuntimeId() -join ':')] = $anchor
            } elseif ($anchor.Current.ControlType -eq $ct::ComboBox) {
                $condition = [Windows.Automation.AndCondition]::new([Windows.Automation.Condition[]]@(
                    (Condition $ae::ControlTypeProperty $ct::Edit), (Condition $ae::ProcessIdProperty $OwnerPid)))
                foreach ($child in $anchor.FindAll($scope::Descendants,$condition)) {
                    $edits[($child.GetRuntimeId() -join ':')] = $child
                    $diag.field_nested_edit = $true
                }
            }
        }
        $diag.field_candidates = $edits.Count
        $edit = Unique $edits.Values
        if (!$edit -or $edit.Current.IsOffscreen -or -not $edit.Current.IsEnabled -or $edit.Current.IsPassword) { return }
        $pattern = $null
        if ($edit.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -and !$pattern.Current.IsReadOnly) {
            $diag.field_actionable = $true
            $edit
        }
    }
    function Test-ConfirmationText($Dialog) {
        $textNodes = $Dialog.FindAll($scope::Descendants, (Condition $ae::ControlTypeProperty $ct::Text))
        foreach ($node in $textNodes) {
            if ($node.Current.ProcessId -ne $OwnerPid -or $node.Current.IsOffscreen) { continue }
            $lines = $node.Current.Name -split "\r?\n"
            $hasTarget = $false
            foreach ($line in $lines) {
                if ([string]::Equals(($line -replace '^\\\\\?\\', ''), $Target, $cmp)) { $hasTarget = $true }
            }
            if (-not $hasTarget) { continue }
            $matchesText = $true
            foreach ($line in ($Text -split "\r?\n" | Where-Object { $_ })) {
                if ($lines -cnotcontains $line) { $matchesText = $false }
            }
            if ($matchesText) { return $true }
        }
        return $false
    }
    function Assert-FileBoundary {
        # Check actual disk state at OS consent boundary, not before opening it.
        $diag.file_boundary_exact = $false
        if ($ExpectedFileState -eq 'absent' -and (Test-Path -LiteralPath $Target)) {
            throw 'The target appeared before native consent.'
        }
        if ($ExpectedFileState -eq 'baseline') {
            if (-not (Test-Path -LiteralPath $Target -PathType Leaf) -or
                ((Get-Item -LiteralPath $Target).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
                [Convert]::ToBase64String([IO.File]::ReadAllBytes($Target)) -cne $BaselineBase64) {
                throw 'The existing target changed before native consent.'
            }
        }
        $diag.file_boundary_exact = $true
    }
    function Invoke-OwnedButton($Dialog,[string]$Title,[string]$Name) {
        Stage 'wait-exact-button'
        $condition = [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@(
            (Condition $ae::NameProperty $Name), (Condition $ae::ControlTypeProperty $ct::Button),
            (Condition $ae::ProcessIdProperty $OwnerPid)))
        $button = Wait-Control {
            Assert-Dialog $Dialog $Title
            $items = @($Dialog.FindAll($scope::Descendants,$condition) | Where-Object { $_.Current.Name -ceq $Name })
            $diag.button_candidates = $items.Count
            $candidate = Unique $items
            if ($candidate -and !$candidate.Current.IsOffscreen -and $candidate.Current.IsEnabled) { $candidate }
        }
        $diag.button_actionable = $true
        Stage 'invoke-exact-button'
        Assert-Dialog $Dialog $Title
        if ($button.Current.IsOffscreen -or -not $button.Current.IsEnabled -or $button.Current.Name -cne $Name -or
            $button.Current.ProcessId -ne $OwnerPid -or $button.Current.ControlType -ne $ct::Button) {
            throw 'Native button changed before action.'
        }
        # Recheck the actual field or the complete native consent content and
        # physical file state at the action boundary; no prior UI snapshot is
        # sufficient to authorize a different action.
        if ($Action -in @('pick','pick-read')) {
            $current = Find-PathEdit $Dialog
            $diag.field_value_exact = $current -and [string]::Equals($current.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value,$Target,$cmp)
            if (!$diag.field_value_exact) { throw 'Exact folder field changed before selection.' }
        } else {
            $diag.confirmation_text_exact = Test-ConfirmationText $Dialog
            if (!$diag.confirmation_text_exact) { throw 'Exact native confirmation content changed before action.' }
            Assert-FileBoundary
        }
        $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
        $diag.button_invoked = $true
        Stage 'wait-native-dismissal'
        [void](Wait-Control {
            $native = Inspect-Native $Title
            if ($native.ExactVisibleMatches -eq 0 -and $native.OwnedVisibleDialog -eq 0) { $true }
        })
        $diag.dialog_dismissed = $true
    }
    if ($Action -eq 'assert-none') {
        Stage 'assert-no-owned-dialog'
        foreach ($title in @($pick,$confirm,'Select Folder')) {
            $native = Inspect-Native $title
            if ($native.TitleInProcess -gt 0 -or $native.OwnedVisibleDialog -gt 0) { throw 'Unexpected app-owned native dialog.' }
        }
        $diag.status='passed'; Stage 'complete'; exit 0
    }
    Stage 'validate-synthetic-target'
    $Target = [IO.Path]::GetFullPath($Target)
    $runnerTemp = $runnerRoot + '\'
    $folder = if ($Action -in @('pick','pick-read')) { $Target } else { [IO.Path]::GetDirectoryName($Target) }
    if (-not $folder.StartsWith($runnerTemp, $cmp) -or
        (Split-Path -Path $folder -Leaf) -cnotmatch '^manus-workspace-output-[a-z0-9_]+$' -or
        -not (Test-Path -LiteralPath $folder -PathType Container) -or
        ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Native test target was outside its disposable runner folder.'
    }
    if ($Action -in @('pick','pick-read')) {
        $title = if ($Action -eq 'pick') { $pick } else { 'Select Folder' }
        $dialog = Owned-Dialog $title
        Stage 'wait-exact-path-field'
        $edit = Wait-Control { Assert-Dialog $dialog $title; Find-PathEdit $dialog }
        Stage 'set-exact-path-field'
        Assert-Dialog $dialog $title
        $value = $edit.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
        $value.SetValue($Target)
        Stage 'verify-exact-path-field'
        [void](Wait-Control {
            Assert-Dialog $dialog $title
            $current = Find-PathEdit $dialog
            if ($current -and [string]::Equals($current.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value,$Target,$cmp)) { $true }
        })
        $diag.field_value_exact = $true
        Invoke-OwnedButton $dialog $title 'Select Folder'
        $diag.status='passed'; Stage 'complete'; exit 0
    }
    $dialog = Owned-Dialog $confirm
    Stage 'verify-exact-confirmation-text'
    [void](Wait-Control { Assert-Dialog $dialog $confirm; if (Test-ConfirmationText $dialog) { $true } })
    $diag.confirmation_text_exact = $true
    Stage 'verify-file-at-native-boundary'
    Assert-FileBoundary
    Invoke-OwnedButton $dialog $confirm $(if ($Action -eq 'yes') { 'Yes' } else { 'No' })
    $diag.status='passed'; Stage 'complete'
} catch {
    $diag.status='not-verified'
    $diag.failure_type=$_.Exception.GetType().FullName
    throw 'Owned native dialog acceptance not verified.'
} finally { Save-Probe }
