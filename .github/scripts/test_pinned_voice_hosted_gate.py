"""Local policy fixtures only; no browser/model/network, never production receipts."""
import base64
import copy
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from pinned_voice_hosted_gate import exact_checkout, reviewed_rows, receipt, strict_json, recognition_diagnostic, verify_owned_cmake_output, TITLE, SPEC, WORKFLOW, TEMPLATE, GENERATED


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



# Exact public upstream package metadata template (not audio/model/private data).
TEMPLATE_BYTES = base64.b64decode("ewogICJuYW1lIjogIndoaXNwZXIuY3BwIiwKICAidmVyc2lvbiI6ICJAV0hJU1BFUl9WRVJTSU9OQCIsCiAgImRlc2NyaXB0aW9uIjogIldoaXNwZXIgc3BlZWNoIHJlY29nbml0aW9uIiwKICAibWFpbiI6ICJ3aGlzcGVyLmpzIiwKICAic2NyaXB0cyI6IHsKICAgICJ0ZXN0IjogImVjaG8gXCJ0b2RvOiBhZGQgdGVzdHNcIiAmJiBleGl0IDAiCiAgfSwKICAicmVwb3NpdG9yeSI6IHsKICAgICJ0eXBlIjogImdpdCIsCiAgICAidXJsIjogImdpdCtodHRwczovL2dpdGh1Yi5jb20vZ2dlcmdhbm92L3doaXNwZXIuY3BwIgogIH0sCiAgImtleXdvcmRzIjogWwogICAgIm9wZW5haSIsCiAgICAid2hpc3BlciIsCiAgICAic3BlZWNoLXRvLXRleHQiLAogICAgInNwZWVjaC1yZWNvZ25pdGlvbiIsCiAgICAidHJhbnNmb3JtZXIiCiAgXSwKICAiYXV0aG9yIjogIkdlb3JnaSBHZXJnYW5vdiIsCiAgImxpY2Vuc2UiOiAiTUlUIiwKICAiYnVncyI6IHsKICAgICJ1cmwiOiAiaHR0cHM6Ly9naXRodWIuY29tL2dnZXJnYW5vdi93aGlzcGVyLmNwcC9pc3N1ZXMiCiAgfSwKICAiaG9tZXBhZ2UiOiAiaHR0cHM6Ly9naXRodWIuY29tL2dnZXJnYW5vdi93aGlzcGVyLmNwcCNyZWFkbWUiCn0K")


class UpstreamGeneratedTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.root=Path(self.temp.name).resolve()
        (self.root/TEMPLATE).parent.mkdir(parents=True)
        (self.root/TEMPLATE).write_bytes(TEMPLATE_BYTES)
        self.expected=TEMPLATE_BYTES.replace(b"@WHISPER_VERSION@",b"1.9.6-dev")
        (self.root/GENERATED).write_bytes(self.expected)
        self.listing=GENERATED.encode()+b"\0"
    def tearDown(self):
        self.temp.cleanup()
    def test_actual_git_ignored_generation_reproduces_old_false_failure(self):
        # Exercise the exact Git semantics which made the first real lane
        # refuse the known upstream generated metadata, not a mock CMake pass.
        root=self.root
        generated=root/GENERATED
        generated.unlink()
        git(root,"init","-q")
        git(root,"config","user.name","Fixture")
        git(root,"config","user.email","fixture@example.invalid")
        (root/".gitignore").write_text(GENERATED+"\n")
        git(root,"add",".")
        git(root,"commit","-qm","exact template fixture")
        self.assertEqual(git(root,"ls-files","--others","-z"),b"")
        generated.write_bytes(self.expected)
        self.assertEqual(git(root,"status","--porcelain","--untracked-files=all"),b"")
        listing=git(root,"ls-files","--others","-z")
        self.assertEqual(listing,self.listing)
        self.assertNotEqual(listing,b"")  # previous strict check fails
        verify_owned_cmake_output(root,listing)
        self.assertEqual(git(root,"status","--porcelain","--untracked-files=all"),b"")
        self.assertEqual(git(root,"ls-files","--others","-z"),b"")
    def test_only_exact_owned_generated_file_removed(self):
        verify_owned_cmake_output(self.root,self.listing)
        self.assertFalse((self.root/GENERATED).exists())
        self.assertEqual((self.root/TEMPLATE).read_bytes(),TEMPLATE_BYTES)
    def test_unknown_or_missing_ignored_files_never_allowed(self):
        for value in (b"",self.listing+b"unexpected\0",b"another.json\0"):
            with self.subTest(value=value),self.assertRaises(ValueError):
                verify_owned_cmake_output(self.root,value)
        self.assertEqual((self.root/GENERATED).read_bytes(),self.expected)
    def test_wrong_source_bytes_preserved_and_refused(self):
        changed=TEMPLATE_BYTES.replace(b"whisper",b"badname",1)
        (self.root/TEMPLATE).write_bytes(changed)
        with self.assertRaises(ValueError):verify_owned_cmake_output(self.root,self.listing)
        self.assertEqual((self.root/GENERATED).read_bytes(),self.expected)
    def test_wrong_same_length_generated_bytes_preserved_and_refused(self):
        changed=self.expected.replace(b"1.9.6-dev",b"1.2.3-dev")
        (self.root/GENERATED).write_bytes(changed)
        with self.assertRaises(ValueError):verify_owned_cmake_output(self.root,self.listing)
        self.assertEqual((self.root/GENERATED).read_bytes(),changed)
    def test_generated_symlink_never_followed_or_removed(self):
        output=self.root/GENERATED;output.unlink()
        target=self.root/"target";target.write_bytes(self.expected)
        output.symlink_to(target)
        with self.assertRaises(ValueError):verify_owned_cmake_output(self.root,self.listing)
        self.assertTrue(output.is_symlink())
        self.assertEqual(target.read_bytes(),self.expected)
    def test_generated_exact_hardlink_refused_and_never_removed(self):
        with tempfile.TemporaryDirectory() as other:
            external=Path(other)/"same-generated";external.write_bytes(self.expected)
            output=self.root/GENERATED;output.unlink();os.link(external,output)
            with self.assertRaises(ValueError):verify_owned_cmake_output(self.root,self.listing)
            self.assertTrue(output.exists());self.assertEqual(external.read_bytes(),self.expected)
    def test_template_exact_hardlink_refused_before_generated_removal(self):
        with tempfile.TemporaryDirectory() as other:
            external=Path(other)/"same-template";external.write_bytes(TEMPLATE_BYTES)
            template=self.root/TEMPLATE;template.unlink();os.link(external,template)
            with self.assertRaises(ValueError):verify_owned_cmake_output(self.root,self.listing)
            self.assertEqual((self.root/GENERATED).read_bytes(),self.expected)
            self.assertEqual(external.read_bytes(),TEMPLATE_BYTES)
    def test_symlinked_ancestor_refused(self):
        ancestor=self.root/"bindings";moved=self.root/"moved"
        ancestor.rename(moved);ancestor.symlink_to(moved,target_is_directory=True)
        with self.assertRaises(ValueError):verify_owned_cmake_output(self.root,self.listing)
        self.assertEqual((self.root/GENERATED).read_bytes(),self.expected)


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
    def test_same_bytes_external_hardlink_refused_initial_and_after(self):
        with tempfile.TemporaryDirectory() as other:
            path=self.root/"src/app.ts";external=Path(other)/"same-source"
            external.write_bytes(path.read_bytes());path.unlink();os.link(external,path)
            self.assertEqual(git(self.root,"diff","--quiet","HEAD","--"),b"")
            for phase in ("initial","after"):
                with self.subTest(phase=phase),self.assertRaises(ValueError):self.check(phase)
            self.assertEqual(external.read_bytes(),b"baseline")
    def test_unknown_empty_after_refused_even_with_dependency_root(self):
        (self.root/"node_modules").mkdir();self.check("after")
        (self.root/"untracked-empty").mkdir()
        with self.assertRaises(ValueError):self.check("after")
    def test_source_opened_other_inode_refused_with_equal_bytes(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as other:
            path=self.root/"src/app.ts";external=Path(other)/"same-source"
            external.write_bytes(path.read_bytes());original=Path.open
            def switched(current,*args,**kwargs):
                return original(external if current==path else current,*args,**kwargs)
            with patch.object(Path,"open",switched),self.assertRaises(ValueError):self.check()
            self.assertEqual(path.read_bytes(),external.read_bytes())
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

class RecognitionDiagnosticTests(unittest.TestCase):
    def sample(self):
        facts={"json":True,"text":True,"safe":True,"first":True,"second":False,"ordered":False,
               "firstRepeated":False,"secondRepeated":False,"wordCount":"low","strict":False}
        return {"schema":1,"primary":facts,"signal":{"duration":"sample-plus-tail","energy":"audible",
                 "leadingSilence":"short","trailingSilence":"long","clipping":"low","envelope":"strong",
                 "waveform":"moderate","alignment":"near-start","coverage":"near-complete"},
                "baseline":{"state":"not-run","recognition":None}}
    def test_fixed_metadata_only(self):
        r=self.sample();self.assertEqual(recognition_diagnostic(r),r)
        baseline=dict(r["primary"],second=True,ordered=True,strict=True,wordCount="in-range")
        r["baseline"]={"state":"ran","recognition":baseline}
        self.assertEqual(recognition_diagnostic(r),r)
        r["signal"]=None;r["baseline"]={"state":"failed","recognition":None}
        self.assertEqual(recognition_diagnostic(r),r)
    def test_reject_raw_fields_and_invalid_types(self):
        mutations=[lambda r:r.update({"transcript":"PRIVATE-CANARY"}),lambda r:r["primary"].update({"text":"PRIVATE-CANARY"}),
                   lambda r:r["primary"].update({"strict":True}),lambda r:r["primary"].update({"wordCount":"PRIVATE-CANARY"}),
                   lambda r:r["signal"].update({"energy":"PRIVATE-CANARY"}),lambda r:r["baseline"].update({"state":"ran"}),
                   lambda r:r["baseline"].update({"recognition":{"raw":"PRIVATE-CANARY"}}),
                   lambda r:r["primary"].update({"safe":False})]
        for change in mutations:
            r=self.sample();change(r)
            with self.assertRaises(ValueError):recognition_diagnostic(r)

if __name__=="__main__":unittest.main()
