"""Pure exclusive local filesystem proof; not a Windows-hosted run."""
from pathlib import Path
import os,tempfile,unittest,stat,sys,subprocess
from types import SimpleNamespace
from unittest.mock import patch
from create_attachment_native_proof_dir import create_owned,physical_parent,ordinary_directory,ProofDirectoryRefused

class CreateOwned(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='proof parent with spaces ')
        self.root=Path(self.tmp.name).resolve()
    def tearDown(self):self.tmp.cleanup()
    def expected(self,phase='package'):
        return self.root/('manus-attachment-verbatim-'+phase+'-proof')
    def test_exclusive_exact_new_empty_path_both_phases(self):
        for phase in ('package','vault'):
            expected=self.expected(phase)
            result=create_owned(str(self.root),str(expected),phase)
            self.assertEqual(result,expected);self.assertEqual(list(result.iterdir()),[])
            if os.name!='nt':self.assertEqual(stat.S_IMODE(result.stat().st_mode),0o700)
            (result/'sentinel').write_text('inert')
            with self.assertRaises(ProofDirectoryRefused):create_owned(str(self.root),str(expected),phase)
            self.assertEqual((result/'sentinel').read_text(),'inert')
    def test_mismatched_phase_root_path_and_literal_relative_dot_refused(self):
        expected=self.expected()
        for root,candidate,phase in [(self.root,self.expected('vault'),'package'),(self.root,expected,'unknown'),(self.root,expected/'nested','package'),(self.root,Path(expected.name),'package'),(self.root,str(self.root)+'/./'+expected.name,'package'),(self.root,str(self.root)+'/other/../'+expected.name,'package'),(Path(self.root.name),expected,'package'),(self.root.parent,expected,'package')]:
            with self.subTest(candidate=str(candidate),phase=phase):
                with self.assertRaises(ProofDirectoryRefused):create_owned(str(root),str(candidate),phase)
        self.assertFalse(expected.exists())
    def test_existing_file_directory_dangling_link_all_refused_without_mutation(self):
        expected=self.expected();expected.write_text('inert')
        with self.assertRaises(ProofDirectoryRefused):create_owned(str(self.root),str(expected),'package')
        self.assertEqual(expected.read_text(),'inert');expected.unlink();expected.mkdir()
        with self.assertRaises(ProofDirectoryRefused):create_owned(str(self.root),str(expected),'package')
        expected.rmdir();expected.symlink_to(self.root/'missing',target_is_directory=True)
        with self.assertRaises(ProofDirectoryRefused):create_owned(str(self.root),str(expected),'package')
        self.assertTrue(expected.is_symlink())
    def test_linked_parent_refused(self):
        real=self.root/'real';real.mkdir();alias=self.root/'alias';alias.symlink_to(real,target_is_directory=True)
        with self.assertRaises(ProofDirectoryRefused):create_owned(str(alias),str(alias/self.expected().name),'package')
        self.assertEqual(list(real.iterdir()),[])
    def test_windows_reparse_and_non_directory_rejected_even_if_mode_looks_ordinary(self):
        for mode,attr in [(stat.S_IFDIR|0o700,0x400),(stat.S_IFREG|0o600,0),(stat.S_IFLNK|0o777,0)]:
            with patch.object(Path,'lstat',return_value=SimpleNamespace(st_mode=mode,st_file_attributes=attr)):
                with self.assertRaises(ProofDirectoryRefused):ordinary_directory(self.root)
        with patch.object(Path,'lstat',return_value=SimpleNamespace(st_mode=stat.S_IFDIR|0o700,st_file_attributes=0)):
            ordinary_directory(self.root)
    def test_replaced_parent_chain_or_child_identity_refused(self):
        import create_attachment_native_proof_dir as helper
        before=physical_parent(str(self.root));changed=(before[0],tuple((p,d,i+1) for p,d,i in before[1]))
        with patch.object(helper,'physical_parent',side_effect=(before,changed)):
            with self.assertRaises(ProofDirectoryRefused):create_owned(str(self.root),str(self.expected()),'package')
        self.assertTrue(self.expected().is_dir())
        self.expected().rmdir();real=helper.ordinary_directory;count=0
        def changed_child(path):
            nonlocal count
            info=real(path)
            if path==self.expected():
                count+=1
                if count==2:return SimpleNamespace(st_dev=info.st_dev,st_ino=info.st_ino+1)
            return info
        with patch.object(helper,'ordinary_directory',side_effect=changed_child):
            with self.assertRaises(ProofDirectoryRefused):create_owned(str(self.root),str(self.expected()),'package')
    @unittest.skipIf(os.name=='nt','non-Windows negative only')
    def test_cli_rejects_other_platform_without_raw_path(self):
        path=Path(__file__).with_name('create_attachment_native_proof_dir.py')
        out=subprocess.run([sys.executable,'-I','-B',str(path),'package',str(self.expected())],env={**os.environ,'RUNNER_OS':'Windows','RUNNER_TEMP':str(self.root)},capture_output=True,text=True)
        self.assertNotEqual(out.returncode,0);self.assertEqual(out.stderr,'FAIL: exact native Windows proof directory refused.\n');self.assertFalse(self.expected().exists())
if __name__=='__main__':unittest.main()
