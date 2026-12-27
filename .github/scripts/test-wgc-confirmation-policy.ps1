# Pure AST and exact condition evaluation of the reviewed fixture only.
# Does not dot-source, run or invoke any native picker/desktop/installation.
$ErrorActionPreference = 'Stop'
$path = Join-Path $PSScriptRoot 'windows-window-preview.ps1'
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($path,[ref]$tokens,[ref]$errors)
if ($errors.Count -ne 0) { throw 'Fixed WGC fixture PowerShell parse refused.' }
$functions = @($ast.FindAll({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'PreviewPress'},$true))
if ($functions.Count -ne 1) { throw 'Fixed WGC confirmation function identity refused.' }
$expectedCondition = '$case -ceq ''no-selection'''
$matches = @($functions[0].Body.FindAll({param($node)
  $node -is [System.Management.Automation.Language.IfStatementAst] -and $node.Clauses.Count -eq 1 -and $node.Clauses[0].Item1.Extent.Text.Trim() -ceq $expectedCondition
},$true))
if ($matches.Count -ne 1 -or $null -eq $matches[0].ElseClause) { throw 'Fixed WGC selection branch identity refused.' }
$empty = $matches[0].Clauses[0].Item2.Extent.Text
$selected = $matches[0].ElseClause.Extent.Text
if (-not $empty.Contains('VerifyNativeSelection($app.Id,$owner,$dialog,$false)') -or $empty.Contains('PreviewVerifyTarget $dialog') -or
    -not $selected.Contains('PreviewVerifyTarget $dialog') -or $selected.Contains('VerifyNativeSelection($app.Id,$owner,$dialog,$false)')) {
  throw 'Fixed WGC empty versus selected confirmation proof refused.'
}
# The exact AST condition is a previously verified literal equality only.
# Evaluate it in isolated scalar cases: no native functions or fixture code.
$condition = [ScriptBlock]::Create($matches[0].Clauses[0].Item1.Extent.Text.Trim())
foreach ($entry in ([ordered]@{'no-selection'=$true;'selected-window'=$false;'closed-target'=$false}).GetEnumerator()) {
  $case = $entry.Key
  $expected = $entry.Value
  $actual = & $condition
  if ($actual -isnot [bool] -or $actual -ne $expected) { throw 'Fixed WGC selection branch evaluation refused.' }
}
Write-Host 'PASS: fixed WGC confirmation expression and all three scalar branch cases.'
