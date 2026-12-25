"""Pure Windows preparation-only policy; no actual native/remote operation."""
import json,tempfile,unittest,os,re,subprocess
from pathlib import Path
from public_attachment_windows_preflight_scope import *
from test_pr32_native_guards import actions,folded
ROOT=Path(__file__).resolve().parents[2]
SHA='a'*40
def event():
    repo={'id':REPO_ID,'full_name':REPO,'private':False,'owner':{'login':OWNER}}
    return {'action':'opened','sender':{'login':OWNER},'repository':repo,'pull_request':{'number':97,'draft':True,'state':'open','user':{'login':OWNER},'head':{'ref':BRANCH,'sha':SHA,'repo':repo},'base':{'ref':'main','sha':BASE_SHA,'repo':repo}}}
class Preflight(unittest.TestCase):
    def test_actual_physical_source_and_exact_owner(self):
        self.assertTrue(verified_source(True,ROOT));self.assertTrue(verified_source(False,ROOT));self.assertTrue(verified_parent(ROOT));self.assertTrue(exact_public_open(event(),SHA,97))
        for bad in ('reopened','synchronize','ready_for_review'):
            v=event();v['action']=bad;self.assertFalse(exact_public_open(v,SHA,97))
        v=event();v['repository']['owner']['login']='other';self.assertFalse(exact_public_open(v,SHA,97))
    def test_preflight_only_and_exact_current_ref(self):
        wf=(ROOT/WORKFLOW_PATH).read_text()
        self.assertEqual(wf.count('repos/muxby/manus-ai-agent/git/ref/heads/'+BRANCH),2)
        self.assertEqual(wf.count('fetch-depth: 2'),1)
        self.assertEqual(wf.count('mkdir -m 700 -- "$proof"'),2)
        self.assertEqual(wf.count('cargo metadata --manifest-path src-tauri/Cargo.toml --format-version=1 --locked --filter-platform x86_64-pc-windows-msvc'),2)
        self.assertIn('runs-on: windows-2022',wf);self.assertIn('phase: [package, vault]',wf)
        for absent in ('tauri.js build','cargo test --','upload-artifact','actions/cache','/api/chat','workflow_dispatch'):
            self.assertNotIn(absent,wf)
        self.assertIn('needs: [scope, preflight]',wf);self.assertIn("needs.preflight.result == 'success'",wf)
        for phase in ('package','vault'):
            self.assertIn("PASS: Windows "+phase+" sterile proof-directory, config, source and locked metadata (not a native build).",wf)
            for label in ('proof-directory','fixed-config','sanitized-source-guard','locked-metadata','exact-local-metadata-receipt','sterile-child-bootstrap'):self.assertIn('FAIL: Windows '+phase+' '+label+'.',wf)
    def test_all_legacy_excluded(self):
        for file,job in [('native-packages.yml','package'),('windows-native-vault.yml','windows-vault'),('windows-native-window-preview.yml','native-preview'),('windows-native-check.yml','build'),('offline-regression.yml','regressions'),('offline-regression.yml','browser-smoke')]:
            expr=folded((ROOT/'.github/workflows'/file).read_text(),'  '+job+':');self.assertIn(BRANCH,expr);v=event();v['repository']['private']=True;self.assertFalse(actions(expr,v,'Windows',needs_result='success',verified_sha=SHA))
    def test_actual_phase_blocks_only_project_fixed_failure_categories(self):
        workflow=(ROOT/WORKFLOW_PATH).read_text()
        for phase in ('package','vault'):
            section=workflow.split('      - name: Exact '+phase+' proof directory',1)[1].split('      - name:',1)[0]
            body=section.split('        run: |\n',1)[1]
            cmd='\n'.join(line[10:] for line in body.splitlines() if line.startswith('          '))
            for failure,label in [('',''),('B','sterile-child-bootstrap'),('P','proof-directory'),('C','fixed-config'),('G','sanitized-source-guard'),('M','locked-metadata'),('V','exact-local-metadata-receipt')]:
                with self.subTest(phase=phase,stage=failure),tempfile.TemporaryDirectory(prefix='windows prep mock ') as d:
                    root=Path(d);bin=root/'bin';bin.mkdir();tmp=root/'runner temp';tmp.mkdir()
                    # Mock only external commands and sanitized-child invocation; the real
                    # workflow Bash proof-directory/config/guard/metadata sequence and
                    # failure projection execute unchanged. No real npm, Rust, or Windows.
                    stubs={
                        'env':'[ "$FAIL_STAGE" != B ] || exit 1; exec /bin/bash --noprofile --norc -euo pipefail',
                        'cygpath':'[ "$1" = -u ] && printf "%s\\n" "$2"',
                        'mkdir':'[ "$FAIL_STAGE" != P ] || { echo PRIVATE_FIXTURE_CANARY >&2; exit 1; }; exec /bin/mkdir "$@"',
                        'node':'[ "$FAIL_STAGE" != C ] || { echo PRIVATE_FIXTURE_CANARY >&2; exit 1; }',
                        'python':'if [ "$3" = -c ]; then [ "$FAIL_STAGE" != G ]; else cat >/dev/null; [ "$FAIL_STAGE" != V ]; fi',
                        'cargo':'[ "$FAIL_STAGE" != M ] || { echo PRIVATE_FIXTURE_CANARY >&2; exit 1; }; printf "{}\\n"',
                    }
                    for name,code in stubs.items():
                        file=bin/name;file.write_text('#!/bin/sh\nset -eu\n'+code+'\n');file.chmod(0o700)
                    e={**os.environ,'PATH':str(bin)+os.pathsep+os.environ['PATH'],'FAIL_STAGE':failure,'RUNNER_TEMP':str(tmp)}
                    result=subprocess.run(['/bin/bash','-euo','pipefail','-c',cmd],cwd=root,env=e,text=True,capture_output=True)
                    self.assertEqual(result.returncode==0,not failure)
                    expected=('PASS: Windows '+phase+' sterile proof-directory, config, source and locked metadata (not a native build).\n' if not failure else 'FAIL: Windows '+phase+' '+label+'.\n')
                    self.assertEqual(result.stdout,expected);self.assertNotIn('PRIVATE_FIXTURE_CANARY',result.stdout+result.stderr)
    def test_expected_config_exact(self):
        self.assertIn('linux',expected_bundle_config('ci-bundle.json')['bundle']);self.assertNotIn('linux',expected_bundle_config('ci-vault-bundle.json')['bundle'])
        for name in CONFIG_FILES:
            with tempfile.TemporaryDirectory() as d:
                p=Path(d)/name;p.write_text(json.dumps(expected_bundle_config(name)));self.assertTrue(strict_bundle_config(p));p.write_text('{}');self.assertFalse(strict_bundle_config(p))
if __name__=='__main__':unittest.main()
