param(
    [Parameter(Mandatory=$true)][ValidateSet('Target','Decoy')][string]$Role
)

$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows') { throw 'Synthetic fixture is only for a disposable hosted Windows VM.' }

Add-Type -AssemblyName 'System.Windows.Forms'
Add-Type -AssemblyName 'System.Drawing'
[Windows.Forms.Application]::EnableVisualStyles()
# The disposable fixture must never take focus away from the already-open
# Manus consent picker during the stale-replacement case. This documented
# Form property avoids activation when shown; no permanent window style or
# arbitrary foreground activation is needed. All fixtures use the same type.
Add-Type -ReferencedAssemblies @('System.dll','System.Windows.Forms.dll','System.Drawing.dll') -TypeDefinition @'
using System.Windows.Forms;
public sealed class ManusPassivePreviewFixtureForm : Form {
    protected override bool ShowWithoutActivation { get { return true; } }
}
'@
$form = New-Object ManusPassivePreviewFixtureForm
try {
    $area = [Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $form.StartPosition = [Windows.Forms.FormStartPosition]::Manual
    $form.FormBorderStyle = [Windows.Forms.FormBorderStyle]::FixedSingle
    $form.ClientSize = [Drawing.Size]::new(585,162)
    $form.Location = [Drawing.Point]::new($area.Left + 14, $area.Bottom - 230)
    $form.TopMost = ($Role -eq 'Decoy')
    $form.Text = "MANUS WGC FIXTURE $($Role.ToUpperInvariant())"
    $form.BackColor = if ($Role -eq 'Target') { [Drawing.Color]::White } else { [Drawing.Color]::OrangeRed }
    $form.MaximizeBox = $false
    $form.MinimizeBox = $true
    $label = New-Object Windows.Forms.Label
    $label.Location = [Drawing.Point]::new(20,52)
    $label.Size = [Drawing.Size]::new(550,80)
    $label.Font = [Drawing.Font]::new('Consolas', 23, [Drawing.FontStyle]::Bold)
    $label.ForeColor = [Drawing.Color]::Black
    $label.Text = if ($Role -eq 'Target') { 'MANUS TARGET 4271' } else { 'MANUS DECOY 8036' }
    $form.Controls.Add($label)
    [Windows.Forms.Application]::Run($form)
} finally {
    $form.Dispose()
}
