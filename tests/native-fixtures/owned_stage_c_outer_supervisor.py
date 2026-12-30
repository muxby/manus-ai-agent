"""HELD Stage C actual-only outer supervisor, source-only. NOT FOR EXECUTION.

No entrypoint, external selector, arbitrary command, role input, capture or
process enumeration. Only the separately reviewed parent checker outside
containment may call this fixed function, after its same-run actual compiler,
source, private copy and ACL preflight. This module never creates an outer
success file; the caller must recheck full source and one post ACL afterward.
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
    parse_ready, ack_frame, require_end, need,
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
BROKEN_PIPE=109
JOB_FLAGS=0x2000|0x0008
_OUTER_ATTEMPTED=False

@dataclass(frozen=True)
class FixedOuterNativeOutcome:
    accepted: bool
    stage: str
    cleanup_mask: int
    binding: object
    roles: object
    child_end: object
    membership_diagnostic: object = None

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
    # Actions token, proxy, or general GITHUB_* wildcard. It never spawns a
    # process except the fixed three originals in its private inner host.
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

def run_fixed_outer_supervisor(proof,owned_root,python_seal,checker_seal,parent_seal):
    """One fixed actual checker child. No caller-supplied image or argument.

    Seals are the exact parent's previously measured internal file receipts.
    The parent must later verify its full source/current and ACL, then
    exclusively serialize the outer terminal receipt. A returned accepted
    outcome is only the native outer lifecycle portion.
    """
    global _OUTER_ATTEMPTED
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
    clock=time.get_clock_info("monotonic")
    need(clock.monotonic and not clock.adjustable)
    temp=_physical(Path(os.environ["RUNNER_TEMP"]))
    repo=_physical(Path.cwd())
    proof=_physical(proof);owned_root=_physical(owned_root)
    need(proof.parent==temp and owned_root.parent==temp and proof!=owned_root
         and re.fullmatch(r"wgc-stage-c-role-compile\.[A-Za-z0-9]+",proof.name)
         and re.fullmatch(r"wgc-stage-c-owned\.[A-Za-z0-9]+",owned_root.name)
         and not proof.is_relative_to(repo) and not owned_root.is_relative_to(repo))
    python=_physical(Path(sys.executable),True)
    checker=_physical(proof/"check.py",True)
    preflight=_physical(proof/"actual-parent-seal.json",True)
    child_terminal=proof/"actual-child-terminal.receipt"
    _absent(child_terminal);_absent(proof/"actual-outer-terminal.receipt")
    # This is the same exact hosted interpreter already executing the
    # reviewed checker, not pythonw, a new executable or PATH resolution.
    need(python.name.casefold()=="python.exe"
         and all('"' not in str(p) and "\0" not in str(p)
                 for p in (python,checker,proof,owned_root,repo)))
    seals=(("python",python,python_seal,512*1024*1024),
           ("checker",checker,checker_seal,512*1024),
           ("parent-seal",preflight,parent_seal,4*1024*1024))
    for _,p,seal,cap in seals:
        need(type(seal) is dict and _receipt(p,cap)==seal)
    env=_fixed_child_environment(temp,repo)
    command=C.create_unicode_buffer('"'+str(python)+'" -I -S -B "'+str(checker)+
                '" "'+str(proof)+'" actual-child "'+str(owned_root)+'"')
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
    class ProcessList(C.Structure):
        _fields_=[("assigned",D),("listed",D),("ids",S*4)]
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
             (Accounting,48,(0,8,16,24,32,36,40,44)),
             (ProcessList,40,(0,4,8)),
             (Startup,104,(0,8,16,24,32,36,40,44,48,52,56,60,64,66,72,80,88,96)),
             (StartupEx,112,(0,104)),(Pi,24,(0,8,16,20)),
             (FileInfo,52,(0,4,12,20,28,32,36,40,44,48)))
    need(all(C.sizeof(cls)==size and tuple(getattr(cls,n).offset for n,_ in cls._fields_)==off
             for cls,size,off in layouts))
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
    # Exact current parent image; no PID lookup or alternate interpreter.
    def image_is(h):
        b=C.create_unicode_buffer(32768);n=D(len(b))
        return bool(process_image(h,0,b,C.byref(n))) and 0<n.value<len(b) \
            and n.value==len(b.value) and os.path.normcase(b.value)==os.path.normcase(str(python))
    need(image_is(current_process()))
    absolute=time.monotonic_ns()+OUTER_NS
    stop=threading.Event();watch_state={};watcher=None
    book={};job=None;original=None;attempted=False;binding=None;roles=None;terminal=None
    accepted=False;cleanup=0;stage="held_parent_source_and_image"
    # Observer-only closed failure receipt. Never emit any raw private
    # frame, PID/TID, process image, path, error number or native data.
    # No observer performs an additional native query or clock sample.
    # Shape/wait/count slots are last existing observations, not causes.
    def empty_counts():
        return {"query":"not_run","total":None,"active":None,"terminated":None}
    observation={"step":"not_run","detail":"not_run","live":"not_run",
                 "ready_authenticated":False,"stdout_shape":"not_run",
                 "stderr_shape":"not_run","ready_read_shape":"not_run",
                 "ack_write_shape":"not_run","poll_wait":"not_run",
                 "process_wait":"not_run","thread_wait":"not_run",
                 "first_counts":empty_counts(),"second_counts":empty_counts(),
                 "pid_list":{"query":"not_run","assigned":None,"listed":None,"set":"not_run"},
                 "cleanup_counts":empty_counts(),"cleanup_reason":"not_run",
                 "refused_first_membership":{"state":"not_run","snapshot_count":None,
                     "expected_intersection":None,"expected_missing":None,"unknown":None}}
    count_slot=None;cleanup_observing=False
    def observing():
        return stage=="three_originals_outer_membership"
    def mark_step(value):
        if observing():
            observation["step"]=value;observation["detail"]="entry"
    def mark_detail(value):
        if observing():observation["detail"]=value
    def count_bucket(v):
        # Aggregate count only, and only from an existing exact-size
        # successful accounting/list query. Values above 16 are closed.
        return v if type(v) is int and 0<=v<=16 else "over16"
    def pipe_shape(v):
        return "zero" if v==0 else ("partial" if v<FRAME else ("frame" if v==FRAME else "extra"))
    def wait_shape(v):
        return "timeout" if v==WAIT_TIMEOUT else ("signaled" if v==WAIT_OBJECT_0 else "other")
    def remaining(at):
        return max(0,min(0xfffffffe,(at-time.monotonic_ns())//1_000_000))
    def live():
        if not observing():
            need(remaining(absolute)>0 and not watch_state and cleanup==0)
            return
        # Same three short-circuited predicates and single existing sample.
        # State is the observed predicate, not an inferred cause.
        time_ok=remaining(absolute)>0
        observation["live"]="deadline" if not time_ok else "time_ok"
        need(time_ok)
        watch_ok=not watch_state
        observation["live"]="watch" if not watch_ok else "watch_ok"
        need(watch_ok)
        clean=cleanup==0
        observation["live"]="cleanup" if not clean else "ok"
        need(clean)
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
        pos=C.c_int64();need(seek_file(h,0,C.byref(pos),0) and pos.value==0)
        used=0;digest=hashlib.sha256()
        while used<size:
            live();maximum=min(1024*1024,size-used);buf=C.create_string_buffer(maximum);n=D()
            need(read_file(h,buf,maximum,C.byref(n),None) and 0<n.value<=maximum)
            digest.update(buf.raw[:n.value]);used+=n.value
        extra=C.create_string_buffer(1);n=D()
        need(read_file(h,extra,1,C.byref(n),None) and n.value==0 and used==size
             and digest.hexdigest()==seal["sha256"] and identity_file(h,p)==i
             and _receipt(p,cap)==seal)
        live()
    def accounting():
        a=Accounting();n=D()
        target=None
        if observing():
            key="cleanup_counts" if cleanup_observing else count_slot
            if key in ("first_counts","second_counts","cleanup_counts"):
                target=observation[key]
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
    def observe_refused_first_five():
        # Failure-only, one bounded observation after original first count
        # refused. No role may resume, no unknown ID is opened or exported.
        # The list is a later snapshot, never a replacement for accounting.
        d=observation["refused_first_membership"]
        try:
            if not (observing() and observation["step"]=="first_counts"
                    and observation["ready_authenticated"]
                    and observation["first_counts"]==
                        {"query":"exact","total":5,"active":5,"terminated":0}):
                return
            class RefusedProcessList(C.Structure):
                _fields_=[("assigned",D),("listed",D),("ids",S*5)]
            if (C.sizeof(RefusedProcessList)!=48
                    or tuple(getattr(RefusedProcessList,n).offset
                             for n,_ in RefusedProcessList._fields_)!=(0,4,8)):
                d["state"]="layout";return
            expected={original.pid,*(o.pid for o in roles)}
            if (len(expected)!=4 or any(type(v) is not int or not 0<v<2**32
                                       for v in expected)):
                d["state"]="expected_invalid";return
            def guard(prefix):
                # Same original outer absolute time and fail-closed
                # watchdog/cleanup gate; do not overwrite original step.
                if remaining(absolute)<=0:d["state"]=prefix+"_deadline";return False
                if watch_state:d["state"]=prefix+"_watch";return False
                if cleanup!=0:d["state"]=prefix+"_cleanup";return False
                return True
            obj=RefusedProcessList();returned=D()
            if not guard("before"):return
            d["state"]="query_call"
            ok=query_job(job,3,C.byref(obj),C.sizeof(obj),C.byref(returned))
            if not guard("after"):return
            if not ok:d["state"]="query_false";return
            # One fixed five-slot buffer, no growth or retry. Accept only
            # a complete returned list; n may differ from prior accounting.
            n=obj.listed
            if not (obj.assigned==n and 0<=n<=5):
                d["state"]="shape_counts";return
            if returned.value!=8+8*n:
                d["state"]="shape_length";return
            actual=set(obj.ids[:n])
            if (len(actual)!=n or any(type(v) is not int or not 0<v<2**32
                                    for v in actual)):
                d["state"]="invalid_ids";return
            # Never retain, publish or open the numeric unknown IDs.
            d.update(state="exact",snapshot_count=n,
                     expected_intersection=len(expected&actual),
                     expected_missing=len(expected-actual),
                     unknown=len(actual-expected))
        except Exception:
            # Observer failure must never mask the mandatory outer refusal.
            d.update(state="observer_exception",snapshot_count=None,
                     expected_intersection=None,expected_missing=None,unknown=None)
    def watch():
        try:
            if stop.wait(max(0,(absolute-time.monotonic_ns())/1_000_000_000)):return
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
        if not observing():
            live();member=B();p,t=book["process"],book["thread"]
            need(actual_identity()==original and image_is(p) and in_job(p,job,C.byref(member))
                 and member.value and wait(p,0)==WAIT_TIMEOUT and wait(t,0)==WAIT_TIMEOUT)
            live();return
        mark_detail("child_pre_live");live();member=B();p,t=book["process"],book["thread"]
        mark_detail("child_identity");need(actual_identity()==original)
        mark_detail("child_image");need(image_is(p))
        mark_detail("child_job_query");need(in_job(p,job,C.byref(member)))
        mark_detail("child_job_member");need(member.value)
        mark_detail("child_process_wait");v=wait(p,0);observation["process_wait"]=wait_shape(v);need(v==WAIT_TIMEOUT)
        mark_detail("child_thread_wait");v=wait(t,0);observation["thread_wait"]=wait_shape(v);need(v==WAIT_TIMEOUT)
        mark_detail("child_post_live");live()
    def send(raw):
        if not observing():
            live();need(type(raw) is bytes and len(raw)==FRAME)
            h=book[("in","parent")];buf=C.create_string_buffer(raw,len(raw));n=D()
            live();need(write_file(h,buf,len(raw),C.byref(n),None) and n.value==len(raw));live();return
        mark_detail("ack_pre_live");live()
        mark_detail("ack_frame_shape");need(type(raw) is bytes and len(raw)==FRAME)
        h=book[("in","parent")];buf=C.create_string_buffer(raw,len(raw));n=D()
        mark_detail("ack_before_write_live");live()
        mark_detail("ack_write_call");ok=write_file(h,buf,len(raw),C.byref(n),None)
        observation["ack_write_shape"]=pipe_shape(n.value) if ok else "refused"
        need(ok)
        mark_detail("ack_write_exact");need(n.value==len(raw))
        mark_detail("ack_post_live");live()
    def available(which):
        if not observing():
            live();n=D();h=book[(which,"parent")]
            ok=peek(h,None,0,None,C.byref(n),None)
            if not ok:need(C.get_last_error()==BROKEN_PIPE and n.value==0);return None
            live();return n.value
        key="stdout_shape" if which=="out" else "stderr_shape"
        observation[key]="not_run"
        mark_detail("peek_pre_live");live();n=D();h=book[(which,"parent")]
        mark_detail("peek_call");ok=peek(h,None,0,None,C.byref(n),None)
        if not ok:
            mark_detail("peek_broken_check");error=C.get_last_error()
            broken=error==BROKEN_PIPE and n.value==0
            observation[key]="broken" if broken else "refused"
            need(broken);return None
        observation[key]=pipe_shape(n.value)
        mark_detail("peek_post_live");live();return n.value
    def read_frame(which):
        if not observing():
            need(which=="err" and available(which)==FRAME)
            live();buf=C.create_string_buffer(FRAME);n=D()
            need(read_file(book[(which,"parent")],buf,FRAME,C.byref(n),None) and n.value==FRAME)
            live();return buf.raw
        mark_detail("ready_read_selector");need(which=="err")
        mark_detail("ready_read_peek");n0=available(which)
        mark_detail("ready_read_peek_exact");need(n0==FRAME)
        mark_detail("ready_read_pre_live");live();buf=C.create_string_buffer(FRAME);n=D()
        mark_detail("ready_read_call");ok=read_file(book[(which,"parent")],buf,FRAME,C.byref(n),None)
        observation["ready_read_shape"]=pipe_shape(n.value) if ok else "refused"
        need(ok)
        mark_detail("ready_read_exact");need(n.value==FRAME)
        mark_detail("ready_read_post_live");live();return buf.raw
    def exact_eof(which):
        # Never block awaiting an unproved pipe close. After the original
        # checker exited and outer active0, peek must already be broken.
        need(available(which) is None);live()
        b=C.create_string_buffer(1);n=D()
        ok=read_file(book[(which,"parent")],b,1,C.byref(n),None)
        need(not ok and C.get_last_error()==BROKEN_PIPE and n.value==0);live()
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
            startup.attributes=attrs;pi=Pi();live();attempted=True
            # Same exact originally running Python interpreter, fixed script,
            # fixed actual-child phase; CREATE_NO_WINDOW is requested only
            # for this console-capable checker, not a proof of no helper.
            # Real exact private counts must independently hold, or refuse.
            need(create_process(str(python),command,None,None,True,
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
        binding=Binding(secrets.token_bytes(16),secrets.token_bytes(32),
                        bytes.fromhex(python_seal["sha256"]),bytes.fromhex(checker_seal["sha256"]),
                        bytes.fromhex(parent_seal["sha256"]),original,absolute)
        before_deadline(binding,time.monotonic_ns())
        send(init_frame(binding));child_live()
        need(resume_thread(book["thread"])==1);live()
        stage="three_originals_outer_membership"
        while True:
            mark_step("poll_child");child_live()
            mark_step("poll_stdout");out=available("out");mark_detail("poll_stdout_empty");need(out==0)
            mark_step("poll_stderr");n=available("err")
            mark_detail("poll_stderr_shape");need(n is not None and 0<=n<=FRAME)
            if n==FRAME:break
            mark_step("poll_deadline");remain=remaining(absolute);need(remain>0)
            mark_step("poll_wait");v=wait(book["process"],min(25,remain))
            observation["poll_wait"]=wait_shape(v);need(v==WAIT_TIMEOUT)
        mark_step("ready_read");raw=read_frame("err")
        mark_step("ready_auth");roles=parse_ready(raw,binding,time.monotonic_ns())
        observation["ready_authenticated"]=True
        # The authenticated frame alone is not actual original launch or
        # outer membership proof. Same original independent job checks.
        mark_step("first_child");child_live()
        mark_step("first_counts");count_slot="first_counts"
        try:
            exact_counts(4,4)
        except Exception:
            # Original first-count refusal is final even if the observer
            # obtains an exact later snapshot or itself fails.
            try:observe_refused_first_five()
            except Exception:pass
            raise
        count_slot=None
        lst=ProcessList();n=D()
        mark_step("pid_list_query");observation["pid_list"]["query"]="call"
        ok=query_job(job,3,C.byref(lst),C.sizeof(lst),C.byref(n))
        if not ok:observation["pid_list"]["query"]="false"
        need(ok)
        mark_step("pid_list_length")
        if n.value!=C.sizeof(lst):observation["pid_list"]["query"]="length"
        need(n.value==C.sizeof(lst))
        observation["pid_list"].update(query="exact",assigned=count_bucket(lst.assigned),
                                       listed=count_bucket(lst.listed))
        mark_step("pid_list_counts");need(lst.assigned==4 and lst.listed==4)
        mark_step("pid_list_set");matched=set(lst.ids)=={original.pid,*(o.pid for o in roles)}
        observation["pid_list"]["set"]="match" if matched else "mismatch";need(matched)
        mark_step("second_child");child_live()
        mark_step("second_counts");count_slot="second_counts";exact_counts(4,4);count_slot=None
        mark_step("ack_send");send(ack_frame(binding,roles))
        mark_step("ack_close");release(("in","parent"))
        mark_step("ack_live");live()
        stage="actual_checker_original_exit"
        remain=remaining(absolute);need(remain>0)
        need(wait(book["process"],remain)==WAIT_OBJECT_0
             and wait(book["thread"],0)==WAIT_OBJECT_0 and actual_identity()==original)
        rc=D();need(exit_code(book["process"],C.byref(rc)) and rc.value==0)
        exact_counts(4,0);live()
        stage="exact_child_terminal_and_pipes"
        terminal=read_frame("err");require_end(terminal,binding,roles,time.monotonic_ns())
        exact_eof("err");exact_eof("out")
        c=_physical(child_terminal,True);before=_receipt(c,FRAME)
        need(before["identity"][2]==FRAME and c.read_bytes()==terminal and _receipt(c,FRAME)==before)
        exact_counts(4,0)
        stage="final_held_parent_bytes_and_watch"
        for key,path,seal,cap in seals:held_bytes(key,path,seal,cap)
        exact_counts(4,0);live();stop.set();watcher.join(5)
        need(not watcher.is_alive() and not watch_state and remaining(absolute)>0)
        accepted=True
    except Exception:
        accepted=False
    finally:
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
            cd=time.monotonic_ns()+CLEANUP_NS
            for key,mask in (("process",OUTER_PROCESS),("thread",OUTER_THREAD)):
                h=book.get(key)
                if h is not None:
                    try:
                        if wait(h,remaining(cd))!=WAIT_OBJECT_0:cleanup|=mask
                    except Exception:cleanup|=mask
            if watcher_joined:
                try:
                    cleanup_observing=True
                    while True:
                        if observing():observation["cleanup_reason"]="account_query"
                        total,active,_=accounting()
                        if active==0:
                            valid_total=0<=total<=4 and (not attempted or total>=1)
                            if observing():observation["cleanup_reason"]="zero_ok" if valid_total else "zero_total_range"
                            need(valid_total)
                            break
                        remain=remaining(cd)
                        if observing():observation["cleanup_reason"]="active_wait" if remain>0 else "active_timeout"
                        need(remain>0);time.sleep(min(0.025,remaining(cd)/1000))
                except Exception:cleanup|=OUTER_COUNTS
                finally:cleanup_observing=False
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
    # A late close or unconfirmed close makes a nonpositive result.
    accepted=bool(accepted and cleanup==0 and remaining(absolute)>0 and not watch_state)
    if not accepted:
        return FixedOuterNativeOutcome(False,stage,cleanup,None,None,None,observation if observing() else None)
    return FixedOuterNativeOutcome(True,"outer_originals_closed",0,binding,roles,terminal)
