"""Local pure fixed-projection and fixture source policy tests; no native action."""
import copy,json,os,re,runpy,tempfile,unittest
from pathlib import Path
HERE=Path(__file__).resolve().parent
m=runpy.run_path(str(HERE/'wgc_installed_diagnostic.py'))
HEAD='a'*40

def synthetic():
    return {'source_commit':HEAD,'runner':'Windows','status':'failed','capture_fixed_stage':'picker-confirm-target',
        'capture_picker_attempts':[{'case':'closed-target','phase':'native-dialog-failed','untrusted':'synthetic private label'}],
        'capture_button_paths':[{'case':'closed-target','outcome':'verifying-native-button','raw':'synthetic private button'}],
        'capture_ocr':{'status':'asset-verification-failed','text':'SYNTHETIC_RAW_SENTINEL'},'failure':'SYNTHETIC_RAW_SENTINEL'}

class Diagnostic(unittest.TestCase):
    def test_only_fixed_labels(self):
        actual=m['output'](m['project'](synthetic(),HEAD))
        self.assertEqual(actual,'FAIL: read-only WGC installed diagnostic stage=picker-confirm-target; picker=closed-target; picker-state=native-dialog-failed; button-state=verifying-native-button; ocr-state=asset-verification-failed; fixture-role=unknown; fixture-parent=unknown; fixture-child=unknown.')
        for error in ('SYNTHETIC_RAW_SENTINEL','synthetic private label','synthetic private button'):self.assertNotIn(error,actual)
    def test_invalid_identity_or_stage_never_projects_fields(self):
        for key,value in [('source_commit','b'*40),('runner','Linux'),('status','passed'),('capture_fixed_stage','unknown\nRAW'),('capture_fixed_stage',[]),('capture_fixed_stage',None)]:
            data=synthetic();data[key]=value;out=m['project'](data,HEAD)
            self.assertEqual(set(out.values()),{'unknown'});self.assertNotIn('RAW',m['output'](out))
    def test_malformed_optional_data_only_fixed_unknown(self):
        data=synthetic();data['capture_picker_attempts']=[{'case':'SYNTHETIC_RAW_SENTINEL','phase':{'raw':'private'}}];data['capture_button_paths']=[{'outcome':['raw']}];data['capture_ocr']={'status':'raw\nprivate'}
        out=m['project'](data,HEAD);self.assertEqual(out['stage'],'picker-confirm-target');self.assertEqual(set(v for k,v in out.items() if k!='stage'),{'unknown'})
        self.assertNotIn('raw',m['output'](out).lower())
        data=synthetic();data['capture_picker_attempts']=[{}]*17;data['capture_ocr']=None;data['capture_button_paths']=object();out=m['project'](data,HEAD);self.assertEqual(set(v for k,v in out.items() if k!='stage'),{'unknown'})
    def test_previous_button_case_not_misattributed(self):
        data=synthetic();data['capture_button_paths'][0]['case']='selected-window'
        out=m['project'](data,HEAD);self.assertEqual(out['picker'],'closed-target');self.assertEqual(out['button-state'],'unknown')
        self.assertEqual(set(m['project'](data,None).values()),{'unknown'})
    def test_fixture_start_projects_only_role_and_fixed_owned_parent_child_labels(self):
        data=synthetic();data['capture_fixed_stage']='fixture-target-start';data['capture_fixture_start_failure']={'role':'target','phase':'parent-child-exited-nonzero','child':'child-form-type','raw':'SYNTHETIC_PRIVATE_SENTINEL'}
        out=m['project'](data,HEAD);self.assertEqual((out['fixture-role'],out['fixture-parent'],out['fixture-child']),('target','parent-child-exited-nonzero','child-form-type'));self.assertNotIn('SYNTHETIC',m['output'](out))
        for invalid in [{'role':'decoy','phase':'parent-title-mismatch','child':'child-shown'}, {'role':'target','phase':'bad\nRAW','child':'arbitrary text'}, {'role':['target'],'phase':'parent-window-missing','child':'child-run-enter'}]:
            data['capture_fixture_start_failure']=invalid;out=m['project'](data,HEAD);self.assertEqual(out['fixture-parent'],'unknown');self.assertEqual(out['fixture-child'],'unknown');self.assertNotIn('RAW',m['output'](out))
        data['capture_fixed_stage']='ocr-result';data['capture_fixture_start_failure']={'role':'target','phase':'parent-window-missing','child':'child-run-enter'};out=m['project'](data,HEAD);self.assertEqual(out['fixture-role'],'unknown')
    def test_fixture_marker_source_finite_private_and_launch_conditions_preserved(self):
        marker=(HERE/'wgc-fixture-start-marker.ps1').read_text();child=(HERE/'windows-preview-fixture.ps1').read_text();parent=(HERE/'windows-window-preview.ps1').read_text()
        allowed=marker.split('$script:WgcFixtureChildStages = @(',1)[1].split(')',1)[0];self.assertEqual(set(re.findall(r"'([a-z-]+)'",allowed)),m['FIXTURE_CHILD_STATES'])
        self.assertEqual(set(re.findall(r"Mark-PreviewFixtureChild '([a-z-]+)'",child)),m['FIXTURE_CHILD_STATES']-{'parent-created'})
        self.assertIn("'manus-wgc-proof-typed-v1'",marker);self.assertIn('[IO.FileMode]::CreateNew',marker);self.assertIn('[IO.FileMode]::Open',marker);self.assertIn('[IO.FileAttributes]::ReparsePoint',marker);self.assertIn('[IO.FileAccess]::ReadWrite,[IO.FileShare]::None',marker);self.assertIn('Read-WgcFixtureStartMarkerStream $stream',marker);self.assertIn('$dir = $dir.Parent',marker);self.assertIn('$item.FullName -ine $path',marker)
        self.assertIn("$arguments = @('-NoProfile','-NonInteractive','-STA','-File',$quotedScript,\"-Role\",$Role)",parent)
        self.assertIn('Start-Process -FilePath $pwsh -NoNewWindow -ArgumentList $arguments -PassThru',parent)
        self.assertIn('$process.MainWindowHandle -eq [IntPtr]::Zero',parent);self.assertIn('$process.MainWindowTitle -eq "MANUS WGC FIXTURE $($Role.ToUpperInvariant())"',parent)
        self.assertIn('} "visible $Role synthetic fixture" 15',parent);self.assertIn('Stop-ManusPreviewFixtures @{Target=$process}',parent)
        self.assertEqual(parent.count('capture_fixture_start_failure'),1);self.assertIn("} catch {\n        if ($marker) { $attempt.child = Get-WgcFixtureStartMarker $Role $marker }",parent)
    def test_output_never_trusts_unfiltered_caller(self):
        emitted=m['output'](dict.fromkeys(m['FIELDS'],'SYNTHETIC_RAW_SENTINEL\nsecond line'))
        self.assertEqual(emitted.count('\n'),0);self.assertNotIn('SYNTHETIC',emitted);self.assertEqual(emitted.count('unknown'),8)
    def test_bounded_exact_private_receipt_only(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve();folder=root/'native-smoke-evidence';folder.mkdir();path=folder/'windows-startup.json'
            path.write_bytes(b'\xef\xbb\xbf'+json.dumps(synthetic()).encode());self.assertEqual(m['read_fixed_receipt'](root),synthetic())
            for bad in (b'{"x":1,"x":2}', b'{"x":NaN}', b'\xff', b'x'*(m['MAX_RECEIPT']+1)):
                path.write_bytes(bad)
                with self.assertRaises(Exception):m['read_fixed_receipt'](root)
            path.write_text('{}');alias=folder/'alias';os.link(path,alias)
            with self.assertRaises(Exception):m['read_fixed_receipt'](root)
            alias.unlink();path.unlink()
            if hasattr(os,'symlink') and os.name!='nt':
                other=root/'other';other.write_text('{}');path.symlink_to(other)
                with self.assertRaises(Exception):m['read_fixed_receipt'](root)
    def test_actual_stage_source_complete_and_failure_only(self):
        startup=(HERE/'windows-startup.ps1').read_text();preview=(HERE/'windows-window-preview.ps1').read_text()
        body=startup.split('function Set-WgcFixtureStage([ValidateSet(',1)[1].split(')][string]$stage)',1)[0]
        declared=set(re.findall(r"'([a-z-]+)'",body));self.assertEqual(declared,m['STAGES'])
        used=set(re.findall(r"Set-WgcFixtureStage '([a-z-]+)'",startup+'\n'+preview));self.assertEqual(used|{'startup-entry'},declared)
        self.assertEqual(startup.count('capture_fixed_stage'),1);self.assertIn("$report.status='failed'\n  if ($CaptureWindowPreview) { $report.capture_fixed_stage = $script:WgcFixtureStage }",startup)
        self.assertNotIn('capture_fixed_stage',preview)
        # Exact existing condition and proof remain strict. Actual PowerShell
        # AST/evaluation is a separate hosted preflight, not claimed here.
        needle="if ($case -ceq 'no-selection') {\n                Set-WgcFixtureStage 'picker-confirm-empty'\n                if (-not [ManusWindowPreviewSmokeNative]::VerifyNativeSelection($app.Id,$owner,$dialog,$false))"
        self.assertEqual(preview.count(needle),1)
        self.assertIn("} else {\n                Set-WgcFixtureStage 'picker-confirm-target'\n                PreviewVerifyTarget $dialog",preview)
        self.assertEqual({case:case=='no-selection' for case in ('no-selection','selected-window','closed-target')},{'no-selection':True,'selected-window':False,'closed-target':False})

if __name__=='__main__':unittest.main()
