"""Synthetic policy checks only; never substitute for real Chromium receipt."""
import copy,json,os,runpy,subprocess,tempfile,unittest
from pathlib import Path
m=runpy.run_path(str(Path(__file__).with_name("public_mcp_browser_scope.py")))
HEAD="a"*40
def event():
    r={"id":m["REPO_ID"],"full_name":m["REPO"],"private":False}
    return {"action":"opened","repository":r,"sender":{"login":"muxby"},"pull_request":{
        "number":42,"state":"open","draft":True,"user":{"login":"muxby"},
        "head":{"sha":HEAD,"ref":m["BRANCH"],"repo":dict(r)},"base":{"sha":m["BASE"],"ref":"main","repo":dict(r)}}}
def units(root):
    rows=[{"name":str(root/name),"status":"passed","assertionResults":[{"status":"passed","failureMessages":[]} for _ in range(n)]}
          for name,n in m["UNIT_FILES"].items()]
    return {"success":True,"numTotalTestSuites":10,"numPassedTestSuites":10,"numFailedTestSuites":0,"numPendingTestSuites":0,
            "numTotalTests":142,"numPassedTests":142,"numFailedTests":0,"numPendingTests":0,"numTodoTests":0,"testResults":rows}
def browser():
    return {"errors":[],"config":{"workers":1,"projects":[{"name":"chromium","id":"chromium","retries":0,"repeatEach":1,"testMatch":["**/local-mcp.spec.ts"]}]},
      "stats":{"expected":3,"unexpected":0,"skipped":0,"flaky":0},"suites":[{"file":m["SPEC"],"title":m["SPEC"],"specs":[
      {"title":title,"file":m["SPEC"],"ok":True,"tests":[{"projectName":"chromium","projectId":"chromium","expectedStatus":"passed","status":"expected",
       "results":[{"status":"passed","retry":0,"errors":[],"attachments":[],"stdout":[],"stderr":[]}]}]} for title in sorted(m["TITLES"])]}]}
IDENTITY={"browser":"chromium","mode":"headless","version":m["VERSION"]}
class Policy(unittest.TestCase):
    def test_exact_owned_open(self):
        self.assertTrue(m["exact_event"](event(),HEAD,42))
        for path,value in (("action","synchronize"),("repository.private",True),("repository.id",str(m["REPO_ID"])),
            ("sender.login","other"),("pull_request.user.login","other"),("pull_request.state","closed"),("pull_request.draft",False),
            ("pull_request.number",42.0),("pull_request.head.sha","c"*40),("pull_request.head.ref",m["BRANCH"]+"-other"),
            ("pull_request.base.sha","b"*40),("pull_request.base.ref","dev"),("pull_request.head.repo.id",1)):
            data=event();o=data;parts=path.split(".")
            for k in parts[:-1]:o=o[k]
            o[parts[-1]]=value
            with self.subTest(path=path):self.assertFalse(m["exact_event"](data,HEAD,42))
    def test_unit_projection_rejects_partial_or_ambiguous(self):
        root=Path.cwd();d=units(root);m["verify_units"](d,root)
        for path,value in (("numPassedTests",141),("numPassedTests",142.0),("numPendingTests",1),("success",False),("numFailedTestSuites",True)):
            changed=copy.deepcopy(d);changed[path]=value
            with self.assertRaises(ValueError):m["verify_units"](changed,root)
        changed=copy.deepcopy(d);changed["testResults"].pop()
        with self.assertRaises(ValueError):m["verify_units"](changed,root)
        changed=copy.deepcopy(d);changed["testResults"][0]["assertionResults"][0]["status"]="skipped"
        with self.assertRaises(ValueError):m["verify_units"](changed,root)
        changed=copy.deepcopy(d);changed["testResults"][0]["name"]=changed["testResults"][1]["name"]
        with self.assertRaises(ValueError):m["verify_units"](changed,root)
    def test_browser_projection_rejects_list_only_skip_retry_raw_artifacts_and_identity(self):
        valid=browser();m["verify_browser"](valid,IDENTITY)
        for field,value in (("status","skipped"),("retry",1),("retry",False),("attachments",[{}]),("stdout",[{}]),("stderr",[{}]),("errors",[{}]),("error",{})):
            bad=copy.deepcopy(valid);test=bad["suites"][0]["specs"][0]["tests"][0];test["results"][0][field]=value
            with self.subTest(field=field),self.assertRaises(ValueError):m["verify_browser"](bad,IDENTITY)
        for k,v in (("expected",2),("flaky",1),("unexpected",1),("skipped",1)):
            bad=copy.deepcopy(valid);bad["stats"][k]=v
            with self.assertRaises(ValueError):m["verify_browser"](bad,IDENTITY)
        bad=copy.deepcopy(valid);bad["config"]["workers"]=2
        with self.assertRaises(ValueError):m["verify_browser"](bad,IDENTITY)
        bad=copy.deepcopy(valid);bad["suites"][0]["specs"][0]["title"]="substitute"
        with self.assertRaises(ValueError):m["verify_browser"](bad,IDENTITY)
        bad=copy.deepcopy(valid);bad["suites"][0]["specs"][0]["tests"][0]["results"]=[]
        with self.assertRaises(ValueError):m["verify_browser"](bad,IDENTITY)
        with self.assertRaises(ValueError):m["verify_browser"](valid,{**IDENTITY,"version":"other"})
    def test_physical_git_stat_and_output_scope(self):
        previous=Path.cwd()
        with tempfile.TemporaryDirectory(prefix="mcp-source-policy-") as folder:
            try:
                os.chdir(folder)
                def git(*a):return subprocess.check_output(["git",*a],stderr=subprocess.DEVNULL)
                git("init","-q");git("config","core.trustctime","false");git("config","core.checkStat","minimal")
                Path("src").mkdir();p=Path("src/product.ts");p.write_bytes(b"const demo=1;\n");os.utime(p,(1_000_000_000,1_000_000_000))
                Path(".gitignore").write_text(".env*\nnode_modules/\n");git("add","-A");git("-c","user.name=fixture","-c","user.email=fixture@example.invalid","commit","-qm","fixture")
                tree,_=m["recursive_inventory"](git("ls-tree","-r","-z","HEAD"));check=m["physical_source"];check("initial",tree)
                st=p.stat();p.write_bytes(b"const demo=2;\n");os.utime(p,ns=(st.st_atime_ns,st.st_mtime_ns))
                self.assertEqual(git("diff","--name-only"),b"")
                with self.assertRaises(ValueError):check("initial",tree)
                p.write_bytes(b"const demo=1;\n");os.utime(p,ns=(st.st_atime_ns,st.st_mtime_ns));check("initial",tree)
                git("update-index","--assume-unchanged",str(p))
                with self.assertRaises(ValueError):check("initial",tree)
                git("update-index","--no-assume-unchanged",str(p));check("initial",tree)
                git("update-index","--skip-worktree",str(p))
                with self.assertRaises(ValueError):check("initial",tree)
                git("update-index","--no-skip-worktree",str(p));check("initial",tree)
                dep=Path("node_modules");dep.mkdir()
                with self.assertRaises(ValueError):check("initial",tree)
                check("after",tree)
                for bad in (Path(".env.private"),Path("src/shadow")):
                    bad.write_text("inert")
                    with self.assertRaises(ValueError):check("after",tree)
                    bad.unlink()
                empty=Path("src/empty");empty.mkdir()
                with self.assertRaises(ValueError):check("after",tree)
                empty.rmdir()
                os.link(p,"aliased")
                with self.assertRaises(ValueError):check("after",tree)
                Path("aliased").unlink();check("after",tree)
                dep.rmdir();dep.symlink_to(Path("src").resolve(),target_is_directory=True)
                with self.assertRaises(ValueError):check("after",tree)
                dep.unlink();check("initial",tree)
            finally:os.chdir(previous)
    def test_canonical_workflow_self_pin(self):
        workflow=Path(m["WORKFLOW"]).read_bytes();guard=Path(m["GUARD"]).read_bytes()
        oid=m["blob_hash"](guard);sha=m["digest"](guard)
        self.assertTrue(m["canonical_workflow"](workflow,oid,sha))
        for bad in (workflow+b"\n# change",workflow.replace(oid.encode(),b"0"*40),workflow.replace(sha.encode(),b"0"*64)):
            self.assertFalse(m["canonical_workflow"](bad,oid,sha))
if __name__=="__main__":unittest.main()
