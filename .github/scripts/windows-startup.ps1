# Requires Windows PowerShell 5.1 (UIAutomationClient) on an ephemeral GitHub-hosted Windows runner.
# All UIA searches and invocations are rooted at the one installed Manus process, never the desktop.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows') { throw 'Only run this installer check on a disposable hosted Windows VM.' }

New-Item -ItemType Directory -Force 'native-smoke-evidence' | Out-Null
$head = (git rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $head -notmatch '^[0-9a-f]{40}$') { throw 'Cannot resolve exact source revision.' }
$report = [ordered]@{source_commit=$head; runner=$env:RUNNER_OS; method='installed NSIS; native HWND; Windows UI Automation'; passed=@(); status='running'}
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
function Title { Element $window $null ([Windows.Automation.ControlType]::TitleBar) 'OS title bar in application window' }
function Caption([string]$name) {
  $button = Button (Title) $name
  $bounds = $button.Current.BoundingRectangle
  $visibleOnMonitor = $false
  foreach ($screen in [Windows.Forms.Screen]::AllScreens) {
    if ($screen.Bounds.Contains([int]($bounds.X + $bounds.Width/2),[int]($bounds.Y + $bounds.Height/2))) { $visibleOnMonitor = $true }
  }
  if ($button.Current.IsOffscreen -or $bounds.IsEmpty -or -not $button.Current.IsEnabled -or -not $visibleOnMonitor) {
    throw "OS caption $name has no visible, enabled on-screen target."
  }
  $button
}
function WindowState([string]$state) {
  Until { $window.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern).Current.WindowVisualState.ToString() -eq $state } "window state: $state" | Out-Null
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
try {
  foreach ($assembly in @('UIAutomationClient', 'UIAutomationTypes', 'System.Windows.Forms')) { Add-Type -AssemblyName $assembly }
  if (-not [Environment]::UserInteractive -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) {
    throw 'No interactive Windows desktop; packaging is not startup evidence.'
  }
  $tmp=Join-Path $env:RUNNER_TEMP ("manus-native-"+[Guid]::NewGuid().ToString("N"))
  [void][IO.Directory]::CreateDirectory($tmp)
  $install=Join-Path $tmp 'app'
  $packs=@(Get-ChildItem -File 'src-tauri/target/release/bundle/nsis/*.exe')
  if ($packs.Count -ne 1) { throw 'Expected exactly one NSIS installer from this run.' }
  $report.installer_sha256=(Get-FileHash -Algorithm SHA256 $packs[0].FullName).Hash
  # The hosted image must already have WebView2. Never use the installer to provision a missing runtime.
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
  $installer=Start-Process -FilePath $packs[0].FullName -ArgumentList "/S /NS /D=$install" -PassThru
  if (-not $installer.WaitForExit(90000)) { throw 'NSIS install did not finish within 90 seconds.' }
  $report.installer_exit_code=$installer.ExitCode
  if ($installer.ExitCode -ne 0) { throw "NSIS installer returned exit code $($installer.ExitCode)." }
  $installedExecutable=Join-Path $install 'manus-tauri.exe'
  if (-not (Test-Path -LiteralPath $installedExecutable -PathType Leaf)) {
    $report.installed_executable_names=@(Get-ChildItem -LiteralPath $install -Filter '*.exe' -File -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name)
    throw 'The installer did not create manus-tauri.exe in the requested installation directory.'
  }
  $report.installed_executable_sha256=(Get-FileHash -Algorithm SHA256 -LiteralPath $installedExecutable).Hash
  if ($report.installed_executable_sha256 -ne $expected) { throw 'Installed executable differs from the exact expected unsigned NSIS payload from this checkout.' }
  Passed 'installed exact packaged release executable'
  $app=Start-Process -FilePath $installedExecutable -WorkingDirectory $tmp -PassThru
  $hwnd=Until { $app.Refresh(); if ($app.HasExited) { throw 'Installed app exited before creating a window.' }; if ($app.MainWindowHandle -ne [IntPtr]::Zero) { $app.MainWindowHandle } } 'visible native main window' 45
  $window=[Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if ($window.Current.ProcessId -ne $app.Id -or $window.Current.Name -ne 'Manus Agent' -or $window.Current.IsOffscreen) { throw 'Window is not the visible Manus main HWND.' }
  $skip=Button $window 'Skip Setup'
  if ($skip.Current.IsOffscreen -or -not $skip.Current.IsEnabled) { throw 'Skip Setup is not visibly actionable on first launch.' }
  $webview=Until { Get-CimInstance Win32_Process -Filter "ParentProcessId=$($app.Id) AND Name='msedgewebview2.exe'" | Select-Object -First 1 } 'actual WebView2 child process'
  $report.webview_runtime=(Get-Item $webview.ExecutablePath).VersionInfo.FileVersion
  Passed 'fresh first-run screen in installed Manus WebView2'

  $wp=$window.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern)
  if ($wp.Current.WindowVisualState -ne [Windows.Automation.WindowVisualState]::Normal) {
    $wp.SetWindowVisualState([Windows.Automation.WindowVisualState]::Normal); WindowState 'Normal'
  }
  foreach ($name in @('Minimize','Maximize','Close')) { [void](Caption $name) }
  Passed 'all three OS caption targets visible on screen while first-run wizard is open'
  Press (Caption 'Minimize'); WindowState 'Minimized'
  $wp.SetWindowVisualState([Windows.Automation.WindowVisualState]::Normal); WindowState 'Normal'
  Press (Caption 'Maximize'); WindowState 'Maximized'
  # Standard Win32 title bars vary between "Restore" and "Restore Down".
  $wp.SetWindowVisualState([Windows.Automation.WindowVisualState]::Normal); WindowState 'Normal'
  Passed 'native minimize, maximize and restore states observed before Skip Setup'
  Press (Button $window 'Skip Setup')
  Press (Button $window 'Application settings')
  Press (Button $window 'AI Models')
  $find=Button $window 'Find Ollama models'
  if ($find.Current.IsOffscreen) { throw 'Ollama discovery is not visible on entry to AI Models.' }
  Passed 'keyless Skip Setup -> Settings -> AI Models -> visible Ollama discovery'
  # A clean hosted VM intentionally has no Ollama; exercise its real failure/help path, not a mock success.
  if (Get-NetTCPConnection -State Listen -LocalPort 11434 -ErrorAction SilentlyContinue) { throw 'Unexpected service on the clean test VM Ollama port.' }
  Press $find
  [void](Element $window 'Could not reach Ollama at http://localhost:11434. Check that it is installed and running, then try again.' ([Windows.Automation.ControlType]::Text) 'local service unavailable message')
  Passed 'real empty-host Ollama discovery failure reported without key'
  Press (Button $window 'Manage Endpoints')
  [void](Element $window 'Ollama Local API access point' ([Windows.Automation.ControlType]::Edit) 'editable local endpoint')
  Press (Button $window 'Save Ollama Local access point')
  [void](Element $window 'Saved access point.' ([Windows.Automation.ControlType]::Text) 'local access point saved without credential')
  Passed 'Manage Endpoints opens working editor and saves local access point without key'
  $close=Caption 'Close'
  # On a fast exit the provider itself can disappear while it replies to Invoke.
  try { Press $close } catch { if (-not $app.WaitForExit(1500)) { throw } }
  if (-not $app.WaitForExit(12000) -or $app.ExitCode -ne 0) { throw 'Caption Close did not cleanly exit the actual app.' }
  Passed 'native Close exited installed process'
  $report.status='passed'
} catch {
  $report.status='failed'
  $report.failure=$_.Exception.Message
  throw
} finally {
  Save-Report
  if ($null -ne $app -and -not $app.HasExited) { $app.Kill() }
}
