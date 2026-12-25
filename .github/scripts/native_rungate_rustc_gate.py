"""Test-only exact source and fixed std-native RunGate receipt policy.
No native app, IPC, model, external API, credential or artifact.
The hosted workflow executes this immutable pinned Git blob, not mutable code.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess

REPO='muxby/manus-ai-agent'
REPO_ID=1245806311
OWNER='muxby'
BASE='a683f75668634eeb98de5d3cd8689a43c38f95d2'
BASE_TREE='d7a1e46c206771ba57b894770e42920203e046a4'
BRANCH='manus-native-rungate-rustc-proof-a683-20261225-v1'
SELF='.github/scripts/native_rungate_rustc_gate.py'
WORKFLOW='.github/workflows/public-native-rungate-rustc-proof.yml'
WORKFLOW_CANONICAL_SHA='f187d35f71296bf1fb92b0d7239e26b7c56157f3b47226d3da8680d4a7671db6'
SOURCE_PINS={
    'src-tauri/src/agent_lifecycle.rs':('0d4fb0179ecf58f2da7ca4b6056dd71fcc29c15e','c644d0c410f18de02b0c058a028dcad1a6f4d16278c72329121d57a268ee1a6d'),
    'src-tauri/src/private_run_admission_proof.rs':('fc7937615936ab6668a20572b0f78c0dad5ba80a','d595065d202fc064ed98d025d80a5bb0a0e1d51e391807b6ff28da59962cc1ed'),
}
OTHER_PINS={
    '.github/scripts/test_native_rungate_rustc_gate.py':'665bc5906c9c8da4c7ec7da7e4385acaedb88871',
    '.github/workflows/offline-regression.yml':'1415e4f1e6880e58c6aeeb8d4388b5c112675d4d',
}
ORDINARY_TESTS=frozenset('tests::'+name for name in (
    'concurrent_start_and_stale_finish_cannot_change_active_scope',
    'document_reload_releases_the_old_run_and_ignores_its_late_callbacks',
    'repeated_stop_is_a_no_op',
))
PRIVATE_TESTS=frozenset('private_run_admission_proof::tests::'+name for name in (
    'concurrent_actual_mutex_ordinary_and_private_reservation_have_exactly_one_winner',
    'concurrent_two_private_reservations_never_claim_second_owner',
    'concurrent_document_reload_and_old_reservation_cannot_leave_old_authority_current',
    'concurrent_same_textual_ordinary_id_cannot_be_reused_after_winner_closes',
    'real_stop_claim_race_either_releases_unused_or_drains_exact_native_producer_until_join',
    'stop_does_not_release_active_native_thread_before_actual_join',
    'navigation_retires_unused_private_and_holds_detached_active_until_native_join',
    'forged_stale_and_foreign_native_witnesses_cannot_release_new_private_owner',
    'ordinary_duplicate_ids_and_old_exact_owner_remain_retired_even_after_reset_or_emit_failure',
    'bounded_retirement_and_counter_overflow_refuse_without_eviction_or_reuse',
    'failed_claim_counter_exhaustion_stays_reserved_and_dropped_permit_stays_unconfirmed',
    'document_epoch_overflow_detaches_existing_private_and_seals_future_admission',
    'invalid_or_foreign_document_metadata_cannot_reserve',
    'unconfirmed_native_producer_panic_and_poisoned_mutex_fail_closed',
))
ALL_TESTS=ORDINARY_TESTS|PRIVATE_TESTS
MAX_REPORT=64*1024
MAX_SOURCE=128*1024

def require(condition):
    if not condition: raise ValueError('Exact native RunGate proof boundary refused.')

def sha256(data):return hashlib.sha256(data).hexdigest()

def blob_id(data):
    return hashlib.sha1(b'blob '+str(len(data)).encode('ascii')+b'\0'+data).hexdigest()

def source_matches(data,oid,digest):
    return blob_id(data)==oid and sha256(data)==digest

def read_regular(path,limit):
    try:
        p=Path(path)
        info=p.lstat()
        require(stat.S_ISREG(info.st_mode) and info.st_nlink==1 and p.resolve(strict=True)==p.absolute())
        require(0<=info.st_size<=limit)
        with p.open('rb') as f:data=f.read(limit+1)
        require(len(data)==info.st_size)
        return data
    except (OSError,ValueError) as ex:
        raise ValueError('Exact bounded local regular file refused.') from None

def strict_json(data):
    def pairs(items):
        result=dict(items);require(len(result)==len(items));return result
    def no_constant(_):raise ValueError()
    return json.loads(data.decode('utf-8'),object_pairs_hook=pairs,parse_constant=no_constant)

def owner(value):
    return type(value) is dict and value.get('login')==OWNER

def repo(value):
    return type(value) is dict and type(value.get('id')) is int and value['id']==REPO_ID and value.get('full_name')==REPO and value.get('private') is False and owner(value.get('owner'))

def exact_event(event,head,pr_number):
    if (type(event) is not dict or not re.fullmatch(r'[0-9a-f]{40}',head)
        or type(pr_number) is not int or pr_number<=0 or event.get('action')!='opened'
        or not owner(event.get('sender')) or not repo(event.get('repository'))):return False
    pr=event.get('pull_request')
    if (type(pr) is not dict or type(pr.get('number')) is not int or pr['number']!=pr_number
        or pr.get('draft') is not True or pr.get('state')!='open' or not owner(pr.get('user'))):return False
    h,b=pr.get('head'),pr.get('base')
    return (type(h) is dict and type(b) is dict and h.get('sha')==head and h.get('ref')==BRANCH
            and b.get('sha')==BASE and b.get('ref')=='main' and repo(h.get('repo')) and repo(b.get('repo')))

def canonical_workflow_matches(data,oid,digest):
    if not re.fullmatch(r'[0-9a-f]{40}',oid) or not re.fullmatch(r'[0-9a-f]{64}',digest):return False
    ob,db=oid.encode('ascii'),digest.encode('ascii')
    return data.count(ob)==data.count(db)==1 and sha256(data.replace(ob,b'__GUARD_BLOB__').replace(db,b'__GUARD_SHA__'))==WORKFLOW_CANONICAL_SHA

def git(root,*args):
    return subprocess.check_output(['git','-c','core.fsmonitor=false','-C',str(root),*args],stderr=subprocess.DEVNULL)

def tree_rows(root,oid):
    raw=git(root,'ls-tree','-r','-z',oid);require(raw.endswith(b'\0'))
    found={}
    for row in raw[:-1].split(b'\0'):
        meta,path=row.split(b'\t',1);mode,kind,blob=meta.split()
        require(kind==b'blob' and re.fullmatch(rb'[0-9a-f]{40}',blob) is not None)
        name=path.decode('utf-8');require(name not in found)
        require(name and not any(ch in name for ch in ('\\','\r','\n',':')) and all(part not in ('','.','..') for part in name.split('/')))
        found[name]=(mode.decode('ascii'),blob.decode('ascii'))
    return found

def index_rows(root):
    raw=git(root,'ls-files','--stage','-z');require(raw.endswith(b'\0'))
    found={}
    for row in raw[:-1].split(b'\0'):
        meta,path=row.split(b'\t',1);mode,blob,stage=meta.split()
        name=path.decode('utf-8');require(stage==b'0' and name not in found)
        found[name]=(mode.decode('ascii'),blob.decode('ascii'))
    return found

def verify_checkout(root,head,expected_guard):
    root=Path(root).resolve(strict=True)
    require(git(root,'rev-parse','HEAD').strip().decode('ascii')==head)
    require(git(root,'rev-parse',BASE+'^{tree}').strip().decode('ascii')==BASE_TREE)
    raw=git(root,'cat-file','commit',head);header,sep,_=raw.partition(b'\n\n')
    require(sep and [line for line in header.split(b'\n') if line.startswith(b'parent ')]==[b'parent '+BASE.encode('ascii')])
    before,after=tree_rows(root,BASE),tree_rows(root,head)
    expected=set(SOURCE_PINS)|set(OTHER_PINS)|{SELF,WORKFLOW}
    require({name for name in before.keys()|after.keys() if before.get(name)!=after.get(name)}==expected)
    require(index_rows(root)==after)
    require(all(name in after and after[name][0]=='100644' for name in expected))
    require(all(after[rel][1]==oid for rel,(oid,_) in SOURCE_PINS.items()))
    require(all(after[rel][1]==oid for rel,oid in OTHER_PINS.items()))
    require(after[SELF][1]==expected_guard)
    flags=git(root,'ls-files','-v','-z');require(flags.endswith(b'\0') and all(row.startswith(b'H ') for row in flags[:-1].split(b'\0')))
    require(subprocess.run(['git','-c','core.fsmonitor=false','-C',str(root),'diff','--quiet'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0)
    require(subprocess.run(['git','-c','core.fsmonitor=false','-C',str(root),'diff','--cached','--quiet'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0)
    require(git(root,'ls-files','--others','-z')==b'')
    guard=read_regular(root/SELF,MAX_SOURCE)
    workflow=read_regular(root/WORKFLOW,MAX_SOURCE)
    require(blob_id(guard)==expected_guard and blob_id(workflow)==after[WORKFLOW][1])
    require(canonical_workflow_matches(workflow,expected_guard,sha256(guard)))
    for rel,oid in OTHER_PINS.items():
        require(blob_id(read_regular(root/rel,MAX_SOURCE))==oid)
    copies={}
    for rel,(oid,digest) in SOURCE_PINS.items():
        source=read_regular(root/rel,MAX_SOURCE)
        require(source_matches(source,oid,digest))
        copies[Path(rel).name]=source
    return copies

def verify_env(head,pr):
    env=os.environ
    require(env.get('GITHUB_ACTIONS')=='true' and env.get('GITHUB_EVENT_NAME')=='pull_request'
            and env.get('GITHUB_ACTOR')==OWNER and env.get('GITHUB_REPOSITORY')==REPO
            and env.get('RUNNER_ENVIRONMENT')=='github-hosted' and env.get('RUNNER_OS')=='Linux')
    path=Path(env['GITHUB_EVENT_PATH'])
    # The official hosted event may be outside checkout and has its own
    # bounded read. Do not print or persist event payload fields.
    require(path.stat().st_size<=2_000_000)
    require(exact_event(strict_json(path.read_bytes()),head,pr))

def verify_work(path):
    work=Path(path);temp=Path(os.environ['RUNNER_TEMP']).resolve(strict=True)
    s=work.lstat()
    require(stat.S_ISDIR(s.st_mode) and work.resolve(strict=True)==work.absolute()
            and work.parent==temp and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700)
    return work

def stage_copies(work,copies):
    directory=work/'source';directory.mkdir(mode=0o700)
    require(directory.resolve(strict=True)==directory.absolute())
    for name,data in copies.items():
        with (directory/name).open('xb') as f:f.write(data)
    require({x.name for x in directory.iterdir()}==set(copies))

def verify_copies(work,copies):
    directory=work/'source';s=directory.lstat()
    require(stat.S_ISDIR(s.st_mode) and directory.resolve(strict=True)==directory.absolute())
    require({x.name for x in directory.iterdir()}==set(copies))
    for name,raw in copies.items():require(read_regular(directory/name,MAX_SOURCE)==raw)

def report_lines(data):
    require(type(data) is bytes and 0<len(data)<=MAX_REPORT)
    require(b'\r' not in data and b'\0' not in data and data.endswith(b'\n'))
    try:lines=data.decode('ascii').split('\n')
    except UnicodeDecodeError:raise ValueError() from None
    return [line for line in lines if line!='']

def parse_list(data):
    lines=report_lines(data)
    require(len(lines)==18 and lines[-1]=='17 tests, 0 benchmarks')
    names=[]
    for line in lines[:-1]:
        require(line.endswith(': test'));names.append(line[:-6])
    require(len(names)==len(set(names))==17 and frozenset(names)==ALL_TESTS)
    return frozenset(names)

def parse_run(data):
    lines=report_lines(data)
    require(len(lines)==19 and lines[0]=='running 17 tests')
    require(re.fullmatch(r'test result: ok\. 17 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in [0-9]{1,3}\.[0-9]{2}s',lines[-1]) is not None)
    names=[]
    for line in lines[1:-1]:
        match=re.fullmatch(r'test ([A-Za-z0-9_:]+) \.\.\. ok',line);require(match is not None)
        names.append(match[1])
    require(len(names)==len(set(names))==17 and frozenset(names)==ALL_TESTS)
    return frozenset(names)

def parse_rustc_version(data):
    require(type(data) is bytes and len(data)<=128)
    try:text=data.decode('ascii')
    except UnicodeDecodeError:raise ValueError() from None
    match=re.fullmatch(r'rustc ([0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}) \([0-9a-f]{7,40} [0-9]{4}-[0-9]{2}-[0-9]{2}\)\n',text)
    require(match is not None)
    return match[1]

def make_receipt(head,listing,run,version):
    require(re.fullmatch(r'[0-9a-f]{40}',head) is not None)
    require(len(ORDINARY_TESTS)==3 and len(PRIVATE_TESTS)==14 and not ORDINARY_TESTS&PRIVATE_TESTS)
    require(parse_list(listing)==parse_run(run)==ALL_TESTS)
    return {'schema':1,'suite':'native-rungate-std-test-only','head':head,'rustc_version':parse_rustc_version(version),
        'ordinary_tests':3,'private_tests':14,'passed':17,'failed':0,'ignored':0,
        'preinstalled_rustc':True,'isolated_network_namespace':True,
        'actual_rust_test_binary':True,'test_binary_identity_verified':True,'native_app_launch_verified':False,
        'native_ipc_registered':False,'private_route_enabled':False}

def verify_result(work,copies,head):
    verify_copies(work,copies)
    for name,value in [('namespace',b'privilege-dropped\n'),('compiler',b'direct-preinstalled-rustc\n'),('complete',b'complete\n')]:
        require(read_regular(work/name,64)==value)
    binary=work/'rungate-proof';s=binary.lstat()
    require(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and binary.resolve(strict=True)==binary.absolute()
            and 64<=s.st_size<=64*1024*1024 and bool(s.st_mode&0o111))
    # Direct rustc must have emitted an actual x86-64 ELF executable/PIE.
    # Verify the same locally hashed binary after list and test execution.
    with binary.open('rb') as f:
        header=f.read(64)
        require(header[:7]==b'\x7fELF\x02\x01\x01' and int.from_bytes(header[16:18],'little') in (2,3)
                and int.from_bytes(header[18:20],'little')==62)
        f.seek(0);digest=hashlib.file_digest(f,'sha256').hexdigest()
    require(read_regular(work/'binary.sha256',65)==(digest+'\n').encode('ascii'))
    # Raw local stderr/compile output may contain intentional synthetic panic
    # diagnostic lines; bound their bytes, never parse/project them as proof,
    # never echo them. Only exact list and successful runner stdout is accepted.
    for name in ['version.err','sysroot.err','compile.out','compile.err','list.err','run.err']:
        read_regular(work/name,MAX_REPORT)
    require(len(read_regular(work/'sysroot.txt',4096))>0)
    return make_receipt(head,read_regular(work/'list.txt',MAX_REPORT),read_regular(work/'run.txt',MAX_REPORT),
        read_regular(work/'version.txt',128))

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('mode',choices=['stage','receipt'])
    parser.add_argument('--head',required=True)
    parser.add_argument('--pr',required=True,type=int)
    parser.add_argument('--work',required=True)
    args=parser.parse_args()
    try:
        require(re.fullmatch(r'[0-9a-f]{40}',args.head) is not None and args.pr>0)
        expected=globals().get('EXPECTED_GUARD_BLOB')
        require(type(expected) is str and re.fullmatch(r'[0-9a-f]{40}',expected) is not None)
        verify_env(args.head,args.pr)
        work=verify_work(args.work)
        copies=verify_checkout(Path.cwd(),args.head,expected)
        if args.mode=='stage':
            stage_copies(work,copies)
        else:
            print(json.dumps(verify_result(work,copies,args.head),sort_keys=True,separators=(',',':')))
    except Exception:
        raise SystemExit('FAIL: native RunGate exact bounded source or proof receipt refused.') from None

if __name__=='__main__':main()
