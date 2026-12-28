# Failure-only disposable hosted proof. A parent-created random name inside
# the existing private runner proof directory, not an arbitrary child path.
# Only bounded fixed ASCII stage values. No UI, native input or product IPC.
$script:WgcFixtureChildStages = @('parent-created','child-host-guard','child-assemblies','child-visual-styles',
    'child-form-type','child-form-instance','child-screen-workarea','child-form-layout','child-label',
    'child-run-enter','child-shown','child-run-returned')

function Get-WgcFixtureStartMarkerPath([ValidateSet('Target','Decoy')][string]$Role,[string]$Name) {
    try {
        if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') { return $null }
        if ([string]::IsNullOrWhiteSpace($Name) -or $Name -cnotmatch ('^fixture-' + $Role.ToLowerInvariant() + '-[0-9a-f]{32}\.stage$')) { return $null }
        if ([string]::IsNullOrWhiteSpace($env:RUNNER_TEMP) -or -not [IO.Path]::IsPathRooted($env:RUNNER_TEMP)) { return $null }
        $expected = [IO.Path]::GetFullPath((Join-Path $env:RUNNER_TEMP 'manus-wgc-proof-typed-v1'))
        $root = Get-Item -LiteralPath $expected -Force -ErrorAction Stop
        if (-not $root.PSIsContainer -or ($root.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $root.FullName -ine $expected) { return $null }
        # The earlier native proof root is physical; repeat that invariant in
        # the child/helper so no ancestor redirection becomes a marker path.
        for ($dir = $root; $null -ne $dir; $dir = $dir.Parent) {
            if (($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $dir.Exists) { return $null }
        }
        $path = [IO.Path]::GetFullPath((Join-Path $root.FullName $Name))
        if ([IO.Path]::GetDirectoryName($path) -ine $root.FullName -or [IO.Path]::GetFileName($path) -cne $Name) { return $null }
        return $path
    } catch { return $null }
}

function New-WgcFixtureStartMarker([ValidateSet('Target','Decoy')][string]$Role) {
    try {
        $name = 'fixture-' + $Role.ToLowerInvariant() + '-' + [Guid]::NewGuid().ToString('N') + '.stage'
        $path = Get-WgcFixtureStartMarkerPath $Role $name
        if ($null -eq $path) { return $null }
        $stream = [IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try {
            $bytes = [Text.Encoding]::ASCII.GetBytes('parent-created')
            $stream.Write($bytes,0,$bytes.Length)
        } finally { $stream.Dispose() }
        return $name
    } catch { return $null }
}

# Read only the fixed bounded marker through an already opened file handle.
function Read-WgcFixtureStartMarkerStream([IO.FileStream]$stream) {
    if ($stream.Length -le 0 -or $stream.Length -gt 64) { return 'unknown' }
    $stream.Position = 0
    $bytes = [byte[]]::new([int]$stream.Length)
    $offset = 0
    while ($offset -lt $bytes.Length) {
        $n = $stream.Read($bytes,$offset,$bytes.Length-$offset)
        if ($n -le 0) { return 'unknown' }
        $offset += $n
    }
    if ($stream.ReadByte() -ne -1) { return 'unknown' }
    $stage = [Text.Encoding]::ASCII.GetString($bytes)
    if ($script:WgcFixtureChildStages -ccontains $stage) { return $stage }
    return 'unknown'
}

function Get-WgcFixtureStartMarker([ValidateSet('Target','Decoy')][string]$Role,[string]$Name) {
    try {
        $path = Get-WgcFixtureStartMarkerPath $Role $Name
        if ($null -eq $path) { return 'unknown' }
        $item = Get-Item -LiteralPath $path -Force -ErrorAction Stop
        if ($item.PSIsContainer -or $item.FullName -ine $path -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Length -le 0 -or $item.Length -gt 64) { return 'unknown' }
        $stream = [IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)
        try { return (Read-WgcFixtureStartMarkerStream $stream) } finally { $stream.Dispose() }
    } catch { return 'unknown' }
}

function Set-WgcFixtureStartMarker([ValidateSet('Target','Decoy')][string]$Role,[string]$Name,
    [ValidateSet('child-host-guard','child-assemblies','child-visual-styles','child-form-type','child-form-instance',
    'child-screen-workarea','child-form-layout','child-label','child-run-enter','child-shown','child-run-returned')][string]$Stage) {
    # Marker failure is diagnostic unknown, never a substitute for fixture
    # success or a reason to alter its native startup/ownership requirements.
    try {
        if ($script:WgcFixtureChildStages -cnotcontains $Stage -or $Stage -ceq 'parent-created') { return }
        $path = Get-WgcFixtureStartMarkerPath $Role $Name
        if ($null -eq $path) { return }
        $item = Get-Item -LiteralPath $path -Force -ErrorAction Stop
        if ($item.PSIsContainer -or $item.FullName -ine $path -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }
        # Open existing only; validate fixed old data and rewrite through the
        # SAME exclusive handle, never a second path-open after validation.
        # This is the disposable runner's private diagnostic file, not IPC
        # authority and not a claim against arbitrary hostile filesystem races.
        $stream = [IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
        try {
            if ((Read-WgcFixtureStartMarkerStream $stream) -ceq 'unknown') { return }
            $bytes = [Text.Encoding]::ASCII.GetBytes($Stage)
            $stream.SetLength(0)
            $stream.Position = 0
            $stream.Write($bytes,0,$bytes.Length)
        } finally { $stream.Dispose() }
    } catch { return }
}
