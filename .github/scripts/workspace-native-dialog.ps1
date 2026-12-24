[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateRange(1, 2147483647)][int]$OwnerPid,
    [Parameter(Mandatory)][string]$InstalledExe,
    [Parameter(Mandatory)][ValidateSet('pick', 'pick-read', 'pick-from-start', 'yes', 'no', 'assert-none')][string]$Action,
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
    field_owned_edit_controls=0; field_owned_combo_controls=0; field_folder_text_labels=0; field_filename_text_labels=0;
    field_named_folder_anchors=0; field_related_folder_anchors=0; field_named_filename_anchors=0; field_related_filename_anchors=0;
    field_exact_host_anchors=0; field_host_child_edits=0; field_label_conflicts=0;
    field_visible_edit_controls=0; field_writable_visible_edit_controls=0; field_unlabeled_edit_controls=0;
    field_exact_synthetic_item_matches=0; field_exact_synthetic_item_selectable=0;
    field_selected_id=$false; field_selected_folder_name=$false; field_selected_folder_relation=$false; field_selected_combo_value=$false;
    field_selected_filename_name=$false; field_selected_filename_relation=$false; field_selected_filename_host=$false;
    item_candidates=0; item_pattern_available=$false; item_identity_exact=$false; item_selected=$false;
    item_container_observable=$false; item_container_single_selection=$false; item_parent_fixture_exact=$false;
    folder_commit_dialog_exact=$false; folder_commit_idok_present=$false; folder_commit_unique_direct_idok=$false;
    folder_commit_same_pid=$false; folder_commit_direct_child=$false; folder_commit_id_exact=$false;
    folder_commit_button_class=$false; folder_commit_push_style=$false; folder_commit_visible_enabled=$false;
    folder_commit_native_select_folder=$false; folder_commit_native_open=$false;
    folder_commit_uia_exact=$false; folder_commit_uia_label_matches=$false; folder_commit_invoke_available=$false;
    folder_commit_uia_query_completed=$false; folder_commit_uia_pid_exact=$false; folder_commit_uia_hwnd_exact=$false;
    folder_commit_uia_button_type=$false; folder_commit_uia_visible=$false; folder_commit_uia_enabled=$false;
    folder_commit_uia_structural_mismatch=$false; folder_commit_provider_stable=$false;
    folder_commit_native_dispatch=$false; folder_commit_native_returned=$false;
    folder_commit_handle_stable=$false; folder_commit_uia_runtime_stable=$false;
    folder_commit_identity_exact=$false; folder_commit_label_stable=$false;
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
    function Runtime-Key($Element) {
        $id = $Element.GetRuntimeId()
        if (!$id -or !$id.Length) { throw 'Native folder selector has no stable UIA identity.' }
        $id -join ':'
    }
    function Find-PathEdit($Dialog) {
        # Microsoft documents the Common Item Dialog's File name role; its
        # provider may expose Folder labels or a FileNameControlHost container,
        # not an Edit with legacy AutomationId 1148. Only these named semantic
        # anchors within the exact owned/foreground dialog are supported.
        # No search/address fields, coordinates, keyboard, arbitrary edits or
        # generic container-child selection. Reject conflicting/ambiguous
        # semantics even if one plausible candidate can be found.
        $folderNames = @('Folder','Folder:','Folder name','Folder name:')
        $filenameNames = @('File name','File name:')
        $legacyNames = $folderNames + $filenameNames
        $hostName = 'FileNameControlHost'
        $folderLabels = @{}; $filenameLabels = @{}; $knownLabels = @{}
        foreach ($name in $legacyNames) {
            $labelCondition = [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@(
                (Condition $ae::NameProperty $name), (Condition $ae::ControlTypeProperty $ct::Text),
                (Condition $ae::ProcessIdProperty $OwnerPid)))
            $labels = @($Dialog.FindAll($scope::Descendants,$labelCondition))
            if ($labels.Count -gt 32) { throw 'Too many native label candidates.' }
            foreach ($label in $labels) {
                if ($label.Current.Name -cne $name -or $label.Current.IsOffscreen) { continue }
                $key = Runtime-Key $label
                $knownLabels[$key] = $true
                if ($name -cin $folderNames) { $folderLabels[$key] = $true }
                else { $filenameLabels[$key] = $true }
            }
        }
        $diag.field_folder_text_labels = $folderLabels.Count
        $diag.field_filename_text_labels = $filenameLabels.Count

        # A native provider can expose the FileNameControlHost as a Pane,
        # Group, Custom control, ComboBox or the Edit itself. Its exact name
        # and/or AutomationId, never only its control type, identifies the role.
        $anchorCondition = [System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]@(
            (Condition $ae::ControlTypeProperty $ct::Edit),
            (Condition $ae::ControlTypeProperty $ct::ComboBox),
            (Condition $ae::AutomationIdProperty $hostName),
            (Condition $ae::NameProperty $hostName)))
        $condition = [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@(
            $anchorCondition, (Condition $ae::ProcessIdProperty $OwnerPid)))
        $controls = @($Dialog.FindAll($scope::Descendants,$condition))
        if ($controls.Count -gt 128) { throw 'Too many native input candidates.' }
        $diag.field_owned_edit_controls = @($controls | Where-Object { $_.Current.ControlType -eq $ct::Edit }).Count
        $diag.field_owned_combo_controls = @($controls | Where-Object { $_.Current.ControlType -eq $ct::ComboBox }).Count
        foreach ($counter in @('field_anchors','field_named_folder_anchors','field_related_folder_anchors','field_named_filename_anchors',
            'field_related_filename_anchors','field_exact_host_anchors','field_host_child_edits','field_label_conflicts',
            'field_visible_edit_controls','field_writable_visible_edit_controls','field_unlabeled_edit_controls',
            'field_exact_synthetic_item_matches','field_exact_synthetic_item_selectable','field_candidates')) { $diag[$counter]=0 }
        foreach ($flag in @('field_nested_edit','field_selected_id','field_selected_folder_name','field_selected_folder_relation',
            'field_selected_combo_value','field_selected_filename_name','field_selected_filename_relation',
            'field_selected_filename_host','field_actionable')) { $diag[$flag]=$false }

        # Supplemental diagnostics compare only the random expected fixture
        # folder leaf, not any surrounding personal or machine file names.
        # They do NOT authorize navigation or selecting an item.
        $itemType = [System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]@(
            (Condition $ae::ControlTypeProperty $ct::ListItem),(Condition $ae::ControlTypeProperty $ct::TreeItem),
            (Condition $ae::ControlTypeProperty $ct::DataItem)))
        $itemCondition = [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@(
            $itemType,(Condition $ae::ProcessIdProperty $OwnerPid),(Condition $ae::NameProperty (Split-Path -Leaf $Target))))
        $items = @($Dialog.FindAll($scope::Descendants,$itemCondition))
        if ($items.Count -gt 16) { throw 'Too many exact synthetic folder items.' }
        foreach ($item in $items) {
            if ($item.Current.Name -cne (Split-Path -Leaf $Target) -or $item.Current.IsOffscreen) { continue }
            $diag.field_exact_synthetic_item_matches++
            $itemPattern=$null
            if ($item.Current.IsEnabled -and $item.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern,[ref]$itemPattern)) {
                $diag.field_exact_synthetic_item_selectable++
            }
        }
        function Label-Relation($Element) {
            $linked = $Element.GetCurrentPropertyValue($ae::LabeledByProperty,$true)
            if ($linked -isnot [Windows.Automation.AutomationElement]) {
                return @{present=$false; folder=$false; filename=$false; known=$false}
            }
            $key = Runtime-Key $linked
            @{present=$true; folder=$folderLabels.ContainsKey($key); filename=$filenameLabels.ContainsKey($key); known=$knownLabels.ContainsKey($key)}
        }
        $edits = @{}; $sources = @{}
        foreach ($anchor in $controls) {
            $info = $anchor.Current
            $isInput = $info.ControlType -eq $ct::Edit -or $info.ControlType -eq $ct::ComboBox
            $legacyId = $isInput -and $info.AutomationId -ceq '1148'
            if ($legacyId) { $diag.field_anchors++ }
            $exactHost = $info.Name -ceq $hostName -or $info.AutomationId -ceq $hostName
            if ($exactHost) { $diag.field_exact_host_anchors++ }
            $exactFolderName = $isInput -and $info.Name -cin $folderNames
            $exactFilenameName = $isInput -and $info.Name -cin $filenameNames
            $relation = Label-Relation $anchor
            $blank = [string]::IsNullOrEmpty($info.Name)
            if ($info.ControlType -eq $ct::Edit) {
                if ($blank) { $diag.field_unlabeled_edit_controls++ }
                if (!$info.IsOffscreen) {
                    $diag.field_visible_edit_controls++
                    $vp=$null
                    if ($info.IsEnabled -and !$info.IsPassword -and $anchor.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$vp) -and !$vp.Current.IsReadOnly) {
                        $diag.field_writable_visible_edit_controls++
                    }
                }
            }
            # Both a supported accessible Name and an explicit LabeledBy
            # relationship must agree if the native provider supplies both.
            $viaName = $exactFolderName -and (!$relation.present -or $relation.folder)
            $viaRelation = $isInput -and $relation.folder -and ($exactFolderName -or $blank)
            $viaFilenameName = $exactFilenameName -and (!$relation.present -or $relation.filename)
            $viaFilenameRelation = $isInput -and $relation.filename -and ($exactFilenameName -or $blank)
            $viaLegacy = $legacyId -and ($info.Name -cin $legacyNames -or $blank) -and
                  (!$relation.present -or (($relation.folder -and ($exactFolderName -or $blank)) -or ($relation.filename -and ($exactFilenameName -or $blank))))
            $hostType = $isInput -or $info.ControlType -eq $ct::Pane -or $info.ControlType -eq $ct::Group -or $info.ControlType -eq $ct::Custom
            $viaHost = $exactHost -and $hostType -and
                ($blank -or $info.Name -ceq $hostName -or $info.Name -cin $legacyNames) -and
                (!$relation.present -or ($relation.folder -and ($blank -or $info.Name -ceq $hostName -or $info.Name -cin $folderNames)) -or
                 ($relation.filename -and ($blank -or $info.Name -ceq $hostName -or $info.Name -cin $filenameNames)))
            $recognized = $viaName -or $viaRelation -or $viaFilenameName -or $viaFilenameRelation -or $viaLegacy -or $viaHost
            if (($exactFolderName -or $exactFilenameName -or $relation.folder -or $relation.filename -or $legacyId -or $exactHost) -and !$recognized) {
                $diag.field_label_conflicts++
                continue
            }
            if (!$recognized) { continue }
            if ($viaName) { $diag.field_named_folder_anchors++ }
            if ($viaRelation) { $diag.field_related_folder_anchors++ }
            if ($viaFilenameName) { $diag.field_named_filename_anchors++ }
            if ($viaFilenameRelation) { $diag.field_related_filename_anchors++ }
            $nested = $false; $directCombo = $false
            $targets = @($anchor)
            if ($info.ControlType -ne $ct::Edit) {
                $editCondition = [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@(
                    (Condition $ae::ControlTypeProperty $ct::Edit), (Condition $ae::ProcessIdProperty $OwnerPid)))
                $children = @($anchor.FindAll($scope::Descendants,$editCondition))
                if ($viaHost) { $diag.field_host_child_edits += $children.Count }
                if ($children.Count -gt 1) { throw 'Ambiguous exact folder input host.' }
                if ($children.Count -eq 1) {
                    $child = $children[0]
                    $childInfo = $child.Current
                    $childLabel = Label-Relation $child
                    $childBlank = [string]::IsNullOrEmpty($childInfo.Name)
                    $childHost = $childInfo.Name -ceq $hostName
                    if ((!$childBlank -and !$childHost -and $childInfo.Name -cnotin $legacyNames) -or
                        ($childLabel.present -and
                         !($childLabel.folder -and ($childBlank -or $childHost -or $childInfo.Name -cin $folderNames)) -and
                         !($childLabel.filename -and ($childBlank -or $childHost -or $childInfo.Name -cin $filenameNames)))) {
                        $diag.field_label_conflicts++
                        continue
                    }
                    $targets = @($child); $nested=$true
                } elseif ($info.ControlType -eq $ct::ComboBox -and
                          ($viaName -or $viaRelation -or $viaFilenameName -or $viaFilenameRelation -or $viaLegacy)) {
                    # A labeled editable combo can itself expose ValuePattern.
                    # FileNameControlHost alone does not authorize a generic
                    # container ValuePattern; require a unique actual Edit.
                    $directCombo=$true
                } else {
                    continue
                }
            }
            foreach ($edit in $targets) {
                $key = Runtime-Key $edit
                $edits[$key] = $edit
                if (!$sources.ContainsKey($key)) {
                    $sources[$key] = @{id=$false; name=$false; relation=$false; filenameName=$false; filenameRelation=$false; host=$false; nested=$false; combo=$false}
                }
                $sources[$key].id = $sources[$key].id -or $viaLegacy
                $sources[$key].name = $sources[$key].name -or $viaName
                $sources[$key].relation = $sources[$key].relation -or $viaRelation
                $sources[$key].filenameName = $sources[$key].filenameName -or $viaFilenameName
                $sources[$key].filenameRelation = $sources[$key].filenameRelation -or $viaFilenameRelation
                $sources[$key].host = $sources[$key].host -or $viaHost
                $sources[$key].nested = $sources[$key].nested -or $nested
                $sources[$key].combo = $sources[$key].combo -or $directCombo
            }
        }
        $diag.field_candidates = $edits.Count
        if ($diag.field_label_conflicts -gt 0) { throw 'Conflicting native folder input semantics.' }
        $edit = Unique $edits.Values
        if (!$edit -or $edit.Current.IsOffscreen -or -not $edit.Current.IsEnabled -or $edit.Current.IsPassword) { return }
        $pattern = $null
        if ($edit.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -and !$pattern.Current.IsReadOnly) {
            $source = $sources[(Runtime-Key $edit)]
            $diag.field_nested_edit = [bool]$source.nested
            $diag.field_selected_id = [bool]$source.id
            $diag.field_selected_folder_name = [bool]$source.name
            $diag.field_selected_folder_relation = [bool]$source.relation
            $diag.field_selected_filename_name = [bool]$source.filenameName
            $diag.field_selected_filename_relation = [bool]$source.filenameRelation
            $diag.field_selected_filename_host = [bool]$source.host
            $diag.field_selected_combo_value = [bool]$source.combo
            $diag.field_actionable = $true
            $edit
        }
    }
    function Assert-SyntheticBrowseParent {
        # Parent came from the actual user-visible browse-start Edit in the
        # installed app. Verify this exact test-owned directory contains just
        # the fresh expected child. No generic UI navigation or folder entry.
        $diag.item_parent_fixture_exact=$false
        $parent=[IO.Path]::GetDirectoryName($Target)
        if (-not [string]::Equals([IO.Path]::GetDirectoryName($parent),$runnerRoot,$cmp) -or
            (Split-Path -Leaf $parent) -cnotmatch '^manus-workspace-output-parent-[a-f0-9]{32}$' -or
            -not (Test-Path -LiteralPath $parent -PathType Container) -or
            ((Get-Item -LiteralPath $parent).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Unexpected synthetic browse parent.'
        }
        $children=@(Get-ChildItem -LiteralPath $parent -Force)
        if ($children.Count -ne 1 -or !$children[0].PSIsContainer -or
            ($children[0].Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            -not [string]::Equals($children[0].FullName,$Target,$cmp)) {
            throw 'Synthetic browse parent no longer contains the exact child.'
        }
        $diag.item_parent_fixture_exact=$true
    }
    function Find-SyntheticFolderItem($Dialog) {
        # The exact random fixture leaf has no other expected occurrence.
        # Only a same-PID visible ListItem/TreeItem/DataItem in the owned
        # native picker can be acted on, using its SelectionItemPattern.
        $name=Split-Path -Leaf $Target
        $itemType=[System.Windows.Automation.OrCondition]::new([System.Windows.Automation.Condition[]]@(
            (Condition $ae::ControlTypeProperty $ct::ListItem),(Condition $ae::ControlTypeProperty $ct::TreeItem),
            (Condition $ae::ControlTypeProperty $ct::DataItem)))
        $condition=[System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@(
            $itemType,(Condition $ae::ProcessIdProperty $OwnerPid),(Condition $ae::NameProperty $name)))
        $items=@($Dialog.FindAll($scope::Descendants,$condition) | Where-Object {
            $_.Current.Name -ceq $name -and $_.Current.ProcessId -eq $OwnerPid
        })
        $diag.item_candidates=$items.Count
        $diag.item_pattern_available=$false
        $item=Unique $items
        if (!$item -or $item.Current.IsOffscreen -or !$item.Current.IsEnabled) { return }
        $selection=$null
        if ($item.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern,[ref]$selection)) {
            $diag.item_pattern_available=$true
            $item
        }
    }
    function Test-ExactSelectedItem($Dialog) {
        $diag.item_identity_exact=$false
        $diag.item_selected=$false
        $diag.item_container_observable=$false
        $diag.item_container_single_selection=$false
        $item=Find-SyntheticFolderItem $Dialog
        if (!$item -or (Runtime-Key $item) -cne $script:expectedItemKey) { return $false }
        $diag.item_identity_exact=$true
        $selection=$item.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Current
        if (!$selection.IsSelected) { return $false }
        # Some providers also expose a SelectionContainer/SelectionPattern.
        # When observable, verify the container is part of this exact dialog
        # and its sole selected item is the same runtime identity. No action
        # is taken on the container, and unknown/multiple selection fails.
        $container=$selection.SelectionContainer
        if ($container -is [Windows.Automation.AutomationElement]) {
            $containerSelection=$null
            if ($container.TryGetCurrentPattern([Windows.Automation.SelectionPattern]::Pattern,[ref]$containerSelection)) {
                $diag.item_container_observable=$true
                if ($container.Current.ProcessId -ne $OwnerPid) { return $false }
                $containerKey=Runtime-Key $container
                $dialogKey=Runtime-Key $Dialog
                if ($containerKey -cne $dialogKey) {
                    $containerType=$container.Current.ControlType
                    $condition=[System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@(
                        (Condition $ae::ControlTypeProperty $containerType),(Condition $ae::ProcessIdProperty $OwnerPid)))
                    $scoped=@($Dialog.FindAll($scope::Descendants,$condition))
                    if ($scoped.Count -gt 128) { return $false }
                    $belongs=@($scoped | Where-Object { (Runtime-Key $_) -ceq $containerKey })
                    if ($belongs.Count -ne 1) { return $false }
                }
                $selected=@($containerSelection.Current.GetSelection())
                if ($selected.Count -ne 1 -or (Runtime-Key $selected[0]) -cne $script:expectedItemKey) { return $false }
                $diag.item_container_single_selection=$true
            }
        }
        $diag.item_selected=$true
        $true
    }
    function Find-OwnedFolderCommit($Dialog) {
        # A Common Item Dialog can expose Open rather than Select Folder in
        # accessibility. Do not search another label or click an arbitrary
        # visible control; bind UIA directly to standard IDOK in this exact
        # foreground owned HWND, and require matching native/UIA semantics.
        foreach ($flag in @('folder_commit_uia_exact','folder_commit_uia_label_matches','folder_commit_invoke_available',
            'folder_commit_uia_query_completed','folder_commit_uia_pid_exact','folder_commit_uia_hwnd_exact','folder_commit_uia_button_type',
            'folder_commit_uia_visible','folder_commit_uia_enabled','folder_commit_uia_structural_mismatch','button_actionable')) {
            $diag[$flag]=$false
        }
        $probe=[ManusOwnedDialogProbe]::ProbeFolderCommit($mainHwnd,[uint32]$OwnerPid,[IntPtr]$Dialog.Current.NativeWindowHandle)
        $diag.folder_commit_dialog_exact=[bool]$probe.DialogExact
        $diag.folder_commit_idok_present=[bool]$probe.IdokPresent
        $diag.folder_commit_unique_direct_idok=[bool]$probe.UniqueDirectIdok
        $diag.folder_commit_same_pid=[bool]$probe.SameOwnerProcess
        $diag.folder_commit_direct_child=[bool]$probe.DirectChild
        $diag.folder_commit_id_exact=[bool]$probe.ExactControlId
        $diag.folder_commit_button_class=[bool]$probe.StandardButtonClass
        $diag.folder_commit_push_style=[bool]$probe.PushButtonStyle
        $diag.folder_commit_visible_enabled=[bool]$probe.VisibleEnabled
        $diag.folder_commit_native_select_folder=$probe.LabelKind -eq 1
        $diag.folder_commit_native_open=$probe.LabelKind -eq 2
        $diag.button_candidates=[int]$probe.DirectIdokCount
        if (!$probe.Verified -or $probe.Match -eq [IntPtr]::Zero) { return }
        $button=[Windows.Automation.AutomationElement]::FromHandle($probe.Match)
        # A completed direct query is mandatory. A COM error or unavailable
        # element is not evidence of the observed structural provider issue.
        if ($button -isnot [Windows.Automation.AutomationElement]) { return }
        $info=$button.Current
        $uiaPid=$info.ProcessId; $uiaHwnd=$info.NativeWindowHandle; $uiaType=$info.ControlType
        $uiaOffscreen=$info.IsOffscreen; $uiaEnabled=$info.IsEnabled
        if ($uiaPid -isnot [int] -or $uiaPid -le 0 -or $uiaHwnd -isnot [int] -or
            $uiaType -isnot [Windows.Automation.ControlType] -or $uiaOffscreen -isnot [bool] -or $uiaEnabled -isnot [bool]) { return }
        $diag.folder_commit_uia_pid_exact=$uiaPid -eq $OwnerPid
        $diag.folder_commit_uia_hwnd_exact=[IntPtr]$uiaHwnd -eq $probe.Match
        $diag.folder_commit_uia_button_type=$uiaType -eq $ct::Button
        $diag.folder_commit_uia_visible=!$uiaOffscreen
        $diag.folder_commit_uia_enabled=$uiaEnabled
        $diag.folder_commit_uia_query_completed=$true
        $diag.folder_commit_uia_structural_mismatch=!(
            $diag.folder_commit_uia_pid_exact -and $diag.folder_commit_uia_hwnd_exact -and $diag.folder_commit_uia_button_type)
        $diag.folder_commit_uia_exact=!$diag.folder_commit_uia_structural_mismatch -and
            $diag.folder_commit_uia_visible -and $diag.folder_commit_uia_enabled
        $route=[ManusOwnedDialogProbe]::FolderCommitProviderRoute($probe,$diag.folder_commit_uia_query_completed,
            $diag.folder_commit_uia_pid_exact,$diag.folder_commit_uia_hwnd_exact,$diag.folder_commit_uia_button_type,
            $diag.folder_commit_uia_visible,$diag.folder_commit_uia_enabled)
        if ($route -eq 0) { return }
        if ($route -eq 2) {
            # Never act on the misidentified accessibility element. Route 2
            # requires actual completed structural mismatch and verified
            # native Select Folder label, not an exact-but-hidden/disabled
            # UIA button or an absent pattern/label.
            if (!$diag.folder_commit_uia_structural_mismatch -or !$diag.folder_commit_native_select_folder) { return }
            $diag.button_actionable=$true
            return [pscustomobject]@{Route=2; Handle=$probe.Match; LabelKind=$probe.LabelKind; Element=$null}
        }
        if (!$diag.folder_commit_uia_exact) { return }
        $label=[ManusOwnedDialogProbe]::FolderCommitLabel($info.Name)
        $diag.folder_commit_uia_label_matches=$label -ne 0 -and $label -eq $probe.LabelKind
        if (!$diag.folder_commit_uia_label_matches) { return }
        $invoke=$null
        if ($button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)) {
            $diag.folder_commit_invoke_available=$true
            $diag.button_actionable=$true
            [pscustomobject]@{Route=1; Handle=$probe.Match; LabelKind=$probe.LabelKind; Element=$button}
        }
    }
    function FolderCommitProviderSignature {
        # Only local fixed type/state booleans; no raw accessibility identity or text.
        @($diag.folder_commit_uia_query_completed,$diag.folder_commit_uia_pid_exact,$diag.folder_commit_uia_hwnd_exact,
            $diag.folder_commit_uia_button_type,$diag.folder_commit_uia_visible,$diag.folder_commit_uia_enabled) -join ':'
    }
    function Invoke-OwnedFolderCommit($Dialog) {
        Stage 'wait-exact-folder-commit'
        $button=Wait-Control { Assert-Dialog $Dialog $pick; Find-OwnedFolderCommit $Dialog }
        $initialRoute=$button.Route
        if ($initialRoute -notin @(1,2)) { throw 'Expected one verified folder commit route.' }
        $handle=$button.Handle
        $labelKind=$button.LabelKind
        $initialProvider=FolderCommitProviderSignature
        $key=if ($initialRoute -eq 1) { Runtime-Key $button.Element } else { $null }
        Stage 'invoke-exact-folder-commit'
        Assert-Dialog $Dialog $pick
        Assert-SyntheticBrowseParent
        if (!(Test-ExactSelectedItem $Dialog)) { throw 'Exact selected folder item changed before confirmation.' }
        # Rebind IDOK after exact child/container readback. Never switch
        # route, native HWND, semantic label, or observed provider signature.
        Assert-Dialog $Dialog $pick
        $current=Find-OwnedFolderCommit $Dialog
        $diag.folder_commit_handle_stable=$current -and $current.Handle -eq $handle
        $diag.folder_commit_label_stable=$current -and $current.LabelKind -eq $labelKind
        $diag.folder_commit_provider_stable=$current -and $current.Route -eq $initialRoute -and
            (FolderCommitProviderSignature) -ceq $initialProvider
        $diag.folder_commit_uia_runtime_stable=$initialRoute -eq 1 -and $current -and
            $current.Route -eq 1 -and (Runtime-Key $current.Element) -ceq $key
        $diag.folder_commit_identity_exact=$diag.folder_commit_handle_stable -and $diag.folder_commit_provider_stable -and
            ($initialRoute -eq 2 -or $diag.folder_commit_uia_runtime_stable)
        if (!$diag.folder_commit_identity_exact -or !$diag.folder_commit_label_stable) {
            throw 'Exact IDOK folder commit changed before action.'
        }
        if ($initialRoute -eq 2) {
            # Single fixed native standard-IDOK BM_CLICK (test harness only).
            # C# repeats native identity/label proof immediately before
            # sending. No retry even on an unsuccessful or unknown return.
            if (!$diag.folder_commit_native_select_folder -or !$diag.folder_commit_uia_structural_mismatch -or
                !$diag.folder_commit_uia_query_completed -or $diag.folder_commit_uia_exact) {
                throw 'Exact native Select Folder provider mismatch required.'
            }
            $diag.folder_commit_native_dispatch=$true
            [ManusOwnedDialogProbe]::InvokeVerifiedNativeFolderCommit($mainHwnd,[uint32]$OwnerPid,
                [IntPtr]$Dialog.Current.NativeWindowHandle,$current.Handle,$diag.folder_commit_uia_query_completed,
                $diag.folder_commit_uia_pid_exact,$diag.folder_commit_uia_hwnd_exact,$diag.folder_commit_uia_button_type,
                $diag.folder_commit_uia_visible,$diag.folder_commit_uia_enabled)
            $diag.folder_commit_native_returned=$true
        } else {
            $current.Element.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
        }
        $diag.button_invoked=$true
        Stage 'wait-native-dismissal'
        [void](Wait-Control {
            $native=Inspect-Native $pick
            if ($native.ExactVisibleMatches -eq 0 -and $native.OwnedVisibleDialog -eq 0) { $true }
        })
        $diag.dialog_dismissed=$true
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
        if ($Action -eq 'pick-from-start') { throw 'Output folder commit requires the verified native IDOK route.' }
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
    $folder = if ($Action -in @('pick','pick-read','pick-from-start')) { $Target } else { [IO.Path]::GetDirectoryName($Target) }
    if (-not $folder.StartsWith($runnerTemp, $cmp) -or
        (Split-Path -Path $folder -Leaf) -cnotmatch '^manus-workspace-output-[a-z0-9_]+$' -or
        -not (Test-Path -LiteralPath $folder -PathType Container) -or
        ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Native test target was outside its disposable runner folder.'
    }
    if ($Action -eq 'pick-from-start') {
        Assert-SyntheticBrowseParent
        $dialog = Owned-Dialog $pick
        Stage 'wait-exact-folder-item'
        $item = Wait-Control { Assert-Dialog $dialog $pick; Find-SyntheticFolderItem $dialog }
        $script:expectedItemKey=Runtime-Key $item
        Stage 'select-exact-folder-item'
        Assert-Dialog $dialog $pick
        Assert-SyntheticBrowseParent
        $current=Find-SyntheticFolderItem $dialog
        if (!$current -or (Runtime-Key $current) -cne $script:expectedItemKey) {
            throw 'Exact child folder item changed before selection.'
        }
        $current.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select()
        Stage 'verify-exact-folder-item'
        [void](Wait-Control { Assert-Dialog $dialog $pick; if (Test-ExactSelectedItem $dialog) { $true } })
        Invoke-OwnedFolderCommit $dialog
        $diag.status='passed'; Stage 'complete'; exit 0
    }
    if ($Action -in @('pick','pick-read')) {
        $title = if ($Action -eq 'pick') { $pick } else { 'Select Folder' }
        $dialog = Owned-Dialog $title
        Stage 'wait-exact-path-field'
        $edit = Wait-Control { Assert-Dialog $dialog $title; Find-PathEdit $dialog }
        Stage 'set-exact-path-field'
        Assert-Dialog $dialog $title
        $current = Find-PathEdit $dialog
        if (!$current -or (Runtime-Key $current) -cne (Runtime-Key $edit)) {
            throw 'Exact native input changed before path entry.'
        }
        $value = $current.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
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
