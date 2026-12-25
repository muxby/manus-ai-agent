"""Local policy fixtures only; no browser/model/network, never production receipts."""
import copy
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from pinned_voice_hosted_gate import exact_checkout, reviewed_rows, receipt, strict_json, TITLE, SPEC, WORKFLOW


def git(root, *args):
    return subprocess.check_output(["git", "-C", str(root), *args], stderr=subprocess.DEVNULL)


def synthetic_report():
    return dict(config=dict(workers=1,projects=[dict(repeatEach=1,retries=0)]),errors=[],
        stats=dict(expected=1,skipped=0,unexpected=0,flaky=0),
        suites=[dict(file=SPEC,title=SPEC,specs=[dict(file=SPEC,title=TITLE,ok=True,
            tests=[dict(expectedStatus="passed",status="expected",results=[
                dict(status="passed",retry=0,errors=[],attachments=[],stdout=[],stderr=[])])])])])


class ReportTests(unittest.TestCase):
    def test_valid_projection_has_no_raw_fields(self):
        output=receipt(synthetic_report())
        self.assertTrue(output["passed"])
        self.assertFalse(output["physical_microphone_verified"])
        self.assertFalse(output["native_app_launch_verified"])
        self.assertEqual(output["real_local_recognition_posts"],1)
        self.assertEqual(output["discard_recognition_posts"],0)
        self.assertEqual(output["auto_sent_tasks"],0)
        self.assertNotIn("suites",output)
    def test_skip_flaky_unexpected_and_bool_counts_refused(self):
        for key,value in (("expected",True),("expected",0),("skipped",1),("unexpected",1),("flaky",1)):
            data=synthetic_report();data["stats"][key]=value
            with self.subTest(key=key,value=value),self.assertRaises(ValueError):receipt(data)
    def test_wrong_title_extra_test_wrong_status_retry_raw_and_error_refused(self):
        for path,value in [
            (("title",),"other"),(("ok",),False),(("tests",),[]),
            (("tests",0,"expectedStatus"),"skipped"),(("tests",0,"status"),"skipped"),
            (("tests",0,"results",0,"retry"),1),(("tests",0,"results",0,"status"),"failed"),
            (("tests",0,"results",0,"stdout"),[{"text":"sample"}]),
            (("tests",0,"results",0,"stderr"),[{"text":"sample"}]),
            (("tests",0,"results",0,"attachments"),[{"name":"sample"}]),
            (("tests",0,"results",0,"error"),{}),
        ]:
            data=synthetic_report();target=data["suites"][0]["specs"][0]
            for part in path[:-1]:target=target[part]
            target[path[-1]]=value
            with self.subTest(path=path),self.assertRaises(ValueError):receipt(data)
    def test_parallel_or_repeated_attempts_refused(self):
        for key,value in (("repeatEach",2),("retries",1)):
            data=synthetic_report();data["config"]["projects"][0][key]=value
            with self.assertRaises(ValueError):receipt(data)
        data=synthetic_report();data["config"]["workers"]=2
        with self.assertRaises(ValueError):receipt(data)
    def test_strict_json_duplicate_nonfinite_and_symlink_refused(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);p=root/"report"
            for raw in (b'{"x":1,"x":2}',b'{"x":NaN}',b'{"x":Infinity}'):
                p.write_bytes(raw)
                with self.assertRaises(ValueError):strict_json(p)
            p.write_bytes(b'{}');link=root/"alias";link.symlink_to(p)
            with self.assertRaises(ValueError):strict_json(link)


class CheckoutTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name).resolve()
        root=self.root
        git(root,"init","-q")
        git(root,"config","user.name","Fixture")
        git(root,"config","user.email","fixture@example.invalid")
        (root/"src").mkdir();(root/"src/app.ts").write_text("baseline")
        (root/".gitignore").write_text(".env\nnode_modules/\n")
        git(root,"add",".");git(root,"commit","-qm","base")
        self.base=git(root,"rev-parse","HEAD").decode().strip()
        (root/WORKFLOW).parent.mkdir(parents=True);(root/WORKFLOW).write_text("workflow fixture")
        git(root,"add",".");git(root,"commit","-qm","candidate")
        self.head=git(root,"rev-parse","HEAD").decode().strip()
        self.pin=hashlib.sha256(reviewed_rows(git(root,"ls-tree","-r","-z","HEAD"))).hexdigest()
    def tearDown(self):
        self.temp.cleanup()
    def check(self,phase="initial"):
        exact_checkout(self.root,self.head,self.base,self.pin,phase)
    def test_pristine_accepts(self):
        self.check();self.check("after")
    def test_ignored_and_empty_shadow_refused(self):
        (self.root/".env").write_text("synthetic")
        with self.assertRaises(ValueError):self.check()
        (self.root/".env").unlink()
        (self.root/"src/unknown").mkdir()
        with self.assertRaises(ValueError):self.check()
    def test_worktree_write_with_equal_size_and_mtime_refused(self):
        p=self.root/"src/app.ts";st=p.stat();p.write_text("mutated!")
        os.utime(p,ns=(st.st_atime_ns,st.st_mtime_ns))
        with self.assertRaises(ValueError):self.check()
    def test_staged_and_hidden_change_refused(self):
        p=self.root/"src/app.ts";p.write_text("changed")
        git(self.root,"add","src/app.ts")
        with self.assertRaises(ValueError):self.check()
        git(self.root,"reset","--hard","HEAD")
        git(self.root,"update-index","--assume-unchanged","src/app.ts")
        with self.assertRaises(ValueError):self.check()
        git(self.root,"update-index","--no-assume-unchanged","src/app.ts")
        git(self.root,"update-index","--skip-worktree","src/app.ts")
        with self.assertRaises(ValueError):self.check()
    def test_regular_dependencies_only_after_and_no_shadow(self):
        folder=self.root/"node_modules";folder.mkdir();(folder/"pkg").write_text("fixture")
        with self.assertRaises(ValueError):self.check()
        self.check("after")
        (folder/"pkg").unlink();folder.rmdir();folder.symlink_to(self.root/"src",target_is_directory=True)
        with self.assertRaises(ValueError):self.check("after")
    def test_wrong_parent_digest_and_symlink_refused(self):
        with self.assertRaises(ValueError):exact_checkout(self.root,self.head,"0"*40,self.pin,"initial")
        with self.assertRaises(ValueError):exact_checkout(self.root,self.head,self.base,"0"*64,"initial")
        file=self.root/"src/app.ts";file.unlink();file.symlink_to(self.root/".gitignore")
        with self.assertRaises(ValueError):self.check()

if __name__=="__main__":unittest.main()
