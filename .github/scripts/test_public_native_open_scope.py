"""Pure exact public opened-only and legacy artifact-exclusion tests."""
import copy
import json
from pathlib import Path
import re
import subprocess
import unittest
import tempfile
from public_native_open_scope import REPO, REPO_ID, BRANCH, exact_public_open, verify_environment, exact_reviewed_source, exact_reviewed_root, REVIEWED_SOURCE_OBJECTS, pristine_scripts
from test_pr32_native_guards import actions, folded

ROOT=Path(__file__).resolve().parents[2]
SHA="a"*40

def event():
    repo={"id":REPO_ID,"full_name":REPO,"private":False}
    return {"action":"opened","repository":repo,"pull_request":{"number":97,"draft":True,
        "head":{"ref":BRANCH,"sha":SHA,"repo":dict(repo)},"base":{"ref":"main","repo":dict(repo)}}}

def env():
    return {"GITHUB_ACTIONS":"true","RUNNER_ENVIRONMENT":"github-hosted","RUNNER_OS":"Linux",
        "GITHUB_EVENT_NAME":"pull_request","GITHUB_REPOSITORY":REPO,
        "MANUS_PUBLIC_OPEN_VERIFIED_SHA":SHA,"MANUS_PUBLIC_OPEN_VERIFIED_PR":"97"}

def changed(e,path,value):
    e=copy.deepcopy(e); target=e; parts=path.split(".")
    for key in parts[:-1]: target=target[key]
    target[parts[-1]]=value
    return e

def jobs(source):
    # These checked-in workflow files use a fixed simple job mapping. Extract
    # only job sections at the two-space level; no third-party YAML module.
    start=source.index('\njobs:\n')+len('\njobs:\n')
    body=source[start:]
    markers=list(re.finditer(r'(?m)^  ([a-zA-Z0-9_-]+):\n',body))
    return {m.group(1):body[m.end():markers[i+1].start() if i+1<len(markers) else len(body)] for i,m in enumerate(markers)}

def legacy_runs(section):
    lines=section.splitlines(); result=[]
    for i,line in enumerate(lines):
        m=re.match(r'^      - run: (.*)$|^        run: (.*)$',line)
        if not m:continue
        command=m.group(1) or m.group(2)
        if command=='>-':
            parts=[]
            for later in lines[i+1:]:
                if not later.startswith(' '*10):break
                parts.append(later.strip())
            command=' '.join(parts)
        result.append(command)
    return result

class PublicOpenScope(unittest.TestCase):
    def test_exact_open_and_after_checkout_receipt(self):
        self.assertTrue(exact_public_open(event(),SHA,97))
        for os in ('Linux','Windows','macOS'):
            v=env();v['RUNNER_OS']=os
            self.assertTrue(verify_environment(event(),SHA,v))

    def test_strict_event_lookalikes_rejected(self):
        for path, value in [("action","synchronize"),("action","reopened"),("action","ready_for_review"),("action","OPENED"),
            ("repository.id",str(REPO_ID)),("repository.id",REPO_ID+1),("repository.id",True),("repository.full_name",REPO.upper()),
            ("repository.private",True),("repository.private",0),("repository.private",None),("pull_request.number",97.0),
            ("pull_request.number","97"),("pull_request.number",0),("pull_request.number",98),("pull_request.draft",False),
            ("pull_request.draft",1),("pull_request.head.ref",BRANCH.upper()),("pull_request.head.ref",BRANCH+"-copy"),
            ("pull_request.head.sha","b"*40),("pull_request.head.sha",SHA.upper()),("pull_request.base.ref","other"),
            ("pull_request.head.repo.id",REPO_ID+1),("pull_request.base.repo.id",str(REPO_ID)),
            ("pull_request.head.repo.private",True),("pull_request.head.repo.private",None),("pull_request.base.repo.private",1),
            ("pull_request.head.repo.full_name","fork/repo"),("pull_request.base.repo.full_name","fork/repo")]:
            with self.subTest(path=path):self.assertFalse(exact_public_open(changed(event(),path,value),SHA,97))

    def test_strict_environment_receipt_required(self):
        for key,value in [("GITHUB_ACTIONS","false"),("RUNNER_ENVIRONMENT","self-hosted"),("RUNNER_OS","other"),
            ("GITHUB_EVENT_NAME","workflow_dispatch"),("GITHUB_REPOSITORY","fork/repo"),
            ("MANUS_PUBLIC_OPEN_VERIFIED_SHA","b"*40),("MANUS_PUBLIC_OPEN_VERIFIED_PR","98"),
            ("MANUS_PUBLIC_OPEN_VERIFIED_PR", "097"),("MANUS_PUBLIC_OPEN_VERIFIED_PR",97)]:
            v=env();v[key]=value
            with self.subTest(key=key):self.assertFalse(verify_environment(event(),SHA,v))
        for k in ("MANUS_PUBLIC_OPEN_VERIFIED_PR","MANUS_PUBLIC_OPEN_VERIFIED_SHA"):
            v=env();del v[k];self.assertFalse(verify_environment(event(),SHA,v))

    def test_all_legacy_artifact_jobs_exclude_new_head_and_dispatch_ref(self):
        for file,job in [('native-packages.yml','package'),('windows-native-vault.yml','windows-vault'),('windows-native-window-preview.yml','native-preview'),('windows-native-check.yml','build'),('offline-regression.yml','regressions'),('offline-regression.yml','browser-smoke')]:
            source=(ROOT/'.github/workflows'/file).read_text();expr=folded(source,'  '+job+':')
            for branch in (BRANCH,'manus-sprint-native-html-20261224-artifact-free','manus-sprint-native-nonhtml-20261224-artifact-free'):
                for action in ('opened','synchronize','reopened','ready_for_review'):
                    e=changed(event(),'action',action);e['pull_request']['head']['ref']=branch;e['repository']['private']=True
                    for result in ('success','skipped'):
                        self.assertFalse(actions(expr,e,'Windows',needs_result=result,verified_sha=SHA))
                for method in ('workflow_dispatch','push'):
                    e=changed(event(),'repository.private',True)
                    self.assertFalse(actions(expr,e,'Windows',event_name=method,github_ref='refs/heads/'+branch))

    def test_actual_disposable_git_scripts_pristine_tracked_staged_untracked_and_ignored(self):
        with tempfile.TemporaryDirectory(prefix="manus-synthetic-pristine-") as folder:
            repo=Path(folder);scripts=repo/'.github/scripts';scripts.mkdir(parents=True)
            helper=scripts/'helper.py';helper.write_text('synthetic baseline\n')
            (repo/'.gitignore').write_text('*.pyc\n')
            def git(*args):
                subprocess.run(['git',*args],cwd=repo,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True)
            git('init','-q');git('add','.');git('-c','user.name=Synthetic','-c','user.email=synthetic@example.invalid','commit','-qm','fixture')
            self.assertTrue(pristine_scripts(repo))
            # Generated output outside the actual scripts scope is not a failure.
            (repo/'generated-outside.json').write_text('{}')
            self.assertTrue(pristine_scripts(repo))
            helper.write_text('synthetic modified\n');self.assertFalse(pristine_scripts(repo))
            git('add','.github/scripts/helper.py');self.assertFalse(pristine_scripts(repo))
            helper.write_text('synthetic baseline\n');self.assertFalse(pristine_scripts(repo)) # cached still modified
            git('reset','-q','HEAD','--','.github/scripts/helper.py');self.assertTrue(pristine_scripts(repo))
            for name in ('shadow.py','ignored.pyc'):
                shadow=scripts/name;shadow.write_text('synthetic shadow\n')
                self.assertFalse(pristine_scripts(repo));shadow.unlink();self.assertTrue(pristine_scripts(repo))
            helper.unlink();self.assertFalse(pristine_scripts(repo));helper.write_text('synthetic baseline\n')
            self.assertTrue(pristine_scripts(repo))

    def test_exact_reviewed_full_html_source_and_five_suite_gate(self):
        manifest=dict(REVIEWED_SOURCE_OBJECTS)
        self.assertTrue(exact_reviewed_source(manifest.get))
        root={".github"}|{path for path in manifest if "/" not in path}
        self.assertTrue(exact_reviewed_root(root));self.assertFalse(exact_reviewed_root(root|{"new-build-script"}))
        for path in root:self.assertFalse(exact_reviewed_root(root-{path}))
        for path in manifest:
            mutated=dict(manifest);mutated[path]='f'*40;self.assertFalse(exact_reviewed_source(mutated.get),path)
            del mutated[path];self.assertFalse(exact_reviewed_source(mutated.get),path)
        for path in ("src/agent-core/htmlVerbatimReport.ts",".github/scripts/linux_qwen_html.py",".github/scripts/test_linux_qwen_html.py"):
            self.assertIn(path,manifest)
        workflow=(ROOT/'.github/workflows/native-public-synthetic-open.yml').read_text()
        qwen=(ROOT/'.github/scripts/linux-qwen-native.sh').read_text()
        self.assertIn('public_native_open_scope.py --verify --pristine',workflow)
        self.assertIn('MANUS_NATIVE_QWEN_TEAM=true MANUS_NATIVE_QWEN_NOTES=true MANUS_NATIVE_QWEN_LOOKUP=true MANUS_NATIVE_QWEN_HTML=true',workflow)
        self.assertIn('MANUS_NATIVE_QWEN_HTML',qwen)
        self.assertIn('test_linux_qwen_html.py',workflow)
        for branch in ('manus-sprint-native-html-20261224-artifact-free','manus-sprint-native-nonhtml-20261224-artifact-free'):
            self.assertFalse(exact_public_open(changed(event(),'pull_request.head.ref',branch),SHA,97))

    def test_no_obsolete_private_branch03_or_pr35_extra_acceptance(self):
        # Existing old main scope still admits its ordinary eligible private
        # package builds; no new special branch03/PR35 model/vault/workflow
        # gate or dedicated current-head precheck is allowed.
        for path in ('.github/workflows/native-packages.yml','.github/workflows/windows-native-vault.yml',
                     '.github/scripts/linux-qwen-native.sh','.github/scripts/linux-workflow-native.sh','.github/scripts/windows-vault-smoke.ps1'):
            body=(ROOT/path).read_text()
            self.assertNotIn('manus-sprint-next-cycle-20261224-03',body,path)
            self.assertNotIn('MANUS_PR35_SYNC_VERIFIED_SHA',body,path)
            self.assertNotIn('pr35_sync_current:',body,path)
        old_package=(ROOT/'.github/workflows/native-packages.yml').read_text()
        self.assertNotIn('MANUS_NATIVE_QWEN_HTML',old_package)
        qwen=(ROOT/'.github/scripts/linux-qwen-native.sh').read_text()
        self.assertIn('if [[ "$html" == true && "$public_open" != true ]]; then',qwen)
        self.assertIn('"$team" != true || "$notes" != true || "$lookup" != true || "$html" != true',qwen)
        workflow=(ROOT/'.github/scripts/linux-workflow-native.sh').read_text()
        self.assertIn('python3 -B .github/scripts/public_native_open_scope.py --verify',workflow)
        self.assertNotIn('workflow_dispatch',workflow)

    def test_all_legacy_native_jobs_refuse_public_or_missing_private_flag(self):
        cases=[('native-packages.yml','package','manus-sprint-next-cycle-20261224-02',34),
            ('windows-native-vault.yml','windows-vault','manus-sprint-next-cycle-20261224-02',34),
            ('windows-native-window-preview.yml','native-preview','manus-sprint-native-capture-v3-20261223',25),
            ('windows-native-check.yml','build','manus-sprint-next-cycle-20261224-02',34)]
        for file,job,branch,number in cases:
            expr=folded((ROOT/'.github/workflows'/file).read_text(),'  '+job+':')
            e=event();e['pull_request']['head']['ref']=branch;e['pull_request']['number']=number
            for action in ('opened','synchronize','reopened','ready_for_review'):
                e['action']=action
                for priv in (False,None):
                    e['repository']['private']=priv
                    if priv is None:del e['repository']['private']
                    for result in ('success','skipped'):
                        self.assertFalse(actions(expr,e,'Windows',needs_result=result,verified_sha=SHA))
            for method in ('push','workflow_dispatch'):
                for priv in (False,None):
                    e['repository']['private']=priv
                    if priv is None:del e['repository']['private']
                    self.assertFalse(actions(expr,e,'Windows',event_name=method,github_ref='refs/heads/main'))
            # The old native jobs still admit an eligible ordinary PRIVATE event.
            e['action']='opened'
            for repo in (e['repository'],e['pull_request']['head']['repo'],e['pull_request']['base']['repo']):repo['private']=True
            self.assertTrue(actions(expr,e,'Windows',needs_result='skipped'))
            if file in ('native-packages.yml','windows-native-window-preview.yml','windows-native-check.yml'):
                self.assertTrue(actions(expr,e,'Windows',event_name='workflow_dispatch',github_ref='refs/heads/main'))
        # Every checked-in upload action's entire job has the same privacy fence.
        for path in (ROOT/'.github/workflows').glob('*.yml'):
            for _,job in jobs(path.read_text()).items():
                if re.search(r'(?m)^\s+uses: actions/upload-artifact@',job):
                    self.assertIn('    if: >-\n      github.event.repository.private == true && ',job)

    def test_new_local_offline_commands_exactly_preserve_existing_regression_gates(self):
        old=jobs((ROOT/'.github/workflows/offline-regression.yml').read_text())
        new=jobs((ROOT/'.github/workflows/native-public-synthetic-open.yml').read_text())
        for original in ('regressions','browser-smoke'):
            legacy=legacy_runs(old[original])
            local=re.findall(r"(?m)^          if env -i .+ <<'LOCAL_ONLY'\n((?:^          .*\n)+?)^          LOCAL_ONLY$",new['offline-'+original])
            self.assertEqual(len(legacy),len(local))
            self.assertEqual(legacy,[command.strip() for command in local])
            section=new['offline-'+original]
            self.assertEqual(section.count('env -i '),len(legacy));self.assertEqual(section.count('2>&1'),len(legacy));self.assertEqual(section.count('exit 1;'),len(legacy))
            required_env='MANUS_STREAM_CAMPAIGN=1' if original=='regressions' else 'MANUS_TEST_BASE_URL=http://127.0.0.1:3000'
            self.assertIn(required_env,section)
        self.assertEqual(set(new),{'scope','package','vault','offline-regressions','offline-browser-smoke'})
        for name,job in new.items():
            if name!='scope':
                self.assertIn('    needs: scope\n',job);self.assertIn("needs.scope.result == 'success'",job)
                self.assertIn('    permissions:\n      contents: read\n',job)
                self.assertIn('          persist-credentials: false\n',job)

    def test_new_scope_api_jq_and_no_artifact_commands(self):
        source=(ROOT/'.github/workflows/native-public-synthetic-open.yml').read_text()
        self.assertNotIn('upload-artifact',source)
        self.assertNotIn('actions/cache',source)
        self.assertNotIn('upload-release',source)
        self.assertNotIn('gh release',source)
        self.assertNotIn('pull_request_target',source)
        self.assertIn('types: [opened]',source)
        query=re.search(r"jq -e --arg sha \"\$EXPECTED_SHA\" --argjson number \"\$EXPECTED_PR\" --slurpfile event \"\$GITHUB_EVENT_PATH\" '(.+?)'",source,re.S).group(1)
        # Batch actual jq on synthetic precheck event/API pairs, substituting
        # only --slurpfile's one-event binding (no files, no network).
        q='[.[] | . as $pair | [$pair.event] as $event | $pair.current | try (('+query+') // false) catch false]'
        e=event(); current=dict(e['pull_request'],state='open')
        pairs=[{'event':e,'current':current}]
        for k,v in [('state','closed'),('head.sha','b'*40),('head.ref',BRANCH+'-copy'),('head.repo.id',REPO_ID+1),('base.repo.private',True),('draft',False),('number',98)]:
            pairs.append({'event':e,'current':changed(current,k,v)})
        for k,v in [('action','synchronize'),('repository.id',1),('repository.private',True),('pull_request.head.sha','b'*40),('pull_request.head.ref',BRANCH.upper())]:
            pairs.append({'event':changed(e,k,v),'current':current})
        r=subprocess.run(['jq','-c','--arg','sha',SHA,'--argjson','number','97',q],input=json.dumps(pairs),text=True,capture_output=True,check=True)
        self.assertEqual(json.loads(r.stdout),[True]+[False]*(len(pairs)-1))

if __name__=='__main__':unittest.main()
