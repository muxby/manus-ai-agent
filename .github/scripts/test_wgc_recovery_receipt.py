"""Synthetic receipt rejection checks only. These do not constitute a native run."""
import copy
import runpy
from pathlib import Path
import unittest

mod = runpy.run_path(str(Path(__file__).with_name("wgc_recovery_receipt.py")))
checked, labels = mod["checked"], mod["LABELS"]
sha, a, b, c = "a"*40, "1"*64, "2"*64, "3"*64

def valid():
    return dict(source_commit=sha, status="passed", runner="Windows", capture_status="passed",
                capture_windows_build=26100, passed=labels[:], installer_exit_code=0,
                capture_fixture_exit_count=4, capture_reopened_without_data=True,
                installer_sha256=a, standalone_executable_sha256=b,
                expected_nsis_executable_sha256=c, installed_executable_sha256=c,
                capture_frame=dict(image_seen=True,sharing_stopped=True),
                capture_stale=dict.fromkeys("foreground_before_close target_exited foreground_after_close replacement_distinct_process replacement_same_bounds replacement_covered foreground_after_replacement".split(),True),
                capture_ambiguous_catalog=dict.fromkeys("foreground distinct_process same_bounds covered refused_without_dialog recovery_cancelled".split(),True),
                capture_ocr=dict(button_invoked=True,output_seen=True,target_marker=True,decoy_marker=False,
                                 status="text-read-locally",value_pattern=True,output_read_only=True,
                                 value_nonempty=True,text_pattern=False,text_nonempty=False))

class Receipt(unittest.TestCase):
    def test_accept(self):
        checked(valid(),sha,a,b,c)
        r = valid()
        r["capture_ocr"].update(value_pattern=False,value_nonempty=False,output_read_only=False,text_pattern=True,text_nonempty=True)
        checked(r,sha,a,b,c)
    def test_reject_missing_or_untyped(self):
        r = valid()
        for k in r:
            bad=copy.deepcopy(r); del bad[k]
            with self.subTest(k=k), self.assertRaises(ValueError): checked(bad,sha,a,b,c)
        for key in ("capture_frame","capture_stale","capture_ambiguous_catalog","capture_ocr"):
            for k in r[key]:
                bad=copy.deepcopy(r); bad[key][k]=1
                with self.subTest(key=key,k=k), self.assertRaises(ValueError): checked(bad,sha,a,b,c)
    def test_reject_forged(self):
        for field,value in (("passed",list(reversed(labels))),("passed",labels[:-1]),("passed",labels+[labels[-1]]),
                            ("capture_fixture_exit_count",3),("capture_windows_build",26099),("source_commit","b"*40),
                            ("installer_sha256",c),("standalone_executable_sha256",c),("installed_executable_sha256",a),
                            ("expected_nsis_executable_sha256",b),("installer_exit_code",False),("failure","not printed")):
            bad=valid(); bad[field]=value
            with self.subTest(field=field), self.assertRaises(ValueError): checked(bad,sha,a,b,c)
        bad=valid(); bad["capture_ocr"]["decoy_marker"]=True
        with self.assertRaises(ValueError): checked(bad,sha,a,b,c)

if __name__ == "__main__":
    unittest.main()
