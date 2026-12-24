# Invoked in the same disposable hosted process after the standard NSIS startup
# test passes. All renderer actions are UIA descendants of the verified HWND.
param([Parameter(Mandatory)][int]$OwnerPid,[Parameter(Mandatory)][string]$InstalledExe,
      [Parameter(Mandatory)][string]$Work)
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'Workspace acceptance requires a disposable hosted Windows runner.'
}
$workRoot=[IO.Path]::GetFullPath($Work)
$tempRoot=[IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\')
if (-not [string]::Equals([IO.Path]::GetDirectoryName($workRoot),$tempRoot,[StringComparison]::OrdinalIgnoreCase) -or
  (Split-Path $workRoot -Leaf) -cnotmatch '^manus-native-[a-f0-9]+$' -or
  ((Get-Item -LiteralPath $workRoot).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
  throw 'Invalid isolated workspace acceptance directory.'
}
$process=Get-Process -Id $OwnerPid
if (-not [string]::Equals([IO.Path]::GetFullPath($process.Path),[IO.Path]::GetFullPath($InstalledExe),[StringComparison]::OrdinalIgnoreCase)) {
  throw 'Installed process identity mismatch.'
}
$hwnd=$process.MainWindowHandle
$window=[Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($window.Current.ProcessId -ne $OwnerPid -or $window.Current.Name -cne 'Manus Agent' -or $window.Current.IsOffscreen) {
  throw 'No visible verified Manus HWND.'
}
$ct=[Windows.Automation.ControlType]
$ae=[Windows.Automation.AutomationElement]
$scope=[Windows.Automation.TreeScope]
$head=(git rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $head -notmatch '^[0-9a-f]{40}$') { throw 'Exact checkout not verified.' }
$report=[ordered]@{source_commit=$head;installed_executable_sha256=(Get-FileHash -LiteralPath $InstalledExe -Algorithm SHA256).Hash;
  method='installed NSIS WebView2; owned UIA; scripted loopback model (not AI inference)';status='running';phase='start';passed=@()}
$evidencePath=Join-Path (Resolve-Path 'native-smoke-evidence').Path 'windows-workspace-fixture.json'
$fixtureState=Join-Path $workRoot 'workspace-fixture-state.json'
$fixture=$null; $script:dialogProcess=$null
$writeFolder=Join-Path $tempRoot ('manus-workspace-output-'+[Guid]::NewGuid().ToString('N'))
$readFolder=Join-Path $tempRoot ('manus-workspace-output-'+[Guid]::NewGuid().ToString('N'))
$file=Join-Path $writeFolder 'fixture-created.txt'
$utf8=[Text.UTF8Encoding]::new($false)
$body="Manus fixture write 100%.`n"
$readText="Manus fixture read. Violet crane.`n"
function Save-WorkspaceEvidence { $report | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 $evidencePath }
function Phase([string]$name) { $report.phase=$name; Save-WorkspaceEvidence }
function Mark([string]$value) { $report.passed+=$value; Save-WorkspaceEvidence; Write-Host ('PASS: '+$value) }
function Await-Workspace([scriptblock]$probe,[int]$seconds=30) {
  $end=[DateTime]::UtcNow.AddSeconds($seconds)
  do {
    $process.Refresh()
    if ($process.HasExited -or $process.MainWindowHandle -ne $hwnd) { throw 'Original app window ended.' }
    try { $v=& $probe; if ($v) { return $v } } catch [Windows.Automation.ElementNotAvailableException] { }
    Start-Sleep -Milliseconds 200
  } while ([DateTime]::UtcNow -lt $end)
  throw 'Expected app-owned UI or fixture state not observed.'
}
function Find-Visible([string]$name,$type,[bool]$prefix=$false) {
  $nodes=$window.FindAll($scope::Descendants, [Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,$type))
  foreach ($node in $nodes) {
    if ($node.Current.IsOffscreen) { continue }
    if (($prefix -and ([string]$node.Current.Name).StartsWith($name,[StringComparison]::Ordinal)) -or
      (-not $prefix -and $node.Current.Name -ceq $name)) { $node }
  }
}
function One([string]$name,$type,[bool]$prefix=$false) {
  Await-Workspace {
    $items=@(Find-Visible $name $type $prefix)
    if ($items.Count -gt 1) { throw 'Ambiguous app control.' }
    if ($items.Count -eq 1) { $items[0] }
  }
}
function See([string]$text,[bool]$prefix=$false) { Await-Workspace { @(Find-Visible $text $ct::Text $prefix).Count -gt 0 } | Out-Null }
function Press-Workspace($element) {
  if (-not $element.Current.IsEnabled -or $element.Current.IsOffscreen) { throw 'Expected visible enabled control.' }
  $element.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}
function Push([string]$name,[bool]$prefix=$false) { Press-Workspace (One $name $ct::Button $prefix) }
function Edit([string]$name,[string]$value) {
  $element=Await-Workspace {
    $items=@(Find-Visible $name $ct::Edit)
    # Some WebView2 versions expose the textarea placeholder as HelpText
    # rather than Name. Never pick an arbitrary editable control.
    if (!$items.Count -and $name -ceq 'Describe your next objective...') {
      $items=@($window.FindAll($scope::Descendants,[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,$ct::Edit)) |
        Where-Object { -not $_.Current.IsOffscreen -and $_.Current.HelpText -ceq $name })
    }
    if ($items.Count -gt 1) { throw 'Ambiguous app edit control.' }
    if ($items.Count -eq 1) { $items[0] }
  }
  if (-not $element.Current.IsEnabled -or $element.Current.IsPassword) { throw 'Expected an enabled noncredential field.' }
  $pattern=$element.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $pattern.SetValue($value)
  # React may replace the accessibility element after changing its value.
  # Reacquire the same field by its exact app-owned selector, not the stale object.
  Await-Workspace {
    $current=@(Find-Visible $name $ct::Edit)
    if (!$current.Count -and $name -ceq 'Describe your next objective...') {
      $current=@($window.FindAll($scope::Descendants,[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,$ct::Edit)) |
        Where-Object { -not $_.Current.IsOffscreen -and $_.Current.HelpText -ceq $name })
    }
    if ($current.Count -gt 1) { throw 'Ambiguous changed edit control.' }
    if ($current.Count -ne 1 -or $current[0].Current.IsPassword) { return $false }
    $current[0].GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -ceq $value
  } | Out-Null
}
function Start-OwnedDialog([string]$action,[string]$target='', [string]$text='',
                           [string]$expected='none',[string]$baseline='') {
  if ($script:dialogProcess -and -not $script:dialogProcess.HasExited) { throw 'Previous owned dialog operation still active.' }
  function Quote([string]$value) { "'" + $value.Replace("'","''") + "'" }
  $command='& '+(Quote (Join-Path $PSScriptRoot 'workspace-native-dialog.ps1'))+
      ' -OwnerPid '+$OwnerPid+' -InstalledExe '+(Quote $InstalledExe)+' -Action '+(Quote $action)+
      ' -Target '+(Quote $target)+' -Text '+(Quote $text)+
      ' -ExpectedFileState '+(Quote $expected)+' -BaselineBase64 '+(Quote $baseline)
  $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
  $script:dialogProcess=Start-Process -FilePath 'powershell.exe' -ArgumentList "-NoProfile -NonInteractive -EncodedCommand $encoded" -PassThru -WindowStyle Hidden
}
function Finish-OwnedDialog {
  if (-not $script:dialogProcess.WaitForExit(28000) -or $script:dialogProcess.ExitCode -ne 0) {
    throw 'Expected native owned dialog selector or action not verified.'
  }
  $script:dialogProcess=$null
}
function Assert-NoOwnedDialog { Start-OwnedDialog 'assert-none'; Finish-OwnedDialog }
function Read-State {
  $fixture.Refresh()
  if ($fixture.HasExited) { throw 'Loopback fixture ended.' }
  if (-not (Test-Path -LiteralPath $fixtureState -PathType Leaf)) { return }
  $state=Get-Content -Raw -LiteralPath $fixtureState -Encoding UTF8 | ConvertFrom-Json
  if ($state.failed -or $state.premature_read_content) { throw 'Fixture rejected request or premature content.' }
  $state
}
function Count-Case($state,[string]$field,[string]$case) {
  $entry=$state.$field.PSObject.Properties[$case]
  if ($null -eq $entry) { return 0 }; [int]$entry.Value
}
function Expect-File([bool]$created) {
  $items=@(Get-ChildItem -LiteralPath $writeFolder -Force)
  if (-not $created) {
    if ($items.Count -ne 0) { throw 'Unexpected file before consent.' }
  } else {
    if ($items.Count -ne 1 -or $items[0].Name -cne 'fixture-created.txt' -or $items[0].PSIsContainer -or
      [Convert]::ToBase64String([IO.File]::ReadAllBytes($file)) -cne [Convert]::ToBase64String($utf8.GetBytes($body))) {
      throw 'Actual file bytes or directory membership differed.'
    }
  }
}
function DenialCount([string]$tool) {
  $label="Permission not granted for $tool. The tool did not run, and the task was stopped."
  @($window.FindAll($scope::Descendants,[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,$ct::Text)) |
    Where-Object { $_.Current.Name -ceq $label }).Count
}
function Confirm-Denial([string]$tool,[string]$case,[int]$previous) {
  # A previous run already displayed the same error. Require newly present
  # terminal evidence and disappearance of the current consent prompt.
  Await-Workspace {
    (DenialCount $tool) -gt $previous -and
      @(Find-Visible 'Permission Required' $ct::Text).Count -eq 0 -and
      @(Find-Visible 'Allow once' $ct::Button $true).Count -eq 0
  } | Out-Null
  if ((Count-Case (Read-State) 'observations' $case) -ne 0) { throw 'A denied action supplied a model observation.' }
}
function Submit([string]$case,[string]$tool) {
  Edit 'Describe your next objective...' "Use $tool for $case in the selected folder."
  Push 'Send objective'
  Await-Workspace { (Count-Case (Read-State) 'requests' $case) -eq 1 } | Out-Null
  See 'Permission Required'
  if ((Count-Case (Read-State) 'observations' $case) -ne 0) { throw 'Observation reached fixture before explicit consent.' }
}
function Wait-Observed([string]$case) {
  Await-Workspace { (Count-Case (Read-State) 'observations' $case) -eq 1 } | Out-Null
  See "Fixture observation received for $case."
}
function NoPersistent-Approval {
  if (@(Find-Visible 'Allow always' $ct::Button $true).Count -or @(Find-Visible 'Allow this session' $ct::Button $true).Count) {
    throw 'Write approval unexpectedly offers persistent permission.'
  }
}
function Write-Case([string]$case,[string]$proposal,[string]$choice,[bool]$alreadyCreated,[bool]$expectCreated) {
  $denials=DenialCount 'Workspace.createText'
  Submit $case 'Workspace.createText'
  See 'Workspace.createText'; See 'Exact destination'; See $file; See 'Full text preview'
  # UIA may normalize trailing whitespace; the OS confirmation helper checks
  # actual target and visible content, and disk bytes are compared independently.
  See ($proposal.TrimEnd())
  NoPersistent-Approval
  Expect-File $alreadyCreated
  if ($choice -eq 'deny') {
    Push 'Deny' $true
    Confirm-Denial 'Workspace.createText' $case $denials
  } else {
    $expected=if ($alreadyCreated) {'baseline'} else {'absent'}
    $baseline=if ($alreadyCreated) {[Convert]::ToBase64String($utf8.GetBytes($body))} else {''}
    Start-OwnedDialog $choice $file $proposal $expected $baseline
    Push 'Allow once' $true
    Finish-OwnedDialog
    if ($choice -eq 'no') {
      Confirm-Denial 'Workspace.createText' $case $denials
    } else { Wait-Observed $case }
  }
  Assert-NoOwnedDialog
  Expect-File $expectCreated
}
try {
  Save-WorkspaceEvidence
  Phase 'start-isolated-loopback-fixture'
  if (Get-NetTCPConnection -State Listen -LocalPort 11434 -ErrorAction SilentlyContinue) { throw 'Expected unused local fixture port.' }
  [void][IO.Directory]::CreateDirectory($writeFolder)
  [void][IO.Directory]::CreateDirectory($readFolder)
  [IO.File]::WriteAllBytes((Join-Path $readFolder 'fixture-readable.txt'),$utf8.GetBytes($readText))
  $fixtureScript=(Join-Path $PSScriptRoot 'windows_workspace_fixture.py')
  $fixture=Start-Process -FilePath 'python.exe' -ArgumentList ('"'+$fixtureScript+'" --work "'+$workRoot+'"') -PassThru -WindowStyle Hidden
  Await-Workspace { (Read-State).ready } | Out-Null
  Phase 'host-owned-loopback-listener'
  Await-Workspace {
    $listener=@(Get-NetTCPConnection -State Listen -LocalAddress '127.0.0.1' -LocalPort 11434 -ErrorAction SilentlyContinue)
    $listener.Count -eq 1 -and $listener[0].OwningProcess -eq $fixture.Id
  } | Out-Null
  Add-Type -AssemblyName System.Net.Http
  $handler=[Net.Http.HttpClientHandler]::new()
  $handler.UseProxy=$false
  $client=[Net.Http.HttpClient]::new($handler)
  try {
    $client.Timeout=[TimeSpan]::FromSeconds(4)
    $health=$client.GetStringAsync('http://127.0.0.1:11434/fixture-health').GetAwaiter().GetResult() | ConvertFrom-Json
    if ($health.ready -ne $true) { throw 'Unexpected owned fixture health response.' }
  } finally { $client.Dispose(); $handler.Dispose() }
  $report.host_loopback_fixture_verified=$true
  Save-WorkspaceEvidence
  Phase 'keyless-loopback-endpoint-edit'
  Edit 'Ollama Local API access point' 'http://127.0.0.1:11434'
  Phase 'keyless-loopback-endpoint-save'
  Push 'Save Ollama Local access point'
  See 'Saved access point: http://127.0.0.1:11434'
  Phase 'keyless-loopback-ai-models'
  Push 'AI Models'
  Phase 'keyless-loopback-rendered-endpoint'
  See 'Access point: http://127.0.0.1:11434'
  Phase 'keyless-loopback-discovery-request'
  Push 'Find Ollama models'
  Await-Workspace { (Read-State).tags_accepted -ge 1 } | Out-Null
  Phase 'keyless-loopback-discovery-visible'
  See 'Found 1 local model(s).'
  Phase 'keyless-loopback-select-combobox'
  $combo=One 'Choose a local Ollama model' $ct::ComboBox
  if (-not $combo.Current.IsEnabled -or $combo.Current.IsOffscreen) { throw 'Expected enabled visible local model list.' }
  $expand=$null
  if ($combo.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$expand)) {
    Phase 'keyless-loopback-expand-combobox'
    if ($expand.Current.ExpandCollapseState -ne [Windows.Automation.ExpandCollapseState]::Expanded) { $expand.Expand() }
  } else {
    # A WebView implementation may expose a visible actionable control as
    # Invoke rather than ExpandCollapse. Use only the exact known ComboBox.
    Phase 'keyless-loopback-invoke-combobox'
    Press-Workspace $combo
  }
  Phase 'keyless-loopback-exact-model-option'
  $option=Await-Workspace {
    # Exact accessible option inside the verified application tree only.
    $options=@(Find-Visible 'workspace-acceptance:latest' $ct::ListItem)
    $options+=@(Find-Visible 'workspace-acceptance:latest' $ct::MenuItem)
    if ($options.Count -gt 1) { throw 'Ambiguous local model option.' }
    if ($options.Count -eq 1) { $options[0] }
  }
  if (-not $option.Current.IsEnabled -or $option.Current.IsOffscreen) { throw 'Expected enabled visible local model option.' }
  Phase 'keyless-loopback-select-exact-model'
  $selection=$null
  if ($option.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern,[ref]$selection)) { $selection.Select() }
  else { Press-Workspace $option }
  Phase 'keyless-loopback-selected-label'
  See 'Primary model: workspace-acceptance:latest (local, no API key)'
  Phase 'keyless-loopback-return-to-workspace'
  Push 'Back to workspace'
  Mark 'configured selected keyless scripted loopback model in actual installed UI'
  Phase 'owned-output-picker'
  Start-OwnedDialog 'pick' $writeFolder
  Push 'Choose output folder'
  Finish-OwnedDialog
  [void](One 'Disconnect output folder' $ct::Button)
  Mark 'actual app-owned output folder picker accepted isolated target'
  Phase 'in-app-write-denial'
  Write-Case 'WINDOWS_WORKSPACE_DENY' "deny must not create a file.`n" 'deny' $false $false
  Mark 'in-app Deny blocked new file and supplied no observation'
  Phase 'native-no'
  Write-Case 'WINDOWS_WORKSPACE_NO' "native No must not create a file.`n" 'no' $false $false
  Mark 'native No prevented file creation after in-app approval'
  Phase 'native-yes'
  Write-Case 'WINDOWS_WORKSPACE_YES' $body 'yes' $false $true
  Mark 'native Yes created one file with exact expected bytes'
  Phase 'native-existing-file-refusal'
  Write-Case 'WINDOWS_WORKSPACE_COLLISION' "must not replace the first file.`n" 'yes' $true $true
  Mark 'second approval could not overwrite existing exact bytes'
  Phase 'disconnect-output-folder'
  Push 'Disconnect output folder'
  [void](One 'Choose output folder' $ct::Button)
  Mark 'output selection disconnected'
  Phase 'owned-webview-read-picker'
  Start-OwnedDialog 'pick-read' $readFolder
  Push 'Choose workspace folder'
  Finish-OwnedDialog
  [void](One 'Disconnect folder' $ct::Button)
  Mark 'verified app-owned read-only directory picker'
  Phase 'read-denial'
  $denials=DenialCount 'Workspace.readText'
  Submit 'WINDOWS_WORKSPACE_READ_DENY' 'Workspace.readText'
  See 'Workspace.readText'; See 'Execute tool Workspace.readText on fixture-readable.txt.' $true
  Push 'Deny' $true
  Confirm-Denial 'Workspace.readText' 'WINDOWS_WORKSPACE_READ_DENY' $denials
  Mark 'denied read sent no selected-file observation'
  Phase 'read-approval'
  Submit 'WINDOWS_WORKSPACE_READ_ALLOW' 'Workspace.readText'
  See 'Workspace.readText'; See 'Execute tool Workspace.readText on fixture-readable.txt.' $true
  if ((Read-State).read_verified) { throw 'Selected read arrived before approval.' }
  Push 'Allow once' $true
  Wait-Observed 'WINDOWS_WORKSPACE_READ_ALLOW'
  if (-not (Read-State).read_verified) { throw 'Exact selected bytes not observed.' }
  Push 'Disconnect folder'
  [void](One 'Choose workspace folder' $ct::Button)
  Mark 'approved read sent exact selected synthetic text and selection disconnected'
  Expect-File $true
  $report.status='passed'
  Phase 'complete'
} catch {
  # Raw exception messages may contain control values. Only fixed category,
  # exception type names and script line numbers are evidence here.
  $report.status='not-verified'
  # Only fixed expected status labels; do not record arbitrary renderer text.
  try {
    $report.discovery_ui=[ordered]@{
      expected_endpoint=@(Find-Visible 'Access point: http://127.0.0.1:11434' $ct::Text).Count -gt 0;
      expected_endpoint_in_tree=@($window.FindAll($scope::Descendants,[Windows.Automation.PropertyCondition]::new($ae::NameProperty,'Access point: http://127.0.0.1:11434'))).Count -gt 0;
      default_endpoint_visible=@(Find-Visible 'Access point: http://localhost:11434' $ct::Text).Count -gt 0;
      local_discovery_visible=@(Find-Visible 'Find Ollama models' $ct::Button).Count -gt 0;
      saved_expected_endpoint=@(Find-Visible 'Saved access point: http://127.0.0.1:11434' $ct::Text).Count -gt 0;
      service_unreachable=@(Find-Visible 'Could not reach Ollama at http://127.0.0.1:11434.' $ct::Text $true).Count -gt 0;
      model_found=@(Find-Visible 'Found 1 local model(s).' $ct::Text).Count -gt 0
    }
  } catch { $report.discovery_ui='not-readable' }
  $report.failure_line=$_.InvocationInfo.ScriptLineNumber
  $report.failure_types=@()
  $errorType=$_.Exception
  for ($idx=0; $errorType -and $idx -lt 4; $idx++) {
    $kind=$errorType.GetType().FullName
    $report.failure_types += $(if ($kind -match '^[A-Za-z0-9_.]+$') {$kind} else {'unclassified'})
    $errorType=$errorType.InnerException
  }
  if (Test-Path -LiteralPath $fixtureState -PathType Leaf) {
    try {
      $safe=Get-Content -Raw -LiteralPath $fixtureState -Encoding UTF8 | ConvertFrom-Json
      $report.fixture_discovery=[ordered]@{tags_accepted=[int]$safe.tags_accepted;tags_rejected=[int]$safe.tags_rejected;
        options_accepted=[int]$safe.options_accepted;options_rejected=[int]$safe.options_rejected;fixture_failed=[bool]$safe.failed}
    } catch { $report.fixture_discovery='not-readable' }
  }
  throw ('Installed Windows workspace acceptance not verified at phase: '+$report.phase)
} finally {
  if ($script:dialogProcess -and -not $script:dialogProcess.HasExited) { $script:dialogProcess.Kill() }
  if ($fixture -and -not $fixture.HasExited) { $fixture.Kill(); [void]$fixture.WaitForExit(4000) }
  Save-WorkspaceEvidence
}
