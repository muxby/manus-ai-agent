# Requires Windows PowerShell 5.1 (UIAutomationClient) on an ephemeral GitHub-hosted Windows runner.
# All UIA searches and invocations are rooted at the one installed Manus process, never the desktop.
param([switch]$CaptureWindowPreview)

$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows') { throw 'Only run this installer check on a disposable hosted Windows VM.' }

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

function Wait-InstalledMainWindow($process) {
  # .NET may publish a MainWindowHandle before Wry's native title/UIA
  # provider is ready. A nonzero HWND is not sufficient to act on it.
  $diag=[ordered]@{polls=0; observed_candidate=$false; owned=$false; top_level=$false;
    win32_visible=$false; has_bounds=$false; native_title_exact=$false; uia_probe=$false;
    uia_pid_exact=$false; uia_handle_exact=$false; uia_title_exact=$false; uia_visible=$false;
    skip_setup_visible_enabled=$false; consecutive_ready=0; ready=$false; transient_errors=0;
    ever_candidate=$false; ever_native_identity=$false; ever_exact_uia_identity=$false; ever_actionable_setup=$false}
  $state=@{last=[IntPtr]::Zero; consecutive=0}
  $report.window_readiness=$diag
  $found=Until {
    $diag.polls=$diag.polls+1
    $process.Refresh()
    if ($process.HasExited) { throw 'Installed app exited before its verified window was ready.' }
    $handle=$process.MainWindowHandle
    $diag.observed_candidate=$handle -ne [IntPtr]::Zero
    $diag.ever_candidate=$diag.ever_candidate -or $diag.observed_candidate
    $native=[ManusNativeCaption]::ProbeStartupIdentity($handle,[uint32]$process.Id)
    $diag.owned=$native.Owned
    $diag.top_level=$native.TopLevel
    $diag.win32_visible=$native.Visible
    $diag.has_bounds=$native.NormalBounds
    $diag.native_title_exact=$native.ExactTitle
    $diag.uia_probe=$false
    $diag.uia_pid_exact=$false
    $diag.uia_handle_exact=$false
    $diag.uia_title_exact=$false
    $diag.uia_visible=$false
    $diag.skip_setup_visible_enabled=$false
    $complete=$false
    if ($native.Owned -and $native.TopLevel -and $native.Visible -and $native.NormalBounds -and $native.ExactTitle) {
      $diag.ever_native_identity=$true
      try {
        # UIA is scoped to the already-proven app HWND; no other window can
        # satisfy the predicate, even if it displays the same setup controls.
        $candidate=[Windows.Automation.AutomationElement]::FromHandle($handle)
        $info=$candidate.Current
        $diag.uia_probe=$true
        $diag.uia_pid_exact=$info.ProcessId -eq $process.Id
        $diag.uia_handle_exact=([IntPtr]$info.NativeWindowHandle -eq $handle)
        $diag.uia_title_exact=$info.Name -ceq 'Manus Agent'
        $diag.uia_visible=-not $info.IsOffscreen
        if ($diag.uia_pid_exact -and $diag.uia_handle_exact -and $diag.uia_title_exact -and $diag.uia_visible) {
          $diag.ever_exact_uia_identity=$true
          $condition=[Windows.Automation.AndCondition]::new([Windows.Automation.Condition[]]@(
            [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'Skip Setup')
            [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Button)
          ))
          $buttons=$candidate.FindAll([Windows.Automation.TreeScope]::Descendants,$condition)
          if ($buttons.Count -eq 1) {
            $skip=$buttons.Item(0)
            $diag.skip_setup_visible_enabled=($skip.Current.IsEnabled -and -not $skip.Current.IsOffscreen)
            $diag.ever_actionable_setup=$diag.ever_actionable_setup -or $diag.skip_setup_visible_enabled
          }
          # A candidate can disappear between Win32 identity and UIA reads.
          $process.Refresh()
          $complete=$diag.skip_setup_visible_enabled -and -not $process.HasExited -and $process.MainWindowHandle -eq $handle
        }
      } catch [Windows.Automation.ElementNotAvailableException] {
        $diag.transient_errors=$diag.transient_errors+1
      } catch [Runtime.InteropServices.COMException] {
        $diag.transient_errors=$diag.transient_errors+1
      } catch [ArgumentException] {
        $diag.transient_errors=$diag.transient_errors+1
      }
    }
    if ($complete) {
      $state.consecutive=if ($state.last -eq $handle) {$state.consecutive+1} else {1}
      $state.last=$handle
    } else {
      $state.consecutive=0
      $state.last=[IntPtr]::Zero
    }
    $diag.consecutive_ready=$state.consecutive
    if ($state.consecutive -ge 2) {
      $diag.ready=$true
      return [PSCustomObject]@{Handle=$handle; Window=$candidate}
    }
  } 'exact visible installed Manus HWND and actionable first-run UI' 60
  Save-Report
  return $found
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

# Only the explicit, same-repository hosted workspace draft gets direct
# WebView2 loopback networking. Enforced image-specific firewall blocks cover
# every non-loopback IPv4/IPv6 destination before the app can launch.
$workspaceRules=@()
$workspaceRuntimeImages=@()
$workspaceRootWebview=$null
function Assert-OwnedWorkspaceDraft {
  if ($env:GITHUB_EVENT_NAME -ne 'pull_request' -or -not (Test-Path -LiteralPath $env:GITHUB_EVENT_PATH -PathType Leaf)) {
    throw 'Workspace direct-network test requires an owned draft event.'
  }
  $event=Get-Content -LiteralPath $env:GITHUB_EVENT_PATH -Raw | ConvertFrom-Json
  $repoId=$event.repository.id
  if ($event.action -cnotin @('opened','synchronize') -or $event.repository.full_name -cne 'muxby/manus-ai-agent' -or
      $event.pull_request.number -ne 26 -or $event.pull_request.draft -ne $true -or $event.pull_request.base.ref -cne 'main' -or
      ($repoId -isnot [int] -and $repoId -isnot [long]) -or $repoId -le 0 -or
      $event.pull_request.head.repo.id -ne $repoId -or $event.pull_request.base.repo.id -ne $repoId -or
      $event.pull_request.head.repo.full_name -cne $event.repository.full_name -or $event.pull_request.base.repo.full_name -cne $event.repository.full_name -or
      $event.pull_request.head.ref -cne 'manus-sprint-native-windows-workspace-v2-20261224' -or
      $event.pull_request.head.sha -cne $head) { throw 'Unexpected workspace draft scope or source revision.' }
}
function Normalize-ExactAddressRange([string]$entry) {
  $parts=$entry.Split('-')
  if ($parts.Count -ne 2) { throw 'Expected exact non-loopback firewall address range.' }
  ([Net.IPAddress]::Parse($parts[0]).ToString()+'-'+[Net.IPAddress]::Parse($parts[1]).ToString()).ToLowerInvariant()
}
function Limit-WorkspaceNetwork([string]$program,[string]$runtimeRoot) {
  Assert-OwnedWorkspaceDraft
  $script:workspaceRuntimeImages=@(Get-ChildItem -Path "$runtimeRoot/*/msedgewebview2.exe" -File | Select-Object -ExpandProperty FullName)
  if (-not $script:workspaceRuntimeImages.Count) { throw 'No installed WebView2 image for the isolated test.' }
  $ranges=@('0.0.0.0-126.255.255.255','128.0.0.0-255.255.255.255','::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff')
  $expected=@($ranges | ForEach-Object { Normalize-ExactAddressRange $_ } | Sort-Object)
  $profiles=@(Get-NetFirewallProfile -PolicyStore ActiveStore)
  if ($profiles.Count -lt 3 -or @($profiles | Where-Object { $_.Enabled -ne $true }).Count) {
    throw 'Required hosted firewall enforcement not active.'
  }
  $prefix='ManusNativeWorkspace-'+[Guid]::NewGuid().ToString('N')+'-'
  foreach ($image in @($program)+$script:workspaceRuntimeImages) {
    $rule=$prefix+$script:workspaceRules.Count
    New-NetFirewallRule -Name $rule -DisplayName $rule -Direction Outbound -Action Block -Profile Any -Program $image -RemoteAddress $ranges -Enabled True | Out-Null
    $script:workspaceRules += $rule
    $active=Get-NetFirewallRule -PolicyStore ActiveStore -Name $rule -ErrorAction Stop
    if ($active.Enabled -ne 'True' -or $active.Direction -ne 'Outbound' -or $active.Action -ne 'Block') {
      throw 'Required image-specific egress block not active.'
    }
    $actual=@(($active | Get-NetFirewallAddressFilter).RemoteAddress | ForEach-Object { Normalize-ExactAddressRange $_ } | Sort-Object)
    $programActual=($active | Get-NetFirewallApplicationFilter).Program
    if ($actual.Count -ne $expected.Count -or @(Compare-Object -ReferenceObject $expected -DifferenceObject $actual).Count -or
        -not [string]::Equals([IO.Path]::GetFullPath($programActual),[IO.Path]::GetFullPath($image),[StringComparison]::OrdinalIgnoreCase)) {
      throw 'Required image/address isolation did not match the installed test images.'
    }
  }
  $report.workspace_egress_isolation='active-image-specific-non-loopback-blocks'
  $report.workspace_egress_rule_count=$script:workspaceRules.Count
  Save-Report
}
function Remove-WorkspaceNetwork {
  if (-not $script:workspaceRules.Count) { return }
  # Stop only WebView2 processes using this disposable test's exact profile.
  # Do not terminate unrelated runtime processes or lift rules while this
  # isolated profile remains alive.
  $profile=[IO.Path]::GetFullPath($env:WEBVIEW2_USER_DATA_FOLDER)
  for ($i=0;$i -lt 40;$i++) {
    $owned=@(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object {
      $_.ExecutablePath -in $script:workspaceRuntimeImages -and $_.CommandLine -and
      ($_.CommandLine.IndexOf($profile,[StringComparison]::OrdinalIgnoreCase) -ge 0 -or
       ($script:workspaceRootWebview -and $_.ProcessId -eq $script:workspaceRootWebview.ProcessId -and
        $_.ExecutablePath -eq $script:workspaceRootWebview.ExecutablePath -and
        $_.CommandLine -ceq $script:workspaceRootWebview.CommandLine))
    })
    if (-not $owned.Count) { break }
    if ($i -eq 20) {
      foreach ($proc in $owned) {
        # Recheck the same process/profile immediately before termination.
        $live=Get-CimInstance Win32_Process -Filter "ProcessId=$($proc.ProcessId)"
        if ($live -and $live.ExecutablePath -eq $proc.ExecutablePath -and $live.CommandLine -eq $proc.CommandLine) {
          Stop-Process -Id $proc.ProcessId -ErrorAction Stop
        }
      }
    }
    Start-Sleep -Milliseconds 250
  }
  if ($owned.Count) { throw 'Disposable WebView2 profile did not stop; egress blocks retained.' }
  foreach ($rule in $script:workspaceRules) {
    Remove-NetFirewallRule -Name $rule -ErrorAction Stop
    if (Get-NetFirewallRule -PolicyStore ActiveStore -Name $rule -ErrorAction SilentlyContinue) {
      throw 'Temporary workspace isolation rule still present.'
    }
  }
  $report.workspace_egress_cleanup='removed-all-verified'
}
$app=$null
$previewFixtures=$null
try {
  if ($CaptureWindowPreview -and $env:MANUS_NATIVE_WINDOWS_WORKSPACE -eq 'true') {
    throw 'Native capture preview and direct-loopback workspace acceptance must use separate disposable runs.'
  }
  foreach ($assembly in @('UIAutomationClient', 'UIAutomationTypes')) { Add-Type -AssemblyName $assembly }
  if (-not [Environment]::UserInteractive -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) {
    throw 'No interactive Windows desktop; packaging is not startup evidence.'
  }
  Add-Type -Path (Join-Path $PSScriptRoot 'windows-caption.cs')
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
  if ($env:MANUS_NATIVE_WINDOWS_WORKSPACE -eq 'true') {
    Limit-WorkspaceNetwork $installedExecutable $runtime
    # No proxy only for this isolated WebView2 environment. No browser
    # security feature is disabled and no global proxy settings are changed.
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--force-renderer-accessibility --disable-background-networking --disable-sync --no-proxy-server'
  } elseif ($CaptureWindowPreview) {
    . (Join-Path $PSScriptRoot 'windows-window-preview.ps1')
    $previewFixtures = Start-ManusPreviewFixtures
  }
  $app=Start-Process -FilePath $installedExecutable -WorkingDirectory $tmp -PassThru
  $readiness=Wait-InstalledMainWindow $app
  $hwnd=$readiness.Handle
  $window=$readiness.Window
  $webview=Until { Get-CimInstance Win32_Process -Filter "ParentProcessId=$($app.Id) AND Name='msedgewebview2.exe'" | Select-Object -First 1 } 'actual WebView2 child process'
  $report.webview_runtime=(Get-Item $webview.ExecutablePath).VersionInfo.FileVersion
  if ($env:MANUS_NATIVE_WINDOWS_WORKSPACE -eq 'true') {
    $script:workspaceRootWebview=$webview
    if ($webview.ExecutablePath -notin $workspaceRuntimeImages -or -not $webview.CommandLine -or
        $webview.CommandLine.IndexOf([IO.Path]::GetFullPath($env:WEBVIEW2_USER_DATA_FOLDER),[StringComparison]::OrdinalIgnoreCase) -lt 0) {
      throw 'Actual WebView2 runtime image or isolated profile did not match verified egress scope.'
    }
  }
  Passed 'fresh first-run screen in installed Manus WebView2'

  $report.caption_targets=[ordered]@{}
  if ([ManusNativeCaption]::State($hwnd, [uint32]$app.Id) -in @('Maximized','Minimized')) { Command 0xF120 }
  WindowState 'Normal'
  [void](Caption 'Minimize' 2 0xF020 8)
  [void](Caption 'Maximize' 3 0xF030 9)
  [void](Caption 'Close' 5 0xF060 20)
  Passed 'all three OS caption targets visible on screen while first-run wizard is open'
  Command 0xF020; WindowState 'Minimized'
  Command 0xF120; WindowState 'Normal'
  Command 0xF030; WindowState 'Maximized'
  [void](Caption 'Restore' 3 0xF120 9)
  Command 0xF120; WindowState 'Normal'
  Passed 'native minimize, maximize and restore system commands changed the installed window state before Skip Setup'
  Press (Button $window 'Skip Setup')
  if ($CaptureWindowPreview) {
    Test-ManusNativeWindowPreview -app $app -owner $hwnd -root $window -fixtures $previewFixtures
    Stop-ManusPreviewFixtures $previewFixtures
    $previewFixtures=$null
  }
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
  [void](Element $window 'Saved access point: http://localhost:11434' ([Windows.Automation.ControlType]::Text) 'local access point saved without credential')
  Passed 'Manage Endpoints opens working editor and saves local access point without key'
  if ($env:MANUS_NATIVE_WINDOWS_WORKSPACE -eq 'true') {
    # Only an explicitly selected owned draft gate runs this experimental suite.
    & (Join-Path $PSScriptRoot 'windows-workspace-smoke.ps1') -OwnerPid $app.Id -InstalledExe $installedExecutable -Work $tmp
  }
  [void](Caption 'Close after setup' 5 0xF060 20)
  Command 0xF060
  if (-not $app.WaitForExit(12000) -or $app.ExitCode -ne 0) { throw 'Caption Close did not cleanly exit the actual app.' }
  Passed 'native Close exited installed process'
  $report.status='passed'
} catch {
  $report.status='failed'
  $report.failure=$_.Exception.Message
  throw
} finally {
  try {
    if ($null -ne $previewFixtures) { Stop-ManusPreviewFixtures $previewFixtures }
  } catch {
    $report.status='failed'
    $report.preview_fixture_cleanup='not-verified'
    throw 'Disposable window preview fixture cleanup not verified.'
  } finally {
    try {
      if ($null -ne $app -and -not $app.HasExited) {
        $app.Kill()
        if (-not $app.WaitForExit(8000)) { throw 'Installed test app did not stop.' }
      }
      Remove-WorkspaceNetwork
    } catch {
      $report.status='failed'
      if ($env:MANUS_NATIVE_WINDOWS_WORKSPACE -eq 'true') { $report.workspace_egress_cleanup='not-verified' }
      throw 'Disposable native process or egress isolation cleanup not verified.'
    } finally { Save-Report }
  }
}
