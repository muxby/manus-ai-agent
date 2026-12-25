"""Pure exact public opened-only and legacy artifact-exclusion tests."""
import copy
import hashlib
import os
import sys
import json
from pathlib import Path
import re
import subprocess
import unittest
import tempfile
import stat
from types import SimpleNamespace
from unittest.mock import patch
from public_attachment_verbatim_scope import REPO, REPO_ID, BRANCH, exact_public_open, verify_environment, exact_reviewed_source, exact_reviewed_root, REVIEWED_SOURCE_OBJECTS, pristine_scripts, verified_source, exact_tree_inventory, source_worktree_clean, SELF_PATH, BASE_SHA, ordinary_path, expected_bundle_config, strict_bundle_config, verified_parent, exact_base_parent, WORKFLOW_PATH, WORKFLOW_GUARD_PINS, canonical_workflow, raw_git_blob_matches
from test_pr32_native_guards import actions, folded

ROOT=Path(__file__).resolve().parents[2]
SHA="a"*40

def event():
    repo={"id":REPO_ID,"full_name":REPO,"private":False,"owner":{"login":"muxby"}}
    return {"action":"opened","sender":{"login":"muxby"},"repository":repo,"pull_request":{"number":97,"draft":True,"state":"open","user":{"login":"muxby"},
        "head":{"ref":BRANCH,"sha":SHA,"repo":dict(repo)},"base":{"ref":"main","sha":BASE_SHA,"repo":dict(repo)}}}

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
            ("repository.private",True),("repository.private",0),("repository.private",None),("sender",None),("sender.login","Muxby"),("sender.login","other"),("pull_request.user",None),("pull_request.user.login","other"),("pull_request.state","closed"),("pull_request.base.sha","b"*40),("pull_request.base.sha",None),("pull_request.number",97.0),
            ("pull_request.number","97"),("pull_request.number",0),("pull_request.number",98),("pull_request.draft",False),
            ("pull_request.draft",1),("pull_request.head.ref",BRANCH.upper()),("pull_request.head.ref","manus-sprint-native-html-20261224-diagnostic"),("pull_request.head.ref",BRANCH+"-copy"),
            ("pull_request.head.sha","b"*40),("pull_request.head.sha",SHA.upper()),("pull_request.base.ref","other"),
            ("pull_request.head.repo.id",REPO_ID+1),("pull_request.base.repo.id",str(REPO_ID)),
            ("pull_request.head.repo.private",True),("pull_request.head.repo.private",None),("pull_request.base.repo.private",1),
            ("pull_request.head.repo.full_name","fork/repo"),("pull_request.base.repo.full_name","fork/repo"),("repository.owner",None),("repository.owner.login","other"),("pull_request.head.repo.owner.login","Muxby"),("pull_request.base.repo.owner",{})]:
            with self.subTest(path=path):self.assertFalse(exact_public_open(changed(event(),path,value),SHA,97))

    def test_actual_single_reviewed_base_parent_header(self):
        baseline=b"tree "+b"a"*40+b"\nparent "+BASE_SHA.encode()+b"\nauthor synthetic\n\nmessage"
        self.assertTrue(exact_base_parent(baseline))
        for wrong in (baseline.replace(BASE_SHA.encode(),b"b"*40),
                      baseline.replace(b"\nauthor",b"\nparent "+b"b"*40+b"\nauthor"),
                      baseline.replace(b"\nparent "+BASE_SHA.encode(),b""),
                      baseline.replace(b"\n\n",b"\n"),None,baseline.decode()):
            self.assertFalse(exact_base_parent(wrong))
        self.assertTrue(verified_parent(ROOT))

    def test_generated_boundary_rejects_windows_reparse_even_with_ordinary_mode(self):
        for mode,directory in ((stat.S_IFDIR|0o700,True),(stat.S_IFREG|0o600,False)):
            with patch.object(Path,"lstat",return_value=SimpleNamespace(st_mode=mode,st_file_attributes=0x400)):
                self.assertFalse(ordinary_path(Path("synthetic-junction"),directory))
            with patch.object(Path,"lstat",return_value=SimpleNamespace(st_mode=mode,st_file_attributes=0)):
                self.assertTrue(ordinary_path(Path("synthetic-ordinary"),directory))
        with patch.object(Path,"lstat",side_effect=PermissionError):
            self.assertFalse(ordinary_path(Path("synthetic-inaccessible"),True))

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
            for branch in (BRANCH,'manus-sprint-native-attachment-verbatim-20261225-7937-followup-v9','manus-sprint-native-attachment-verbatim-20261225-ca607-audit-v8','manus-sprint-native-attachment-verbatim-20261225-a683-guidance-v7','manus-sprint-native-attachment-verbatim-20261225-a683-normalized-v6','manus-sprint-native-attachment-verbatim-20261225-98623-normalized-v5','manus-sprint-native-attachment-verbatim-20261225-503e-normalized-v4','manus-sprint-native-attachment-verbatim-20261225-normalized-v3','manus-sprint-native-attachment-verbatim-20261225-artifact-free','manus-sprint-native-html-20261224-diagnostic','manus-sprint-native-html-20261224-artifact-free','manus-sprint-native-nonhtml-20261224-artifact-free'):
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

    def test_committed_helpers_modes_and_extra_entries_require_the_reviewed_tree(self):
        # All Git work here is local. Use the same immutable commit as the
        # checked-out product, not a fresh remote branch or external service.
        sha=subprocess.check_output(["git","rev-parse","HEAD"],cwd=ROOT,text=True).strip()
        with tempfile.TemporaryDirectory(prefix="manus-scope-frozen-") as folder:
            repo=Path(folder)/"fixture"
            subprocess.run(["git","init","-q",str(repo)],check=True)
            def git(*args):
                return subprocess.run(["git","-c","user.name=Fixture","-c","user.email=test@localhost.invalid",*args],
                                      cwd=repo,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            git("fetch","--quiet","--depth=1",str(ROOT),sha);git("checkout","-q","--detach","FETCH_HEAD")
            self.assertTrue(verified_source(True,repo))
            # This is deliberately a depth=1 clone. The raw immutable parent
            # header, not shallow rev-list behavior, must prove the base.
            self.assertTrue(verified_parent(repo))
            git("commit","--allow-empty","-qm","synthetic extra parent")
            self.assertFalse(verified_parent(repo));self.assertFalse(verified_source(True,repo))
            git("checkout","--force","-q","--detach",sha)
            tracked=("public_attachment_native_evidence.py","linux-attachment-qwen-native.sh","linux-workflow-native.sh",
                     "windows-attachment-vault-smoke.ps1","test_public_attachment_native_evidence.py","test_public_attachment_verbatim_scope.py","linux_qwen_text.py","test_linux_qwen_text.py","linux_qwen_html.py",
                     "normalize_tauri_generated.py","attachment_verbatim_normalize_build.py")
            for name in tracked:
                rel=".github/scripts/"+name
                self.assertIn(rel,REVIEWED_SOURCE_OBJECTS)
                (repo/rel).write_bytes(b"# changed local synthetic helper\n")
                git("add","--",rel);git("commit","-qm","synthetic changed helper")
                self.assertFalse(exact_tree_inventory(repo),rel)
                git("checkout","--force","-q","--detach",sha)
            for rel in (".github/scripts/extra_native.py",".github/unreviewed-marker",".github/workflows/new.yml"):
                (repo/rel).write_text("synthetic fixture\n")
                git("add","--",rel);git("commit","-qm","synthetic extra path")
                self.assertFalse(exact_tree_inventory(repo),rel)
                git("checkout","--force","-q","--detach",sha)
            for rel in (SELF_PATH,".github/scripts/public_native_evidence.py","README.md"):
                git("update-index","--chmod=+x","--",rel);git("commit","-qm","synthetic executable bit")
                self.assertFalse(exact_tree_inventory(repo),rel)
                git("checkout","--force","-q","--detach",sha)
            self.assertTrue(exact_tree_inventory(repo))
            guard_oid=subprocess.check_output(["git","rev-parse","HEAD:"+SELF_PATH],cwd=repo,text=True).strip()
            self.assertTrue(exact_tree_inventory(repo,guard_oid))
            self.assertFalse(exact_tree_inventory(repo,"f"*40))
            # Same immutable verifier and workflow proof applies even if an
            # inert workflow change or self-guard replacement is committed.
            for rel in (SELF_PATH,WORKFLOW_PATH):
                original=(repo/rel).read_bytes()
                (repo/rel).write_bytes(original+b"\n# synthetic inert mutation\n")
                git("add","--",rel);git("commit","-qm","synthetic amended self or workflow")
                self.assertFalse(exact_tree_inventory(repo),rel)
                self.assertFalse(exact_tree_inventory(repo,guard_oid),rel)
                git("checkout","--force","-q","--detach",sha)
            guard_bytes=(repo/SELF_PATH).read_bytes()
            workflow_sha=hashlib.sha256(guard_bytes).hexdigest()
            workflow=(repo/WORKFLOW_PATH).read_bytes()
            self.assertTrue(canonical_workflow(workflow,guard_oid.encode("ascii"),workflow_sha.encode("ascii")))
            for mutate in (workflow.replace(guard_oid.encode("ascii"),b"f"*40,1),
                           workflow+guard_oid.encode("ascii"),workflow+workflow_sha.encode("ascii"),
                           workflow+b"\n# synthetic inert content"):
                self.assertFalse(canonical_workflow(mutate,guard_oid.encode("ascii"),workflow_sha.encode("ascii")))

            # Execute the real immutable command with a synthetic local event,
            # NOT a hosted fixture or a network call. A shadowed source guard
            # must not be able to self-approve its own modified worktree.
            code=workflow.decode("utf-8").split("python -I -B -c '",1)[1].split("'",1)[0]
            receipt=event();receipt["pull_request"]["head"]["sha"]=sha
            event_path=Path(folder)/"event.json";event_path.write_text(json.dumps(receipt))
            env_vars=env();env_vars.update(GITHUB_EVENT_PATH=str(event_path),MANUS_PUBLIC_OPEN_VERIFIED_SHA=sha)
            def execute():
                return subprocess.run([sys.executable,"-I","-B","-c",code],cwd=repo,env={**os.environ,**env_vars},
                                      stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode
            self.assertEqual(execute(),0)
            (repo/SELF_PATH).write_bytes(b"raise SystemExit(0)\n")
            self.assertNotEqual(execute(),0)
            (repo/SELF_PATH).write_bytes(guard_bytes)
            self.assertEqual(execute(),0)
            # Direct child admission, not native execution: Linux six-suite
            # and Windows vault use the namespaced guard; the unchanged
            # Linux manual workflow invokes the shared exact dispatcher.
            def child_guard(script,ev):
                event_path.write_text(json.dumps(ev))
                return subprocess.run([sys.executable,"-B",script,"--verify"],cwd=repo,env={**os.environ,**env_vars},
                                      stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode
            for script in (SELF_PATH,".github/scripts/public_native_open_scope.py"):
                self.assertEqual(child_guard(script,receipt),0,script)
                for refused in (changed(receipt,"action","synchronize"),
                    changed(receipt,"pull_request.head.ref","manus-sprint-native-attachment-verbatim-20261225-artifact-free"),
                    changed(receipt,"pull_request.head.ref","manus-sprint-native-attachment-verbatim-20261225-normalized-v3"),
                    changed(receipt,"pull_request.head.ref","manus-sprint-native-attachment-verbatim-20261225-503e-normalized-v4"),
                    changed(receipt,"pull_request.head.ref","manus-sprint-native-attachment-verbatim-20261225-98623-normalized-v5"),
                    changed(receipt,"pull_request.head.ref","manus-sprint-native-attachment-verbatim-20261225-a683-normalized-v6"),
                    changed(receipt,"pull_request.head.ref",BRANCH+"-copy")):
                    self.assertNotEqual(child_guard(script,refused),0,script)
            event_path.write_text(json.dumps(receipt))
            vault_script=(repo/".github/scripts/windows-attachment-vault-smoke.ps1").read_text()
            self.assertEqual(vault_script.count(BRANCH),2)
            self.assertNotIn("manus-sprint-native-attachment-verbatim-20261225-artifact-free",vault_script)
            self.assertNotIn("manus-sprint-native-attachment-verbatim-20261225-normalized-v3",vault_script)
            self.assertIn("& python -I -B "+SELF_PATH+" --verify",vault_script)
            qwen_script=(repo/".github/scripts/linux-attachment-qwen-native.sh").read_text()
            self.assertIn("python3 -I -B "+SELF_PATH+" --verify",qwen_script)
            self.assertIn("python3 -B .github/scripts/public_native_open_scope.py --verify",(repo/".github/scripts/linux-workflow-native.sh").read_text())
            q=repo/"src/agent-core/htmlVerbatimReport.ts";original=q.read_bytes()
            q.write_bytes(original+b"\n// staged fixture\n");git("add","--",str(q))
            q.write_bytes(original) # HEAD == worktree, but index is different.
            self.assertFalse(source_worktree_clean(False,repo));git("restore","--source=HEAD","--staged","--worktree","--",str(q))
            for flag,undo in (("--assume-unchanged","--no-assume-unchanged"),("--skip-worktree","--no-skip-worktree")):
                git("update-index",flag,"--",str(q))
                self.assertFalse(source_worktree_clean(False,repo))
                q.write_bytes(original+b"\n// deliberately hidden input\n")
                self.assertFalse(source_worktree_clean(False,repo))
                q.write_bytes(original);git("update-index",undo,"--",str(q))
            self.assertTrue(source_worktree_clean(False,repo))
            git("config","core.trustctime","false");git("config","core.checkStat","minimal");git("update-index","--refresh")
            st=q.stat();original=q.read_bytes();q.write_bytes(bytes([original[0]^1])+original[1:])
            os.utime(q,ns=(st.st_atime_ns,st.st_mtime_ns))
            self.assertFalse(source_worktree_clean(True,repo))
            self.assertFalse(source_worktree_clean(False,repo))
            q.write_bytes(original);os.utime(q,ns=(st.st_atime_ns,st.st_mtime_ns))
            git("config","core.trustctime","true");git("config","core.checkStat","default");git("update-index","--refresh")
            self.assertTrue(source_worktree_clean(False,repo))
            self.assertTrue(original.endswith(b"\n"))
            git("config","filter.review.clean","sed /FIXTURE_FILTER_BYPASS/d")
            attributes=repo/".git/info/attributes"
            attributes.write_text("src/agent-core/htmlVerbatimReport.ts filter=review\n")
            q.write_bytes(original+b"// FIXTURE_FILTER_BYPASS\n")
            self.assertEqual(subprocess.check_output(["git","diff","--name-only"],cwd=repo),b"")
            self.assertEqual(subprocess.check_output(["git","hash-object","--stdin-paths"],input=b"src/agent-core/htmlVerbatimReport.ts\n",cwd=repo).strip(),
                subprocess.check_output(["git","rev-parse","HEAD:src/agent-core/htmlVerbatimReport.ts"],cwd=repo).strip())
            self.assertFalse(source_worktree_clean(True,repo));self.assertFalse(source_worktree_clean(False,repo))
            q.write_bytes(original);attributes.unlink();git("config","--unset","filter.review.clean")
            self.assertTrue(source_worktree_clean(False,repo))
            empty=repo/"src/.review-empty";empty.mkdir()
            self.assertFalse(source_worktree_clean(True,repo));self.assertFalse(source_worktree_clean(False,repo));empty.rmdir()
            alias=Path(folder)/"hardlink";os.link(q,alias)
            self.assertFalse(source_worktree_clean(True,repo));self.assertFalse(source_worktree_clean(False,repo));alias.unlink()
            for rel in ("src/fixture-shadow.log","tests/fixture-shadow.log","public/fixture-shadow.log",
                        ".github/scripts/fixture-shadow.log","src-tauri/src/fixture-shadow.log",".env","fixture-build.js"):
                f=repo/rel;f.write_bytes(b"synthetic")
                self.assertFalse(source_worktree_clean(True,repo),rel)
                self.assertFalse(source_worktree_clean(False,repo),rel)
                f.unlink()
            # Compiled artifacts may coexist only after the initial pristine
            # check; tracked mutations or shadow source still stop projection.
            f=repo/"dist/synthetic-output";f.parent.mkdir();f.write_text("synthetic output")
            self.assertFalse(source_worktree_clean(True,repo))
            self.assertTrue(source_worktree_clean(False,repo));f.unlink()
            d=repo/"src-tauri/permissions/autogenerated";d.mkdir(parents=True)
            allowed=d/"get_app_version.toml";allowed.write_text("# synthetic named output")
            self.assertFalse(source_worktree_clean(True,repo));self.assertFalse(source_worktree_clean(False,repo))
            shadow=d/"unreviewed.toml";shadow.write_text("# synthetic unknown sibling")
            self.assertFalse(source_worktree_clean(False,repo));shadow.unlink();allowed.unlink()
            self.assertFalse(source_worktree_clean(False,repo)) # unknown empty generated parent
            d.rmdir();d.parent.rmdir()
            self.assertTrue(source_worktree_clean(False,repo))
            for name in ("ci-bundle.json","ci-vault-bundle.json"):
                cfg=repo/name
                exact=expected_bundle_config(name)
                cfg.write_text(json.dumps(exact))
                self.assertTrue(strict_bundle_config(cfg));self.assertTrue(source_worktree_clean(False,repo))
                self.assertFalse(source_worktree_clean(True,repo))
                for wrong in (json.dumps({"bundle":{**exact["bundle"],"active":1}}),
                              json.dumps({"bundle":{**exact["bundle"],"unreviewed":True}}),
                              '{"bundle":{},"bundle":'+json.dumps(exact["bundle"])+'}',
                              json.dumps(exact)+" "*4097, "{}", '{"bundle":NaN}'):
                    cfg.write_text(wrong)
                    self.assertFalse(strict_bundle_config(cfg));self.assertFalse(source_worktree_clean(False,repo))
                cfg.write_text(json.dumps(exact))
                other=repo/("ci-vault-bundle.json" if name=="ci-bundle.json" else "ci-bundle.json")
                other.write_text(json.dumps(expected_bundle_config(other.name)))
                self.assertFalse(source_worktree_clean(False,repo));other.unlink();cfg.unlink()
            # A real symlink to a synthetically valid config is not a valid
            # generated file. On Windows the mocked reparse test covers this
            # policy without requiring privileged junction creation.
            if __import__("os").name!="nt":
                d=repo/"dist"/"valid.json";d.write_text(json.dumps(expected_bundle_config("ci-bundle.json")))
                cfg=repo/"ci-bundle.json";cfg.symlink_to(d)
                self.assertFalse(source_worktree_clean(False,repo))
                cfg.unlink();d.unlink()
            (repo/"dist").rmdir()
            f=repo/"src-tauri/gen/schemas/capabilities.json";f.write_bytes(b"{}")
            self.assertFalse(source_worktree_clean(False,repo))
            git("restore","--source=HEAD","--worktree","--",str(f))
            self.assertTrue(verified_source(True,repo))
        self.assertNotIn(SELF_PATH,REVIEWED_SOURCE_OBJECTS)

    def test_direct_blob_proof_uses_no_filter_and_only_exact_windows_crlf(self):
        plain="Café\nline\n".encode()
        oid=hashlib.sha1(b"blob "+str(len(plain)).encode()+b"\0"+plain).hexdigest()
        crlf=plain.replace(b"\n",b"\r\n")
        self.assertTrue(raw_git_blob_matches(plain,oid,False))
        self.assertFalse(raw_git_blob_matches(crlf,oid,False))
        self.assertTrue(raw_git_blob_matches(crlf,oid,True))
        self.assertFalse(raw_git_blob_matches(crlf.replace(b"line",b"edit"),oid,True))
        self.assertFalse(raw_git_blob_matches(plain.replace(b"\n",b"\r\n",1),oid,True))
        binary=b"\x00\n";binary_oid=hashlib.sha1(b"blob "+str(len(binary)).encode()+b"\0"+binary).hexdigest()
        self.assertFalse(raw_git_blob_matches(binary.replace(b"\n",b"\r\n"),binary_oid,True))

    def test_isolated_seal_runs_before_and_after_native_projection(self):
        yml=(ROOT/'.github/workflows/native-public-attachment-verbatim-open.yml').read_text()
        windows='$immutablePython | & python -I -B -'
        unix='python3 -I -B -c '
        for kind in ('windows-startup','vault','workflow','qwen','mac-package'):
            command='.github/scripts/public_attachment_native_evidence.py '+kind+' '
            i=yml.index(command)
            start=yml.rfind('      - name:',0,i)
            end=yml.find('      - name:',i)
            win=kind in ('windows-startup','vault')
            guard=windows if win else unix
            self.assertIn(guard,yml[start:i],kind)
            self.assertIn(guard,yml[i:end if end!=-1 else None],kind)
            if kind in ('workflow','qwen') or win:
                fixture=('Start-Process -FilePath' if win else 'bash .github/scripts/linux-')
                p=yml.index(fixture,start,i)
                self.assertIn(guard,yml[start:p],kind)
                self.assertIn(guard,yml[p:i],kind)

    def test_immutable_windows_loader_uses_literal_stdin_and_refuses_nonzero(self):
        workflow=(ROOT/WORKFLOW_PATH).read_text()
        self.assertNotIn('& python -I -B -c ',workflow)
        self.assertEqual(workflow.count('$OutputEncoding = [System.Text.Encoding]::ASCII'),2)
        calls=re.findall(r"(?m)^            \$immutablePython = @'\n          ([^\n]+)\n          '@\n            \$immutablePython \| & python -I -B -\n            if \(\$LASTEXITCODE -ne 0\) \{ throw '([^']+)' \}",workflow)
        self.assertEqual(len(calls),10)
        # Every PowerShell code string is literally the same immutable blob
        # execution code as an existing Bash verifier, not a new loader or
        # permissive acceptance. Only stdin transport differs.
        bash_codes=set(re.findall(r"(?:python3|python) -I -B -c '([^\n]+?)'",workflow))
        guards=[];callers=[]
        for code,failure in calls:
            self.assertTrue(code.isascii());self.assertIn(code,bash_codes)
            if 'reviewed-attachment-guard' in code:
                guards.append(code);self.assertEqual(failure,'Artifact-free native helper source verification refused.')
            else:
                callers.append(code);self.assertIn('reviewed-attachment-normalization',code)
                self.assertIn(failure,('Exact normalized package identity refused.','Exact normalized vault package identity refused.'))
        self.assertEqual(len(guards),6);self.assertEqual(len(set(guards)),1);self.assertEqual(len(callers),4);self.assertEqual(len(set(callers)),2)
        code=guards[0]
        # Hosted PR66 failed before fixture invocation with stripped literal
        # double quotes; model that observed legacy argv corruption, then run
        # the unmodified loader over actual Python stdin in a local sandbox.
        broken=subprocess.run([sys.executable,'-I','-B','-c',code.replace('"','')],cwd=ROOT,capture_output=True)
        self.assertNotEqual(broken.returncode,0);self.assertIn(b'SyntaxError:',broken.stderr)
        head=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
        with tempfile.TemporaryDirectory(prefix='synthetic-immutable-stdin-') as d:
            path=Path(d)/'event.json';valid=event();valid['pull_request']['head']['sha']=head;path.write_text(json.dumps(valid))
            v={**os.environ,**env(),'GITHUB_EVENT_PATH':str(path),'MANUS_PUBLIC_OPEN_VERIFIED_SHA':head,'RUNNER_TEMP':d}
            for ending in (b'\n',b'\r\n'):
                run=subprocess.run([sys.executable,'-I','-B','-'],input=code.encode('ascii')+ending,cwd=ROOT,env=v,capture_output=True)
                self.assertEqual(run.returncode,0);self.assertEqual(run.stdout,b'');self.assertEqual(run.stderr,b'')
            wrong=dict(v,MANUS_PUBLIC_OPEN_VERIFIED_SHA='b'*40)
            run=subprocess.run([sys.executable,'-I','-B','-'],input=code.encode('ascii')+b'\r\n',cwd=ROOT,env=wrong,capture_output=True)
            self.assertNotEqual(run.returncode,0);self.assertIn(b'Artifact-free native acceptance refused:',run.stderr)
            bad_hash=re.sub(r'hexdigest\(\)!="[0-9a-f]{64}"','hexdigest()!="'+'0'*64+'"',code,count=1)
            run=subprocess.run([sys.executable,'-I','-B','-'],input=bad_hash.encode('ascii')+b'\n',cwd=ROOT,env=v,capture_output=True)
            self.assertNotEqual(run.returncode,0);self.assertIn(b'FAIL: immutable verifier identity.',run.stderr)
            # Caller uses the same stdin transport. A deliberately absent
            # local package/proof must fail closed, not fail Python parsing.
            for caller in set(callers):
                run=subprocess.run([sys.executable,'-I','-B','-'],input=caller.encode('ascii')+b'\r\n',cwd=ROOT,env=v,capture_output=True)
                self.assertNotEqual(run.returncode,0);self.assertIn(b'FAIL: exact local native normalization or identity (',run.stderr);self.assertNotIn(b'SyntaxError:',run.stderr)

    def test_windows_native_proof_directory_in_immutable_private_build_child(self):
        helper_path=".github/scripts/create_attachment_native_proof_dir.py"
        helper=(ROOT/helper_path).read_bytes()
        oid=hashlib.sha1(b"blob "+str(len(helper)).encode()+b"\0"+helper).hexdigest()
        sha=hashlib.sha256(helper).hexdigest()
        self.assertEqual(sha,"6bcf29c42013447a9277186f67b5632234d6d1460f2410d620fe24c51427801c")
        self.assertEqual(REVIEWED_SOURCE_OBJECTS[helper_path],oid)
        yml=(ROOT/WORKFLOW_PATH).read_text()
        self.assertEqual(yml.count(oid),2); self.assertEqual(yml.count(sha),2)
        self.assertIn('python3 -B .github/scripts/test_create_attachment_native_proof_dir.py',yml)
        job=jobs(yml)
        for phase in ('package','vault'):
            body=job[phase].split('      - name: Build unsigned',1)[1].split('      - name: Verify ',1)[0]
            self.assertIn('native_proof="$(cygpath -w "$proof")"',body)
            self.assertIn('reviewed-windows-proof-dir',body)
            self.assertIn('mkdir -m 700 -- "$proof"',body)
            self.assertLess(body.index('native_proof='),body.index('reviewed-windows-proof-dir'))
            self.assertLess(body.index('reviewed-windows-proof-dir'),body.index('node -e'))
            self.assertIn('FAIL: attachment '+phase+' stage canonical-proof-path.',body)
            self.assertIn('FAIL: attachment '+phase+' stage proof-directory.',body)
            self.assertIn('FAIL: attachment '+phase+' stage sanitized-source-guard.',body)
            self.assertIn('FAIL: attachment '+phase+' stage locked-tauri-build.',body)
            self.assertIn('FAIL: attachment '+phase+' stage locked-cargo-metadata.',body)
            for platform in ('Windows','Linux','macOS') if phase=='package' else ('Windows',):
                codes={'B':'sterile-child-bootstrap','P':'proof-directory','C':'fixed-config','G':'sanitized-source-guard','T':'locked-tauri-build','M':'locked-cargo-metadata'}
                if platform=='Windows':codes['A']='canonical-proof-path'
                if phase=='package':codes['R']='locked-rust-tests'
                else:codes.update(H='exact-source-head',N='locked-js-dependencies')
                script=body.split('        run: |\n',1)[1]
                script='\n'.join(line[10:] for line in script.splitlines() if line.startswith('          '))
                for code,label in [('',None),*codes.items()]:
                    with self.subTest(phase=phase,platform=platform,code=code),tempfile.TemporaryDirectory(prefix='synthetic proof path ') as d:
                        root=Path(d);runner=root/'runner temp';runner.mkdir();bin_dir=root/'bin';bin_dir.mkdir()
                        # Actual extracted workflow blocks, local inert fake commands.
                        stubs={'env':'[ "$FAIL_STAGE" != B ] || exit 1; exec /bin/bash --noprofile --norc -euo pipefail',
                            'cygpath':'if [ "$1" = -w ]; then [ "$FAIL_STAGE" != A ] || exit 1; fi; printf "%s\\n" "$2"',
                            'mkdir':'[ "$FAIL_STAGE" != P ] || { echo PRIVATE_FIXTURE >&2; exit 1; }; exec /bin/mkdir "$@"',
                            'node':'if [ "$1" = -e ]; then [ "$FAIL_STAGE" != C ]; else [ "$FAIL_STAGE" != T ]; fi',
                            'python':'case "$4" in *reviewed-windows-proof-dir*) [ "$FAIL_STAGE" != P ] || exit 1; /bin/mkdir "$6";; *) [ "$FAIL_STAGE" != G ];; esac',
                            'python3':'[ "$FAIL_STAGE" != G ]',
                            'cargo':'if [ "$1" = test ]; then [ "$FAIL_STAGE" != R ]; else [ "$1" = metadata ] && [ "$FAIL_STAGE" != M ]; fi',
                            'npm':'[ "$FAIL_STAGE" != N ]','git':'[ "$FAIL_STAGE" != H ] || exit 1; printf "%s\\n" "$EXPECTED_SHA"'}
                        for name,command in stubs.items():
                            f=bin_dir/name;f.write_text('#!/bin/sh\nset -eu\n'+command+'\n');f.chmod(0o700)
                        fixture={**os.environ,'PATH':str(bin_dir)+os.pathsep+os.environ['PATH'],'RUNNER_TEMP':str(runner),'RUNNER_OS':platform,'TARGET_BUNDLE':'nsis' if platform=='Windows' else 'deb' if platform=='Linux' else 'app','EXPECTED_SHA':SHA,'FAIL_STAGE':code}
                        result=subprocess.run(['bash','-euo','pipefail','-c',script],cwd=root,env=fixture,text=True,capture_output=True)
                        self.assertEqual(result.returncode==0,not code)
                        if label:self.assertEqual(result.stderr.splitlines()[-1],'FAIL: attachment '+phase+' stage '+label+'.')
                        self.assertNotIn('PRIVATE_FIXTURE',result.stdout+result.stderr)

    def test_exact_normalization_bound_to_actual_build_tests_retained_package_and_vault(self):
        normalizer=(ROOT/".github/scripts/normalize_tauri_generated.py").read_bytes()
        self.assertEqual(hashlib.sha256(normalizer).hexdigest(),"03a97d8408b36403f2a04473eb2a3d443b8b4c3f6d9f1855e55f5a92e412ff3a")
        caller=(ROOT/".github/scripts/attachment_verbatim_normalize_build.py").read_bytes()
        caller_oid=hashlib.sha1(b"blob "+str(len(caller)).encode()+b"\0"+caller).hexdigest()
        caller_sha=hashlib.sha256(caller).hexdigest()
        manifest=REVIEWED_SOURCE_OBJECTS
        self.assertEqual(manifest[".github/scripts/attachment_verbatim_normalize_build.py"],caller_oid)
        self.assertIn(".github/scripts/normalize_tauri_generated.py",manifest)
        yml=(ROOT/WORKFLOW_PATH).read_text()
        self.assertGreaterEqual(yml.count(caller_oid),10)
        self.assertEqual(yml.count(caller_oid),yml.count(caller_sha))
        job=jobs(yml)
        package=job["package"];vault=job["vault"]
        compile=package.index("Build unsigned exact package and Rust tests in one locked compilation phase")
        build=package.index('> "$proof/cargo-build.jsonl"',compile)
        rust=package.index('> "$proof/cargo-test.jsonl"',build)
        metadata=package.index('> "$proof/cargo-metadata.json"',rust)
        normalized=package.index('"reviewed-attachment-normalization","normalize","package"',metadata)
        copy=package.index("Verify and retain package only in disposable runner",normalized)
        seal=package.index('"reviewed-attachment-normalization","seal-retained","package"',copy)
        self.assertLess(compile,build);self.assertLess(build,rust);self.assertLess(rust,metadata)
        self.assertLess(metadata,normalized);self.assertLess(normalized,copy);self.assertLess(copy,seal)
        for kind in ("qwen","workflow","windows-startup","mac-package"):
            proj=".github/scripts/public_attachment_native_evidence.py "+kind+" "
            index=package.index(proj)
            a=package.rfind("      - name:",0,index);b=package.find("      - name:",index)
            self.assertGreater(a,seal)
            self.assertIn('"reviewed-attachment-normalization","verify-retained","package"',package[a:index])
            self.assertIn('"reviewed-attachment-normalization","verify-retained","package"',package[index:b])
        self.assertIn("steps.retained_verified.outcome == 'success'",package)
        self.assertIn("Verify normalized and retained package identities after local checks",package)
        self.assertNotIn("cargo-test.jsonl",vault)
        vb=vault.index('> "$proof/cargo-build.jsonl"');vm=vault.index('> "$proof/cargo-metadata.json"')
        vn=vault.index('"reviewed-attachment-normalization","normalize","vault"')
        vp=vault.index(".github/scripts/public_attachment_native_evidence.py vault ")
        self.assertLess(vb,vm);self.assertLess(vm,vn);self.assertLess(vn,vp)
        self.assertIn('"reviewed-attachment-normalization","verify","vault"',vault[vn:vp])
        self.assertIn('"reviewed-attachment-normalization","verify","vault"',vault[vp:])
        self.assertIn("manus-attachment-verbatim-package-proof",package)
        self.assertIn("manus-attachment-verbatim-vault-proof",vault)
        self.assertIn("manus-attachment-verbatim-",caller.decode())
        self.assertNotIn("upload-artifact",yml)

    def test_exact_reviewed_full_attachment_source_and_six_suite_gate(self):
        manifest=dict(REVIEWED_SOURCE_OBJECTS)
        self.assertTrue(exact_reviewed_source(manifest.get))
        root={".github"}|{path for path in manifest if "/" not in path}
        self.assertTrue(exact_reviewed_root(root));self.assertFalse(exact_reviewed_root(root|{"new-build-script"}))
        for path in root:self.assertFalse(exact_reviewed_root(root-{path}))
        for path in manifest:
            mutated=dict(manifest);mutated[path]='f'*40;self.assertFalse(exact_reviewed_source(mutated.get),path)
            del mutated[path];self.assertFalse(exact_reviewed_source(mutated.get),path)
        for path in ("src/agent-core/htmlVerbatimReport.ts","src/components/settings/AuditLogSettings.tsx","tests/e2e/audit-presentation.spec.ts",".github/scripts/linux_qwen_html.py",".github/scripts/test_linux_qwen_html.py"):
            self.assertIn(path,manifest)
        workflow=(ROOT/'.github/workflows/native-public-attachment-verbatim-open.yml').read_text()
        qwen=(ROOT/'.github/scripts/linux-attachment-qwen-native.sh').read_text()
        self.assertIn('sys.argv=["reviewed-attachment-guard","--verify","--pristine"]',workflow)
        self.assertEqual(workflow.count('exec(compile(src,"<immutable-reviewed-guard>","exec")'),WORKFLOW_GUARD_PINS)
        self.assertIn('MANUS_NATIVE_QWEN_TEAM=true MANUS_NATIVE_QWEN_NOTES=true MANUS_NATIVE_QWEN_LOOKUP=true MANUS_NATIVE_QWEN_HTML=true MANUS_NATIVE_QWEN_TEXT=true',workflow)
        self.assertIn('MANUS_NATIVE_QWEN_HTML',qwen)
        self.assertIn('MANUS_NATIVE_QWEN_TEXT',qwen)
        self.assertIn('test_linux_qwen_html.py',workflow)
        self.assertIn('test_linux_qwen_text.py',workflow)
        for branch in ('manus-sprint-native-attachment-verbatim-20261225-7937-followup-v9','manus-sprint-native-attachment-verbatim-20261225-ca607-audit-v8','manus-sprint-native-attachment-verbatim-20261225-a683-guidance-v7','manus-sprint-native-attachment-verbatim-20261225-a683-normalized-v6','manus-sprint-native-attachment-verbatim-20261225-98623-normalized-v5','manus-sprint-native-attachment-verbatim-20261225-503e-normalized-v4','manus-sprint-native-attachment-verbatim-20261225-normalized-v3','manus-sprint-native-attachment-verbatim-20261225-artifact-free','manus-sprint-native-html-20261224-artifact-free','manus-sprint-native-nonhtml-20261224-artifact-free'):
            self.assertFalse(exact_public_open(changed(event(),'pull_request.head.ref',branch),SHA,97))

    def test_no_obsolete_private_branch03_or_pr35_extra_acceptance(self):
        # Existing old main scope still admits its ordinary eligible private
        # package builds; no new special branch03/PR35 model/vault/workflow
        # gate or dedicated current-head precheck is allowed.
        for path in ('.github/workflows/native-packages.yml','.github/workflows/windows-native-vault.yml',
                     '.github/scripts/linux-attachment-qwen-native.sh','.github/scripts/linux-workflow-native.sh','.github/scripts/windows-vault-smoke.ps1'):
            body=(ROOT/path).read_text()
            self.assertNotIn('manus-sprint-next-cycle-20261224-03',body,path)
            self.assertNotIn('MANUS_PR35_SYNC_VERIFIED_SHA',body,path)
            self.assertNotIn('pr35_sync_current:',body,path)
        old_package=(ROOT/'.github/workflows/native-packages.yml').read_text()
        self.assertNotIn('MANUS_NATIVE_QWEN_HTML',old_package)
        qwen=(ROOT/'.github/scripts/linux-attachment-qwen-native.sh').read_text()
        self.assertIn('python3 -I -B .github/scripts/public_attachment_verbatim_scope.py --verify',qwen)
        self.assertIn('"$team" != true || "$notes" != true || "$lookup" != true || "$html" != true || "$text" != true',qwen)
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
        new=jobs((ROOT/'.github/workflows/native-public-attachment-verbatim-open.yml').read_text())
        for original in ('regressions','browser-smoke'):
            legacy=legacy_runs(old[original])
            local=re.findall(r"(?m)^          if env -i .+ <<'LOCAL_ONLY'\n((?:^          .*\n)+?)^          LOCAL_ONLY$",new['offline-'+original])
            self.assertEqual(len(legacy),len(local))
            self.assertEqual(legacy,[command.strip() for command in local])
            section=new['offline-'+original]
            self.assertEqual(section.count('env -i '),len(legacy));self.assertEqual(section.count('2>&1'),len(legacy));self.assertEqual(section.count('exit 1;'),len(legacy))
            required_env='MANUS_STREAM_CAMPAIGN=1' if original=='regressions' else 'MANUS_TEST_BASE_URL=http://127.0.0.1:3000'
            self.assertIn(required_env,section)
        self.assertEqual(set(new),{'scope','package','vault','offline-regressions','offline-browser-smoke','final-current'})
        for name,job in new.items():
            if name not in ('scope','final-current'):
                self.assertIn('    needs: scope\n',job);self.assertIn("needs.scope.result == 'success'",job)
                self.assertIn('    permissions:\n      contents: read\n',job)
                self.assertIn('          persist-credentials: false\n',job)

    def test_old_nonhtml_lane_and_base_fixture_paths_remain_exact(self):
        for name in (".github/workflows/native-public-synthetic-open.yml",
            ".github/scripts/linux-qwen-native.sh",".github/scripts/linux-qwen-native.py",
            ".github/scripts/windows-vault-smoke.ps1",
            ".github/scripts/public_native_evidence.py",".github/scripts/test_public_native_evidence.py",
            ".github/scripts/linux-workflow-native.sh",".github/scripts/workflow_native_cases.py",
            ".github/scripts/windows-startup.ps1",".github/scripts/macos_package_check.py",
            ".github/scripts/linux_qwen_team.py",".github/scripts/linux_qwen_notes.py",".github/scripts/linux_qwen_note_lookup.py"):
            expected=subprocess.check_output(["git","show",BASE_SHA+":"+name],cwd=ROOT)
            actual=(ROOT/name).read_bytes()
            self.assertTrue(actual==expected or actual==expected.replace(b"\n",b"\r\n"),name)

    def test_new_scope_api_jq_and_no_artifact_commands(self):
        source=(ROOT/'.github/workflows/native-public-attachment-verbatim-open.yml').read_text()
        self.assertNotIn('upload-artifact',source)
        self.assertNotIn('actions/cache',source)
        self.assertNotIn('upload-release',source)
        self.assertNotIn('gh release',source)
        self.assertNotIn('pull_request_target',source)
        self.assertIn('types: [opened]',source)
        gate=jobs(source)
        final=gate['final-current']
        self.assertNotIn('actions/checkout',final)
        self.assertIn('needs: [scope, package, vault, offline-regressions, offline-browser-smoke]',final)
        for job in ('scope','package','vault','offline-regressions','offline-browser-smoke'):
            self.assertIn('needs.'+job+".result == 'success'",final)
        self.assertIn('needs.scope.outputs.verified_sha == github.event.pull_request.head.sha',final)
        self.assertIn('needs.scope.outputs.verified_pr == github.event.pull_request.number',final)
        query=re.search(r"jq -e --arg sha \"\$EXPECTED_SHA\" --argjson number \"\$EXPECTED_PR\" --slurpfile event \"\$GITHUB_EVENT_PATH\" '(.+?)'",source,re.S).group(1)
        for job in ("scope","final-current"):
            self.assertIn("repos/muxby/manus-ai-agent/pulls/$EXPECTED_PR",gate[job])
            self.assertIn("repos/muxby/manus-ai-agent/git/ref/heads/main",gate[job])
            self.assertIn("repos/muxby/manus-ai-agent/git/ref/heads/"+BRANCH,gate[job])
            self.assertIn(query,gate[job])
        base_expr='.ref == "refs/heads/main" and .object.type == "commit" and .object.sha == "'+BASE_SHA+'"'
        self.assertIn(base_expr,gate["scope"])
        self.assertIn(base_expr,final)
        valid={"ref":"refs/heads/main","object":{"type":"commit","sha":BASE_SHA}}
        invalid=[changed(valid,"ref","refs/heads/other"),changed(valid,"object.type","tree"),changed(valid,"object.sha","f"*40)]
        results=subprocess.run(["jq","-c","[.[] | "+base_expr+"]"],input=json.dumps([valid]+invalid),text=True,capture_output=True,check=True)
        self.assertEqual(json.loads(results.stdout),[True,False,False,False])
        # Batch actual jq on synthetic precheck event/API pairs, substituting
        # only --slurpfile's one-event binding (no files, no network).
        q='[.[] | . as $pair | [$pair.event] as $event | $pair.current | try (('+query+') // false) catch false]'
        e=event(); current=dict(e['pull_request'],state='open')
        pairs=[{'event':e,'current':current}]
        for k,v in [('state','closed'),('user.login','other'),('base.sha','b'*40),('head.sha','b'*40),('head.ref',BRANCH+'-copy'),('head.repo.id',REPO_ID+1),('base.repo.private',True),('head.repo.owner.login','other'),('base.repo.owner',None),('draft',False),('number',98)]:
            pairs.append({'event':e,'current':changed(current,k,v)})
        for k,v in [('action','synchronize'),('sender.login','other'),('pull_request.user.login','other'),('pull_request.base.sha','b'*40),('pull_request.state','closed'),('repository.id',1),('repository.private',True),('repository.owner',None),('pull_request.head.repo.owner.login','other'),('pull_request.base.repo.owner.login','Muxby'),('pull_request.head.sha','b'*40),('pull_request.head.ref',BRANCH.upper())]:
            pairs.append({'event':changed(e,k,v),'current':current})
        r=subprocess.run(['jq','-c','--arg','sha',SHA,'--argjson','number','97',q],input=json.dumps(pairs),text=True,capture_output=True,check=True)
        self.assertEqual(json.loads(r.stdout),[True]+[False]*(len(pairs)-1))


    def test_both_current_api_phases_require_independent_literal_head_and_owner(self):
        source=(ROOT/WORKFLOW_PATH).read_text()
        gate=jobs(source)
        with tempfile.TemporaryDirectory(prefix="synthetic-current-head-") as folder:
            root=Path(folder); tmp=root/"tmp"; tmp.mkdir(); bin_dir=root/"bin"; bin_dir.mkdir()
            mock=bin_dir/"gh"
            mock.write_text("#!/bin/sh\nset -eu\n[ \"$#\" = 4 ] && [ \"$1\" = api ] && [ \"$2\" = --method ] && [ \"$3\" = GET ] || exit 9\ncase \"$4\" in\nrepos/muxby/manus-ai-agent/pulls/97) key=current;;\nrepos/muxby/manus-ai-agent/git/ref/heads/main) key=base;;\nrepos/muxby/manus-ai-agent/git/ref/heads/"+BRANCH+") key=head;;\n*) exit 9;;\nesac\nprintf '%s\\n' \"$key\" >> \"$MOCK_CALLS\"\ncat \"$MOCK_DATA/$key.json\"\n")
            mock.chmod(0o700)
            event_path=root/"event.json"; output=root/"output"; calls=root/"calls"
            initial=event(); valid_current=initial["pull_request"]
            valid_base={"ref":"refs/heads/main","object":{"type":"commit","sha":BASE_SHA}}
            valid_head={"ref":"refs/heads/"+BRANCH,"object":{"type":"commit","sha":SHA}}
            fixtures=[("exact",initial,valid_current,valid_base,valid_head,True),
                ("head ref moved",initial,valid_current,valid_base,changed(valid_head,"object.sha","b"*40),False),
                ("head ref wrong",initial,valid_current,valid_base,changed(valid_head,"ref","refs/heads/other"),False),
                ("head ref wrong type",initial,valid_current,valid_base,changed(valid_head,"object.type","tag"),False),
                ("head ref missing object",initial,valid_current,valid_base,{"ref":"refs/heads/"+BRANCH},False),
                ("head ref missing lookup",initial,valid_current,valid_base,None,False),
                ("event repo owner wrong",changed(initial,"repository.owner.login","other"),valid_current,valid_base,valid_head,False),
                ("current head repo owner wrong",initial,changed(valid_current,"head.repo.owner.login","other"),valid_base,valid_head,False),
                ("current base repo owner missing",initial,changed(valid_current,"base.repo.owner",None),valid_base,valid_head,False)]
            for job in ("scope","final-current"):
                # Exactly one Bash `run` block in each no-checkout job.
                command=gate[job].split("        run: |\n",1)[1]
                command="\n".join(line[10:] for line in command.splitlines() if line.startswith("          "))
                self.assertIn("git/ref/heads/"+BRANCH,command)
                for label,e,current,base,head,accepted in fixtures:
                    with self.subTest(job=job,case=label):
                        for name,value in (("current",current),("base",base),("head",head)):
                            file=root/(name+".json"); file.unlink(missing_ok=True)
                            if value is not None:file.write_text(json.dumps(value))
                        event_path.write_text(json.dumps(e));output.write_text("");calls.write_text("")
                        mock_env={**os.environ,"PATH":str(bin_dir)+os.pathsep+os.environ["PATH"],"GITHUB_EVENT_NAME":"pull_request","GITHUB_REPOSITORY":REPO,
                            "EXPECTED_SHA":SHA,"EXPECTED_PR":"97","GITHUB_EVENT_PATH":str(event_path),"GITHUB_OUTPUT":str(output),"RUNNER_TEMP":str(tmp),"MOCK_DATA":str(root),"MOCK_CALLS":str(calls)}
                        result=subprocess.run(["bash","-euo","pipefail","-c",command],env=mock_env,text=True,capture_output=True)
                        self.assertEqual(result.returncode==0,accepted)
                        self.assertEqual(calls.read_text().splitlines(),["current","base","head"])
                        self.assertEqual(output.read_text(),"verified_sha="+SHA+"\nverified_pr=97\n" if accepted and job=="scope" else "")
                        self.assertFalse(any(tmp.iterdir()))

if __name__=='__main__':unittest.main()
