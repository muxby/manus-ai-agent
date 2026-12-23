[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateRange(1, 2147483647)][int]$OwnerPid,
    [Parameter(Mandatory)][string]$InstalledExe,
    [Parameter(Mandatory)][ValidateSet('pick', 'pick-read', 'yes', 'no', 'assert-none')][string]$Action,
    [string]$Target,
    [string]$Text,
    [ValidateSet('none','absent','baseline')][string]$ExpectedFileState = 'none',
    [string]$BaselineBase64 = ''
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'This native UI test only runs on a disposable GitHub-hosted Windows runner.'
}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class ManusWorkspaceSmokeOwner {
    [DllImport("user32.dll")]
    public static extern IntPtr GetWindow(IntPtr window, uint command);
}
'@

$cmp = [StringComparison]::OrdinalIgnoreCase
$expectedExe = [System.IO.Path]::GetFullPath($InstalledExe)
$app = Get-Process -Id $OwnerPid
if (-not [string]::Equals([System.IO.Path]::GetFullPath($app.Path), $expectedExe, $cmp)) {
    throw 'Native app PID does not match the installed executable.'
}
$pick = 'Choose a folder for new Manus text files'
$confirm = 'Confirm new text file in Manus'
$desktop = [System.Windows.Automation.AutomationElement]::RootElement
$ae = [System.Windows.Automation.AutomationElement]
$scope = [System.Windows.Automation.TreeScope]
$ct = [System.Windows.Automation.ControlType]
function Condition($Property, $Value) {
    [System.Windows.Automation.PropertyCondition]::new($Property, $Value)
}
function Unique($Items) {
    $values = @($Items | Where-Object { $null -ne $_ })
    if ($values.Count -gt 1) { throw 'Ambiguous native control; no action was taken.' }
    if ($values.Count -eq 1) { return $values[0] }
}
function Find-Window([string]$Title) {
    $condition = [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@(
        (Condition $ae::ProcessIdProperty $OwnerPid)
        (Condition $ae::NameProperty $Title)
        (Condition $ae::ControlTypeProperty $ct::Window)
    ))
    Unique ($desktop.FindAll($scope::Children, $condition))
}
function Wait-Control([scriptblock]$Probe) {
    $until = [DateTime]::UtcNow.AddSeconds(18)
    do {
        $value = & $Probe
        if ($null -ne $value) { return $value }
        Start-Sleep -Milliseconds 180
    } while ([DateTime]::UtcNow -lt $until)
    throw 'The expected app-owned dialog or control was not available.'
}
function Owned-Dialog([string]$Title) {
    $main = Wait-Control { Find-Window 'Manus Agent' }
    $dialog = Wait-Control { Find-Window $Title }
    $mainHwnd = [IntPtr]$main.Current.NativeWindowHandle
    $childHwnd = [IntPtr]$dialog.Current.NativeWindowHandle
    if ($mainHwnd -eq [IntPtr]::Zero -or $childHwnd -eq [IntPtr]::Zero -or
        [ManusWorkspaceSmokeOwner]::GetWindow($childHwnd, 4) -ne $mainHwnd) {
        throw 'The native dialog was not owned by the Manus main HWND.'
    }
    return $dialog
}
function Invoke-OwnedButton($Dialog, [string]$Name) {
    $condition = [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@(
        (Condition $ae::NameProperty $Name)
        (Condition $ae::ControlTypeProperty $ct::Button)
        (Condition $ae::ProcessIdProperty $OwnerPid)
    ))
    $button = Wait-Control { Unique ($Dialog.FindAll($scope::Descendants, $condition)) }
    if ($button.Current.IsOffscreen -or -not $button.Current.IsEnabled) {
        throw 'The expected native button is not actionable.'
    }
    $pattern = $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $pattern.Invoke()
}
if ($Action -eq 'assert-none') {
    if ((Find-Window $pick) -or (Find-Window $confirm) -or (Find-Window 'Select Folder')) { throw 'Unexpected owned Manus dialog.' }
    exit 0
}

$Target = [System.IO.Path]::GetFullPath($Target)
$runnerTemp = [System.IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\') + '\'
$folder = if ($Action -in @('pick','pick-read')) { $Target } else { [System.IO.Path]::GetDirectoryName($Target) }
if (-not $folder.StartsWith($runnerTemp, $cmp) -or
    (Split-Path -Path $folder -Leaf) -cnotmatch '^manus-workspace-output-[a-z0-9_]+$' -or
    -not (Test-Path -LiteralPath $folder -PathType Container) -or
    ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Native test target was outside its disposable runner folder.'
}
if ($Action -in @('pick','pick-read')) {
    # The WebView2 HTML directory chooser is a distinct native dialog. Only
    # operate on a matching, proven app-owned HWND. Unknown variants fail.
    $dialog = Owned-Dialog $(if ($Action -eq 'pick') { $pick } else { 'Select Folder' })
    # The standard Common Item Dialog's file-name Edit control. Refuse if the
    # known automation selector is absent instead of sending keys to a window.
    $editCondition = [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@(
        (Condition $ae::AutomationIdProperty '1148')
        (Condition $ae::ControlTypeProperty $ct::Edit)
        (Condition $ae::ProcessIdProperty $OwnerPid)
    ))
    $edit = Wait-Control { Unique ($dialog.FindAll($scope::Descendants, $editCondition)) }
    if ($edit.Current.IsOffscreen -or -not $edit.Current.IsEnabled) { throw 'Owned path field was not actionable.' }
    $value = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    $value.SetValue($Target)
    if (-not [string]::Equals($value.Current.Value, $Target, $cmp)) { throw 'Owned path entry did not retain the requested folder.' }
    Invoke-OwnedButton $dialog 'Select Folder'
    exit 0
}
$dialog = Owned-Dialog $confirm
$textNodes = $dialog.FindAll($scope::Descendants, (Condition $ae::ControlTypeProperty $ct::Text))
$matched = $false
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
    if ($matchesText) { $matched = $true }
}
if (-not $matched) { throw 'Native confirmation did not show the expected exact destination and text.' }
# Check at the actual OS consent boundary, not merely before opening it.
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
Invoke-OwnedButton $dialog $(if ($Action -eq 'yes') { 'Yes' } else { 'No' })
