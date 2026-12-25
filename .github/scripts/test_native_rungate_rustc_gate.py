"""Pure exact receipt/event/source policy checks; no compiler, native app or network."""
import copy,json,os,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import native_rungate_rustc_gate as gate

HEAD='a'*40
PR=97

def fixture_event(head=HEAD):
    repo={'id':gate.REPO_ID,'full_name':gate.REPO,'private':False,'owner':{'login':gate.OWNER}}
    return {'action':'opened','sender':{'login':gate.OWNER},'repository':copy.deepcopy(repo),
        'pull_request':{'number':PR,'draft':True,'state':'open','user':{'login':gate.OWNER},
        'head':{'ref':gate.BRANCH,'sha':head,'repo':copy.deepcopy(repo)},
        'base':{'ref':'main','sha':gate.BASE,'repo':copy.deepcopy(repo)}}}

def fixture_list():
    return ('\n'.join(name+': test' for name in sorted(gate.ALL_TESTS))+'\n\n17 tests, 0 benchmarks\n').encode()

def fixture_run():
    return ('\nrunning 17 tests\n'+'\n'.join('test '+name+' ... ok' for name in sorted(gate.ALL_TESTS))+
        '\n\ntest result: ok. 17 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s\n\n').encode()

class RustcProofPolicy(unittest.TestCase):
    def test_exact_test_inventory_and_positive_receipt(self):
        self.assertEqual(len(gate.ORDINARY_TESTS),3)
        self.assertEqual(len(gate.PRIVATE_TESTS),14)
        self.assertEqual(gate.parse_list(fixture_list()),gate.ALL_TESTS)
        self.assertEqual(gate.parse_run(fixture_run()),gate.ALL_TESTS)
        self.assertEqual(gate.parse_rustc_version(b'rustc 1.93.0 (123abcdef 2026-12-01)\n'),'1.93.0')
        self.assertEqual(gate.make_receipt(HEAD,fixture_list(),fixture_run(),b'rustc 1.93.0 (123abcdef 2026-12-01)\n'),{
          'schema':1,'suite':'native-rungate-std-test-only','head':HEAD,'rustc_version':'1.93.0',
          'ordinary_tests':3,'private_tests':14,'passed':17,'failed':0,'ignored':0,
          'preinstalled_rustc':True,'isolated_network_namespace':True,
          'actual_rust_test_binary':True,'test_binary_identity_verified':True,'native_app_launch_verified':False,
          'native_ipc_registered':False,'private_route_enabled':False})
    def test_exact_list_rejects_missing_duplicate_unknown_benchmark_and_raw(self):
        listing=fixture_list();first=sorted(gate.ALL_TESTS)[0].encode()
        cases=[listing.replace(first+b': test\n',b'',1),
            listing.replace(first+b': test\n',first+b': test\n'+first+b': test\n',1),
            listing.replace(first,b'foreign_test',1),
            listing.replace(first+b': test',first+b': benchmark',1),
            listing.replace(b'17 tests, 0 benchmarks',b'17 tests, 1 benchmark'),
            listing+b'UNEXPECTED_RAW\n',listing.replace(b'17 tests, 0 benchmarks',b'16 tests, 0 benchmarks'),
            b'x'*(gate.MAX_REPORT+1)]
        for case in cases:
            with self.assertRaises(ValueError):gate.parse_list(case)
    def test_exact_run_rejects_failed_duplicates_skips_wrong_counts_extra_raw_or_bad_status(self):
        run=fixture_run();first=sorted(gate.ALL_TESTS)[0].encode();line=b'test '+first+b' ... ok\n'
        cases=[run.replace(line,b'',1),run.replace(line,line+line,1),run.replace(first,b'unknown_case',1),
            run.replace(line,b'test '+first+b' ... FAILED\n',1),run.replace(line,b'test '+first+b' ... ignored\n',1),
            run.replace(b'17 passed; 0 failed',b'16 passed; 1 failed'),run.replace(b'0 ignored',b'1 ignored'),
            run.replace(b'0 filtered out',b'1 filtered out'),run.replace(b'0 measured',b'1 measured'),
            run.replace(b'running 17 tests',b'running 18 tests'),
            run.replace(b'test result: ok.',b'test result: FAILED.'),
            run+b'UNEXPECTED_RAW\n',run.replace(b'finished in 0.01s',b'finished in RAWs'),b'x'*(gate.MAX_REPORT+1)]
        for case in cases:
            with self.assertRaises(ValueError):gate.parse_run(case)
    def test_version_and_exact_event_refuse_malformed_input(self):
        for version in [b'',b'rustc nightly',b'rustc 1.93.0 (123abcdef 2026-12-01)\nRAW',
            b'rustc 1.93.0-nightly (123abcdef 2026-12-01)\n', b'\xff']:
            with self.assertRaises(ValueError):gate.parse_rustc_version(version)
        self.assertTrue(gate.exact_event(fixture_event(),HEAD,PR))
        bad=[('action','synchronize'),('sender',{'login':'other'}),('repository',{'id':1})]
        for key,value in bad:
            event=fixture_event();event[key]=value;self.assertFalse(gate.exact_event(event,HEAD,PR))
        for key,value in [('draft',False),('state','closed'),('number',True),('number',PR+1),('user',{'login':'other'})]:
            event=fixture_event();event['pull_request'][key]=value;self.assertFalse(gate.exact_event(event,HEAD,PR))
        for side,key,value in [('head','sha','b'*40),('head','ref','old'),('base','sha','b'*40),('base','ref','other')]:
            event=fixture_event();event['pull_request'][side][key]=value;self.assertFalse(gate.exact_event(event,HEAD,PR))
        for side in ['head','base']:
            for key,value in [('private',True),('id',1),('owner',{'login':'other'})]:
                event=fixture_event();event['pull_request'][side]['repo'][key]=value
                self.assertFalse(gate.exact_event(event,HEAD,PR))
    def test_raw_regular_report_boundaries(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);good=root/'good';good.write_bytes(b'count-only')
            self.assertEqual(gate.read_regular(good,64),b'count-only')
            with self.assertRaises(ValueError):gate.read_regular(good,1)
            linked=root/'linked';linked.symlink_to(good)
            with self.assertRaises(ValueError):gate.read_regular(linked,64)
            hard=root/'hard';os.link(good,hard)
            with self.assertRaises(ValueError):gate.read_regular(good,64)
            folder=root/'folder';folder.mkdir()
            with self.assertRaises(ValueError):gate.read_regular(folder,64)
    def test_checked_source_copies_and_canonical_workflow_refuse_modified_source(self):
        root=Path(__file__).resolve().parents[2]
        for rel,(oid,digest) in gate.SOURCE_PINS.items():
            raw=gate.read_regular(root/rel,gate.MAX_SOURCE)
            self.assertEqual(gate.blob_id(raw),oid)
            self.assertTrue(gate.source_matches(raw,oid,digest))
            self.assertFalse(gate.source_matches(raw+b'\n',oid,digest))
        own=(root/gate.SELF).read_bytes()
        workflow=(root/gate.WORKFLOW).read_bytes()
        self.assertTrue(gate.canonical_workflow_matches(workflow,gate.blob_id(own),gate.sha256(own)))
        self.assertFalse(gate.canonical_workflow_matches(workflow+b'\n',gate.blob_id(own),gate.sha256(own)))
if __name__=='__main__':unittest.main()
