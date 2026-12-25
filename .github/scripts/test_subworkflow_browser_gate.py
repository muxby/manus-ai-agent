"""Local synthetic guard regression, no external I/O or browser.
Clone exact checked-out source to private temporary storage before mutations.
"""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parent))
from subworkflow_browser_gate import BASE, SPEC, TITLE, WORKFLOW, exact_checkout, reviewed_rows, receipt, strict_json, git

def good_report():
    return dict(config=dict(workers=1,projects=[dict(name="chromium",repeatEach=1,retries=0)]),errors=[],
        stats=dict(expected=1,skipped=0,unexpected=0,flaky=0),
        suites=[dict(file=SPEC,title=SPEC,specs=[dict(file=SPEC,title=TITLE,ok=True,
            tests=[dict(projectName="chromium",expectedStatus="passed",status="expected",results=[
                dict(status="passed",retry=0,errors=[],attachments=[],stdout=[],stderr=[])])])])])

class ReceiptTests(unittest.TestCase):
    def test_exact_projection_no_raw(self):
        r=receipt(good_report())
        self.assertTrue(r["actual_local_registry"])
        self.assertFalse(r["native_app_launch_verified"])
        self.assertFalse(r["provider_inference_verified"])
        self.assertEqual(r["expanded_plan_operations"],5)
        self.assertNotIn("suites",r)
        self.assertNotIn("config",r)
    def test_wrong_count_retries_project_and_files(self):
        for key,val in (("expected",True),("expected",0),("skipped",1),("unexpected",1),("flaky",1)):
            data=good_report();data["stats"][key]=val
            with self.subTest(key=key,value=val),self.assertRaises(ValueError):receipt(data)
        for field,value in (("repeatEach",2),("retries",1),("name","other")):
            data=good_report();data["config"]["projects"][0][field]=value
            with self.subTest(field=field,value=value),self.assertRaises(ValueError):receipt(data)
        changes=[(("title",),"other"),(("file",),"other"),(("ok",),False),(("tests",),[]),
                 (("tests",0,"projectName"),"other"),(("tests",0,"status"),"unexpected"),
                 (("tests",0,"results",0,"retry"),1),(("tests",0,"results",0,"error"),{}),
                 (("tests",0,"results",0,"stdout"),[{}]),(("tests",0,"results",0,"stderr"),[{}]),
                 (("tests",0,"results",0,"attachments"),[{}]),(("tests",0,"results",0,"status"),"failed")]
        for keys,value in changes:
            data=good_report();p=data["suites"][0]["specs"][0]
            for k in keys[:-1]:p=p[k]
            p[keys[-1]]=value
            with self.subTest(keys=keys),self.assertRaises(ValueError):receipt(data)
        data=good_report();data["suites"]+=data["suites"][:]
        with self.assertRaises(ValueError):receipt(data)
    def test_report_hardlink_symlink_and_strict_json(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"report.json"
            for raw in (b'{"x":1,"x":2}',b'{"x":NaN}',b'\xff'):
                p.write_bytes(raw)
                with self.assertRaises(ValueError):strict_json(p)
            p.write_bytes(b'{}');alias=p.with_name("alias")
            alias.symlink_to(p)
            with self.assertRaises(ValueError):strict_json(alias)
            alias.unlink();os.link(p,alias)
            with self.assertRaises(ValueError):strict_json(p)

class ExactPhysicalTests(unittest.TestCase):
    def test_exact_checkout_and_tamper(self):
        source=Path(__file__).resolve().parents[2]
        head=git(source,"rev-parse","HEAD").decode().strip()
        digest=hashlib.sha256(reviewed_rows(git(source,"ls-tree","-r","-z","HEAD"))).hexdigest()
        with tempfile.TemporaryDirectory() as d:
            root=Path(d).resolve()/"checkout"
            subprocess.run(["git","clone","-q","--no-local","--no-hardlinks",str(source),str(root)],
                           check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            def check(phase="initial"):exact_checkout(root,head,BASE,digest,phase)
            check()
            path=root/"README.md";raw=path.read_bytes()
            path.write_bytes(raw+b"\nlocal changed\n")
            with self.assertRaises(ValueError):check()
            git(root,"add","README.md");path.write_bytes(raw)
            with self.assertRaises(ValueError):check()
            git(root,"reset","-q","HEAD","--","README.md");check()
            for flag,reset in (("--assume-unchanged","--no-assume-unchanged"),("--skip-worktree","--no-skip-worktree")):
                git(root,"update-index",flag,"README.md")
                with self.assertRaises(ValueError):check()
                git(root,"update-index",reset,"README.md")
            empty=root/"src"/".unreviewed-empty";empty.mkdir()
            with self.assertRaises(ValueError):check()
            empty.rmdir()
            ignored=root/"dist";ignored.mkdir()
            (ignored/"unexpected").write_text("ignored synthetic")
            with self.assertRaises(ValueError):check("after")
            (ignored/"unexpected").unlink();ignored.rmdir()
            alias=Path(d)/"alias";os.link(path,alias)
            with self.assertRaises(ValueError):check()
            alias.unlink();path.unlink();path.symlink_to(source/"README.md")
            with self.assertRaises(ValueError):check()
            path.unlink();path.write_bytes(raw);check()
            modules=root/"node_modules";modules.mkdir()
            with self.assertRaises(ValueError):check()
            (modules/"synthetic").write_text("only approved top-level dependency tree")
            check("after");(modules/"synthetic").unlink();modules.rmdir()
            modules.symlink_to(source)
            with self.assertRaises(ValueError):check("after")
            modules.unlink();check()
            with self.assertRaises(ValueError):exact_checkout(root,head,BASE,"0"*64,"initial")

if __name__=="__main__":unittest.main()
