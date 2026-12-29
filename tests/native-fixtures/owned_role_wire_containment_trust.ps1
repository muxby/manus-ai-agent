param(
    [Parameter(Mandatory=$true)][string]$Compiler,
    [Parameter(Mandatory=$true)][string]$References,
    [Parameter(Mandatory=$true)][string]$SourceWire,
    [Parameter(Mandatory=$true)][string]$SourceInner,
    [Parameter(Mandatory=$true)][string]$SourceOuter,
    [Parameter(Mandatory=$true)][string]$Work
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
function Need([bool]$Value) {
    if (-not $Value) { throw 'refused' }
}
function WriteReceipt([string]$Name,[string]$Value) {
    # Only fixed private one-shot receipt slots; no user-provided paths or
    # stdout-based authority. The work directory has already been verified.
    Need (($Name -ceq 'entry.receipt' -and $Value -ceq 'TRUST_WRAPPER_ENTERED') -or ($Name -ceq 'scope.receipt' -and $Value -ceq 'TRUST_SCOPE_OK') -or ($Name -ceq 'trust.receipt' -and $Value -ceq 'TRUST_PROVENANCE_OK') -or ($Name -ceq 'refused.receipt' -and ($Value -ceq 'TRUST_SCOPE_REFUSED' -or $Value -ceq 'TRUST_PROVENANCE_REFUSED')))
    $bytes = [Text.Encoding]::ASCII.GetBytes($Value + [char]10)
    $file = [IO.File]::Open((Join-Path $Work $Name),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try { $file.Write($bytes,0,$bytes.Length); $file.Flush() } finally { $file.Dispose() }
}
function MicrosoftVerified([string]$File) {
    $signature = Get-AuthenticodeSignature -LiteralPath $File
    Need ($signature.Status -eq 'Valid' -and $null -ne $signature.SignerCertificate)
    Need ($signature.SignerCertificate.Subject -match '(^|,\s*)O=Microsoft Corporation(,|$)')
}
$entrySafe = $false
$stage = 'SCOPE'
try {
    Need ($Work -ceq (Join-Path $PSScriptRoot 'csharp'))
    Need ((Get-Location).ProviderPath -ceq $Work)
    $entrySafe = $true
    WriteReceipt 'entry.receipt' 'TRUST_WRAPPER_ENTERED'
    # Keep the original conjuncts exactly, as ordinary single-line checks
    # rather than a multiline expression parsed by Windows PowerShell 5.1.
    Need ($env:RUNNER_ENVIRONMENT -eq 'github-hosted')
    Need ($env:RUNNER_OS -eq 'Windows')
    Need ($env:GITHUB_EVENT_NAME -eq 'pull_request')
    Need ($env:GITHUB_REPOSITORY -eq 'muxby/manus-ai-agent')
    Need ($env:MANUS_PUBLIC_OPEN_VERIFIED_SHA -match '^[0-9a-f]{40}$')
    $sys = [Environment]::GetEnvironmentVariable('SystemRoot')
    $program = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
    Need (-not [String]::IsNullOrWhiteSpace($sys) -and -not [String]::IsNullOrWhiteSpace($program))
    Need ($Compiler -ceq (Join-Path $sys 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'))
    Need ($References -ceq (Join-Path $program 'Reference Assemblies\Microsoft\Framework\.NETFramework\v4.8'))
    Need ($SourceWire -ceq (Join-Path $env:GITHUB_WORKSPACE 'tests\native-fixtures\owned_role_wire.cs'))
    Need ($SourceInner -ceq (Join-Path $env:GITHUB_WORKSPACE 'tests\native-fixtures\owned_role_wire_containment_inner.cs'))
    Need ($SourceOuter -ceq (Join-Path $env:GITHUB_WORKSPACE 'tests\native-fixtures\owned_role_wire_containment_outer.cs'))
    WriteReceipt 'scope.receipt' 'TRUST_SCOPE_OK'
    # Same signed/cat trust requirement as R1. No compiler invocation in
    # PowerShell and no managed output is loaded.
    $stage = 'TRUST'
    MicrosoftVerified $Compiler
    $names = @('mscorlib.dll','System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','Accessibility.dll')
    foreach ($name in $names) { MicrosoftVerified (Join-Path $References $name) }
    WriteReceipt 'trust.receipt' 'TRUST_PROVENANCE_OK'
    exit 0
} catch {
    if ($entrySafe) {
        try {
            if ($stage -eq 'SCOPE') { WriteReceipt 'refused.receipt' 'TRUST_SCOPE_REFUSED'; exit 3 }
            if ($stage -eq 'TRUST') { WriteReceipt 'refused.receipt' 'TRUST_PROVENANCE_REFUSED'; exit 4 }
        } catch { exit 5 }
    }
    exit 5
}
