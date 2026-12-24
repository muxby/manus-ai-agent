# Disposable Actions VM only. No global input, real key, app transcript, or UI snapshots.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows' -or $env:GITHUB_REPOSITORY -cne 'muxby/manus-ai-agent' -or
    $env:GITHUB_EVENT_NAME -cne 'pull_request' -or $env:EXPECTED_SHA -cnotmatch '^[0-9a-f]{40}$' -or
    $env:PR_NUMBER -cnotmatch '^[1-9][0-9]*$' -or
    (git rev-parse HEAD) -cne $env:EXPECTED_SHA) { throw 'This test requires its gated disposable Windows runner.' }
# Recheck the exact event inside the disposable runner before any fixture work.
# The workflow has independently verified the current open draft via the API.
$event = Get-Content -LiteralPath $env:GITHUB_EVENT_PATH -Raw | ConvertFrom-Json
$pr = $event.pull_request
# Separate artifact-free public draft opening, positively recheck exact current
# precheck receipt and all event identity fields. This is not a PR35 sync route.
$publicOpen = $false
if ($env:MANUS_PUBLIC_OPEN_VERIFIED_SHA -or $env:MANUS_PUBLIC_OPEN_VERIFIED_PR -or $pr.head.ref -ceq 'manus-sprint-native-html-20261224-artifact-free') {
  $publicOpen = $event.action -ceq 'opened' -and $event.repository.full_name -ceq 'muxby/manus-ai-agent' -and
      ($event.repository.id -is [int] -or $event.repository.id -is [long]) -and $event.repository.id -eq 1245806311 -and
      $event.repository.private -is [bool] -and $event.repository.private -eq $false -and
      ($pr.number -is [int] -or $pr.number -is [long]) -and $pr.number -gt 0 -and
      $env:MANUS_PUBLIC_OPEN_VERIFIED_PR -ceq [string]$pr.number -and $env:MANUS_PUBLIC_OPEN_VERIFIED_SHA -ceq $env:EXPECTED_SHA -and
      $pr.draft -is [bool] -and $pr.draft -eq $true -and $pr.base.ref -ceq 'main' -and
      $pr.head.ref -ceq 'manus-sprint-native-html-20261224-artifact-free' -and $pr.head.sha -ceq $env:EXPECTED_SHA -and
      ($pr.head.repo.id -is [int] -or $pr.head.repo.id -is [long]) -and $pr.head.repo.id -eq 1245806311 -and
      ($pr.base.repo.id -is [int] -or $pr.base.repo.id -is [long]) -and $pr.base.repo.id -eq 1245806311 -and
      $pr.head.repo.full_name -ceq 'muxby/manus-ai-agent' -and $pr.base.repo.full_name -ceq 'muxby/manus-ai-agent' -and
      $pr.head.repo.private -is [bool] -and $pr.head.repo.private -eq $false -and
      $pr.base.repo.private -is [bool] -and $pr.base.repo.private -eq $false
  if (!$publicOpen) { throw 'Artifact-free native vault scope/receipt refused.' }
}
$previousBranches = @(
    'manus-sprint-native-vault-20261223', 'manus-sprint-native-lifecycle-20261223',
    'manus-sprint-native-observation-20261223', 'manus-sprint-native-validated-20261223',
    'manus-sprint-native-grounded-20261223', 'manus-sprint-native-release-20261223',
    'manus-sprint-next-features-20261223', 'manus-sprint-independent-features-20261223',
    'manus-sprint-independent-ui-20261224', 'manus-sprint-scoped-workflow-export-20261224', 'manus-sprint-attachment-workflow-usage-20261224', 'manus-sprint-local-experience-20261224'
)
$branchApproved = $publicOpen -or ($previousBranches -ccontains $pr.head.ref) -or
    ($pr.number -eq 25 -and $pr.head.ref -ceq 'manus-sprint-native-capture-v3-20261223') -or
    (($pr.number -is [int] -or $pr.number -is [long]) -and $pr.number -eq 32 -and
     $pr.draft -is [bool] -and $pr.draft -eq $true -and
     ($pr.head.repo.id -is [int] -or $pr.head.repo.id -is [long]) -and
     ($pr.base.repo.id -is [int] -or $pr.base.repo.id -is [long]) -and
     $pr.head.ref -ceq 'manus-sprint-native-ipc-tauri-security-20261224') -or
    (($pr.number -is [int] -or $pr.number -is [long]) -and $pr.number -eq 27 -and
     $pr.draft -is [bool] -and $pr.draft -eq $true -and
     ($pr.head.repo.id -is [int] -or $pr.head.repo.id -is [long]) -and
     ($pr.base.repo.id -is [int] -or $pr.base.repo.id -is [long]) -and
     $pr.head.ref -ceq 'manus-sprint-native-note-qwen-v2-20261224') -or
    (($event.action -ceq 'opened' -or ($event.action -ceq 'synchronize' -and $pr.number -eq 35 -and
      $pr.head.ref -ceq 'manus-sprint-next-cycle-20261224-03' -and
      $event.repository.private -is [bool] -and $event.repository.private -eq $true -and
      $pr.head.repo.private -is [bool] -and $pr.head.repo.private -eq $true -and
      $pr.base.repo.private -is [bool] -and $pr.base.repo.private -eq $true)) -and
     ($pr.number -is [int] -or $pr.number -is [long]) -and $pr.number -gt 0 -and
     $pr.draft -is [bool] -and $pr.draft -eq $true -and
     ($pr.head.repo.id -is [int] -or $pr.head.repo.id -is [long]) -and
     ($pr.base.repo.id -is [int] -or $pr.base.repo.id -is [long]) -and
     ($pr.head.ref -ceq 'manus-sprint-next-cycle-20261224-01' -or $pr.head.ref -ceq 'manus-sprint-next-cycle-20261224-02' -or $pr.head.ref -ceq 'manus-sprint-next-cycle-20261224-03'))
$repoId = $event.repository.id
if ($null -eq $pr -or $event.action -cnotin @('opened','synchronize') -or
    $event.repository.full_name -cne 'muxby/manus-ai-agent' -or
    ($repoId -isnot [int] -and $repoId -isnot [long]) -or $repoId -le 0 -or
    $pr.head.repo.id -ne $repoId -or $pr.base.repo.id -ne $repoId -or
    $pr.head.repo.full_name -cne 'muxby/manus-ai-agent' -or $pr.base.repo.full_name -cne 'muxby/manus-ai-agent' -or
    $pr.draft -ne $true -or $pr.base.ref -cne 'main' -or
    $pr.number -ne [long]$env:PR_NUMBER -or $pr.head.sha -cne $env:EXPECTED_SHA -or -not $branchApproved) {
    throw 'Native vault test refused: expected an approved same-repository draft event and exact checked-out head.'
}

$evidence = Join-Path $PWD 'native-smoke-evidence/windows-vault.json'
[void][IO.Directory]::CreateDirectory((Split-Path -Parent $evidence))
$report = [ordered]@{schema=1; source_commit=$env:EXPECTED_SHA; status='not-verified'; checks=@(); failed_at=$null; cleanup='not-needed'}
$step = 'initialize'
$fixture = $null
$mayOwn = $false
$app = $null
$rules = @()
$work = Join-Path $env:RUNNER_TEMP ('manus-vault-'+[guid]::NewGuid().ToString('N'))
$install = Join-Path $work 'app'
$exe = Join-Path $install 'manus-tauri.exe'
$rulePrefix = 'ManusVaultSmoke-'+[guid]::NewGuid().ToString('N')+'-'
$okay = $false
function WriteEvidence {
  # Only prewritten stage labels and source SHA enter the evidence file.
  $json = $report | ConvertTo-Json -Depth 4
  if ($fixture -and $json.Contains($fixture)) { throw 'Evidence privacy check failed.' }
  [IO.File]::WriteAllText($evidence,$json)
}
function Mark([string]$label) { $report.checks += $label; WriteEvidence }
function Await([scriptblock]$probe,[int]$seconds=25) {
  $limit=[DateTime]::UtcNow.AddSeconds($seconds)
  do {
    try { $v = & $probe; if ($v) { return $v } }
    catch [Windows.Automation.ElementNotAvailableException] {}
    Start-Sleep -Milliseconds 180
  } while ([DateTime]::UtcNow -lt $limit)
  throw 'Timed out waiting for an app state.'
}
function FindAllNamed($root,[string]$name,$type) {
  $a=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$name)
  $b=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,$type)
  $cond=[Windows.Automation.AndCondition]::new([Windows.Automation.Condition[]]@($a,$b))
  # Enumerate matching elements only within our verified HWND. Never enumerate the desktop.
  $items = $root.FindAll([Windows.Automation.TreeScope]::Descendants,$cond)
  for ($i=0; $i -lt $items.Count; $i++) { $items.Item($i) }
}
function One($root,[string]$name,$type) {
  Await {
    $items = @(FindAllNamed $root $name $type)
    if ($items.Count -gt 1) { throw 'Ambiguous control on disposable test profile.' }
    if ($items.Count -eq 1) { $items[0] }
  }
}
function Press($element) {
  if (-not $element.Current.IsEnabled) { throw 'Expected enabled control.' }
  $element.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}
function OpenKeys([bool]$first) {
  if ($script:app -and -not $script:app.HasExited) { throw 'Previous instance still running.' }
  $script:app=Start-Process -FilePath $exe -WorkingDirectory $work -PassThru
  $hwnd=Await {
    $script:app.Refresh()
    if ($script:app.HasExited) { throw 'Installed app exited before creating its own window.' }
    if ($script:app.MainWindowHandle -ne [IntPtr]::Zero) { $script:app.MainWindowHandle }
  } 45
  $w=[Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if ($w.Current.ProcessId -ne $script:app.Id -or $w.Current.Name -cne 'Manus Agent' -or $w.Current.IsOffscreen) {
    throw 'Not the visible app-owned main window.'
  }
  if ($first) { Press (One $w 'Skip Setup' $button) }
  Press (One $w 'Application settings' $button)
  Press (One $w 'API Keys' $button)
  $field=One $w 'Anthropic API key' $edit
  if (-not $field.Current.IsEnabled -or -not $field.Current.IsPassword) { throw 'Secure enabled key input unavailable.' }
  return $w
}
function CloseApp {
  if (-not $script:app -or $script:app.HasExited -or -not $script:app.CloseMainWindow() -or
      -not $script:app.WaitForExit(12000) -or $script:app.ExitCode -ne 0) { throw 'App did not close normally.' }
}
function CleanPage($w) {
  # This isolated profile has exactly three native key rows and the keyless Ollama row.
  Await {
    (@(FindAllNamed $w 'Key not configured' $text).Count -eq 3) -and
    (@(FindAllNamed $w 'Delete Key' $button).Count -eq 0) -and
    (@(FindAllNamed $w 'Key saved' $text).Count -eq 0)
  } | Out-Null
}
function SavedPage($w) {
  Await {
    (@(FindAllNamed $w 'Key not configured' $text).Count -eq 2) -and
    (@(FindAllNamed $w 'Delete Key' $button).Count -eq 1) -and
    (@(FindAllNamed $w 'Key saved' $text).Count -eq 1)
  } | Out-Null
  $reveal=One $w 'Show entered Anthropic key' $button
  if ($reveal.Current.IsEnabled) { throw 'Stored key unexpectedly exposed in editable draft.' }
}
try {
  WriteEvidence
  $step='host-interactive'
  if (-not [Environment]::UserInteractive -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) { throw 'No interactive Windows session.' }
  foreach ($assembly in @('UIAutomationClient', 'UIAutomationTypes')) { Add-Type -AssemblyName $assembly }
  Add-Type -Path (Join-Path $PSScriptRoot 'windows-vault-slot.cs')
  $button=[Windows.Automation.ControlType]::Button
  $edit=[Windows.Automation.ControlType]::Edit
  $text=[Windows.Automation.ControlType]::Text
  $step='require-absent-before-test'
  if ([ManusFixtureSlot]::HasEntry()) { throw 'A credential already exists; refusing to modify it.' }
  Mark 'credential-slot-was-empty'
  $step='install-package'
  [void][IO.Directory]::CreateDirectory($work)
  $packs=@(Get-ChildItem -File 'src-tauri/target/release/bundle/nsis/*.exe')
  if ($packs.Count -ne 1) { throw 'Expected one locally built installer.' }
  $runtime=Join-Path ${env:ProgramFiles(x86)} 'Microsoft/EdgeWebView/Application'
  $wv=@(Get-ChildItem -Path "$runtime/*/msedgewebview2.exe" -File -ErrorAction SilentlyContinue)
  if (!$wv.Count) { throw 'Preinstalled WebView2 required.' }
  $setup=Start-Process $packs[0].FullName -ArgumentList "/S /NS /D=$install" -PassThru
  if (-not $setup.WaitForExit(90000) -or $setup.ExitCode -ne 0 -or -not [IO.File]::Exists($exe)) { throw 'Install failed.' }
  $step='deny-outbound-network'
  # Rules exist only on this disposable VM and only for the exact test app/WebView2 images.
  foreach ($path in @($exe)+@($wv | ForEach-Object { $_.FullName })) {
    $id=$rulePrefix+$rules.Count
    New-NetFirewallRule -Name $id -DisplayName $id -Direction Outbound -Action Block -Profile Any -Program $path -Enabled True | Out-Null
    $rules += $id
  }
  $profiles=@(Get-NetFirewallProfile -PolicyStore ActiveStore)
  if ($profiles.Count -lt 3 -or @($profiles | Where-Object { $_.Enabled -ne $true }).Count -ne 0) { throw 'Active firewall is not enforcing all profiles.' }
  foreach ($id in $rules) {
    $enforced=Get-NetFirewallRule -PolicyStore ActiveStore -Name $id -ErrorAction Stop
    if ($enforced.Enabled -ne 'True' -or $enforced.Direction -ne 'Outbound' -or $enforced.Action -ne 'Block') { throw 'Outbound isolation not active.' }
  }
  $env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $work 'fresh-webview-profile'
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--force-renderer-accessibility --disable-background-networking --disable-sync --proxy-server=127.0.0.1:9 --proxy-bypass-list=tauri.localhost'
  Mark 'network-blocked-before-app-launch'
  $step='open-installed-settings'
  $w=OpenKeys $true
  CleanPage $w
  $field=One $w 'Anthropic API key' $edit
  # Use only UIA on the password control of this app. No clipboard, synthetic global keystrokes,
  # DOM/debug bridge, direct Tauri invocation or programmatic OS credential writes.
  $step='type-and-save-in-settings'
  if ([ManusFixtureSlot]::HasEntry()) { throw 'Credential appeared before submission.' }
  $fixture='not-a-real-key.manus-fixture.'+[guid]::NewGuid().ToString('N')
  $field.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($fixture)
  $mayOwn=$true
  Press (One $w 'Save Anthropic access' $button)
  [void](One $w 'Saved key and access point.' $text)
  SavedPage $w
  $step='os-vault-exact-value'
  if (-not [ManusFixtureSlot]::IsFixture($fixture)) { throw 'Saved value not in real OS vault.' }
  Mark 'settings-saved-exact-synthetic-value-in-windows-credential-manager'
  $step='relaunch-and-read-presence'
  CloseApp
  $w=OpenKeys $false
  SavedPage $w
  if (-not [ManusFixtureSlot]::IsFixture($fixture)) { throw 'Fixture did not survive app relaunch.' }
  Mark 'fresh-process-found-saved-key-but-did-not-reveal-it'
  $step='delete-in-settings'
  if (-not [ManusFixtureSlot]::IsFixture($fixture)) { throw 'Refusing to delete an unknown credential.' }
  Press (One $w 'Delete Key' $button)
  [void](One $w 'Key deleted from keychain.' $text)
  CleanPage $w
  if ([ManusFixtureSlot]::HasEntry()) { throw 'OS entry still exists.' }
  Mark 'settings-delete-removed-real-os-entry'
  $step='relaunch-and-confirm-absence'
  CloseApp
  $w=OpenKeys $false
  CleanPage $w
  if ([ManusFixtureSlot]::HasEntry()) { throw 'OS entry reappeared.' }
  CloseApp
  Mark 'fresh-process-and-os-both-confirmed-key-absent'
  $okay=$true
} catch {
  # Caught platform/UIA errors sometimes include displayed values. Never serialize or rethrow them.
  $report.failed_at=$step
} finally {
  try {
    if ($app -and -not $app.HasExited) { $app.Kill(); if (-not $app.WaitForExit(8000)) { throw 'Process still running.' } }
    if ($mayOwn) {
      [ManusFixtureSlot]::DeleteOwnedFixture($fixture)
      if ([ManusFixtureSlot]::HasEntry()) { throw 'Slot not empty after cleanup.' }
      $report.cleanup='slot-absent'
    }
  } catch { $okay=$false; $report.cleanup='could-not-confirm'; if (-not $report.failed_at) { $report.failed_at='fixture-cleanup' } }
  foreach ($id in $rules) {
    try { Remove-NetFirewallRule -Name $id -ErrorAction Stop | Out-Null }
    catch { $okay=$false; if (-not $report.failed_at) { $report.failed_at='remove-test-firewall-rule' } }
  }
  if ($okay) { $report.status='passed' } else { $report.status='not-verified' }
  WriteEvidence
}
if (-not $okay) { throw ('Native credential acceptance not verified: '+$report.failed_at) }
Write-Host 'PASS: real native credential save, relaunch, and delete verified; synthetic slot absent.'
