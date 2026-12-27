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
        self.assertEqual(actual,'FAIL: read-only WGC installed diagnostic stage=picker-confirm-target; picker=closed-target; picker-state=native-dialog-failed; button-state=verifying-native-button; ocr-state=asset-verification-failed.')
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
    def test_output_never_trusts_unfiltered_caller(self):
        emitted=m['output'](dict.fromkeys(m['FIELDS'],'SYNTHETIC_RAW_SENTINEL\nsecond line'))
        self.assertEqual(emitted.count('\n'),0);self.assertNotIn('SYNTHETIC',emitted);self.assertEqual(emitted.count('unknown'),5)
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
