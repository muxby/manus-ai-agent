# Pure hosted test of private fixed marker I/O and PowerShell syntax only.
# It never starts the target or any application, sends input or reads raw child output.
$ErrorActionPreference = 'Stop'
foreach ($name in @('wgc-fixture-start-marker.ps1','windows-preview-fixture.ps1','windows-window-preview.ps1','windows-startup.ps1')) {
    $tokens = $null; $errors = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $name),[ref]$tokens,[ref]$errors)
    if ($errors.Count -ne 0) { throw 'Fixed WGC fixture script syntax refused.' }
}
. (Join-Path $PSScriptRoot 'wgc-fixture-start-marker.ps1')
$marker = New-WgcFixtureStartMarker 'Target'
if (-not $marker -or $marker -cnotmatch '^fixture-target-[0-9a-f]{32}\.stage$') { throw 'Fixed WGC private marker creation refused.' }
if ((Get-WgcFixtureStartMarker 'Target' $marker) -cne 'parent-created') { throw 'Fixed WGC initial marker refused.' }
Set-WgcFixtureStartMarker 'Target' $marker 'child-form-type'
if ((Get-WgcFixtureStartMarker 'Target' $marker) -cne 'child-form-type') { throw 'Fixed WGC stage marker update refused.' }
if ($null -ne (Get-WgcFixtureStartMarkerPath 'Decoy' $marker) -or $null -ne (Get-WgcFixtureStartMarkerPath 'Target' '../not-marker.stage')) {
    throw 'Fixed WGC wrong role or arbitrary marker path accepted.'
}
Set-WgcFixtureStartMarker 'Decoy' $marker 'child-shown'
if ((Get-WgcFixtureStartMarker 'Target' $marker) -cne 'child-form-type') { throw 'Fixed WGC wrong role updated a marker.' }
Set-WgcFixtureStartMarker 'Target' $marker 'child-shown'
if ((Get-WgcFixtureStartMarker 'Target' $marker) -cne 'child-shown') { throw 'Fixed WGC child shown marker refused.' }
# This disposable marker is inside the already private proof root; the
# outer WGC gate's exact proof root cleanup removes it. No artifact upload.
Write-Host 'PASS: fixed WGC private fixture marker and syntax checks.'
