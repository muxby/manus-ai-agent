# HELD private hosted Stage C fixture-root ACL check. NOT FOR EXECUTION.
# Only future exact reviewed checker may invoke the fixed phase names.
# No product capabilities/ACL changes, no personal PC, no generic path.
param(
    [Parameter(Mandatory=$true)][string]$Root,
    [Parameter(Mandatory=$true)][ValidateSet('seal','check','post')][string]$Phase
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
function Need([bool]$Value) {
    if (-not $Value) { throw 'refused' }
}
function Plain([string]$File,[bool]$Directory) {
    $actual = Get-Item -LiteralPath $File -Force
    Need ($actual.FullName -ceq $File)
    Need (($actual.Attributes -band [IO.FileAttributes]::ReparsePoint) -eq 0)
    Need ($actual.PSIsContainer -eq $Directory)
    return $actual
}
function ExactRules([string]$File,[bool]$Directory,[System.Security.Principal.SecurityIdentifier]$User,[System.Security.Principal.SecurityIdentifier]$System) {
    $acl = Get-Acl -LiteralPath $File
    Need $acl.AreAccessRulesCanonical
    if ($Directory) {
        Need $acl.AreAccessRulesProtected
        Need ($acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ceq $User.Value)
    }
    else {
        Need (-not $acl.AreAccessRulesProtected)
    }
    $rules = @($acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]))
    Need ($rules.Count -eq 2)
    $seen = @{}
    foreach ($rule in $rules) {
        $value = $rule.IdentityReference.Value
        Need (($value -ceq $User.Value) -or ($value -ceq $System.Value))
        Need (-not $seen.ContainsKey($value))
        $seen.Add($value,$true)
        Need ($rule.AccessControlType -eq [System.Security.AccessControl.AccessControlType]::Allow)
        Need ($rule.FileSystemRights -eq [System.Security.AccessControl.FileSystemRights]::FullControl)
        Need ($rule.PropagationFlags -eq [System.Security.AccessControl.PropagationFlags]::None)
        if ($Directory) {
            Need (-not $rule.IsInherited)
            $flags = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
            Need ($rule.InheritanceFlags -eq $flags)
        }
        else {
            Need $rule.IsInherited
            Need ($rule.InheritanceFlags -eq [System.Security.AccessControl.InheritanceFlags]::None)
        }
    }
    Need ($seen.ContainsKey($User.Value) -and $seen.ContainsKey($System.Value))
}
try {
    Need ($env:RUNNER_ENVIRONMENT -eq 'github-hosted')
    Need ($env:RUNNER_OS -eq 'Windows')
    Need ($env:GITHUB_EVENT_NAME -eq 'pull_request')
    Need ($env:GITHUB_REPOSITORY -eq 'muxby/manus-ai-agent')
    Need ($env:MANUS_PUBLIC_OPEN_VERIFIED_SHA -match '^[0-9a-f]{40}$')
    # The Python outer checker first verifies complete physical ancestor chains;
    # this script rechecks exact direct temporary paths and the known leaf.
    $temp = $env:RUNNER_TEMP
    Need (-not [String]::IsNullOrWhiteSpace($temp))
    Need ((Split-Path -Parent $Root) -ceq $temp)
    Need ((Split-Path -Leaf $Root) -cmatch '^wgc-stage-c-owned\.[A-Za-z0-9]+$')
    Need ((Split-Path -Parent $PSScriptRoot) -ceq $temp)
    Need ((Split-Path -Leaf $PSScriptRoot) -cmatch '^wgc-stage-c-role-compile\.[A-Za-z0-9]+$')
    Need ((Get-Location).ProviderPath -ceq $PSScriptRoot)
    $null = Plain $temp $true
    $null = Plain $PSScriptRoot $true
    $null = Plain $Root $true
    $selfSid = ([System.Security.Principal.WindowsIdentity]::GetCurrent()).User
    $systemSid = [System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
    Need ($null -ne $selfSid -and $selfSid.Value -cne $systemSid.Value)
    $items = @(Get-ChildItem -LiteralPath $Root -Force)
    if ($Phase -ceq 'seal') {
        # Only brand-new empty own scratch, never a source or user path.
        Need ($items.Count -eq 0)
        $newAcl = [System.Security.AccessControl.DirectorySecurity]::new()
        $newAcl.SetOwner($selfSid)
        $newAcl.SetAccessRuleProtection($true,$false)
        $full = [System.Security.AccessControl.FileSystemRights]::FullControl
        $inherit = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
        $none = [System.Security.AccessControl.PropagationFlags]::None
        $allow = [System.Security.AccessControl.AccessControlType]::Allow
        foreach ($sid in @($selfSid,$systemSid)) {
            $rule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,$full,$inherit,$none,$allow)
            $newAcl.AddAccessRule($rule)
        }
        Set-Acl -LiteralPath $Root -AclObject $newAcl
        Need (@(Get-ChildItem -LiteralPath $Root -Force).Count -eq 0)
        $receiptName = 'owned-root-acl-seal.receipt'
        $value = 'OWNED_ROOT_ACL_SEALED'
    }
    else {
        Need ($items.Count -eq 2)
        $first = Join-Path $Root 'owned-marker-stage-c.exe'
        $second = Join-Path $Root 'owned-stagec-rust.exe'
        $null = Plain $first $false
        $null = Plain $second $false
        ExactRules $first $false $selfSid $systemSid
        ExactRules $second $false $selfSid $systemSid
        if ($Phase -ceq 'check') {
            $receiptName = 'owned-root-acl-check.receipt'
            $value = 'OWNED_ROOT_ACL_CHECKED'
        }
        else {
            $receiptName = 'owned-root-acl-post.receipt'
            $value = 'OWNED_ROOT_ACL_POST'
        }
    }
    ExactRules $Root $true $selfSid $systemSid
    # Fixed private one-shot receipt, no owner/SID/path printed.
    $bytes = [Text.Encoding]::ASCII.GetBytes($value+[char]10)
    $file = [IO.File]::Open((Join-Path $PSScriptRoot $receiptName),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try { $file.Write($bytes,0,$bytes.Length); $file.Flush() } finally { $file.Dispose() }
    exit 0
} catch {
    exit 5
}
