"""Pure local browser gate policy. Does not launch the app/browser/model."""
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import public_attachment_chromium_scope as scope
import attachment_public_chromium_evidence as evidence
from test_pr32_native_guards import actions, folded

ROOT=Path(__file__).resolve().parents[2]
SHA="a"*40
def event(sha=SHA):
    repo={"id":scope.REPO_ID,"full_name":scope.REPO,"private":False}
    return {"action":"opened","sender":{"login":"muxby"},"repository":repo,"pull_request":{"number":97,"draft":True,"state":"open","user":{"login":"muxby"},
            "head":{"ref":scope.BRANCH,"sha":sha,"repo":dict(repo)},"base":{"ref":"main","sha":scope.BASE_SHA,"repo":dict(repo)}}}

def env(sha=SHA):
    return {"GITHUB_ACTIONS":"true","RUNNER_ENVIRONMENT":"github-hosted","RUNNER_OS":"Linux","GITHUB_EVENT_NAME":"pull_request","GITHUB_REPOSITORY":scope.REPO,
            "MANUS_PUBLIC_OPEN_VERIFIED_SHA":sha,"MANUS_PUBLIC_OPEN_VERIFIED_PR":"97"}

def change(e,key,content):
    e=deepcopy(e);row=e;k=key.split(".")
    for part in k[:-1]:row=row[part]
    row[k[-1]]=content
    return e

def receipt(private):
    specs=[]
    for i,title in enumerate(evidence.CASES.values()):
        specs.append({"title":title,"ok":True,"id":str(i),"file":evidence.FILE,"tags":[],
                      "tests":[{"projectId":"chromium","projectName":"chromium","expectedStatus":"passed","status":"expected","timeout":30000,
                                "annotations":[],"results":[{"status":"passed","retry":0,"errors":[],"annotations":[],"attachments":[]}]}]})
    return {"config":{"workers":1,"version":"1.59.1","forbidOnly":True,"reporter":[["json"]],"projects":[{"id":"chromium","name":"chromium","repeatEach":1,"retries":0,"outputDir":str(private/"test-results")}]},
            "suites":[{"title":evidence.FILE,"file":evidence.FILE,"specs":specs}],"errors":[],"stats":{"expected":13,"skipped":0,"unexpected":0,"flaky":0}}

class Gate(unittest.TestCase):
    def test_owner_open_base_current_and_receipt(self):
        self.assertTrue(scope.verify_environment(event(),SHA,env()))
        for key,value in (("action","synchronize"),("action","reopened"),("sender.login","other"),("repository.private",True),
                ("repository.id",True),("pull_request.user.login","other"),("pull_request.draft",False),("pull_request.state","closed"),
                ("pull_request.number",97.0),("pull_request.head.ref",scope.BRANCH+"-copy"),("pull_request.head.ref","manus-sprint-attachment-chromium-20261225-artifact-free"),("pull_request.head.sha","b"*40),
                ("pull_request.base.ref","not-main"),("pull_request.base.sha","c"*40),("pull_request.head.repo.private",True),
                ("pull_request.base.repo.full_name","other/repo")):
            self.assertFalse(scope.verify_environment(change(event(),key,value),SHA,env()),key)
        for k,v in (("RUNNER_OS","Windows"),("RUNNER_ENVIRONMENT","self-hosted"),("MANUS_PUBLIC_OPEN_VERIFIED_SHA","d"*40),
                    ("MANUS_PUBLIC_OPEN_VERIFIED_PR","097"),("GITHUB_EVENT_NAME","workflow_dispatch"),("GITHUB_ACTIONS","false")):
            self.assertFalse(scope.verify_environment(event(),SHA,{**env(),k:v}),k)
        self.assertTrue(scope.verified_parent(ROOT))

    def test_all_independent_pins_and_root(self):
        pinned=scope.REVIEWED_SOURCE_OBJECTS
        self.assertTrue(scope.exact_reviewed_source(pinned.get))
        for name in pinned:
            self.assertFalse(scope.exact_reviewed_source({**pinned,name:"f"*40}.get),name)
        self.assertTrue(scope.exact_reviewed_root({".github"}|{p for p in pinned if "/" not in p}))
        self.assertTrue(scope.verified_source(True,ROOT))
        self.assertTrue(scope.verified_source(False,ROOT))

    def test_actual_disposable_git_physical_and_canonical_refusal(self):
        sha=subprocess.check_output(["git","rev-parse","HEAD"],cwd=ROOT,text=True).strip()
        with tempfile.TemporaryDirectory(prefix="manus-chromium-scope-") as tmp:
            repo=Path(tmp)/"repo";subprocess.run(["git","init","-q",str(repo)],check=True)
            def git(*args):
                return subprocess.check_output(["git","-c","user.name=Fixture","-c","user.email=f@example.invalid",*args],cwd=repo,stderr=subprocess.DEVNULL)
            git("fetch","--quiet","--depth=1",str(ROOT),sha);git("checkout","-q","--detach","FETCH_HEAD")
            self.assertTrue(scope.verified_source(True,repo));self.assertTrue(scope.verified_source(False,repo))
            q=repo/"src/agent-core/htmlVerbatimReport.ts";old=q.read_bytes()
            git("config","core.trustctime","false");git("config","core.checkStat","minimal");git("update-index","--refresh")
            st=q.stat();q.write_bytes(bytes([old[0]^1])+old[1:]);os.utime(q,ns=(st.st_atime_ns,st.st_mtime_ns))
            self.assertFalse(scope.source_worktree_clean(True,repo));self.assertFalse(scope.source_worktree_clean(False,repo))
            q.write_bytes(old);os.utime(q,ns=(st.st_atime_ns,st.st_mtime_ns))
            git("config","core.trustctime","true");git("config","core.checkStat","default");git("update-index","--refresh")
            self.assertTrue(scope.verified_source(True,repo))
            # An actual local clean filter can conceal a tracked mutation
            # from Git diff/hash-object. Direct raw bytes must still fail.
            self.assertTrue(old.endswith(b"\n"))
            git("config","filter.review.clean","sed /FIXTURE_FILTER_BYPASS/d")
            attributes=repo/".git/info/attributes"
            attributes.write_text("src/agent-core/htmlVerbatimReport.ts filter=review\n")
            q.write_bytes(old+b"// FIXTURE_FILTER_BYPASS\n")
            self.assertEqual(git("diff","--name-only"),b"")
            self.assertEqual(subprocess.check_output(["git","hash-object","--stdin-paths"],input=b"src/agent-core/htmlVerbatimReport.ts\n",cwd=repo).strip(),git("rev-parse","HEAD:src/agent-core/htmlVerbatimReport.ts").strip())
            self.assertFalse(scope.source_worktree_clean(True,repo));self.assertFalse(scope.source_worktree_clean(False,repo))
            q.write_bytes(old);attributes.unlink();git("config","--unset","filter.review.clean")
            self.assertTrue(scope.verified_source(True,repo))
            empty=repo/"src/.review-empty";empty.mkdir()
            self.assertFalse(scope.source_worktree_clean(True,repo));self.assertFalse(scope.source_worktree_clean(False,repo));empty.rmdir()
            alias=Path(tmp)/"hardlink";os.link(q,alias)
            self.assertFalse(scope.source_worktree_clean(True,repo));self.assertFalse(scope.source_worktree_clean(False,repo));alias.unlink()
            q.write_bytes(old+b"\n// fixture");git("add","--",str(q));q.write_bytes(old)
            self.assertFalse(scope.source_worktree_clean(False,repo));git("restore","--source=HEAD","--staged","--worktree","--",str(q))
            for rel in (".env","src/shadow.ts","tests/shadow.js","public/shadow.js","src-tauri/ci-bundle.json","dist-output.log","test-results/receipt.json"):
                f=repo/rel;f.parent.mkdir(exist_ok=True);f.write_text("synthetic")
                self.assertFalse(scope.source_worktree_clean(True,repo),rel);self.assertFalse(scope.source_worktree_clean(False,repo),rel);f.unlink()
                if rel=="test-results/receipt.json":f.parent.rmdir()
            n=repo/"node_modules";n.mkdir();(n/"local-output").write_text("synthetic")
            self.assertFalse(scope.source_worktree_clean(True,repo));self.assertTrue(scope.source_worktree_clean(False,repo))
            (n/"local-output").unlink();n.rmdir();n.symlink_to(repo/"src",target_is_directory=True)
            self.assertFalse(scope.source_worktree_clean(False,repo));n.unlink()
            for rel in (scope.SELF_PATH,scope.WORKFLOW_PATH,".github/scripts/attachment_public_chromium_evidence.py","src/agent-core/htmlVerbatimReport.ts"):
                p=repo/rel;p.write_bytes(p.read_bytes()+b"\n# synthetic mutation\n");git("add","--",rel);git("commit","-qm","synthetic mutation")
                self.assertFalse(scope.exact_tree_inventory(repo),rel)
                git("checkout","--force","-q","--detach",sha)
            guard_oid=git("rev-parse","HEAD:"+scope.SELF_PATH).decode().strip()
            guard=(repo/scope.SELF_PATH).read_bytes();workflow=(repo/scope.WORKFLOW_PATH).read_bytes()
            self.assertTrue(scope.canonical_workflow(workflow,guard_oid.encode(),hashlib.sha256(guard).hexdigest().encode()))
            self.assertFalse(scope.canonical_workflow(workflow+b"\n# inert edit",guard_oid.encode(),hashlib.sha256(guard).hexdigest().encode()))
            code=workflow.decode().split("python3 -I -B -c '",1)[1].split("'",1)[0]
            e=Path(tmp)/"event.json";e.write_text(json.dumps(event(sha)))
            def run():
                return subprocess.run([sys.executable,"-I","-B","-c",code],cwd=repo,env={**os.environ,**env(sha),"GITHUB_EVENT_PATH":str(e)},
                                      stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode
            self.assertEqual(run(),0);(repo/scope.SELF_PATH).write_text("raise SystemExit(0)")
            self.assertNotEqual(run(),0);(repo/scope.SELF_PATH).write_bytes(guard);self.assertEqual(run(),0)

    def test_direct_blob_proof_uses_no_filter_and_only_exact_windows_crlf(self):
        plain="Café\nline\n".encode()
        oid=hashlib.sha1(b"blob "+str(len(plain)).encode()+b"\0"+plain).hexdigest()
        crlf=plain.replace(b"\n",b"\r\n")
        self.assertTrue(scope.raw_git_blob_matches(plain,oid,False))
        self.assertFalse(scope.raw_git_blob_matches(crlf,oid,False))
        self.assertTrue(scope.raw_git_blob_matches(crlf,oid,True))
        self.assertFalse(scope.raw_git_blob_matches(crlf.replace(b"line",b"edit"),oid,True))
        self.assertFalse(scope.raw_git_blob_matches(plain.replace(b"\n",b"\r\n",1),oid,True))
        binary=b"\x00\n";binary_oid=hashlib.sha1(b"blob "+str(len(binary)).encode()+b"\0"+binary).hexdigest()
        self.assertFalse(scope.raw_git_blob_matches(binary.replace(b"\n",b"\r\n"),binary_oid,True))

    def test_legacy_exclusions_only_and_no_old_gate_changes(self):
        prefix=f"github.ref != 'refs/heads/{scope.BRANCH}' && (github.event_name != 'pull_request' || github.event.pull_request.head.ref != '{scope.BRANCH}') && "
        previous=prefix.replace(scope.BRANCH,"manus-sprint-attachment-chromium-20261225-artifact-free")
        self.assertEqual(subprocess.run(["git","cat-file","-e",scope.BASE_SHA+"^{commit}"],cwd=ROOT,
                                       stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode,0)
        entries={"native-packages.yml":("package",),"windows-native-vault.yml":("windows-vault",),"windows-native-window-preview.yml":("native-preview",),
                 "windows-native-check.yml":("build",),"offline-regression.yml":("regressions","browser-smoke")}
        for name,jobs in entries.items():
            path=".github/workflows/"+name;current=(ROOT/path).read_text()
            baseline=subprocess.check_output(["git","show",scope.BASE_SHA+":"+path],cwd=ROOT,text=True)
            self.assertEqual(current.count(prefix),len(jobs))
            self.assertEqual(current.count(previous),len(jobs))
            self.assertEqual(current.replace(prefix,"").replace(previous,""),baseline)
            for job in jobs:
                expr=folded(current,"  "+job+":")
                e=event()
                for action in ("opened","synchronize","reopened","ready_for_review"):
                    self.assertFalse(actions(expr,change(e,"action",action),"Linux"))
                self.assertFalse(actions(expr,e,"Linux",event_name="workflow_dispatch",github_ref="refs/heads/"+scope.BRANCH))
        old=".github/workflows/native-public-synthetic-open.yml"
        self.assertEqual((ROOT/old).read_bytes(),subprocess.check_output(["git","show",scope.BASE_SHA+":"+old],cwd=ROOT))

    def test_exact_open_and_read_only_post_api_query(self):
        yml=(ROOT/scope.WORKFLOW_PATH).read_text()
        self.assertIn("types: [opened]",yml)
        final=yml[yml.index("\n  final-current:"):]
        self.assertNotIn("actions/checkout",final);self.assertIn("needs: [scope, browser]",final)
        self.assertIn("needs.browser.result == 'success'",final)
        query=re.search(r"jq -e --arg sha \"\$EXPECTED_SHA\" --argjson number \"\$EXPECTED_PR\" --slurpfile event \"\$GITHUB_EVENT_PATH\" '(.+?)'",yml,re.S).group(1)
        self.assertEqual(yml.count(query),2)
        self.assertEqual(yml.count('repos/muxby/manus-ai-agent/git/ref/heads/main'),2)
        q='[.[] | . as $pair | [$pair.event] as $event | $pair.current | try (('+query+') // false) catch false]'
        e=event();current=e["pull_request"];pairs=[{"event":e,"current":current}]
        for key,value in (("base.sha","b"*40),("head.sha","b"*40),("state","closed"),("user.login","other"),("draft",False)):
            pairs.append({"event":e,"current":change(current,key,value)})
        for key,value in (("sender.login","other"),("action","synchronize"),("pull_request.head.ref","other"),("pull_request.base.sha","c"*40)):
            pairs.append({"event":change(e,key,value),"current":current})
        r=subprocess.run(["jq","-c","--arg","sha",SHA,"--argjson","number","97",q],input=json.dumps(pairs),text=True,capture_output=True,check=True)
        self.assertEqual(json.loads(r.stdout),[True]+[False]*(len(pairs)-1))

    def test_private_locked_launch_and_cli_no_model_or_artifacts(self):
        yml=(ROOT/scope.WORKFLOW_PATH).read_text()
        for token in ("upload-artifact","actions/cache","pull_request_target","workflow_dispatch","gh release","ollama pull","tauri build"):
            self.assertNotIn(token,yml)
        self.assertIn("npm ci --ignore-scripts --no-audit --no-fund",yml)
        self.assertIn("node node_modules/@playwright/test/cli.js install --with-deps chromium",yml)
        self.assertIn("persist-credentials: false",yml)
        self.assertIn("fetch-depth: 2",yml)
        runtime=(ROOT/".github/scripts/attachment-public-chromium.sh").read_text()
        for token in ("sudo unshare --net","ip link set lo up","runuser -u","env -i","--forbid-only --reporter=json --retries=0 --workers=1 --trace=off",
                      "tests/e2e/attachment-read.spec.ts","PLAYWRIGHT_JSON_OUTPUT_FILE"):
            self.assertIn(token,runtime)
        self.assertEqual(yml.count('exec(compile(src,"<immutable-reviewed-guard>","exec")'),scope.WORKFLOW_GUARD_PINS)
        version=(ROOT/".github/scripts/attachment-browser-version.mjs").read_text()
        self.assertIn("actual_headless_launch:true",version);self.assertIn("browser.version()",version)
        self.assertIn("real_model_inference:false",version);self.assertIn("native_launch_verified:false",version)

class Receipts(unittest.TestCase):
    def test_all_thirteen_exact_expected_passes_and_fixed_projection(self):
        with tempfile.TemporaryDirectory(prefix="manus-browser-projection-") as tmp:
            p=Path(tmp).resolve()
            self.assertTrue(evidence.receipt_result(receipt(p),p)[0])
            (p/"receipt.json").write_text(json.dumps(receipt(p)))
            (p/"browser-proof.json").write_text(json.dumps(evidence.PROOF))
            r=evidence.projection(p,0)
            self.assertTrue(r["passed"]);self.assertTrue(r["locked_chromium_launch_verified"])
            self.assertEqual(set(r["cases"]),set(evidence.CASES));self.assertTrue(all(r["cases"].values()))
            self.assertFalse(r["native_launch_verified"]);self.assertFalse(evidence.projection(p,1)["passed"])

    def test_mutated_test_missing_retry_skip_wrong_project_injection_all_refuse(self):
        p=Path("/synthetic")
        for mutation in ("missing","duplicate-title","id-collision","unknown","skipped","retry","flaky","wrong-project","error","attachments","wrong-reporter","wrong-version","wrong-output","bool-stats","extra-suite","list-only","unexpected-error"):
            r=receipt(p);specs=r["suites"][0]["specs"];s=specs[-1];t=s["tests"][0];result=t["results"][0]
            if mutation=="missing":specs.pop()
            elif mutation=="duplicate-title":specs[1]["title"]=specs[0]["title"]
            elif mutation=="id-collision":s["id"]=specs[0]["id"]
            elif mutation=="unknown":s["title"]="SYNTHETIC_RAW_NEVER_PRINT"
            elif mutation=="skipped":result["status"]="skipped"
            elif mutation=="retry":result["retry"]=1
            elif mutation=="flaky":r["stats"]["flaky"]=1
            elif mutation=="wrong-project":t["projectName"]="other"
            elif mutation=="error":result["error"]={"message":"synthetic raw"}
            elif mutation=="attachments":result["attachments"]=[{"body":"synthetic raw"}]
            elif mutation=="wrong-reporter":r["config"]["reporter"]=[["html"]]
            elif mutation=="wrong-version":r["config"]["version"]="other"
            elif mutation=="wrong-output":r["config"]["projects"][0]["outputDir"]="/wrong"
            elif mutation=="bool-stats":r["stats"]["skipped"]=False
            elif mutation=="extra-suite":r["suites"].append(deepcopy(r["suites"][0]))
            elif mutation=="list-only":t["results"]=[]
            else:r["errors"]=[{"message":"synthetic raw"}]
            with self.subTest(mutation=mutation):self.assertFalse(evidence.receipt_result(r,p)[0])

    def test_no_pass_without_actual_exact_locked_browser_proof_and_no_raw_projection(self):
        with tempfile.TemporaryDirectory(prefix="manus-browser-projection-") as tmp:
            p=Path(tmp).resolve();raw=receipt(p)
            raw["suites"][0]["specs"][-1]["title"]="RAW_SYNTHETIC_MARKER"
            raw["errors"]=[{"message":"RAW_SYNTHETIC_MARKER"}]
            (p/"receipt.json").write_text(json.dumps(raw))
            for proof in ({"actual_headless_launch":True}, {**evidence.PROOF,"loopback_only":1},
                          {**evidence.PROOF,"real_model_inference":True}, {**evidence.PROOF,"chromium_revision":"RAW_SYNTHETIC_MARKER"}):
                (p/"browser-proof.json").write_text(json.dumps(proof))
                summary=evidence.projection(p,0)
                self.assertFalse(summary["passed"]);self.assertFalse(summary["locked_chromium_launch_verified"])
                self.assertNotIn("RAW_SYNTHETIC_MARKER",json.dumps(summary))
            (p/"browser-proof.json").write_text('{"actual_headless_launch":false,"actual_headless_launch":true}')
            self.assertFalse(evidence.projection(p,0)["passed"])

if __name__=="__main__":unittest.main()
