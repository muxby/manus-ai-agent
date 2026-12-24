# Standalone disposable fixture ONLY. Not run by existing CI or by any app path.
# Draws its own deterministic marker; does not capture, enumerate, activate,
# send input, read other windows, contact the network or call Manus IPC.
param(
    [Parameter(Mandatory=$true)][ValidateSet('Target','Decoy')][string]$Role,
    [Parameter(Mandatory=$true)][ValidateSet('A','B')][string]$Generation
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows' -or $env:MANUS_NATIVE_INSPECTION_FIXTURE -ne '1') {
    throw 'Synthetic fixture requires the explicitly opted-in disposable hosted Windows lane.'
}
if ([Environment]::OSVersion.Version.Build -lt 26100) { throw 'Needs Windows 11 24H2 or newer.' }
Add-Type -AssemblyName 'System.Windows.Forms'
Add-Type -AssemblyName 'System.Drawing'
[Windows.Forms.Application]::EnableVisualStyles()
Add-Type -ReferencedAssemblies @('System.dll','System.Windows.Forms.dll','System.Drawing.dll') -TypeDefinition @'
using System;
using System.Drawing;
using System.Windows.Forms;
public sealed class ManusInspectionMarkerFixture : Form {
    private readonly bool decoy;
    private readonly bool generationB;
    private static readonly Color Anchor = Color.FromArgb(37,127,211);
    private static readonly Color Target = Color.FromArgb(29,193,91);
    private static readonly Color Third = Color.FromArgb(146,65,203);
    private static readonly Color GenA = Color.FromArgb(246,182,29);
    private static readonly Color GenB = Color.FromArgb(26,213,191);
    private static readonly Color Decoy = Color.FromArgb(231,61,43);
    public ManusInspectionMarkerFixture(bool isDecoy,bool isB) {
        decoy=isDecoy; generationB=isB;
        AutoScaleMode=System.Windows.Forms.AutoScaleMode.None;
        ClientSize=new Size(640,360);
        StartPosition=FormStartPosition.CenterScreen;
        FormBorderStyle=System.Windows.Forms.FormBorderStyle.FixedSingle;
        BackColor=Color.White;
        MaximizeBox=false; MinimizeBox=true;
        TopMost=decoy;
        Text=decoy ? "MANUS INSPECTION FIXTURE DECOY" : (generationB ? "MANUS INSPECTION FIXTURE TARGET B" : "MANUS INSPECTION FIXTURE TARGET A");
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override void OnShown(EventArgs e) {
        base.OnShown(e);
        // Only a bounded constant readiness label. No handles, paths, global
        // coordinates, pixels or data from other windows in output.
        Console.WriteLine(decoy ? "FIXTURE_READY_DECOY" : (generationB ? "FIXTURE_READY_TARGET_B" : "FIXTURE_READY_TARGET_A"));
    }
    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e);
        // Coordinates are strictly local to this fixture's own client area.
        // Solid opaque equal rectangles, 120x104 spacing; never input targets.
        PaintBlock(e.Graphics,64,80,decoy ? Decoy : Anchor);
        PaintBlock(e.Graphics,184,80,decoy ? Decoy : Target);
        PaintBlock(e.Graphics,64,184,decoy ? Decoy : Third);
        PaintBlock(e.Graphics,184,184,decoy ? Decoy : (generationB ? GenB : GenA));
    }
    private static void PaintBlock(Graphics g,int x,int y,Color color) {
        using (var b=new SolidBrush(color)) { g.FillRectangle(b,x,y,80,64); }
    }
}
'@
$form = [ManusInspectionMarkerFixture]::new(([bool]($Role -eq 'Decoy')),([bool]($Generation -eq 'B')))
try { [Windows.Forms.Application]::Run($form) } finally { $form.Dispose() }
