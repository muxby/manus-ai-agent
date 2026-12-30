"""HELD Stage C exact fixed ACK/EOF-only diagnostic, not for execution.
Two private exact membership observations, one fixed ACK-only grant.
No A/B/Rust resume or role command, capture, picker, input or acceptance.
"""
import ctypes as C
from ctypes import wintypes as W
from dataclasses import dataclass
from pathlib import Path
import hashlib
import os
import re
import secrets
import stat
import sys
import threading
import time

from owned_stage_c_outer_wire import (
    Binding, Original, FRAME, OUTER_NS, before_deadline, init_frame,
    parse_ready, ack_only_grant, parse_ack_done, parse_fault, bundle_sha, need,
)

# Closed uncertainty flags, not a claim that unknown native cleanup succeeded.
OUTER_JOB=1
OUTER_LAUNCH=2
OUTER_PROCESS=4
OUTER_THREAD=8
OUTER_COUNTS=16
OUTER_WATCH=32
OUTER_CLOSE=64
OUTER_CHANNEL=128
OUTER_EXPIRY=0xB501
OUTER_CLEANUP=0xB502
CLEANUP_NS=5_000_000_000
WAIT_OBJECT_0=0
WAIT_TIMEOUT=258
WAIT_FAILED=0xffffffff
BROKEN_PIPE=109
JOB_FLAGS=0x2000|0x0008
_OUTER_ATTEMPTED=False
_PREFLIGHT_STAGE='not_run'
_PREFLIGHT_CLOCK='not_run'

# Failure-only closed source-stage observer. No raw implementation, native
# error, timestamp, identity, path or acceptance/cleanup evidence.
def fixed_preflight_observation():
    stages=frozenset(('not_run','entry_guard','clock_metadata','clock_kind','fixed_roots',
        'file_receipts','source_pin','environment','native_layout','native_bindings',
        'parent_image','qpc_frequency','qpc_low','qpc_sample','qpc_high','qpc_bracket',
        'deadline_setup','native_scope_entered','contained_cleanup','contained_result','unclassified'))
    clocks=frozenset(('not_run','qpc','tick64','other'))
    if (type(_PREFLIGHT_STAGE) is str and _PREFLIGHT_STAGE in stages
            and type(_PREFLIGHT_CLOCK) is str and _PREFLIGHT_CLOCK in clocks):
        return (_PREFLIGHT_STAGE,_PREFLIGHT_CLOCK)
    return None

class FixedBoundaryRefusal(Exception):
    def __init__(self,stage,clock):
        super().__init__('fixed native startup boundary refusal')
        self.stage=stage;self.clock=clock

@dataclass(frozen=True)
class FixedLocalizationOutcome:
    accepted: bool
    stage: str
    cleanup_mask: int
    phase_diagnostic: object = None

def _physical(p,file=False):
    need(type(p) is Path or isinstance(p,Path))
    need(p.is_absolute() and p.resolve(strict=True)==p)
    for a in (p,*p.parents):
        s=a.lstat()
        need(not a.is_symlink() and not(getattr(s,"st_file_attributes",0)&0x400))
    need(stat.S_ISREG(p.lstat().st_mode) if file else stat.S_ISDIR(p.lstat().st_mode))
    return p

def _receipt(path,maximum):
    p=_physical(path,True);before=p.stat()
    need(0<before.st_size<=maximum)
    identity=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns)
    h=hashlib.sha256();used=0
    with p.open("rb") as f:
        need(identity(os.fstat(f.fileno()))==identity(before))
        for block in iter(lambda:f.read(1024*1024),b""):
            used+=len(block);need(used<=maximum);h.update(block)
        need(identity(os.fstat(f.fileno()))==identity(before))
    need(used==before.st_size and identity(_physical(p,True).stat())==identity(before))
    return {"path":str(p),"identity":list(identity(before)),"sha256":h.hexdigest()}

def _absent(path):
    try:path.lstat()
    except FileNotFoundError:return
    need(False)

def _valid(h):
    return type(h) is int and 0<h<2**63

def _fixed_child_environment(temp,repo):
    # Parent was already started by exact public-native-build-env sanitizer.
    # This narrower pure child gets no PATH, model, paid provider, Git, Cargo,
    # Actions token, proxy, or general GITHUB_* wildcard. The standalone
    # bootstrap cannot spawn a process or invoke any inner host.
    names=("SystemRoot","WINDIR","TEMP","TMP","USERPROFILE","HOME","LOCALAPPDATA",
           "APPDATA","ProgramFiles(x86)","RUNNER_TEMP","RUNNER_ENVIRONMENT",
           "RUNNER_OS","GITHUB_ACTIONS","GITHUB_EVENT_NAME","GITHUB_REPOSITORY",
           "GITHUB_WORKSPACE","MANUS_PUBLIC_OPEN_VERIFIED_SHA",
           "MANUS_PUBLIC_OPEN_VERIFIED_PR")
    vals={n:os.environ[n] for n in names if n in os.environ}
    need(set(("SystemRoot","RUNNER_TEMP","RUNNER_ENVIRONMENT","RUNNER_OS",
              "GITHUB_EVENT_NAME","GITHUB_REPOSITORY","GITHUB_WORKSPACE",
              "MANUS_PUBLIC_OPEN_VERIFIED_SHA","MANUS_PUBLIC_OPEN_VERIFIED_PR"))
         <=set(vals))
    need(_physical(Path(vals["RUNNER_TEMP"]))==temp
         and _physical(Path(vals["GITHUB_WORKSPACE"]))==repo
         and re.fullmatch(r"[0-9a-f]{40}",vals["MANUS_PUBLIC_OPEN_VERIFIED_SHA"])
         and re.fullmatch(r"[1-9][0-9]*",vals["MANUS_PUBLIC_OPEN_VERIFIED_PR"]))
    need(all(v and "\0" not in v for v in vals.values()))
    return C.create_unicode_buffer("\0".join(k+"="+v for k,v in
           sorted(vals.items(),key=lambda kv:kv[0].casefold()))+"\0\0")

def _run_fixed_outer_localization(proof,owned_root,python_seal,checker_seal,parent_seal,
                                  source_seal,partial_seal,image_seal,compiler_seal,role_seal,acl_seal,acl_check,
                                  marker_seal,rust_seal,marker_receipt,rust_receipt):
    """One fixed diagnostic checker child. Never a positive actual run.

    Same exact internal parent file receipts, original private cap4 job,
    original checker process/thread and mandatory refusal cleanup. One
    ACK-only grant after initial exact membership; all roles stay suspended.
    """
    global _OUTER_ATTEMPTED,_PREFLIGHT_STAGE,_PREFLIGHT_CLOCK
    _PREFLIGHT_STAGE='entry_guard';_PREFLIGHT_CLOCK='not_run'
    need(not _OUTER_ATTEMPTED)
    _OUTER_ATTEMPTED=True # one literal actual attempt, including refusal
    need(os.name=="nt" and sys.getwindowsversion().build>=26100
         and sys.flags.isolated==1 and sys.dont_write_bytecode
         and sys.version_info>=(3,10) and C.sizeof(C.c_void_p)==8
         and C.sizeof(C.c_wchar)==2 and C.sizeof(W.DWORD)==4
         and C.sizeof(W.BOOL)==4 and C.sizeof(W.WORD)==2
         and os.environ.get("RUNNER_ENVIRONMENT")=="github-hosted"
         and os.environ.get("RUNNER_OS")=="Windows"
         and os.environ.get("GITHUB_EVENT_NAME")=="pull_request"
         and os.environ.get("GITHUB_REPOSITORY")=="muxby/manus-ai-agent")
    _PREFLIGHT_STAGE='clock_metadata'
    clock=time.get_clock_info("perf_counter")
    _PREFLIGHT_CLOCK=('qpc' if clock.implementation=='QueryPerformanceCounter()' else
                      'tick64' if clock.implementation=='GetTickCount64()' else 'other')
    _PREFLIGHT_STAGE='clock_kind'
    need(clock.monotonic and not clock.adjustable and clock.implementation=='QueryPerformanceCounter()')
    _PREFLIGHT_STAGE='fixed_roots'
    temp=_physical(Path(os.environ["RUNNER_TEMP"]))
    repo=_physical(Path.cwd())
    proof=_physical(proof);owned_root=_physical(owned_root)
    need(proof.parent==temp and owned_root.parent==temp and proof!=owned_root
         and re.fullmatch(r"wgc-stage-c-role-compile\.[A-Za-z0-9]+",proof.name)
         and re.fullmatch(r"wgc-stage-c-owned\.[A-Za-z0-9]+",owned_root.name)
         and not proof.is_relative_to(repo) and not owned_root.is_relative_to(repo))
    python=_physical(Path(sys.executable),True)
    checker=_physical(proof/"check.py",True)
    startup_root=_physical(proof/"startup-csharp")
    source=_physical(startup_root/"owned_stage_c_startup_probe.cs",True)
    partial=_physical(startup_root/"owned_stage_c_marker_gate.cs",True)
    image=_physical(startup_root/"owned-stagec-startup.exe",True)
    compiler=_physical(proof/"native-startup-compile-seal.json",True)
    role_file=_physical(proof/"role-compile-seal.json",True)
    acl_seal_file=_physical(proof/"owned-root-acl-seal.receipt",True)
    acl_check_file=_physical(proof/"owned-root-acl-check.receipt",True)
    marker=_physical(owned_root/"owned-marker-stage-c.exe",True)
    rust=_physical(owned_root/"owned-stagec-rust.exe",True)
    need(startup_root.parent==proof and sorted(p.name for p in startup_root.iterdir())==
         ["owned-stagec-startup.exe","owned_stage_c_marker_gate.cs","owned_stage_c_startup_probe.cs"]
         and sorted(p.name for p in owned_root.iterdir())==["owned-marker-stage-c.exe","owned-stagec-rust.exe"])
    preflight=_physical(proof/"actual-parent-seal.json",True)
    child_terminal=proof/"actual-child-terminal.receipt"
    _absent(child_terminal);_absent(proof/"actual-outer-terminal.receipt")
    # The parent is the same exact hosted interpreter. The child is one
    # freshly compiled, privately held fixed managed WinExe, never Python.
    need(python.name.casefold()=="python.exe"
         and all('"' not in str(p) and "\0" not in str(p)
                 for p in (python,checker,source,partial,image,compiler,role_file,acl_seal_file,
                           acl_check_file,marker,rust,proof,owned_root,repo)))
    seals=(("python",python,python_seal,512*1024*1024),
           ("checker",checker,checker_seal,512*1024),
           ("parent-seal",preflight,parent_seal,4*1024*1024),
           ("compiler-seal",compiler,compiler_seal,65536),
           ("role-seal",role_file,role_seal,65536),
           ("acl-seal",acl_seal_file,acl_seal,64),
           ("acl-check",acl_check_file,acl_check,64),
           ("startup-source",source,source_seal,65536),
           ("startup-partial",partial,partial_seal,65536),
           ("startup-image",image,image_seal,16*1024*1024),
           ("marker-image",marker,marker_seal,16*1024*1024),
           ("rust-image",rust,rust_seal,512*1024*1024))
    _PREFLIGHT_STAGE='file_receipts'
    for _,p,seal,cap in seals:
        need(type(seal) is dict and _receipt(p,cap)==seal)
    # Independently fixed exact canonical C# source, fresh actual image
    # receipt supplied in memory by the trusted same-process compiler.
    _PREFLIGHT_STAGE='source_pin'
    source_pins={"startup-source":(53953,"f27b22906bb82bb95b5e716562be9f853dd4843bc74d1e5e708e4efb715bc440","53d7598a8605aeb80c4f966ce09c7dc621ea5d4e"),
                 "startup-partial":(15835,"0ec43f09f7aaa23ff6c7ff8145df3f3a0a254c083e67252336807888a385f8b1","a52e6fe7d10d2df2b4d86a2692a997c3cb559852")}
    for key,seal in (("startup-source",source_seal),("startup-partial",partial_seal)):
        length,sha,_=source_pins[key];need(seal["identity"][2]==length and seal["sha256"]==sha)
    need(0<image_seal["identity"][2]<=16*1024*1024)
    for seal,token in ((acl_seal,b"OWNED_ROOT_ACL_SEALED\n"),(acl_check,b"OWNED_ROOT_ACL_CHECKED\n")):
        need(seal["identity"][2]==len(token) and seal["sha256"]==hashlib.sha256(token).hexdigest())
    need(0<marker_seal["identity"][2]<=16*1024*1024 and 0<rust_seal["identity"][2]<=512*1024*1024)
    # Validate the exact fixed preflight bundle before any owned process.
    expected_bundle=bundle_sha(bytes.fromhex(parent_seal["sha256"]),bytes.fromhex(compiler_seal["sha256"]),
                               bytes.fromhex(role_seal["sha256"]),bytes.fromhex(acl_seal["sha256"]),
                               bytes.fromhex(acl_check["sha256"]),bytes.fromhex(partial_seal["sha256"]),marker_receipt,rust_receipt)
    _PREFLIGHT_STAGE='environment'
    env=_fixed_child_environment(temp,repo)
    command=C.create_unicode_buffer('"'+str(image)+'" "'+str(proof)+
                '" startup-child "'+str(owned_root)+'"')
    _PREFLIGHT_STAGE='native_layout'
    kernel=C.WinDLL("kernel32.dll",use_last_error=True,winmode=0x00000800)
    H=W.HANDLE;D=W.DWORD;B=W.BOOL;S=C.c_size_t;P=C.c_void_p
    class FT(C.Structure):
        _fields_=[("low",D),("high",D)]
    class Security(C.Structure):
        _fields_=[("length",D),("descriptor",P),("inherit",B)]
    class Basic(C.Structure):
        _fields_=[("processTime",C.c_int64),("jobTime",C.c_int64),("flags",D),
                  ("minSet",S),("maxSet",S),("activeLimit",D),("affinity",S),
                  ("priority",D),("scheduling",D)]
    class Io(C.Structure):
        _fields_=[(k,C.c_uint64) for k in ("readOps","writeOps","otherOps","readBytes",
                                            "writeBytes","otherBytes")]
    class Extended(C.Structure):
        _fields_=[("basic",Basic),("io",Io),("processMemory",S),("jobMemory",S),
                  ("peakProcess",S),("peakJob",S)]
    class Accounting(C.Structure):
        _fields_=[("totalUser",C.c_int64),("totalKernel",C.c_int64),
                  ("periodUser",C.c_int64),("periodKernel",C.c_int64),
                  ("faults",D),("total",D),("active",D),("terminated",D)]
    class Members(C.Structure):
        _fields_=[("assigned",D),("listed",D),("pids",S*4)]
    class Startup(C.Structure):
        _fields_=[("size",D),("reserved",P),("desktop",P),("title",P),
                  ("x",D),("y",D),("width",D),("height",D),("xchars",D),("ychars",D),
                  ("fill",D),("flags",D),("show",W.WORD),("reservedBytes",W.WORD),
                  ("reserved2",P),("stdin",H),("stdout",H),("stderr",H)]
    class StartupEx(C.Structure):
        _fields_=[("info",Startup),("attributes",P)]
    class Pi(C.Structure):
        _fields_=[("process",H),("thread",H),("pid",D),("tid",D)]
    class FileInfo(C.Structure):
        _fields_=[("attributes",D),("creation",FT),("access",FT),("write",FT),
                  ("volume",D),("size_high",D),("size_low",D),("links",D),
                  ("index_high",D),("index_low",D)]
    layouts=((FT,8,(0,4)),(Security,24,(0,8,16)),
             (Basic,64,(0,8,16,24,32,40,48,56,60)),
             (Io,48,(0,8,16,24,32,40)),(Extended,144,(0,64,112,120,128,136)),
             (Accounting,48,(0,8,16,24,32,36,40,44)),(Members,40,(0,4,8)),
             (Startup,104,(0,8,16,24,32,36,40,44,48,52,56,60,64,66,72,80,88,96)),
             (StartupEx,112,(0,104)),(Pi,24,(0,8,16,20)),
             (FileInfo,52,(0,4,12,20,28,32,36,40,44,48)))
    need(all(C.sizeof(cls)==size and tuple(getattr(cls,n).offset for n,_ in cls._fields_)==off
             for cls,size,off in layouts))
    _PREFLIGHT_STAGE='native_bindings'
    def bind(name,rest,args):
        f=getattr(kernel,name);f.restype=rest;f.argtypes=args;return f
    create_job=bind("CreateJobObjectW",H,[P,W.LPCWSTR])
    set_job=bind("SetInformationJobObject",B,[H,C.c_int,P,D])
    query_job=bind("QueryInformationJobObject",B,[H,C.c_int,P,D,C.POINTER(D)])
    terminate_job=bind("TerminateJobObject",B,[H,D])
    create_pipe=bind("CreatePipe",B,[C.POINTER(H),C.POINTER(H),C.POINTER(Security),D])
    set_handle=bind("SetHandleInformation",B,[H,D,D])
    get_handle=bind("GetHandleInformation",B,[H,C.POINTER(D)])
    file_type=bind("GetFileType",D,[H])
    init_attrs=bind("InitializeProcThreadAttributeList",B,[P,D,D,C.POINTER(S)])
    update_attr=bind("UpdateProcThreadAttribute",B,[P,D,S,P,S,P,C.POINTER(S)])
    delete_attrs=bind("DeleteProcThreadAttributeList",None,[P])
    create_process=bind("CreateProcessW",B,[W.LPCWSTR,W.LPWSTR,P,P,B,D,P,W.LPCWSTR,
                        C.POINTER(StartupEx),C.POINTER(Pi)])
    resume_thread=bind("ResumeThread",D,[H])
    wait=bind("WaitForSingleObject",D,[H,D])
    exit_code=bind("GetExitCodeProcess",B,[H,C.POINTER(D)])
    process_id=bind("GetProcessId",D,[H])
    process_session=bind("ProcessIdToSessionId",B,[D,C.POINTER(D)])
    thread_id=bind("GetThreadId",D,[H])
    thread_process=bind("GetProcessIdOfThread",D,[H])
    process_times=bind("GetProcessTimes",B,[H,*([C.POINTER(FT)]*4)])
    current_process=bind("GetCurrentProcess",H,[])
    process_image=bind("QueryFullProcessImageNameW",B,[H,D,W.LPWSTR,C.POINTER(D)])
    in_job=bind("IsProcessInJob",B,[H,H,C.POINTER(B)])
    read_file=bind("ReadFile",B,[H,P,D,C.POINTER(D),P])
    write_file=bind("WriteFile",B,[H,P,D,C.POINTER(D),P])
    peek=bind("PeekNamedPipe",B,[H,P,D,C.POINTER(D),C.POINTER(D),C.POINTER(D)])
    create_file=bind("CreateFileW",H,[W.LPCWSTR,D,D,P,D,D,H])
    file_info=bind("GetFileInformationByHandle",B,[H,C.POINTER(FileInfo)])
    final_path=bind("GetFinalPathNameByHandleW",D,[H,W.LPWSTR,D,D])
    seek_file=bind("SetFilePointerEx",B,[H,C.c_int64,C.POINTER(C.c_int64),D])
    close=bind("CloseHandle",B,[H])
    qpc=bind("QueryPerformanceCounter",B,[C.POINTER(C.c_int64)])
    qpf=bind("QueryPerformanceFrequency",B,[C.POINTER(C.c_int64)])
    # Exact current parent and fixed child images; no PID lookup.
    def image_is(h,path):
        b=C.create_unicode_buffer(32768);n=D(len(b))
        return bool(process_image(h,0,b,C.byref(n))) and 0<n.value<len(b) \
            and n.value==len(b.value) and os.path.normcase(b.value)==os.path.normcase(str(path))
    _PREFLIGHT_STAGE='parent_image'
    need(image_is(current_process(),python))
    def session_of(pid):
        n=D();need(type(pid) is int and 0<pid<=0xffffffff and process_session(pid,C.byref(n)) and n.value>0)
        return n.value
    parent_pid=process_id(current_process());parent_session=session_of(parent_pid)
    # Cross-runtime clock uses the same actual host QPC, not a Rust/.NET
    # relative clock epoch. Same-thread Python sample must bracket exactly.
    _PREFLIGHT_STAGE='qpc_frequency'
    freq=C.c_int64();need(qpf(C.byref(freq)) and 0<freq.value<=18446744073)
    def qpc_ns():
        value=C.c_int64();need(qpc(C.byref(value)) and value.value>0)
        ns=value.value*1_000_000_000//freq.value
        need(0<ns<2**63);return ns
    _PREFLIGHT_STAGE='qpc_low'
    lo=qpc_ns()
    _PREFLIGHT_STAGE='qpc_sample'
    onset=time.perf_counter_ns()
    _PREFLIGHT_STAGE='qpc_high'
    hi=qpc_ns()
    _PREFLIGHT_STAGE='qpc_bracket'
    need(lo<=onset<=hi and 0<onset<2**63-OUTER_NS)
    _PREFLIGHT_STAGE='deadline_setup'
    absolute=onset+OUTER_NS
    stop=threading.Event();watch_state={};watcher=None
    book={};job=None;original=None;attempted=False;binding=None
    startup_identities={}
    accepted=False;cleanup=0;stage="held_parent_source_and_image"
    # Fixed diagnostic aggregate slots. No numeric process IDs or native
    # errors can leave this private source. Samples are separate snapshots.
    def empty_counts():
        return {"query":"not_run","total":None,"active":None,"terminated":None}
    observation={"phase":0,"step":"not_run",
                 "samples":[{"phase":i,"authenticated":False,"counts":empty_counts(),
                             "bounded":False,"membership":"not_run","continuation":"not_run"} for i in (1,2)],
                 "cleanup_counts":empty_counts(),"cleanup_reason":"not_run",
                 "ack_wait":"not_run","checker_exit":"not_run","fault":{"state":"not_run","stage":None}}
    def observing():
        return stage=="fixed_ack_eof_only"
    def count_bucket(v):
        return v if type(v) is int and 0<=v<=16 else "over16"
    def remaining(at):
        return max(0,min(0xfffffffe,(at-time.perf_counter_ns())//1_000_000))
    def live():
        need(remaining(absolute)>0 and not watch_state and cleanup==0)
    def adopt(key,h):
        need(key not in book and _valid(h) and h not in book.values());book[key]=h;return h
    def release(key):
        nonlocal cleanup
        h=book.pop(key,None)
        if h is not None:
            try:
                if not close(h):cleanup|=OUTER_CLOSE
            except Exception:cleanup|=OUTER_CLOSE
    def identity_file(h,p):
        live();f=FileInfo();bits=D();name=C.create_unicode_buffer(32768)
        n=final_path(h,name,len(name),0)
        need(file_type(h)==1 and get_handle(h,C.byref(bits)) and not bits.value&1
             and file_info(h,C.byref(f)) and not f.attributes&(0x400|0x10)
             and f.links>0 and 0<n<len(name) and n==len(name.value)
             and name.value.startswith("\\\\?\\")
             and os.path.normcase(name.value[4:])==os.path.normcase(str(p)))
        return (f.volume,(f.index_high<<32)|f.index_low,
                (f.size_high<<32)|f.size_low,(f.creation.high<<32)|f.creation.low,
                (f.write.high<<32)|f.write.low,f.links)
    def held_bytes(key,p,seal,cap):
        need(_receipt(p,cap)==seal)
        if key not in book:
            live()
            adopt(key,create_file(str(p),0x80000000,1,None,3,0x00200080,None))
        h=book[key];i=identity_file(h,p);size=seal["identity"][2]
        need(i[1]!=0 and i[2]==size)
        if key in ("startup-source","startup-partial","startup-image","marker-image","rust-image"):
            need(i[-1]==1)
            if key in source_pins:
                length,sha,_=source_pins[key];need(size==length and seal["sha256"]==sha)
            if key in ("marker-image","rust-image"):
                expected=(i[0],i[5],i[1],i[2],i[3],i[4],bytes.fromhex(seal["sha256"]))
                need(expected==(marker_receipt if key=="marker-image" else rust_receipt))
            if key not in startup_identities:startup_identities[key]=i
            else:need(i==startup_identities[key])
        pos=C.c_int64();need(seek_file(h,0,C.byref(pos),0) and pos.value==0)
        used=0;digest=hashlib.sha256()
        git_digest=hashlib.sha1(("blob "+str(size)+"\0").encode("ascii")) if key in source_pins else None
        while used<size:
            live();maximum=min(1024*1024,size-used);buf=C.create_string_buffer(maximum);n=D()
            need(read_file(h,buf,maximum,C.byref(n),None) and 0<n.value<=maximum)
            digest.update(buf.raw[:n.value]);used+=n.value
            if git_digest is not None:git_digest.update(buf.raw[:n.value])
        extra=C.create_string_buffer(1);n=D()
        need(read_file(h,extra,1,C.byref(n),None) and n.value==0 and used==size
             and digest.hexdigest()==seal["sha256"] and identity_file(h,p)==i
             and (git_digest is None or git_digest.hexdigest()==source_pins[key][2])
             and _receipt(p,cap)==seal)
        live()
    def accounting(target=None):
        a=Accounting();n=D()
        if target is not None:
            target.update(query="call",total=None,active=None,terminated=None)
        ok=query_job(job,1,C.byref(a),C.sizeof(a),C.byref(n))
        if target is not None:
            if not ok:target["query"]="false"
            elif n.value!=C.sizeof(a):target["query"]="length"
            else:target.update(query="exact",total=count_bucket(a.total),
                               active=count_bucket(a.active),terminated=count_bucket(a.terminated))
        need(ok and n.value==C.sizeof(a))
        return a.total,a.active,a.terminated
    def exact_counts(total,active):
        need(accounting()==(total,active,0))
    def exact_membership(expected,sample):
        need(type(expected) is set and len(expected)==4)
        m=Members();n=D();sample["membership"]="call"
        ok=query_job(job,3,C.byref(m),C.sizeof(m),C.byref(n))
        if not ok:sample["membership"]="false";need(False)
        if n.value!=C.sizeof(m):sample["membership"]="length";need(False)
        values=tuple(int(v) for v in m.pids)
        if (m.assigned!=4 or m.listed!=4 or len(set(values))!=4
                or not all(0<v<=0xffffffff for v in values)):
            sample["membership"]="shape";need(False)
        if set(values)!=expected:sample["membership"]="mismatch";return False
        sample["membership"]="matched";return True
    def watch():
        try:
            if stop.wait(max(0,(absolute-time.perf_counter_ns())/1_000_000_000)):return
            watch_state["fired"]=True
            watch_state["terminated"]=bool(terminate_job(job,OUTER_EXPIRY))
        except Exception:watch_state["failed"]=True
    def make_pipe(which,child_reads):
        nonlocal cleanup
        rr=H();ww=H();sa=Security();sa.length=C.sizeof(sa);sa.inherit=True
        try:ok=create_pipe(C.byref(rr),C.byref(ww),C.byref(sa),4096)
        except Exception:cleanup|=OUTER_CLOSE;raise
        if not ok:cleanup|=OUTER_CLOSE;need(False)
        try:
            need(_valid(rr.value) and _valid(ww.value) and rr.value!=ww.value)
            c,p=(rr.value,ww.value) if child_reads else (ww.value,rr.value)
            adopt((which,"child"),c);adopt((which,"parent"),p)
        except Exception:cleanup|=OUTER_CLOSE;raise
        a=D();b=D()
        need(set_handle(p,1,0) and get_handle(p,C.byref(a)) and get_handle(c,C.byref(b))
             and not a.value&1 and b.value&1==1 and file_type(p)==3 and file_type(c)==3)
    def actual_identity():
        p,t=book["process"],book["thread"];born,exited,k,u=(FT() for _ in range(4))
        pid=process_id(p);tid=thread_id(t)
        need(pid and tid and thread_process(t)==pid
             and process_times(p,C.byref(born),C.byref(exited),C.byref(k),C.byref(u)))
        v=Original(pid,tid,born.low|(born.high<<32));need(v.valid());return v
    def child_live():
        live();member=B();p,t=book["process"],book["thread"]
        need(actual_identity()==original and image_is(p,image) and in_job(p,job,C.byref(member))
             and member.value and wait(p,0)==WAIT_TIMEOUT and wait(t,0)==WAIT_TIMEOUT)
        live()
    def send(raw):
        live();need(type(raw) is bytes and len(raw)==FRAME)
        h=book[("in","parent")];buf=C.create_string_buffer(raw,len(raw));n=D()
        live();need(write_file(h,buf,len(raw),C.byref(n),None) and n.value==len(raw));live()
    def available(which):
        live();n=D();h=book[(which,"parent")]
        ok=peek(h,None,0,None,C.byref(n),None)
        if not ok:need(C.get_last_error()==BROKEN_PIPE and n.value==0);return None
        live();return n.value
    def read_frame():
        need(available("err")==FRAME)
        live();buf=C.create_string_buffer(FRAME);n=D()
        need(read_file(book[("err","parent")],buf,FRAME,C.byref(n),None) and n.value==FRAME)
        live();return buf.raw
    _PREFLIGHT_STAGE='native_scope_entered'
    try:
        for key,path,seal,cap in seals:held_bytes(key,path,seal,cap)
        stage="outer_private_job"
        live();job=adopt("job",create_job(None,None))
        flags=D();need(get_handle(job,C.byref(flags)) and not flags.value&1)
        limits=Extended();limits.basic.flags=JOB_FLAGS;limits.basic.activeLimit=4
        need(set_job(job,9,C.byref(limits),C.sizeof(limits)))
        checked=Extended();n=D()
        need(query_job(job,9,C.byref(checked),C.sizeof(checked),C.byref(n))
             and n.value==C.sizeof(checked) and checked.basic.flags==JOB_FLAGS
             and checked.basic.activeLimit==4)
        exact_counts(0,0);watcher=threading.Thread(target=watch,daemon=True)
        watcher.start();live()
        stage="original_checker_suspended"
        for which,rd in (("in",True),("out",False),("err",False)):make_pipe(which,rd)
        size=S();need(not init_attrs(None,2,0,C.byref(size))
                      and C.get_last_error()==122 and 0<size.value<=65536)
        memory=C.create_string_buffer(size.value);need(C.addressof(memory)%C.alignment(P)==0)
        attrs=C.cast(memory,P);initialized=False
        try:
            need(init_attrs(attrs,2,0,C.byref(size)));initialized=True
            jobs=(H*1)(job)
            ends=(H*3)(*(book[(which,"child")] for which in ("in","out","err")))
            need(update_attr(attrs,0,0x0002000D,C.cast(jobs,P),C.sizeof(jobs),None,None)
                 and update_attr(attrs,0,0x00020002,C.cast(ends,P),C.sizeof(ends),None,None))
            startup=StartupEx();startup.info.size=C.sizeof(startup);startup.info.flags=0x100
            startup.info.stdin,startup.info.stdout,startup.info.stderr=ends
            startup.attributes=attrs;pi=Pi();live()
            # One fixed fresh managed WinExe. CREATE_NO_WINDOW remains
            # the exact prior flag; it proves neither absence of a helper
            # nor equivalent subsystem behavior to the contained Python.
            # Recheck source and image on their same retained handles
            # immediately before CreateProcessW; no time reset.
            held_bytes("startup-source",source,source_seal,65536)
            held_bytes("startup-partial",partial,partial_seal,65536)
            held_bytes("startup-image",image,image_seal,16*1024*1024);live()
            attempted=True
            need(create_process(str(image),command,None,None,True,
                 0x00000004|0x00080000|0x08000000|0x00000400,C.cast(env,P),str(repo),
                 C.byref(startup),C.byref(pi)))
            if _valid(pi.process):adopt("process",pi.process)
            if _valid(pi.thread) and pi.thread!=pi.process:adopt("thread",pi.thread)
            need("process" in book and "thread" in book)
            original=actual_identity()
            need(original.pid==pi.pid and original.tid==pi.tid)
        finally:
            if initialized:delete_attrs(attrs)
        for which in ("in","out","err"):release((which,"child"))
        child_live();exact_counts(1,1)
        need(session_of(original.pid)==parent_session and process_id(current_process())==parent_pid
             and session_of(parent_pid)==parent_session)
        binding=Binding(secrets.token_bytes(16),secrets.token_bytes(32),
                        bytes.fromhex(image_seal["sha256"]),bytes.fromhex(checker_seal["sha256"]),
                        expected_bundle,
                        bytes.fromhex(source_seal["sha256"]),original,absolute,freq.value,parent_session)
        before_deadline(binding,time.perf_counter_ns())
        send(init_frame(binding));child_live()
        need(resume_thread(book["thread"])==1);live()
        stage="fixed_ack_eof_only"
        def same_session():
            child_live()
            need(session_of(original.pid)==parent_session and process_id(current_process())==parent_pid
                 and session_of(parent_pid)==parent_session)
            child_live()
        def observe_fault(raw):
            observation["fault"]={"state":"unavailable","stage":None}
            try:live()
            except Exception:return
            try:fault=parse_fault(raw,binding,roles,nonce,time.perf_counter_ns())
            except Exception:
                observation["fault"]={"state":"invalid","stage":None};return
            try:live()
            except Exception:return
            observation["fault"]={"state":"authenticated","stage":fault}
        def fault_after_signal():
            # Failure-only: one already-buffered exact frame, no retry.
            # Original checker is signaled, so no terminal ACKD can pass.
            observation["fault"]={"state":"unavailable","stage":None}
            try:
                live();h=book[("err","parent")];n=D()
                if not peek(h,None,0,None,C.byref(n),None) or n.value!=FRAME:return
                live();buf=C.create_string_buffer(FRAME);n=D()
                if not read_file(h,buf,FRAME,C.byref(n),None) or n.value!=FRAME:return
                live();observe_fault(buf.raw)
            except Exception:pass
        def observe_signaled_exit():
            # One original retained process query only after actual signaled,
            # before mandatory refusal cleanup; closed classes, not causes.
            observation["checker_exit"]="unavailable"
            try:
                live();value=D();ok=exit_code(book["process"],C.byref(value));live()
                observation["checker_exit"]=("call_failed" if not ok else
                    "zero" if value.value==0 else "managed1" if value.value==1 else
                    "value259" if value.value==259 else "outer_expiry" if value.value==OUTER_EXPIRY else "other")
            except Exception:pass
        def poll_frame():
            while True:
                observation["step"]="poll_child";child_live()
                observation["step"]="poll_stdout";need(available("out")==0)
                observation["step"]="poll_stderr";n=available("err")
                need(n is not None and 0<=n<=FRAME)
                if n==FRAME:break
                observation["step"]="poll_deadline";remain=remaining(absolute);need(remain>0)
                observation["step"]="poll_wait"
                try:result=wait(book["process"],min(25,remain))
                except Exception:
                    if observation["phase"]==2:observation["ack_wait"]="exception"
                    raise
                if result!=WAIT_TIMEOUT:
                    if observation["phase"]==2:
                        observation["ack_wait"]=("signaled" if result==WAIT_OBJECT_0 else
                                                   "failed" if result==WAIT_FAILED else "unexpected")
                        if result==WAIT_OBJECT_0:
                            fault_after_signal();observe_signaled_exit()
                    need(False)
            observation["step"]="phase_read";return read_frame()
        def prove_membership(sample,expected):
            observation["step"]="phase_child";same_session()
            observation["step"]="phase_counts";actual=accounting(sample["counts"])
            observation["step"]="phase_post_count_live";child_live();sample["bounded"]=True
            if actual!=(4,4,0):
                observation["step"]="phase_count_mismatch";need(False)
            observation["step"]="phase_membership";matched=exact_membership(expected,sample)
            observation["step"]="phase_post_membership_live";same_session()
            if not matched:
                observation["step"]="phase_membership_mismatch";need(False)
            sample["membership"]="exact"
        observation["phase"]=1
        sample=observation["samples"][0]
        raw=poll_frame();observation["step"]="phase_auth"
        roles=parse_ready(raw,binding,time.perf_counter_ns())
        need(type(roles) is tuple and len(roles)==3 and all(type(r) is Original and r.valid() for r in roles))
        expected={original.pid,*(r.pid for r in roles)};need(len(expected)==4)
        sample["authenticated"]=True
        prove_membership(sample,expected)
        # Sole fixed ACK-only grant after independent initial membership.
        observation["step"]="ack_grant";nonce=secrets.token_bytes(32)
        grant=ack_only_grant(binding,roles,nonce)
        same_session();sample["continuation"]="attempted"
        send(grant);sample["continuation"]="written"
        observation["step"]="ack_grant_close"
        release(("in","parent"));live();sample["continuation"]="closed"
        observation["phase"]=2
        sample=observation["samples"][1]
        raw=poll_frame();observation["step"]="phase_auth"
        if raw[:8]==b"MNSCAFLT":
            observation["step"]="phase_fault";observe_fault(raw);need(False)
        child_live()
        done=parse_ack_done(raw,binding,roles,nonce,time.perf_counter_ns())
        need(type(done) is tuple and len(done)==0);child_live()
        sample["authenticated"]=True
        prove_membership(sample,expected)
        observation["step"]="final_ack_eof_only";need(False)
        need(False) # no possible positive or fall-through path
    except Exception:
        accepted=False
    finally:
        _PREFLIGHT_STAGE='contained_cleanup'
        stop.set()
        if watcher is not None:
            try:
                watcher.join(5)
                if watcher.is_alive():cleanup|=OUTER_WATCH
            except Exception:cleanup|=OUTER_WATCH
        if not accepted and _valid(job):
            # Nothing is reopened by PID/name. Only original private job
            # and original checker handles. On watchdog uncertainty, do not
            # race a still-running call against closing its borrowed handle.
            watcher_joined=watcher is None or not watcher.is_alive()
            if watcher_joined:
                try:
                    # A successful earlier watchdog terminate is not proof
                    # that a CreateProcessW still in flight did not attach
                    # a newly suspended checker afterward. Once the call
                    # has returned and watcher joined, always re-terminate
                    # this same private retained job on refusal.
                    if not terminate_job(job,OUTER_CLEANUP):cleanup|=OUTER_JOB
                except Exception:cleanup|=OUTER_JOB
            else:cleanup|=OUTER_JOB
            if attempted and original is None:cleanup|=OUTER_LAUNCH
            cd=time.perf_counter_ns()+CLEANUP_NS
            for key,mask in (("process",OUTER_PROCESS),("thread",OUTER_THREAD)):
                h=book.get(key)
                if h is not None:
                    try:
                        if wait(h,remaining(cd))!=WAIT_OBJECT_0:cleanup|=mask
                    except Exception:cleanup|=mask
            if watcher_joined:
                try:
                    while True:
                        if observing():observation["cleanup_reason"]="account_query"
                        total,active,terminated=accounting(observation["cleanup_counts"] if observing() else None)
                        if active==0:
                            exact=observing() and observation["samples"][0]["membership"]=="exact"
                            valid_total=(total==4 and terminated==0) if exact else (0<=total<=4 and (not attempted or total>=1))
                            if observing():observation["cleanup_reason"]="zero_ok" if valid_total else ("zero_exact_mismatch" if exact else "zero_total_range")
                            need(valid_total)
                            break
                        remain=remaining(cd)
                        if observing():observation["cleanup_reason"]="active_wait" if remain>0 else "active_timeout"
                        need(remain>0);time.sleep(min(0.025,remaining(cd)/1000))
                except Exception:cleanup|=OUTER_COUNTS
            else:
                # The still-running watchdog owns its borrowed job handle.
                # Do not race it with another native query or infer zero active.
                if observing():observation["cleanup_reason"]="watcher_unjoined"
                cleanup|=OUTER_COUNTS
        for which in ("in","out","err"):
            release((which,"child"));release((which,"parent"))
        release("thread");release("process")
        for key,_,_,_ in reversed(seals):release(key)
        if watcher is None or not watcher.is_alive():release("job")
        if book:cleanup|=OUTER_CLOSE
    # Even exact ACK/EOF and membership are nonpositive diagnostic only.
    # No role resume, actual terminal, post ACL or positive receipt follows.
    _PREFLIGHT_STAGE='contained_result'
    return FixedLocalizationOutcome(False,stage,cleanup,observation if observing() else None)

def run_fixed_outer_localization(proof,owned_root,python_seal,checker_seal,parent_seal,
                                 source_seal,partial_seal,image_seal,compiler_seal,role_seal,acl_seal,acl_check,
                                 marker_seal,rust_seal,marker_receipt,rust_receipt):
    # Failure-only typed boundary for exceptions outside the existing
    # fully returned outcome. Never construct a sample or cleanup mask.
    try:
        return _run_fixed_outer_localization(proof,owned_root,python_seal,checker_seal,parent_seal,
                                             source_seal,partial_seal,image_seal,compiler_seal,role_seal,acl_seal,acl_check,
                                             marker_seal,rust_seal,marker_receipt,rust_receipt)
    except Exception:
        closed=fixed_preflight_observation()
        if closed is None:closed=('unclassified','other')
        raise FixedBoundaryRefusal(*closed) from None
