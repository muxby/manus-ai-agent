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
. (Join-Path $PSScriptRoot 'workspace-preview-policy.ps1')
$head=(git rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0 -or $head -notmatch '^[0-9a-f]{40}$') { throw 'Exact checkout not verified.' }
if ($env:GITHUB_EVENT_NAME -cne 'pull_request' -or $env:MANUS_NATIVE_WINDOWS_WORKSPACE -cne 'true' -or
    -not (Test-Path -LiteralPath $env:GITHUB_EVENT_PATH -PathType Leaf)) { throw 'Workspace acceptance requires the explicit owned draft event.' }
$event=Get-Content -LiteralPath $env:GITHUB_EVENT_PATH -Raw | ConvertFrom-Json
$repoId=$event.repository.id
if ($event.action -cnotin @('opened','synchronize') -or $event.repository.full_name -cne 'muxby/manus-ai-agent' -or
    $event.pull_request.number -ne 26 -or $event.pull_request.draft -ne $true -or $event.pull_request.base.ref -cne 'main' -or
    ($repoId -isnot [int] -and $repoId -isnot [long]) -or $repoId -le 0 -or
      $event.pull_request.head.repo.id -ne $repoId -or $event.pull_request.base.repo.id -ne $repoId -or
    $event.pull_request.head.repo.full_name -cne $event.repository.full_name -or $event.pull_request.base.repo.full_name -cne $event.repository.full_name -or
    $event.pull_request.head.ref -cne 'manus-sprint-native-windows-workspace-v2-20261224' -or
    $event.pull_request.head.sha -cne $head) { throw 'Unexpected workspace draft scope or source revision.' }
$report=[ordered]@{source_commit=$head;installed_executable_sha256=(Get-FileHash -LiteralPath $InstalledExe -Algorithm SHA256).Hash;
  method='installed NSIS WebView2; owned UIA; scripted loopback model (not AI inference)';status='running';phase='start';passed=@()}
$evidencePath=Join-Path (Resolve-Path 'native-smoke-evidence').Path 'windows-workspace-fixture.json'
$fixtureState=Join-Path $workRoot 'workspace-fixture-state.json'
$fixture=$null; $script:dialogProcess=$null; $script:dialogProbePath=$null; $script:dialogAction=$null
$browseParent=Join-Path $tempRoot ('manus-workspace-output-parent-'+[Guid]::NewGuid().ToString('N'))
$writeFolder=Join-Path $browseParent ('manus-workspace-output-'+[Guid]::NewGuid().ToString('N'))
$readFolder=Join-Path $tempRoot ('manus-workspace-output-'+[Guid]::NewGuid().ToString('N'))
$file=Join-Path $writeFolder 'fixture-created.txt'
$displayWriteFolder=$writeFolder
$utf8=[Text.UTF8Encoding]::new($false)
$body="Manus fixture write 100%.`n"
$readText="Manus fixture read. Violet crane.`n"
function Save-WorkspaceEvidence { $report | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 $evidencePath }
# Fixed-stage case diagnostics. All cases, tools and labels below are the
# owned synthetic fixture literals; never include paths, prompt or UI text.
$script:currentCase=$null; $script:currentTool=$null; $script:currentProposal=$null
function Begin-WorkspaceCase([string]$case,[string]$tool,[string]$proposal,[string]$choice) {
  if ($case -cnotin @('WINDOWS_WORKSPACE_DENY','WINDOWS_WORKSPACE_NO','WINDOWS_WORKSPACE_YES','WINDOWS_WORKSPACE_COLLISION',
      'WINDOWS_WORKSPACE_READ_DENY','WINDOWS_WORKSPACE_READ_ALLOW') -or
      $tool -cnotin @('Workspace.createText','Workspace.readText') -or $choice -cnotin @('deny','no','yes','allow')) {
    throw 'Unexpected fixed synthetic case identity.'
  }
  $script:currentCase=$case; $script:currentTool=$tool; $script:currentProposal=$proposal
  $report.task_case=[ordered]@{case=$case; tool=$tool; choice=$choice; step='begin'; denial_baseline=$null}
  Save-WorkspaceEvidence
}
function Case-Step([string]$step) {
  if (!$report.task_case -or $step -cnotin @('begin','objective-edit','send-objective','wait-fixture-request',
      'wait-permission-required','assert-no-preapproval-observation','verify-tool-label','verify-destination-label',
      'verify-destination-value','verify-preview-label','verify-preview-content','verify-no-persistent-approval',
      'verify-files-before-consent','invoke-deny','start-native-helper','invoke-allow-once','finish-native-helper',
      'wait-terminal-denial','verify-denial-no-observation','wait-approved-observation','wait-visible-final',
      'assert-no-native-dialog','verify-files-after-consent','verify-read-target-label','verify-no-premature-read',
      'verify-read-result','disconnect-read-folder','complete')) { throw 'Unexpected fixed synthetic case step.' }
  $report.task_case.step=$step
  Save-WorkspaceEvidence
}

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
# At normal window height the optional composer controls scroll separately
# from the text field. Use only the app-owned named region and its exact
# descendants, not global scrolling, coordinates or a hidden control invoke.
function Exact-Descendant($parent,[string[]]$names,$type=$null) {
  $items=@(foreach ($name in $names) {
    $condition=[Windows.Automation.PropertyCondition]::new($ae::NameProperty,$name)
    if ($type) {
      $condition=[Windows.Automation.AndCondition]::new([Windows.Automation.Condition[]]@(
        $condition, [Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,$type)))
    }
    $parent.FindAll($scope::Descendants,$condition) | Where-Object { $_.Current.Name -ceq $name }
  })
  if ($items.Count -gt 1) { throw 'Ambiguous exact composer control.' }
  if ($items.Count -eq 1) { $items[0] }
}
function Composer-Region {
  $region=Exact-Descendant $window 'Composer controls and folder access'
  if ($region -and -not $region.Current.IsOffscreen) { $region }
}
function Visible-ComposerDescendant([string[]]$names,$type) {
  $region=Composer-Region
  if (!$region) { return }
  $target=Exact-Descendant $region $names $type
  if ($target -and -not $target.Current.IsOffscreen) { $target }
}
function Reveal-ComposerControl([string[]]$names,$type) {
  $diag=[ordered]@{region_visible=$false; initial_target_in_tree=$false; initially_visible=$false;
    scroll_item_supported=$false; region_scroll_supported=$false; pages=0; revealed=$false}
  $report.composer_reveal=$diag
  $region=Await-Workspace { Composer-Region }
  $diag.region_visible=$true
  $target=Exact-Descendant $region $names $type
  $diag.initial_target_in_tree=$null -ne $target
  $diag.initially_visible=$target -and -not $target.Current.IsOffscreen
  if ($diag.initially_visible) { $diag.revealed=$true; Save-WorkspaceEvidence; return $target }
  $scrollItem=$null
  if ($target -and $target.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scrollItem)) {
    $diag.scroll_item_supported=$true
    $scrollItem.ScrollIntoView()
    for ($i=0; $i -lt 8; $i++) {
      Start-Sleep -Milliseconds 150
      $shown=Visible-ComposerDescendant $names $type
      if ($shown) { $diag.revealed=$true; Save-WorkspaceEvidence; return $shown }
    }
  }
  # A WebView2 version may expose scrolling on the region rather than the
  # individual descendant. Page through that exact region, bounded. Every
  # action still depends on the expected named element becoming visible.
  $region=Await-Workspace { Composer-Region }
  $scroller=$null
  if (!$region.TryGetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern,[ref]$scroller) -or
      !$scroller.Current.VerticallyScrollable) {
    Save-WorkspaceEvidence
    throw 'Exact composer control is not visible and its region cannot be scrolled.'
  }
  $diag.region_scroll_supported=$true
  $scroller.SetScrollPercent([Windows.Automation.ScrollPattern]::NoScroll,0)
  for ($i=0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 180
    $shown=Visible-ComposerDescendant $names $type
    if ($shown) { $diag.revealed=$true; Save-WorkspaceEvidence; return $shown }
    $region=Await-Workspace { Composer-Region }
    $scroller=$null
    if (!$region.TryGetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern,[ref]$scroller) -or
        !$scroller.Current.VerticallyScrollable -or $scroller.Current.VerticalScrollPercent -ge 100) { break }
    $scroller.Scroll([Windows.Automation.ScrollAmount]::NoAmount,[Windows.Automation.ScrollAmount]::LargeIncrement)
    $diag.pages++
  }
  Save-WorkspaceEvidence
  throw 'Exact composer control could not be revealed within its named region.'
}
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
  $script:dialogProbePath=Join-Path $workRoot ('dialog-evidence-'+[Guid]::NewGuid().ToString('N')+'.json')
  $script:dialogAction=$action
  $command='& '+(Quote (Join-Path $PSScriptRoot 'workspace-native-dialog.ps1'))+
      ' -OwnerPid '+$OwnerPid+' -OwnerHwnd '+($hwnd.ToInt64())+' -InstalledExe '+(Quote $InstalledExe)+' -Action '+(Quote $action)+
      ' -EvidencePath '+(Quote $script:dialogProbePath)+' -Target '+(Quote $target)+' -Text '+(Quote $text)+
      ' -ExpectedFileState '+(Quote $expected)+' -BaselineBase64 '+(Quote $baseline)
  $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
  $script:dialogProcess=Start-Process -FilePath 'powershell.exe' -ArgumentList "-NoProfile -NonInteractive -EncodedCommand $encoded" -PassThru -WindowStyle Hidden
  $report.native_dialog_helper=[ordered]@{completed=$false; exit_code=$null}
  Save-WorkspaceEvidence
}
function Read-DialogProbe {
  # Child evidence is diagnostic metadata only. Project only fixed categories
  # and typed flags/counts, never raw UI text, handles or user/test paths.
  if (!$script:dialogProbePath -or -not (Test-Path -LiteralPath $script:dialogProbePath -PathType Leaf)) { return }
  try {
    $raw=Get-Content -Raw -LiteralPath $script:dialogProbePath -Encoding UTF8 | ConvertFrom-Json
    if ($raw.action -cne $script:dialogAction -or $raw.status -cnotin @('running','passed','not-verified') -or
        $raw.phase -cnotin @('initialize','load-native-probe','verify-original-main','validate-synthetic-target','wait-native-dialog',
          'wait-exact-path-field','set-exact-path-field','verify-exact-path-field','wait-exact-button','invoke-exact-button',
          'wait-exact-folder-item','select-exact-folder-item','verify-exact-folder-item','wait-exact-folder-commit','invoke-exact-folder-commit',
          'wait-native-dismissal','verify-exact-confirmation-text','verify-file-at-native-boundary','assert-no-owned-dialog','complete')) { return }
    $safe=[ordered]@{action=$script:dialogAction; status=[string]$raw.status; phase=[string]$raw.phase}
    foreach ($flag in @('main_verified','native_dialog_verified','native_foreground_exact','uia_root_exact','uia_title_exact',
        'field_nested_edit','field_actionable','field_value_exact','field_selected_id','field_selected_folder_name',
        'field_selected_folder_relation','field_selected_combo_value','field_selected_filename_name',
        'field_selected_filename_relation','field_selected_filename_host','button_actionable','button_invoked','dialog_dismissed',
        'item_pattern_available','item_identity_exact','item_selected','item_container_observable','item_container_single_selection','item_parent_fixture_exact',
        'folder_commit_dialog_exact','folder_commit_idok_present','folder_commit_unique_direct_idok','folder_commit_same_pid',
        'folder_commit_direct_child','folder_commit_id_exact','folder_commit_button_class','folder_commit_push_style','folder_commit_visible_enabled',
        'folder_commit_native_select_folder','folder_commit_native_open','folder_commit_uia_exact','folder_commit_uia_label_matches',
        'folder_commit_invoke_available','folder_commit_identity_exact','folder_commit_label_stable',
        'folder_commit_uia_query_completed','folder_commit_uia_pid_exact','folder_commit_uia_hwnd_exact','folder_commit_uia_button_type',
        'folder_commit_uia_visible','folder_commit_uia_enabled','folder_commit_uia_structural_mismatch','folder_commit_provider_stable',
        'folder_commit_native_dispatch','folder_commit_native_returned','folder_commit_handle_stable','folder_commit_uia_runtime_stable',
        'confirmation_text_exact','file_boundary_exact')) { $safe[$flag]=$raw.$flag -is [bool] -and $raw.$flag }
    foreach ($count in @('field_anchors','field_candidates','field_owned_edit_controls','field_owned_combo_controls',
        'field_folder_text_labels','field_filename_text_labels','field_named_folder_anchors','field_related_folder_anchors',
        'field_named_filename_anchors','field_related_filename_anchors','field_exact_host_anchors','field_host_child_edits',
        'field_label_conflicts','field_visible_edit_controls','field_writable_visible_edit_controls','field_unlabeled_edit_controls',
        'field_exact_synthetic_item_matches','field_exact_synthetic_item_selectable',
        'item_candidates','button_candidates','transient_unavailable')) { $safe[$count]=[Math]::Max(0,[int]($raw.$count)) }
    if ($raw.native) {
      $safe.native=[ordered]@{main_enabled=$raw.native.main_enabled -is [bool] -and $raw.native.main_enabled; foreground_exact=$raw.native.foreground_exact -is [bool] -and $raw.native.foreground_exact}
      foreach ($count in @('title_in_process','direct_owned','owned_dialog_class','owned_visible_dialog','owned_exact_title','exact_visible_matches')) {
        $safe.native[$count]=[Math]::Max(0,[int]($raw.native.$count))
      }
    }
    $safe
  } catch { return }
}
function Finish-OwnedDialog {
  $exited=$script:dialogProcess.WaitForExit(28000)
  $code=if ($exited) {[int]$script:dialogProcess.ExitCode} else {$null}
  $probe=Read-DialogProbe
  $report.native_dialog_helper=[ordered]@{completed=$exited; exit_code=$code; probe=$probe}
  Save-WorkspaceEvidence
  if (!$exited -or $code -ne 0 -or !$probe -or $probe.status -cne 'passed' -or $probe.phase -cne 'complete' -or !$probe.main_verified) {
    throw 'Expected native owned dialog selector or action not verified.'
  }
  if ($script:dialogAction -ne 'assert-none') {
    if (!$probe.native_dialog_verified -or !$probe.native_foreground_exact -or !$probe.uia_root_exact -or
        !$probe.button_actionable -or !$probe.button_invoked -or !$probe.dialog_dismissed) { throw 'Owned native selection/confirmation evidence incomplete.' }
    if ($script:dialogAction -eq 'pick-from-start') {
      if ($probe.item_candidates -ne 1 -or !$probe.item_parent_fixture_exact -or !$probe.item_pattern_available -or
          !$probe.item_identity_exact -or !$probe.item_selected -or
          ($probe.item_container_observable -and !$probe.item_container_single_selection)) {
        throw 'Exact native selected child folder evidence incomplete.'
      }
      if ($probe.button_candidates -ne 1 -or !$probe.folder_commit_dialog_exact -or !$probe.folder_commit_idok_present -or
          !$probe.folder_commit_unique_direct_idok -or !$probe.folder_commit_same_pid -or !$probe.folder_commit_direct_child -or
          !$probe.folder_commit_id_exact -or !$probe.folder_commit_button_class -or !$probe.folder_commit_push_style -or
          !$probe.folder_commit_visible_enabled -or ($probe.folder_commit_native_select_folder -eq $probe.folder_commit_native_open) -or
          !$probe.folder_commit_uia_query_completed -or !$probe.folder_commit_provider_stable -or !$probe.folder_commit_handle_stable -or
          !$probe.folder_commit_identity_exact -or !$probe.folder_commit_label_stable) {
        throw 'Exact standard owned folder commit evidence incomplete.'
      }
      if ($probe.folder_commit_native_dispatch) {
        if (!$probe.folder_commit_native_returned -or !$probe.folder_commit_native_select_folder -or $probe.folder_commit_native_open -or
            !$probe.folder_commit_uia_structural_mismatch -or
            ($probe.folder_commit_uia_pid_exact -and $probe.folder_commit_uia_hwnd_exact -and $probe.folder_commit_uia_button_type) -or
            $probe.folder_commit_uia_exact -or $probe.folder_commit_uia_label_matches -or $probe.folder_commit_invoke_available -or
            $probe.folder_commit_uia_runtime_stable) {
          throw 'Native standard-IDOK dispatch or exact provider mismatch evidence incomplete.'
        }
      } elseif ($probe.folder_commit_native_returned -or $probe.folder_commit_uia_structural_mismatch -or
                !$probe.folder_commit_uia_pid_exact -or !$probe.folder_commit_uia_hwnd_exact -or !$probe.folder_commit_uia_button_type -or
                !$probe.folder_commit_uia_visible -or !$probe.folder_commit_uia_enabled -or
                !$probe.folder_commit_uia_exact -or !$probe.folder_commit_uia_label_matches -or !$probe.folder_commit_invoke_available -or
                !$probe.folder_commit_uia_runtime_stable) {
        throw 'Exact UIA IDOK invocation evidence incomplete.'
      }
    } elseif ($script:dialogAction -in @('pick','pick-read')) {
      if (!$probe.field_actionable -or !$probe.field_value_exact -or $probe.field_candidates -ne 1 -or
          $probe.field_label_conflicts -ne 0 -or
          !($probe.field_selected_id -or $probe.field_selected_folder_name -or $probe.field_selected_folder_relation -or
            $probe.field_selected_filename_name -or $probe.field_selected_filename_relation -or $probe.field_selected_filename_host)) {
        throw 'Exact native folder-field evidence incomplete.'
      }
    } elseif (!$probe.confirmation_text_exact -or !$probe.file_boundary_exact) { throw 'Exact native confirmation evidence incomplete.' }
  }
  $script:dialogProcess=$null
}
function Assert-NoOwnedDialog { Start-OwnedDialog 'assert-none'; Finish-OwnedDialog }
function Read-State {
  $fixture.Refresh()
  if ($fixture.HasExited) { throw 'Loopback fixture ended.' }
  if (-not (Test-Path -LiteralPath $fixtureState -PathType Leaf)) { return }
  $state=Get-Content -Raw -LiteralPath $fixtureState -Encoding UTF8 | ConvertFrom-Json
  if ($state.failed -or $state.premature_read_content -or $state.browse_path_leaked) { throw 'Fixture rejected request or private browse/read content.' }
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
  Case-Step 'wait-terminal-denial'
  # A previous run already displayed the same error. Require newly present
  # terminal evidence and disappearance of the current consent prompt.
  Await-Workspace {
    (DenialCount $tool) -gt $previous -and
      @(Find-Visible 'Permission Required' $ct::Text).Count -eq 0 -and
      @(Find-Visible 'Allow once' $ct::Button $true).Count -eq 0
  } | Out-Null
  Case-Step 'verify-denial-no-observation'
  if ((Count-Case (Read-State) 'observations' $case) -ne 0) { throw 'A denied action supplied a model observation.' }
}
function Submit([string]$case,[string]$tool) {
  Case-Step 'objective-edit'
  Edit 'Describe your next objective...' "Use $tool for $case in the selected folder."
  Case-Step 'send-objective'
  Push 'Send objective'
  Case-Step 'wait-fixture-request'
  Await-Workspace { (Count-Case (Read-State) 'requests' $case) -eq 1 } | Out-Null
  Case-Step 'wait-permission-required'
  See 'Permission Required'
  Case-Step 'assert-no-preapproval-observation'
  if ((Count-Case (Read-State) 'observations' $case) -ne 0) { throw 'Observation reached fixture before explicit consent.' }
}
function Wait-Observed([string]$case) {
  Case-Step 'wait-approved-observation'
  Await-Workspace { (Count-Case (Read-State) 'observations' $case) -eq 1 } | Out-Null
  Case-Step 'wait-visible-final'
  See "Fixture observation received for $case."
}
function NoPersistent-Approval {
  if (@(Find-Visible 'Allow always' $ct::Button $true).Count -or @(Find-Visible 'Allow this session' $ct::Button $true).Count) {
    throw 'Write approval unexpectedly offers persistent permission.'
  }
}
function Write-Case([string]$case,[string]$proposal,[string]$choice,[bool]$alreadyCreated,[bool]$expectCreated) {
  Begin-WorkspaceCase $case 'Workspace.createText' $proposal $choice
  $denials=DenialCount 'Workspace.createText'
  $report.task_case.denial_baseline=$denials
  Submit $case 'Workspace.createText'
  Case-Step 'verify-tool-label'
  See 'Workspace.createText'
  Case-Step 'verify-destination-label'
  See 'Exact destination'
  Case-Step 'verify-destination-value'
  See ($displayWriteFolder+'\fixture-created.txt')
  Case-Step 'verify-preview-label'
  See 'Full text preview'
  # Require actual full, visible read-only value inside the current owned
  # consent dialog, not a static label or a fixture response. The native
  # confirmation helper and exact disk-byte checks remain independent.
  Case-Step 'verify-preview-content'
  $previewProof=Await-Workspace {
    $proof=Exact-FilePreviewEvidence
    if ($proof.normalized_line_endings_exact -and $proof.identity_stable) { $proof }
  }
  if (!$report.Contains('exact_file_previews')) { $report.exact_file_previews=[ordered]@{} }
  $report.exact_file_previews[$case]=$previewProof
  Save-WorkspaceEvidence
  Case-Step 'verify-no-persistent-approval'
  NoPersistent-Approval
  Case-Step 'verify-files-before-consent'
  Expect-File $alreadyCreated
  if ($choice -eq 'deny') {
    Case-Step 'invoke-deny'
    Push 'Deny' $true
    Confirm-Denial 'Workspace.createText' $case $denials
  } else {
    $expected=if ($alreadyCreated) {'baseline'} else {'absent'}
    $baseline=if ($alreadyCreated) {[Convert]::ToBase64String($utf8.GetBytes($body))} else {''}
    Case-Step 'start-native-helper'
    Start-OwnedDialog $choice $file $proposal $expected $baseline
    Case-Step 'invoke-allow-once'
    Push 'Allow once' $true
    Case-Step 'finish-native-helper'
    Finish-OwnedDialog
    if ($choice -eq 'no') {
      Confirm-Denial 'Workspace.createText' $case $denials
    } else { Wait-Observed $case }
  }
  Case-Step 'assert-no-native-dialog'
  Assert-NoOwnedDialog
  Case-Step 'verify-files-after-consent'
  Expect-File $expectCreated
  Case-Step 'complete'
}
function Fixed-NameProbe($container,[string]$expected) {
  $condition=[Windows.Automation.PropertyCondition]::new($ae::NameProperty,$expected)
  $nodes=@($container.FindAll($scope::Descendants,$condition))
  $probe=[ordered]@{available=$true; overflow=$nodes.Count -gt 32; exact=0; visible=0;
      visible_text=0; visible_window=0; visible_group=0; visible_pane=0; visible_edit=0}
  if ($probe.overflow) { return $probe }
  foreach ($node in $nodes) {
    $current=$node.Current
    if ($current.Name -cne $expected) { continue }
    $probe.exact++
    if ($current.IsOffscreen) { continue }
    $probe.visible++
    if ($current.ControlType -eq $ct::Text) { $probe.visible_text++ }
    elseif ($current.ControlType -eq $ct::Window) { $probe.visible_window++ }
    elseif ($current.ControlType -eq $ct::Group) { $probe.visible_group++ }
    elseif ($current.ControlType -eq $ct::Pane) { $probe.visible_pane++ }
    elseif ($current.ControlType -eq $ct::Edit) { $probe.visible_edit++ }
  }
  $probe
}
# Validate the exact currently owned UIA tree for this synthetic consent.
# HTML accessibility descendants may be hosted by a WebView2 child process;
# their identity is proved by containment in the exact original main HWND,
# not by an unrelated global name search.
function WorkspaceOwnerStillExact {
  $process.Refresh()
  !$process.HasExited -and $process.MainWindowHandle -eq $hwnd -and
    $window.Current.ProcessId -eq $OwnerPid -and [IntPtr]$window.Current.NativeWindowHandle -eq $hwnd -and
    $window.Current.Name -ceq 'Manus Agent' -and !$window.Current.IsOffscreen
}
function Exact-FilePreviewEvidence {
  $probe=[ordered]@{available=$false; scope_verified=$false; consent_unique=$false; consent_visible_enabled=$false;
      target_labels_exact=$false; unique_label=$false; within_consent_unique=$false; edit_type=$false;
      visible=$false; enabled=$false; non_password=$false; value_pattern=$false; read_only=$false;
      bounded_value_read=$false; normalized_line_endings_exact=$false; identity_stable=$false}
  if ($script:currentTool -cne 'Workspace.createText' -or !(WorkspaceOwnerStillExact)) { return $probe }
  $probe.scope_verified=$true
  $consent=Exact-Descendant $window 'Permission Required' $ct::Window
  $probe.available=$true
  $probe.consent_unique=$null -ne $consent
  if (!$probe.consent_unique) { return $probe }
  $probe.consent_visible_enabled=!$consent.Current.IsOffscreen -and $consent.Current.IsEnabled
  if (!$probe.consent_visible_enabled) { return $probe }
  foreach ($label in @('Permission Required','Workspace.createText','Exact destination',($displayWriteFolder+'\fixture-created.txt'),'Full text preview')) {
    $named=Exact-Descendant $consent $label $ct::Text
    if (!$named -or $named.Current.IsOffscreen) { return $probe }
  }
  $probe.target_labels_exact=$true
  # Count all exact names (including other controls) in the main tree and
  # then require the unique instance to be inside the current consent. No
  # alternate label, index, TextPattern, placeholder, raw screen or JS path.
  $node=Exact-Descendant $window 'Exact file text preview'
  $probe.unique_label=$null -ne $node
  if (!$probe.unique_label) { return $probe }
  $nested=Exact-Descendant $consent 'Exact file text preview'
  $probe.within_consent_unique=$null -ne $nested
  if (!$probe.within_consent_unique) { return $probe }
  $runtime=$node.GetRuntimeId() -join ','
  $consentRuntime=$consent.GetRuntimeId() -join ','
  if (!$runtime -or !$consentRuntime -or ($nested.GetRuntimeId() -join ',') -cne $runtime) { return $probe }
  $probe.edit_type=$node.Current.ControlType -eq $ct::Edit
  $probe.visible=!$node.Current.IsOffscreen
  $probe.enabled=$node.Current.IsEnabled
  $probe.non_password=!$node.Current.IsPassword
  if (!$probe.edit_type -or !$probe.visible -or !$probe.enabled -or !$probe.non_password) { return $probe }
  $valuePattern=$null
  $probe.value_pattern=$node.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$valuePattern)
  if (!$probe.value_pattern) { return $probe }
  $probe.read_only=$valuePattern.Current.IsReadOnly
  if (!$probe.read_only) { return $probe }
  # Read only this exact synthetic preview value; never save the value,
  # dispatch edits, or inspect an arbitrary element. Bound before comparing.
  $observed=$valuePattern.Current.Value
  $valueProof=Get-WorkspacePreviewValueProof $observed $script:currentProposal
  $probe.bounded_value_read=$valueProof.bounded_value_read
  $probe.normalized_line_endings_exact=$valueProof.normalized_line_endings_exact
  # Reject replaced or detached controls: revalidate containment, readonly
  # Edit identity and the current owned consent before accepting evidence.
  if (!(WorkspaceOwnerStillExact)) { return $probe }
  $againConsent=Exact-Descendant $window 'Permission Required' $ct::Window
  if (!$againConsent -or $againConsent.Current.IsOffscreen -or !$againConsent.Current.IsEnabled -or
      ($againConsent.GetRuntimeId() -join ',') -cne $consentRuntime) { return $probe }
  $again=Exact-Descendant $window 'Exact file text preview'
  $againNested=Exact-Descendant $againConsent 'Exact file text preview'
  if (!$again -or !$againNested -or ($again.GetRuntimeId() -join ',') -cne $runtime -or
      ($againNested.GetRuntimeId() -join ',') -cne $runtime -or
      $again.Current.ControlType -ne $ct::Edit -or $again.Current.IsOffscreen -or !$again.Current.IsEnabled -or
      $again.Current.IsPassword) { return $probe }
  $againPattern=$null
  if (!$again.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$againPattern) -or
      !$againPattern.Current.IsReadOnly) { return $probe }
  $againProof=Get-WorkspacePreviewValueProof $againPattern.Current.Value $script:currentProposal
  $probe.identity_stable=$againProof.bounded_value_read -and $againProof.normalized_line_endings_exact
  $probe
}
function Read-ConsentFailureEvidence {
  if (!$script:currentCase -or !$script:currentTool -or $report.task_case.step -ceq 'complete') { return }
  $probe=[ordered]@{scope_verified=$false; probe_completed=$false}
  try {
    $process.Refresh()
    if ($process.HasExited -or $process.MainWindowHandle -ne $hwnd -or $window.Current.ProcessId -ne $OwnerPid -or
        [IntPtr]$window.Current.NativeWindowHandle -ne $hwnd -or $window.Current.IsOffscreen) { return $probe }
    $probe.scope_verified=$true
    $probe.permission_required=Fixed-NameProbe $window 'Permission Required'
    $probe.expected_tool=Fixed-NameProbe $window $script:currentTool
    $probe.exact_deny_terminal=Fixed-NameProbe $window ("Permission not granted for "+$script:currentTool+". The tool did not run, and the task was stopped.")
    # Only fixed known application terminal/error messages from source.
    $probe.rejected_step=Fixed-NameProbe $window 'The model could not produce a valid step. No action or answer from the rejected step was used.'
    $probe.no_selected_output=Fixed-NameProbe $window 'Create new text files only in the desktop app with a selected output folder.'
    $probe.no_active_run=Fixed-NameProbe $window 'No active run for this output folder.'
    $probe.invalid_text_proposal=Fixed-NameProbe $window 'Use a simple .txt name and no more than 4 KiB of plain UTF-8 text.'
    $probe.unverified_model_destination=Fixed-NameProbe $window 'The selected model destination could not be verified for workspace access.'
    $probe.deny_button_visible=@(Find-Visible 'Deny' $ct::Button $true).Count -gt 0
    $probe.allow_once_visible=@(Find-Visible 'Allow once' $ct::Button $true).Count -gt 0
    $probe.allow_always_visible=@(Find-Visible 'Allow always' $ct::Button $true).Count -gt 0
    $probe.allow_session_visible=@(Find-Visible 'Allow this session' $ct::Button $true).Count -gt 0
    if ($script:currentTool -ceq 'Workspace.createText') {
      $probe.destination_label=Fixed-NameProbe $window 'Exact destination'
      $probe.destination_value=Fixed-NameProbe $window ($displayWriteFolder+'\fixture-created.txt')
      $probe.full_preview_label=Fixed-NameProbe $window 'Full text preview'
      $probe.aria_preview_label=Fixed-NameProbe $window 'Exact file text preview'
      try { $probe.named_preview=Exact-FilePreviewEvidence } catch { $probe.named_preview=[ordered]@{available=$false} }
    } else {
      $probe.read_target_visible=@(Find-Visible 'Execute tool Workspace.readText on fixture-readable.txt.' $ct::Text $true).Count -gt 0
    }
    $probe.probe_completed=$true
  } catch { }
  $probe
}
function Read-SyntheticOutputFailureEvidence {
  if (!$script:currentCase -or $script:currentTool -cne 'Workspace.createText' -or
      $report.task_case.step -ceq 'complete') { return }
  $probe=[ordered]@{scope_verified=$false; entry_count=0; expected_file_present=$false; expected_bytes_exact=$false}
  try {
    if (-not [string]::Equals([IO.Path]::GetDirectoryName($browseParent),$tempRoot,[StringComparison]::OrdinalIgnoreCase) -or
        (Split-Path -Leaf $browseParent) -cnotmatch '^manus-workspace-output-parent-[a-f0-9]{32}$' -or
        -not [string]::Equals([IO.Path]::GetDirectoryName($writeFolder),$browseParent,[StringComparison]::OrdinalIgnoreCase) -or
        (Split-Path -Leaf $writeFolder) -cnotmatch '^manus-workspace-output-[a-f0-9]{32}$' -or
        -not (Test-Path -LiteralPath $browseParent -PathType Container) -or
        -not (Test-Path -LiteralPath $writeFolder -PathType Container) -or
        ((Get-Item -LiteralPath $browseParent).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        ((Get-Item -LiteralPath $writeFolder).Attributes -band [IO.FileAttributes]::ReparsePoint)) { return $probe }
    $probe.scope_verified=$true
    $items=@(Get-ChildItem -LiteralPath $writeFolder -Force)
    $probe.entry_count=$items.Count
    $exact=@($items | Where-Object { $_.Name -ceq 'fixture-created.txt' -and !$_.PSIsContainer -and
      !($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and $_.Length -le 4096 })
    $probe.expected_file_present=$exact.Count -eq 1
    if ($probe.expected_file_present) {
      $probe.expected_bytes_exact=[Convert]::ToBase64String([IO.File]::ReadAllBytes($file)) -ceq [Convert]::ToBase64String($utf8.GetBytes($body))
    }
  } catch { $probe.scope_verified=$false }
  $probe
}
function Read-CaseFixtureEvidence($state) {
  if (!$script:currentCase -or $report.task_case.step -ceq 'complete') { return }
  # Only fixed current-case counts and booleans; not model messages or inputs.
  $offered=$state.tool_offered.PSObject.Properties[$script:currentCase]
  $proposal=$state.proposal_response_written.PSObject.Properties[$script:currentCase]
  $observation=$state.observation_response_written.PSObject.Properties[$script:currentCase]
  [ordered]@{requests=(Count-Case $state 'requests' $script:currentCase);
    observations=(Count-Case $state 'observations' $script:currentCase);
    tool_offer_recorded=$null -ne $offered -and $offered.Value -is [bool];
    requested_tool_offered=$null -ne $offered -and $offered.Value -is [bool] -and $offered.Value;
    proposal_response_written=$null -ne $proposal -and $proposal.Value -is [bool] -and $proposal.Value;
    observation_response_written=$null -ne $observation -and $observation.Value -is [bool] -and $observation.Value;
    read_verified=[bool]$state.read_verified; premature_read_content=[bool]$state.premature_read_content;
    browse_path_leaked=[bool]$state.browse_path_leaked; fixture_failed=[bool]$state.failed}
}
try {
  Save-WorkspaceEvidence
  Phase 'start-isolated-loopback-fixture'
  if (Get-NetTCPConnection -State Listen -LocalPort 11434 -ErrorAction SilentlyContinue) { throw 'Expected unused local fixture port.' }
  if ((Test-Path -LiteralPath $browseParent) -or (Test-Path -LiteralPath $writeFolder) -or (Test-Path -LiteralPath $readFolder)) {
    throw 'Expected fresh isolated fixture directories.'
  }
  [void][IO.Directory]::CreateDirectory($browseParent)
  [void][IO.Directory]::CreateDirectory($writeFolder)
  [void][IO.Directory]::CreateDirectory($readFolder)
  [IO.File]::WriteAllBytes((Join-Path $readFolder 'fixture-readable.txt'),$utf8.GetBytes($readText))
  $fixtureScript=(Join-Path $PSScriptRoot 'windows_workspace_fixture.py')
  $fixture=Start-Process -FilePath 'python.exe' -ArgumentList ('"'+$fixtureScript+'" --work "'+$workRoot+'" --forbidden-browse-fragment "'+(Split-Path -Leaf $browseParent)+'"') -PassThru -WindowStyle Hidden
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
  See 'Found 1 model tag(s) at the selected Ollama endpoint. On-device inference was not verified.'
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
  See 'Primary model: workspace-acceptance:latest (loopback, no Manus API key)'
  Phase 'keyless-loopback-selected-availability'
  See 'Ollama is reachable and lists model tag workspace-acceptance:latest. No inference was run; on-device execution was not verified.'
  Phase 'keyless-loopback-return-to-workspace'
  Push 'Back to workspace'
  Mark 'configured selected keyless scripted loopback model in actual installed UI'
  Phase 'owned-output-browse-start-reveal'
  $browseInput=Reveal-ComposerControl 'Browse from folder (optional)' $ct::Edit
  if (!$browseInput.Current.IsEnabled -or $browseInput.Current.IsOffscreen -or $browseInput.Current.IsPassword) {
    throw 'Expected exact visible optional browse-start input.'
  }
  $browsePattern=$browseInput.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  if ($browsePattern.Current.IsReadOnly -or $browsePattern.Current.Value -cne '') { throw 'Expected empty editable browse-start field.' }
  $report.browse_start_ui=[ordered]@{visible=$true; prior_value_empty=$true; entered_exact=$false; before_open_exact=$false; cleared_after_open=$false}
  Phase 'owned-output-browse-start-enter'
  $browsePattern.SetValue($browseParent)
  Await-Workspace {
    $region=Composer-Region
    if (!$region) { return $false }
    $item=Exact-Descendant $region 'Browse from folder (optional)' $ct::Edit
    $item -and !$item.Current.IsPassword -and $item.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -ceq $browseParent
  } | Out-Null
  $report.browse_start_ui.entered_exact=$true
  Phase 'owned-output-picker-reveal'
  $outputPicker=Reveal-ComposerControl 'Choose output folder' $ct::Button
  # The optional location alone must still not install a grant.
  $region=Composer-Region
  $currentStart=Exact-Descendant $region 'Browse from folder (optional)' $ct::Edit
  if (!$currentStart -or $currentStart.Current.IsPassword -or
      $currentStart.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -cne $browseParent -or
      (Exact-Descendant $region 'Disconnect output folder' $ct::Button)) {
    throw 'Optional browse location not exact or unexpectedly granted access before picker.'
  }
  $report.browse_start_ui.before_open_exact=$true
  Phase 'owned-output-picker-start'
  Start-OwnedDialog 'pick-from-start' $writeFolder
  Phase 'owned-output-picker-invoke'
  Press-Workspace $outputPicker
  Phase 'owned-output-picker-native-dialog'
  Finish-OwnedDialog
  Phase 'owned-output-picker-selected-control'
  [void](Reveal-ComposerControl 'Disconnect output folder' $ct::Button)
  Phase 'owned-output-picker-selected-target'
  # Rust canonicalize uses the extended-length drive path on Windows. Accept
  # only the two exact spellings of this same disposable physical directory.
  # Retain the actually rendered form for the later in-app consent preview.
  if ($writeFolder -cnotmatch '^[A-Za-z]:\\') { throw 'Expected an isolated drive path.' }
  $extendedFolder='\\?\'+$writeFolder
  $folderSuffix=' '+[char]0x00b7+' create new .txt only'
  $selected=Reveal-ComposerControl @(($writeFolder+$folderSuffix), ($extendedFolder+$folderSuffix)) $ct::Text
  $displayWriteFolder=if ($selected.Current.Name -ceq ($extendedFolder+$folderSuffix)) {$extendedFolder} else {$writeFolder}
  $report.selected_output_display_extended=$displayWriteFolder -ceq $extendedFolder
  $afterStart=Reveal-ComposerControl 'Browse from folder (optional)' $ct::Edit
  if (!$afterStart.Current.IsEnabled -or $afterStart.Current.IsPassword -or
      $afterStart.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -cne '') {
    throw 'Browse-start text was not cleared after native selection.'
  }
  $report.browse_start_ui.cleared_after_open=$true
  Mark 'actual native chooser selected exact child of user-entered starting folder, not the starting folder itself'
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
  Press-Workspace (Reveal-ComposerControl 'Disconnect output folder' $ct::Button)
  [void](Reveal-ComposerControl 'Choose output folder' $ct::Button)
  Mark 'output selection disconnected'
  Phase 'owned-webview-read-picker-reveal'
  $readPicker=Reveal-ComposerControl 'Choose workspace folder' $ct::Button
  Phase 'owned-webview-read-picker-start'
  Start-OwnedDialog 'pick-read' $readFolder
  Phase 'owned-webview-read-picker-invoke'
  Press-Workspace $readPicker
  Phase 'owned-webview-read-picker-native-dialog'
  Finish-OwnedDialog
  Phase 'owned-webview-read-picker-selected-control'
  [void](Reveal-ComposerControl 'Disconnect folder' $ct::Button)
  Phase 'owned-webview-read-picker-selected-target'
  [void](Reveal-ComposerControl ((Split-Path -Leaf $readFolder)+' '+[char]0x00b7+' 1 eligible text file '+[char]0x00b7+' read only') $ct::Text)
  Mark 'verified app-owned read-only directory picker'
  Phase 'read-denial'
  Begin-WorkspaceCase 'WINDOWS_WORKSPACE_READ_DENY' 'Workspace.readText' '' 'deny'
  $denials=DenialCount 'Workspace.readText'
  $report.task_case.denial_baseline=$denials
  Submit 'WINDOWS_WORKSPACE_READ_DENY' 'Workspace.readText'
  Case-Step 'verify-tool-label'
  See 'Workspace.readText'
  Case-Step 'verify-read-target-label'
  See 'Execute tool Workspace.readText on fixture-readable.txt.' $true
  Case-Step 'invoke-deny'
  Push 'Deny' $true
  Confirm-Denial 'Workspace.readText' 'WINDOWS_WORKSPACE_READ_DENY' $denials
  Case-Step 'complete'
  Mark 'denied read sent no selected-file observation'
  Phase 'read-approval'
  Begin-WorkspaceCase 'WINDOWS_WORKSPACE_READ_ALLOW' 'Workspace.readText' '' 'allow'
  Submit 'WINDOWS_WORKSPACE_READ_ALLOW' 'Workspace.readText'
  Case-Step 'verify-tool-label'
  See 'Workspace.readText'
  Case-Step 'verify-read-target-label'
  See 'Execute tool Workspace.readText on fixture-readable.txt.' $true
  Case-Step 'verify-no-premature-read'
  if ((Read-State).read_verified) { throw 'Selected read arrived before approval.' }
  Case-Step 'invoke-allow-once'
  Push 'Allow once' $true
  Wait-Observed 'WINDOWS_WORKSPACE_READ_ALLOW'
  Case-Step 'verify-read-result'
  if (-not (Read-State).read_verified) { throw 'Exact selected bytes not observed.' }
  Case-Step 'disconnect-read-folder'
  Press-Workspace (Reveal-ComposerControl 'Disconnect folder' $ct::Button)
  [void](Reveal-ComposerControl 'Choose workspace folder' $ct::Button)
  Case-Step 'complete'
  Mark 'approved read sent exact selected synthetic text and selection disconnected'
  Expect-File $true
  $finalState=Read-State
  if (($finalState.requests.PSObject.Properties | Measure-Object).Count -ne 6 -or $finalState.browse_path_leaked) {
    throw 'Expected all six native workspace requests without the private browse path.'
  }
  if (!$report.exact_file_previews -or $report.exact_file_previews.Count -ne 4) {
    throw 'Expected exact owned read-only preview evidence for all four write cases.'
  }
  $report.browse_path_not_sent=$true
  $report.status='passed'
  Phase 'complete'
} catch {
  # Raw exception messages may contain control values. Only fixed category,
  # exception type names and script line numbers are evidence here.
  $report.status='not-verified'
  # A failed UIA query is diagnostic only; keep the original failing gate red.
  try { $report.consent_failure_probe=Read-ConsentFailureEvidence } catch { $report.consent_failure_probe='not-readable' }
  try { $report.synthetic_output_failure_probe=Read-SyntheticOutputFailureEvidence } catch { $report.synthetic_output_failure_probe='not-readable' }
  # Only fixed expected status labels; do not record arbitrary renderer text.
  try {
    $report.discovery_ui=[ordered]@{
      expected_endpoint=@(Find-Visible 'Access point: http://127.0.0.1:11434' $ct::Text).Count -gt 0;
      expected_endpoint_in_tree=@($window.FindAll($scope::Descendants,[Windows.Automation.PropertyCondition]::new($ae::NameProperty,'Access point: http://127.0.0.1:11434'))).Count -gt 0;
      default_endpoint_visible=@(Find-Visible 'Access point: http://localhost:11434' $ct::Text).Count -gt 0;
      local_discovery_visible=@(Find-Visible 'Find Ollama models' $ct::Button).Count -gt 0;
      saved_expected_endpoint=@(Find-Visible 'Saved access point: http://127.0.0.1:11434' $ct::Text).Count -gt 0;
      service_unreachable=@(Find-Visible 'Could not reach Ollama at http://127.0.0.1:11434.' $ct::Text $true).Count -gt 0;
      model_found=@(Find-Visible 'Found 1 model tag(s) at the selected Ollama endpoint. On-device inference was not verified.' $ct::Text).Count -gt 0
    }
    $report.output_picker_ui=[ordered]@{
      focus_required=@(Find-Visible 'Bring the Manus window to the front before opening a workspace file dialog.' $ct::Text).Count -gt 0;
      no_selection=@(Find-Visible 'No output folder selected.' $ct::Text $true).Count -gt 0;
      origin_refused=@(Find-Visible 'Output folders are available only from the local Manus page.' $ct::Text).Count -gt 0;
      folder_unavailable=@(Find-Visible 'Could not open that output folder.' $ct::Text).Count -gt 0;
      chooser_visible=@(Find-Visible 'Choose output folder' $ct::Button).Count -gt 0;
      disconnect_visible=@(Find-Visible 'Disconnect output folder' $ct::Button).Count -gt 0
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
      $report.task_fixture_failure=Read-CaseFixtureEvidence $safe
      $report.fixture_discovery=[ordered]@{tags_accepted=[int]$safe.tags_accepted;tags_rejected=[int]$safe.tags_rejected;
        options_accepted=[int]$safe.options_accepted;options_rejected=[int]$safe.options_rejected;fixture_failed=[bool]$safe.failed;
        browse_path_leaked=[bool]$safe.browse_path_leaked;task_requests_checked=[int]($safe.requests.PSObject.Properties | Measure-Object).Count}
    } catch { $report.fixture_discovery='not-readable' }
  }
  throw ('Installed Windows workspace acceptance not verified at phase: '+$report.phase)
} finally {
  if ($script:dialogProcess -and -not $script:dialogProcess.HasExited) { $script:dialogProcess.Kill() }
  if ($fixture -and -not $fixture.HasExited) { $fixture.Kill(); [void]$fixture.WaitForExit(4000) }
  Save-WorkspaceEvidence
}
