# Test-harness-only exact visible-value comparison. No UI, network or file access.
function Get-WorkspacePreviewValueProof([object]$observed,[object]$expected) {
  $result=[ordered]@{bounded_value_read=$false; normalized_line_endings_exact=$false}
  if ($observed -isnot [string] -or $expected -isnot [string] -or
      $observed.Length -gt 8192 -or $expected.Length -gt 8192) { return $result }
  # WebView2 may present LF as CRLF in its multiline accessibility value.
  # Preserve every other character, including final newline, tabs, spaces,
  # Unicode normalization, literal CR and percent signs. Never trim text.
  $actualLf=$observed.Replace("`r`n","`n")
  $expectedLf=$expected.Replace("`r`n","`n")
  try {
    $encoder=[Text.UTF8Encoding]::new($false,$true)
    if ($encoder.GetByteCount($actualLf) -gt 4096 -or $encoder.GetByteCount($expectedLf) -gt 4096) { return $result }
  } catch { return $result }
  $result.bounded_value_read=$true
  $result.normalized_line_endings_exact=[string]::Equals($actualLf,$expectedLf,[StringComparison]::Ordinal)
  $result
}
function Assert-WorkspacePreviewValuePolicy {
  $expected="literal 100% text`nsecond line`n"
  $combined=[string][char]0x00e9
  $decomposed='e'+[char]0x0301
  $utf8TooLarge=([string][char]0x00e9)*2049
  $cases=@(
    @{actual=$expected; expected=$expected; bounded=$true; exact=$true},
    @{actual=$expected.Replace("`n","`r`n"); expected=$expected; bounded=$true; exact=$true},
    @{actual=$expected; expected=$expected.Replace("`n","`r`n"); bounded=$true; exact=$true},
    @{actual=$expected.Substring(0,$expected.Length-1); expected=$expected; bounded=$true; exact=$false},
    @{actual=$expected+"`n"; expected=$expected; bounded=$true; exact=$false},
    @{actual=$expected.Replace('literal','Literal'); expected=$expected; bounded=$true; exact=$false},
    @{actual=$expected.Replace('text','text '); expected=$expected; bounded=$true; exact=$false},
    @{actual=$expected.Replace("`n","`r"); expected=$expected; bounded=$true; exact=$false},
    @{actual="text`t `n"; expected="text`t `n"; bounded=$true; exact=$true},
    @{actual="text`t`n"; expected="text`t `n"; bounded=$true; exact=$false},
    @{actual=$combined; expected=$decomposed; bounded=$true; exact=$false},
    @{actual=$combined; expected=$combined; bounded=$true; exact=$true},
    @{actual=([string][char]0x0000)+'x'; expected='x'; bounded=$true; exact=$false},
    @{actual=$null; expected=''; bounded=$false; exact=$false},
    @{actual=123; expected='123'; bounded=$false; exact=$false},
    @{actual=''; expected=''; bounded=$true; exact=$true},
    @{actual='[empty text file]'; expected=''; bounded=$true; exact=$false},
    @{actual='x'*4096; expected='x'*4096; bounded=$true; exact=$true},
    @{actual='x'*4097; expected='x'*4097; bounded=$false; exact=$false},
    @{actual="`r`n"*4096; expected="`n"*4096; bounded=$true; exact=$true},
    @{actual="`r`n"*4097; expected="`n"*4097; bounded=$false; exact=$false},
    @{actual=$utf8TooLarge; expected=$utf8TooLarge; bounded=$false; exact=$false},
    @{actual=[string][char]0xd800; expected=[string][char]0xd800; bounded=$false; exact=$false}
  )
  for ($i=0; $i -lt $cases.Count; $i++) {
    $case=$cases[$i]
    $proof=Get-WorkspacePreviewValueProof $case.actual $case.expected
    if ($proof.bounded_value_read -ne $case.bounded -or $proof.normalized_line_endings_exact -ne $case.exact) {
      throw ('Exact workspace preview value policy failed synthetic case '+($i+1))
    }
  }
  Write-Host ('Exact workspace preview value policy passed '+$cases.Count+' synthetic cases.')
}
