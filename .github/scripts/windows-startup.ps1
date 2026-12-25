# Requires Windows PowerShell 5.1 (UIAutomationClient) on an ephemeral GitHub-hosted Windows runner.
# All UIA searches and invocations are rooted at the one installed Manus process, never the desktop.
param([switch]$CaptureWindowPreview)

$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows') { throw 'Only run this installer check on a disposable hosted Windows VM.' }

# Fixed failure-only progress marker. Memory only: no new filesystem,
# native action, output or receipt field on successful runs.
$script:WgcFixtureStage = 'startup-entry'
function Set-WgcFixtureStage([ValidateSet(
  'startup-entry','startup-assembly-desktop','startup-caption-interop','startup-installer-identity','startup-webview-runtime',
  'startup-nsis-install','startup-installed-executable','startup-fixture-load','fixture-host-build','fixture-target-start',
  'fixture-decoy-start','fixture-cover-check','startup-app-launch','startup-main-window','startup-first-run',
  'startup-caption-targets','startup-caption-state','startup-skip-setup','preview-open','picker-web-control',
  'picker-foreground-owner','picker-native-dialog','picker-button-proof','picker-confirm-empty','picker-confirm-target',
  'picker-button-invoke','picker-list-select','preview-cancel-result','preview-no-selection-result','preview-cover-proof',
  'frame-result','frame-sharing-stopped','ocr-before-request','ocr-result','preview-discard-reopen',
  'stale-target-before-close','stale-target-close','stale-target-replacement','stale-target-refusal','ambiguity-fixture',
  'ambiguity-refusal','ambiguity-recovery','preview-close','fixture-cleanup','startup-settings-ai',
  'startup-ollama','startup-endpoint','startup-close'
)][string]$stage) {
  if ($CaptureWindowPreview) { $script:WgcFixtureStage = $stage }
}

New-Item -ItemType Directory -Force 'native-smoke-evidence' | Out-Null
$head = (git rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $head -notmatch '^[0-9a-f]{40}$') { throw 'Cannot resolve exact source revision.' }
$report = [ordered]@{source_commit=$head; runner=$env:RUNNER_OS; method='installed NSIS; native HWND; Win32 caption hit tests and system commands; WebView2 UI Automation'; passed=@(); status='running'}
$file = Join-Path (Resolve-Path 'native-smoke-evidence').Path 'windows-startup.json'
function Save-Report { $report | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 $file }
function Passed([string]$check) { $report.passed += $check; Save-Report; Write-Host "PASS: $check" }
function Until([scriptblock]$probe, [string]$what, [int]$seconds=25) {
  $end = [DateTime]::UtcNow.AddSeconds($seconds)
  do { $value = & $probe; if ($value) { return $value }; Start-Sleep -Milliseconds 220 } while ([DateTime]::UtcNow -lt $end)
  throw "Not verified: $what"
}
function Element($root, $name, $type, [string]$what) {
  $conditions = @([Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,$type))
  if ($name) { $conditions += [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$name) }
  $cond = if ($conditions.Count -eq 1) { $conditions[0] } else { [Windows.Automation.AndCondition]::new([Windows.Automation.Condition[]]$conditions) }
  Until { $root.FindFirst([Windows.Automation.TreeScope]::Descendants,$cond) } $what
}
function Button($container,[string]$name) { Element $container $name ([Windows.Automation.ControlType]::Button) "button: $name" }
function Press($element) {
  if (-not $element.Current.IsEnabled) { throw "Disabled: $($element.Current.Name)" }
  $element.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}
function Caption([string]$name,[int]$index,[uint32]$command,[int]$hit) {
  Until {
    $probe = [ManusNativeCaption]::Locate($hwnd, [uint32]$app.Id, $index, $command, $hit)
    $report.caption_targets[$name] = $probe
    if ($probe.Found) { $probe }
  } "visible, enabled Win32 caption hit target: $name"
}
function WindowState([string]$state) {
  Until { [ManusNativeCaption]::State($hwnd, [uint32]$app.Id) -eq $state } "native window state: $state" | Out-Null
}
function Command([uint32]$command) {
  [ManusNativeCaption]::Command($hwnd, [uint32]$app.Id, $command)
}

function Get-NsisPayloadHash([string]$path) {
  # Tauri CLI 2.10.1 temporarily patches this exact marker before embedding
  # the unsigned executable in NSIS, then restores the standalone binary:
  # https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.10.1/crates/tauri-bundler/src/bundle.rs
  # Reproduce only that byte-for-byte transformation, never trust the installer
  # or installed file to tell us which executable or hash to expect.
  $binary = [IO.File]::ReadAllBytes($path)
  $original = '__TAURI_BUNDLE_TYPE_VAR_UNK'
  $replacement = [Text.Encoding]::ASCII.GetBytes('__TAURI_BUNDLE_TYPE_VAR_NSS')
  $bytesAsText = [Text.Encoding]::GetEncoding(28591).GetString($binary) # exactly one char per byte
  $offset = $bytesAsText.IndexOf($original, [StringComparison]::Ordinal)
  if ($offset -lt 0 -or $offset -ne $bytesAsText.LastIndexOf($original, [StringComparison]::Ordinal) -or
      $original.Length -ne $replacement.Length) { throw 'Expected one unpatched Tauri bundle marker in the standalone executable.' }
  [Buffer]::BlockCopy($replacement, 0, $binary, $offset, $replacement.Length)
  $hash = [Security.Cryptography.SHA256]::Create()
  try { [BitConverter]::ToString($hash.ComputeHash($binary)).Replace('-', '') } finally { $hash.Dispose() }
}

$app=$null
$previewFixtures=$null
try {
  Set-WgcFixtureStage 'startup-assembly-desktop'
  foreach ($assembly in @('UIAutomationClient', 'UIAutomationTypes')) { Add-Type -AssemblyName $assembly }
  if (-not [Environment]::UserInteractive -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) {
    throw 'No interactive Windows desktop; packaging is not startup evidence.'
  }
  Set-WgcFixtureStage 'startup-caption-interop'
  Add-Type -Path (Join-Path $PSScriptRoot 'windows-caption.cs')
  $tmp=Join-Path $env:RUNNER_TEMP ("manus-native-"+[Guid]::NewGuid().ToString("N"))
  [void][IO.Directory]::CreateDirectory($tmp)
  $install=Join-Path $tmp 'app'
  Set-WgcFixtureStage 'startup-installer-identity'
  $packs=@(Get-ChildItem -File 'src-tauri/target/release/bundle/nsis/*.exe')
  if ($packs.Count -ne 1) { throw 'Expected exactly one NSIS installer from this run.' }
  $report.installer_sha256=(Get-FileHash -Algorithm SHA256 $packs[0].FullName).Hash
  # The hosted image must already have WebView2. Never use the installer to provision a missing runtime.
  Set-WgcFixtureStage 'startup-webview-runtime'
  $runtime=Join-Path ${env:ProgramFiles(x86)} 'Microsoft/EdgeWebView/Application'
  if (-not (Get-ChildItem -Path "$runtime/*/msedgewebview2.exe" -File -ErrorAction SilentlyContinue)) { throw 'Installed WebView2 Runtime not found on hosted image.' }
  $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $tmp 'webview'
  # No debugging port, provider keys, outside browser, or real pointer/keyboard input.
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--force-renderer-accessibility --disable-background-networking --proxy-server=127.0.0.1:9 --proxy-bypass-list=localhost;127.0.0.1;[::1];tauri.localhost'
  $standalone=(Resolve-Path -LiteralPath 'src-tauri/target/release/manus-tauri.exe').Path
  $report.standalone_executable_sha256=(Get-FileHash -Algorithm SHA256 -LiteralPath $standalone).Hash
  $expected=Get-NsisPayloadHash $standalone
  $report.expected_nsis_executable_sha256=$expected
  # /D must be last and unquoted, even when the absolute path has spaces.
  Set-WgcFixtureStage 'startup-nsis-install'
  $installer=Start-Process -FilePath $packs[0].FullName -ArgumentList "/S /NS /D=$install" -PassThru
  if (-not $installer.WaitForExit(90000)) { throw 'NSIS install did not finish within 90 seconds.' }
  $report.installer_exit_code=$installer.ExitCode
  if ($installer.ExitCode -ne 0) { throw "NSIS installer returned exit code $($installer.ExitCode)." }
  Set-WgcFixtureStage 'startup-installed-executable'
  $installedExecutable=Join-Path $install 'manus-tauri.exe'
  if (-not (Test-Path -LiteralPath $installedExecutable -PathType Leaf)) {
    $report.installed_executable_names=@(Get-ChildItem -LiteralPath $install -Filter '*.exe' -File -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name)
    throw 'The installer did not create manus-tauri.exe in the requested installation directory.'
  }
  $report.installed_executable_sha256=(Get-FileHash -Algorithm SHA256 -LiteralPath $installedExecutable).Hash
  if ($report.installed_executable_sha256 -ne $expected) { throw 'Installed executable differs from the exact expected unsigned NSIS payload from this checkout.' }
  Passed 'installed exact packaged release executable'
  if ($CaptureWindowPreview) {
    Set-WgcFixtureStage 'startup-fixture-load'
    . (Join-Path $PSScriptRoot 'windows-window-preview.ps1')
    $previewFixtures = Start-ManusPreviewFixtures
  }
  Set-WgcFixtureStage 'startup-app-launch'
  $app=Start-Process -FilePath $installedExecutable -WorkingDirectory $tmp -PassThru
  Set-WgcFixtureStage 'startup-main-window'
  $hwnd=Until { $app.Refresh(); if ($app.HasExited) { throw 'Installed app exited before creating a window.' }; if ($app.MainWindowHandle -ne [IntPtr]::Zero) { $app.MainWindowHandle } } 'visible native main window' 45
  $window=[Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if ($window.Current.ProcessId -ne $app.Id -or $window.Current.Name -ne 'Manus Agent' -or $window.Current.IsOffscreen) { throw 'Window is not the visible Manus main HWND.' }
  Set-WgcFixtureStage 'startup-first-run'
  $skip=Button $window 'Skip Setup'
  if ($skip.Current.IsOffscreen -or -not $skip.Current.IsEnabled) { throw 'Skip Setup is not visibly actionable on first launch.' }
  $webview=Until { Get-CimInstance Win32_Process -Filter "ParentProcessId=$($app.Id) AND Name='msedgewebview2.exe'" | Select-Object -First 1 } 'actual WebView2 child process'
  $report.webview_runtime=(Get-Item $webview.ExecutablePath).VersionInfo.FileVersion
  Passed 'fresh first-run screen in installed Manus WebView2'

  Set-WgcFixtureStage 'startup-caption-targets'
  $report.caption_targets=[ordered]@{}
  if ([ManusNativeCaption]::State($hwnd, [uint32]$app.Id) -in @('Maximized','Minimized')) { Command 0xF120 }
  WindowState 'Normal'
  [void](Caption 'Minimize' 2 0xF020 8)
  [void](Caption 'Maximize' 3 0xF030 9)
  [void](Caption 'Close' 5 0xF060 20)
  Passed 'all three OS caption targets visible on screen while first-run wizard is open'
  Set-WgcFixtureStage 'startup-caption-state'
  Command 0xF020; WindowState 'Minimized'
  Command 0xF120; WindowState 'Normal'
  Command 0xF030; WindowState 'Maximized'
  [void](Caption 'Restore' 3 0xF120 9)
  Command 0xF120; WindowState 'Normal'
  Passed 'native minimize, maximize and restore system commands changed the installed window state before Skip Setup'
  Set-WgcFixtureStage 'startup-skip-setup'
  Press (Button $window 'Skip Setup')
  if ($CaptureWindowPreview) {
    Test-ManusNativeWindowPreview -app $app -owner $hwnd -root $window -fixtures $previewFixtures
    Set-WgcFixtureStage 'fixture-cleanup'
    Stop-ManusPreviewFixtures $previewFixtures
    $owned = @($previewFixtures.Target, $previewFixtures.Decoy, $previewFixtures.Replacement, $previewFixtures.Duplicate)
    if ($owned.Count -ne 4 -or @($owned | Where-Object { $null -ne $_ -and $_.HasExited }).Count -ne 4 -or
        @($owned | ForEach-Object { $_.Id } | Sort-Object -Unique).Count -ne 4) {
      throw 'Not all four distinct disposable fixture processes were observed to exit.'
    }
    $report.capture_fixture_exit_count = 4
    $previewFixtures=$null
  }
  Set-WgcFixtureStage 'startup-settings-ai'
  Press (Button $window 'Application settings')
  Press (Button $window 'AI Models')
  $find=Button $window 'Find Ollama models'
  if ($find.Current.IsOffscreen) { throw 'Ollama discovery is not visible on entry to AI Models.' }
  Passed 'keyless Skip Setup -> Settings -> AI Models -> visible Ollama discovery'
  # A clean hosted VM intentionally has no Ollama; exercise its real failure/help path, not a mock success.
  Set-WgcFixtureStage 'startup-ollama'
  if (Get-NetTCPConnection -State Listen -LocalPort 11434 -ErrorAction SilentlyContinue) { throw 'Unexpected service on the clean test VM Ollama port.' }
  Press $find
  [void](Element $window 'Could not reach Ollama at http://localhost:11434. Check that it is installed and running, then try again.' ([Windows.Automation.ControlType]::Text) 'local service unavailable message')
  Passed 'real empty-host Ollama discovery failure reported without key'
  Set-WgcFixtureStage 'startup-endpoint'
  Press (Button $window 'Manage Endpoints')
  [void](Element $window 'Ollama Local API access point' ([Windows.Automation.ControlType]::Edit) 'editable local endpoint')
  Press (Button $window 'Save Ollama Local access point')
  [void](Element $window 'Saved access point.' ([Windows.Automation.ControlType]::Text) 'local access point saved without credential')
  Passed 'Manage Endpoints opens working editor and saves local access point without key'
  Set-WgcFixtureStage 'startup-close'
  [void](Caption 'Close after setup' 5 0xF060 20)
  Command 0xF060
  if (-not $app.WaitForExit(12000) -or $app.ExitCode -ne 0) { throw 'Caption Close did not cleanly exit the actual app.' }
  Passed 'native Close exited installed process'
  $report.status='passed'
} catch {
  $report.status='failed'
  if ($CaptureWindowPreview) { $report.capture_fixed_stage = $script:WgcFixtureStage }
  $report.failure=$_.Exception.Message
  throw
} finally {
  if ($null -ne $previewFixtures) { Stop-ManusPreviewFixtures $previewFixtures }
  Save-Report
  if ($null -ne $app -and -not $app.HasExited) { $app.Kill() }
}
