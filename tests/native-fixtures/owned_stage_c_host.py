"""HELD Stage C fixed three-original host, two images. NOT FOR EXECUTION.

No entry point, CLI, generic path/command/handle, process lookup, input, capture,
network, provider or raw output. Only a future separately sealed diagnostic
checker may call the private function with its independently verified fixed
compiler receipts and private proof directory. All actual actions remain held.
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

from owned_stage_c_wire import (
    AttestedMarker, Identity, MarkerBody, Refused, TITLE_A, TITLE_B,
    marker_command, marker_receipt, host_reply, rust_request, hwnd, rect, need,
)
from owned_stage_c_outer_child import confirm_three_suspended_originals
from owned_stage_c_outer_wire import Original as OuterOriginal

MARKER_NAME = "owned-marker-stage-c.exe"
RUST_NAME = "owned-stagec-rust.exe"
RUST_TEST = "owned_gui_caller::fixed_host_owned_window_capture"
OWNER_TITLE = "MANUS OWNED WGC DIAGNOSTIC OWNER"
OWNER_CLASS = "ManusOwnedWgcDiagnosticOwner"
FIXED_ROLES = (1, 2, 3)
HOST_SECONDS = 45
CLEANUP_SECONDS = 2
JOB_LIMIT_FLAGS = 0x2000 | 0x0008
STAGE_C_EXPIRY = 0xB401
STAGE_C_CLEANUP = 0xB402
HANDLE_INHERIT = 1
WAIT_OBJECT_0 = 0
WAIT_TIMEOUT = 258
BROKEN_PIPE = 109
PIPE = 3
PMV2 = -4

# Typed cleanup categories only; do not output raw identity/errors.
HOST_JOB = 1
HOST_LAUNCH = 2
HOST_PROCESS = 4
HOST_THREAD = 8
HOST_COUNTS = 16
HOST_WATCH = 32
HOST_CLOSE = 64
HOST_CHANNEL = 128
_HOST_ATTEMPTED = False


@dataclass(frozen=True)
class FixedCompiledImage:
    # Must be received from the separate trusted checker that actually compiled
    # and verified this exact private image. This object alone gives no trust.
    size: int
    sha256: bytes


@dataclass(frozen=True)
class FixedHostOutcome:
    accepted: bool
    stage: str
    cleanup_mask: int


def _physical(path, file=False):
    need(path.is_absolute() and path.resolve(strict=True) == path)
    for ancestor in (path, *path.parents):
        s = ancestor.lstat()
        need(not ancestor.is_symlink() and not getattr(s, "st_file_attributes", 0) & 0x400)
    mode = path.lstat().st_mode
    need(stat.S_ISREG(mode) if file else stat.S_ISDIR(mode))
    return path


def _work_root(work):
    # Future exact checker owns directory creation/inventory/source seal.
    temp = _physical(Path(os.environ["RUNNER_TEMP"]))
    path = _physical(work)
    need(path.parent == temp and re.fullmatch(r"wgc-stage-c-owned\.[A-Za-z0-9]+", path.name))
    return path


def _remaining_ms(deadline):
    return max(0, min(0xfffffffe, int((deadline-time.monotonic())*1000)))


def _valid_handle(h):
    return type(h) is int and 0 < h < 2**63


def _run_fixed_owned_stage_c(work, marker_compiler_receipt, rust_compiler_receipt):
    """Held sole orchestrator. No caller-supplied image/argument/target/handle.

    Only exact separately reviewed checker may invoke this private function
    after source, PE, compiler, private inventory and immutable-copy checks.
    No native test now. Any unexpected condition returns typed refusal.
    """
    global _HOST_ATTEMPTED
    need(not _HOST_ATTEMPTED)
    _HOST_ATTEMPTED=True # actual-only host cannot be retried after refusal
    need(os.name == "nt" and os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
         and os.environ.get("RUNNER_OS") == "Windows" and sys.getwindowsversion().build >= 26100)
    need(C.sizeof(C.c_void_p) == 8 and C.sizeof(W.DWORD) == 4
         and C.sizeof(W.BOOL) == 4 and C.sizeof(W.WORD) == 2
         and C.sizeof(C.c_size_t) == 8 and C.sizeof(C.c_wchar) == 2)
    work = _work_root(work)
    marker_image = _physical(work/MARKER_NAME, True)
    rust_image = _physical(work/RUST_NAME, True)
    need(marker_image != rust_image)
    for receipt,cap in ((marker_compiler_receipt,16*1024*1024),(rust_compiler_receipt,512*1024*1024)):
        need(type(receipt) is FixedCompiledImage and 0 < receipt.size <= cap
             and type(receipt.sha256) is bytes and len(receipt.sha256) == 32 and any(receipt.sha256))

    # Only System32 known APIs, no external DLL/handle/path supplied on wire.
    kernel = C.WinDLL("kernel32.dll", use_last_error=True, winmode=0x00000800)
    user = C.WinDLL("user32.dll", use_last_error=True, winmode=0x00000800)
    dwm = C.WinDLL("dwmapi.dll", use_last_error=True, winmode=0x00000800)
    HANDLE=W.HANDLE;DWORD=W.DWORD;BOOL=W.BOOL;SIZE=C.c_size_t;PVOID=C.c_void_p
    class Ft(C.Structure):
        _fields_=[("low",DWORD),("high",DWORD)]
    class Security(C.Structure):
        _fields_=[("length",DWORD),("descriptor",PVOID),("inherit",BOOL)]
    class Basic(C.Structure):
        _fields_=[("processTime",C.c_int64),("jobTime",C.c_int64),("flags",DWORD),
                  ("minSet",SIZE),("maxSet",SIZE),("activeLimit",DWORD),("affinity",SIZE),
                  ("priority",DWORD),("scheduling",DWORD)]
    class Io(C.Structure):
        _fields_=[(name,C.c_uint64) for name in ("readOps","writeOps","otherOps","readBytes","writeBytes","otherBytes")]
    class Extended(C.Structure):
        _fields_=[("basic",Basic),("io",Io),("processMemory",SIZE),("jobMemory",SIZE),
                  ("peakProcess",SIZE),("peakJob",SIZE)]
    class Accounting(C.Structure):
        _fields_=[("totalUser",C.c_int64),("totalKernel",C.c_int64),("periodUser",C.c_int64),("periodKernel",C.c_int64),
                  ("faults",DWORD),("total",DWORD),("active",DWORD),("terminated",DWORD)]
    class Startup(C.Structure):
        _fields_=[("size",DWORD),("reserved",PVOID),("desktop",PVOID),("title",PVOID),
                  ("x",DWORD),("y",DWORD),("width",DWORD),("height",DWORD),("xchars",DWORD),("ychars",DWORD),
                  ("fill",DWORD),("flags",DWORD),("show",W.WORD),("reservedBytes",W.WORD),
                  ("reserved2",PVOID),("stdin",HANDLE),("stdout",HANDLE),("stderr",HANDLE)]
    class StartupEx(C.Structure):
        _fields_=[("info",Startup),("attributes",PVOID)]
    class Pi(C.Structure):
        _fields_=[("process",HANDLE),("thread",HANDLE),("pid",DWORD),("tid",DWORD)]
    class Rc(C.Structure):
        _fields_=[("l",W.LONG),("t",W.LONG),("r",W.LONG),("b",W.LONG)]
        def value(self):
            return (self.l,self.t,self.r,self.b)
    class Monitor(C.Structure):
        _fields_=[("size",DWORD),("monitor",Rc),("work",Rc),("flags",DWORD)]
    class Uof(C.Structure):
        _fields_=[("inherit",BOOL),("reserved",BOOL),("flags",DWORD)]
    layouts=((Ft,8,(0,4)),(Security,24,(0,8,16)),(Basic,64,(0,8,16,24,32,40,48,56,60)),
             (Io,48,(0,8,16,24,32,40)),(Extended,144,(0,64,112,120,128,136)),
             (Accounting,48,(0,8,16,24,32,36,40,44)),
             (Startup,104,(0,8,16,24,32,36,40,44,48,52,56,60,64,66,72,80,88,96)),
             (StartupEx,112,(0,104)),(Pi,24,(0,8,16,20)),
             (Rc,16,(0,4,8,12)),(Monitor,40,(0,4,20,36)),(Uof,12,(0,4,8)))
    need(all(C.sizeof(cls)==size and tuple(getattr(cls,n).offset for n,_ in cls._fields_)==off
             for cls,size,off in layouts))
    def bind(dll,name,rest,args):
        f=getattr(dll,name);f.restype=rest;f.argtypes=args;return f
    create_job=bind(kernel,"CreateJobObjectW",HANDLE,[PVOID,W.LPCWSTR])
    set_job=bind(kernel,"SetInformationJobObject",BOOL,[HANDLE,C.c_int,PVOID,DWORD])
    query_job=bind(kernel,"QueryInformationJobObject",BOOL,[HANDLE,C.c_int,PVOID,DWORD,C.POINTER(DWORD)])
    in_job=bind(kernel,"IsProcessInJob",BOOL,[HANDLE,HANDLE,C.POINTER(BOOL)])
    terminate_job=bind(kernel,"TerminateJobObject",BOOL,[HANDLE,DWORD])
    create_pipe=bind(kernel,"CreatePipe",BOOL,[C.POINTER(HANDLE),C.POINTER(HANDLE),C.POINTER(Security),DWORD])
    set_handle=bind(kernel,"SetHandleInformation",BOOL,[HANDLE,DWORD,DWORD])
    get_handle=bind(kernel,"GetHandleInformation",BOOL,[HANDLE,C.POINTER(DWORD)])
    file_type=bind(kernel,"GetFileType",DWORD,[HANDLE])
    read_file=bind(kernel,"ReadFile",BOOL,[HANDLE,PVOID,DWORD,C.POINTER(DWORD),PVOID])
    write_file=bind(kernel,"WriteFile",BOOL,[HANDLE,PVOID,DWORD,C.POINTER(DWORD),PVOID])
    create_file=bind(kernel,"CreateFileW",HANDLE,[W.LPCWSTR,DWORD,DWORD,PVOID,DWORD,DWORD,HANDLE])
    get_file_size=bind(kernel,"GetFileSizeEx",BOOL,[HANDLE,C.POINTER(C.c_int64)])
    set_file_pointer=bind(kernel,"SetFilePointerEx",BOOL,[HANDLE,C.c_int64,C.POINTER(C.c_int64),DWORD])
    final_path=bind(kernel,"GetFinalPathNameByHandleW",DWORD,[HANDLE,W.LPWSTR,DWORD,DWORD])
    init_attrs=bind(kernel,"InitializeProcThreadAttributeList",BOOL,[PVOID,DWORD,DWORD,C.POINTER(SIZE)])
    update_attr=bind(kernel,"UpdateProcThreadAttribute",BOOL,[PVOID,DWORD,SIZE,PVOID,SIZE,PVOID,PVOID])
    delete_attrs=bind(kernel,"DeleteProcThreadAttributeList",None,[PVOID])
    create_process=bind(kernel,"CreateProcessW",BOOL,[W.LPCWSTR,W.LPWSTR,PVOID,PVOID,BOOL,DWORD,PVOID,W.LPCWSTR,C.POINTER(StartupEx),C.POINTER(Pi)])
    resume_thread=bind(kernel,"ResumeThread",DWORD,[HANDLE])
    wait_one=bind(kernel,"WaitForSingleObject",DWORD,[HANDLE,DWORD])
    process_id=bind(kernel,"GetProcessId",DWORD,[HANDLE])
    thread_id=bind(kernel,"GetThreadId",DWORD,[HANDLE])
    get_current_tid=bind(kernel,"GetCurrentThreadId",DWORD,[])
    get_current_process=bind(kernel,"GetCurrentProcess",HANDLE,[])
    thread_process_id=bind(kernel,"GetProcessIdOfThread",DWORD,[HANDLE])
    process_times=bind(kernel,"GetProcessTimes",BOOL,[HANDLE,C.POINTER(Ft),C.POINTER(Ft),C.POINTER(Ft),C.POINTER(Ft)])
    exit_code=bind(kernel,"GetExitCodeProcess",BOOL,[HANDLE,C.POINTER(DWORD)])
    image_name=bind(kernel,"QueryFullProcessImageNameW",BOOL,[HANDLE,DWORD,W.LPWSTR,C.POINTER(DWORD)])
    windows_dir=bind(kernel,"GetWindowsDirectoryW",DWORD,[W.LPWSTR,DWORD])
    process_session=bind(kernel,"ProcessIdToSessionId",BOOL,[DWORD,C.POINTER(DWORD)])
    close_handle=bind(kernel,"CloseHandle",BOOL,[HANDLE])

    set_dpi=bind(user,"SetProcessDpiAwarenessContext",BOOL,[PVOID])
    thread_dpi=bind(user,"GetThreadDpiAwarenessContext",PVOID,[])
    process_dpi=bind(user,"GetDpiAwarenessContextForProcess",PVOID,[HANDLE])
    window_dpi=bind(user,"GetWindowDpiAwarenessContext",PVOID,[HANDLE])
    same_dpi=bind(user,"AreDpiAwarenessContextsEqual",BOOL,[PVOID,PVOID])
    window_pidtid=bind(user,"GetWindowThreadProcessId",DWORD,[HANDLE,C.POINTER(DWORD)])
    get_rect=bind(user,"GetWindowRect",BOOL,[HANDLE,C.POINTER(Rc)])
    get_client=bind(user,"GetClientRect",BOOL,[HANDLE,C.POINTER(Rc)])
    get_title=bind(user,"GetWindowTextW",C.c_int,[HANDLE,W.LPWSTR,C.c_int])
    get_class=bind(user,"GetClassNameW",C.c_int,[HANDLE,W.LPWSTR,C.c_int])
    is_visible=bind(user,"IsWindowVisible",BOOL,[HANDLE])
    is_enabled=bind(user,"IsWindowEnabled",BOOL,[HANDLE])
    is_iconic=bind(user,"IsIconic",BOOL,[HANDLE])
    is_window=bind(user,"IsWindow",BOOL,[HANDLE])
    get_ancestor=bind(user,"GetAncestor",HANDLE,[HANDLE,C.c_uint])
    get_window=bind(user,"GetWindow",HANDLE,[HANDLE,C.c_uint])
    get_dpi=bind(user,"GetDpiForWindow",C.c_uint,[HANDLE])
    monitor_from=bind(user,"MonitorFromWindow",HANDLE,[HANDLE,DWORD])
    monitor_info=bind(user,"GetMonitorInfoW",BOOL,[HANDLE,C.POINTER(Monitor)])
    get_foreground=bind(user,"GetForegroundWindow",HANDLE,[])
    open_input=bind(user,"OpenInputDesktop",HANDLE,[DWORD,BOOL,DWORD])
    close_desktop=bind(user,"CloseDesktop",BOOL,[HANDLE])
    get_thread_desktop=bind(user,"GetThreadDesktop",HANDLE,[DWORD])
    get_station=bind(user,"GetProcessWindowStation",HANDLE,[])
    get_object_info=bind(user,"GetUserObjectInformationW",BOOL,[HANDLE,C.c_int,PVOID,DWORD,C.POINTER(DWORD)])
    get_dwm=bind(dwm,"DwmGetWindowAttribute",C.c_int32,[HANDLE,DWORD,PVOID,DWORD])

    # Book owns only returned originals. No numeric value received on wire
    # is ever adopted, closed, waited or used as an input recipient.
    book={}; cleanup=0; attempted=set(); originals={}; resumed=set()
    accepted=False;stage="host_preflight";job=None;watchdog=None
    stop=threading.Event();watch_state={};deadline=time.monotonic()+HOST_SECONDS
    run=secrets.token_bytes(16);slots=set();need(any(run))
    def fresh_slot():
        s=secrets.token_bytes(32);need(any(s) and s not in slots);slots.add(s);return s
    need(_remaining_ms(deadline)>0)
    def live():
        need(_remaining_ms(deadline)>0 and not watch_state and cleanup==0)
    def adopt(name,h):
        need(name not in book and _valid_handle(h) and h not in book.values());book[name]=h;return h
    def release(name):
        nonlocal cleanup
        h=book.pop(name,None)
        if h is not None:
            try:
                if not close_handle(h):cleanup|=HOST_CLOSE
            except Exception:cleanup|=HOST_CLOSE
    def watch():
        try:
            if stop.wait(max(0,deadline-time.monotonic())):return
            watch_state["fired"]=True
            watch_state["terminated"]=bool(terminate_job(job,STAGE_C_EXPIRY))
        except Exception:
            watch_state["failed"]=True
    def assert_counts(total,active):
        info=Accounting();n=DWORD()
        need(query_job(job,1,C.byref(info),C.sizeof(info),C.byref(n)))
        need(n.value==C.sizeof(info) and info.total==total and info.active==active and info.terminated==0)
    def make_pipe(role,which,child_reads):
        nonlocal cleanup
        need(role in FIXED_ROLES and which in ("in","out","err"))
        rr=HANDLE();ww=HANDLE();sa=Security();sa.length=C.sizeof(sa);sa.inherit=True
        try:ok=create_pipe(C.byref(rr),C.byref(ww),C.byref(sa),4096)
        except Exception:cleanup|=HOST_CLOSE;raise
        if not ok:cleanup|=HOST_CLOSE;need(False)
        try:
            need(_valid_handle(rr.value) and _valid_handle(ww.value) and rr.value!=ww.value)
            child=rr.value if child_reads else ww.value
            parent=ww.value if child_reads else rr.value
            adopt((role,which,"child"),child);adopt((role,which,"host"),parent)
        except Exception:cleanup|=HOST_CLOSE;raise
        need(set_handle(parent,HANDLE_INHERIT,0))
        a=DWORD();b=DWORD()
        need(get_handle(parent,C.byref(a)) and get_handle(child,C.byref(b))
             and not a.value&HANDLE_INHERIT and b.value&HANDLE_INHERIT==HANDLE_INHERIT
             and file_type(parent)==PIPE and file_type(child)==PIPE)
    def exact_role_image(role):
        need(role in FIXED_ROLES)
        return rust_image if role==3 else marker_image
    def bytes_from_retained_image(key,path,receipt):
        h=book[key];length=C.c_int64()
        need(get_file_size(h,C.byref(length)) and length.value==receipt.size)
        # Compare actual final name of only our fixed immutable held image.
        sb=C.create_unicode_buffer(32768);n=final_path(h,sb,len(sb),0)
        need(0<n<len(sb) and n==len(sb.value))
        value=sb.value
        need(value.startswith("\\\\?\\") and os.path.normcase(value[4:])==os.path.normcase(str(path)))
        pos=C.c_int64();need(set_file_pointer(h,0,C.byref(pos),0) and pos.value==0)
        hasher=hashlib.sha256();used=0
        while used<receipt.size:
            maximum=min(1024*1024,receipt.size-used);buf=C.create_string_buffer(maximum);n=DWORD()
            need(read_file(h,buf,maximum,C.byref(n),None) and 0<n.value<=maximum)
            hasher.update(buf.raw[:n.value]);used+=n.value
        need(used==receipt.size and hasher.digest()==receipt.sha256)
        extra=C.create_string_buffer(1);n=DWORD()
        need(read_file(h,extra,1,C.byref(n),None) and n.value==0)
        need(_physical(path,True)==path)
    def hold_image(key,path,receipt):
        # The only two paths are the exact fixed images in fresh proof root.
        h=create_file(str(path),0x80000000,1,None,3,0x80,None)
        adopt(key,h);flags=DWORD();need(get_handle(h,C.byref(flags)) and not flags.value&HANDLE_INHERIT)
        bytes_from_retained_image(key,path,receipt)
    def actual_identity(role):
        p=book[(role,"process")];t=book[(role,"thread")]
        pid=process_id(p);tid=thread_id(t);c,e,k,u=Ft(),Ft(),Ft(),Ft()
        need(pid and tid and thread_process_id(t)==pid
             and process_times(p,C.byref(c),C.byref(e),C.byref(k),C.byref(u)))
        identity=Identity(pid,tid,(c.high<<32)|c.low);need(identity.valid());return identity
    def actual_image(role):
        p=book[(role,"process")];buffer=C.create_unicode_buffer(32768);n=DWORD(len(buffer))
        need(image_name(p,0,buffer,C.byref(n)) and 0<n.value<len(buffer)
             and n.value==len(buffer.value) and os.path.normcase(buffer.value)==os.path.normcase(str(exact_role_image(role))))
    def role_member(role):
        flag=BOOL();need(in_job(book[(role,"process")],job,C.byref(flag)) and flag.value)
    def role_live(role):
        live()
        need(role in originals and actual_identity(role)==originals[role]
             and wait_one(book[(role,"process")],0)==WAIT_TIMEOUT
             and wait_one(book[(role,"thread")],0)==WAIT_TIMEOUT)
        actual_image(role);role_member(role)
    def fixed_launch(role):
        # Not exposed as a generic path/argv helper. Exactly the literal
        # three roles in fixed order; no extra process on a failed attempt.
        need(role in FIXED_ROLES and role not in attempted and role==len(attempted)+1)
        for which,child_reads in (("in",True),("out",False),("err",False)):make_pipe(role,which,child_reads)
        size=SIZE();need(not init_attrs(None,2,0,C.byref(size)) and C.get_last_error()==122 and 0<size.value<=65536)
        mem=C.create_string_buffer(size.value);need(C.addressof(mem)%C.alignment(PVOID)==0)
        attrs=C.cast(mem,PVOID);initialized=False
        try:
            need(init_attrs(attrs,2,0,C.byref(size)));initialized=True
            jobs=(HANDLE*1)(job)
            child=(HANDLE*3)(*(book[(role,x,"child")] for x in ("in","out","err")))
            need(update_attr(attrs,0,0x0002000D,C.cast(jobs,PVOID),C.sizeof(jobs),None,None)
                 and update_attr(attrs,0,0x00020002,C.cast(child,PVOID),C.sizeof(child),None,None))
            startup=StartupEx();startup.info.size=C.sizeof(startup);startup.info.flags=0x100
            startup.info.stdin=child[0];startup.info.stdout=child[1];startup.info.stderr=child[2]
            startup.attributes=attrs
            image=exact_role_image(role)
            args=("--owned-marker-a" if role==1 else "--owned-marker-b-decoy" if role==2
                  else "--ignored --exact "+RUST_TEST+" --test-threads=1")
            command=C.create_unicode_buffer('"'+str(image)+'" '+args)
            win=C.create_unicode_buffer(32768);n=windows_dir(win,len(win))
            need(0<n<len(win) and n==len(win.value))
            sysroot=_physical(Path(win.value))
            env=C.create_unicode_buffer("SystemRoot="+str(sysroot)+"\0WINDIR="+str(sysroot)
                                        +"\0TEMP="+str(work)+"\0TMP="+str(work)+"\0\0")
            pi=Pi();live();attempted.add(role)
            need(create_process(str(image),command,None,None,True,
                 0x00000004|0x00080000|0x08000000|0x00000400,C.cast(env,PVOID),str(work),C.byref(startup),C.byref(pi)))
            # No adoption on false/unreturned call. On true, retain each
            # valid distinct returned original even if its peer is invalid;
            # cleanup then waits/closes known originals and refuses unknowns.
            if _valid_handle(pi.process):adopt((role,"process"),pi.process)
            if _valid_handle(pi.thread) and pi.thread!=pi.process:adopt((role,"thread"),pi.thread)
            need((role,"process") in book and (role,"thread") in book)
            original=actual_identity(role)
            need(original.pid==pi.pid and original.tid==pi.tid
                 and all(original.pid!=x.pid and original.tid!=x.tid for x in originals.values()))
            originals[role]=original
        finally:
            if initialized:delete_attrs(attrs)
        for which in ("in","out","err"):release((role,which,"child"))
        role_live(role);assert_counts(role,role)
    def resume(role):
        need(role in originals and role not in resumed)
        role_live(role);need(resume_thread(book[(role,"thread")])==1);resumed.add(role)
    def read_exact(role,which,size):
        need(role in FIXED_ROLES and which in ("out","err") and size in (160,192))
        h=book[(role,which,"host")];result=bytearray()
        while len(result)<size:
            live();maximum=size-len(result);buf=C.create_string_buffer(maximum);n=DWORD()
            need(read_file(h,buf,maximum,C.byref(n),None) and 0<n.value<=maximum)
            result.extend(buf.raw[:n.value])
        live();return bytes(result)
    def send(role,data):
        need(role in FIXED_ROLES and type(data) is bytes and len(data)==(640 if role==3 else 128))
        live();h=book[(role,"in","host")];n=DWORD();b=C.create_string_buffer(data,len(data))
        need(write_file(h,b,len(data),C.byref(n),None) and n.value==len(data));live()
    def eof(role,which):
        need(role in FIXED_ROLES and which in ("out","err"))
        live();h=book[(role,which,"host")];b=C.create_string_buffer(1);n=DWORD()
        ok=read_file(h,b,1,C.byref(n),None)
        need(not ok and C.get_last_error()==BROKEN_PIPE and n.value==0);live()
    def read_closed_libtest():
        # Output kept private and bounded; any panic, extra line, output,
        # zero-length success, unknown grammar or non-EOF refuses.
        h=book[(3,"out","host")];raw=bytearray()
        while len(raw)<=2048:
            live();maximum=2049-len(raw);b=C.create_string_buffer(maximum);n=DWORD()
            ok=read_file(h,b,maximum,C.byref(n),None)
            if not ok:
                need(C.get_last_error()==BROKEN_PIPE and n.value==0)
                break
            need(0<n.value<=maximum and len(raw)+n.value<=2048)
            raw.extend(b.raw[:n.value])
        live()
        # The actual prior verified Rust test harness format is independently
        # reviewed before activation; this strict grammar accepts just one
        # exact fixed ignored test path and successful counts.
        text=bytes(raw).replace(b"\r\n",b"\n")
        pattern=(rb"\nrunning 1 test\ntest "+re.escape(RUST_TEST.encode("ascii"))+
                 rb" \.\.\. ok\n\ntest result: ok\. 1 passed; 0 failed; 0 ignored; 0 measured; [0-9]{1,4} filtered out; finished in [0-9]{1,3}\.[0-9]{2}s\n\n?")
        need(re.fullmatch(pattern,text) is not None)
    def wait_clean(role):
        need(role in resumed and role in originals)
        live();remaining=_remaining_ms(deadline);need(remaining>0)
        need(wait_one(book[(role,"process")],remaining)==WAIT_OBJECT_0
             and wait_one(book[(role,"thread")],0)==WAIT_OBJECT_0 and actual_identity(role)==originals[role])
        rc=DWORD();need(exit_code(book[(role,"process")],C.byref(rc)) and rc.value==0);live()
    def own_session(pid):
        s=DWORD();need(process_session(pid,C.byref(s)) and s.value!=0);return s.value
    def desktop_name(h):
        need(_valid_handle(h));n=DWORD();buf=C.create_unicode_buffer(256)
        need(get_object_info(h,2,buf,C.sizeof(buf),C.byref(n))
             and 2<=n.value<=C.sizeof(buf) and n.value%2==0)
        name=buf.value;need(name and len(name)<len(buf) and n.value==(len(name)+1)*2);return name
    host_session=0;host_monitor=None;station=None
    def desktop_check(tid,pid):
        nonlocal cleanup
        # NULL lpDesktop at exact creation inherits parent's station/desktop.
        # Fixed roles have no station/desktop-changing API. Names checked in
        # same original session against actual current input desktop.
        need(own_session(pid)==host_session and station==get_station()
             and desktop_name(station)=="WinSta0")
        opened=open_input(0,False,1);need(_valid_handle(opened))
        try:
            need(desktop_name(opened)=="Default"
                 and desktop_name(get_thread_desktop(tid))=="Default"
                 and desktop_name(get_thread_desktop(get_current_tid()))=="Default")
        finally:
            try:closed=bool(close_desktop(opened))
            except Exception:cleanup|=HOST_CLOSE;raise
            if not closed:cleanup|=HOST_CLOSE;need(False)
    def contains(a,b):
        return rect(a) and rect(b) and a[0]<=b[0] and a[1]<=b[1] and b[2]<=a[2] and b[3]<=a[3]
    def disjoint(a,b):
        return a[2]<=b[0] or b[2]<=a[0] or a[3]<=b[1] or b[3]<=a[1]
    def exact_owned_window(role,own_hwnd,native_tid,title,expected_class=None):
        # Untrusted wire HWND is only a candidate scalar. Query PID/TID
        # first, match actual independently held original before any other
        # property. Never open, close, select, activate or click a window here.
        nonlocal host_monitor
        role_live(role);need(hwnd(own_hwnd));pid=DWORD()
        tid=window_pidtid(own_hwnd,C.byref(pid))
        need(tid==native_tid and pid.value==originals[role].pid
             and (role==3 or tid==originals[role].tid))
        desktop_check(tid,pid.value)
        need(get_ancestor(own_hwnd,2)==own_hwnd and not get_window(own_hwnd,4)
             and is_visible(own_hwnd) and is_enabled(own_hwnd) and not is_iconic(own_hwnd)
             and same_dpi(thread_dpi(),PMV2) and same_dpi(window_dpi(own_hwnd),PMV2)
             and same_dpi(process_dpi(book[(role,"process")]),PMV2))
        cloaked=DWORD();need(get_dwm(own_hwnd,14,C.byref(cloaked),C.sizeof(cloaked))==0 and cloaked.value==0)
        tb=C.create_unicode_buffer(128);cn=C.create_unicode_buffer(128)
        need(get_title(own_hwnd,tb,len(tb))==len(title) and tb.value==title)
        n=get_class(own_hwnd,cn,len(cn));cls=cn.value
        need(0<n<len(cn)-1 and n==len(cls) and re.fullmatch(r"[A-Za-z0-9._#-]{1,127}",cls))
        if expected_class is not None:need(cls==expected_class)
        elif role in (1,2):need(cls.startswith("WindowsForms10.Window."))
        outer=Rc();client=Rc();need(get_rect(own_hwnd,C.byref(outer)) and get_client(own_hwnd,C.byref(client)))
        outer=outer.value();client=client.value();need(rect(outer) and rect(client))
        monitor=monitor_from(own_hwnd,0);need(_valid_handle(monitor));mi=Monitor();mi.size=C.sizeof(mi)
        need(monitor_info(monitor,C.byref(mi)) and contains(mi.monitor.value(),outer))
        if host_monitor is None:host_monitor=(monitor,mi.monitor.value())
        else:need(host_monitor==(monitor,mi.monitor.value()))
        dpi=get_dpi(own_hwnd);need(48<=dpi<=768)
        # Recheck candidate against original before returning scalar receipt.
        role_live(role);pid=DWORD();need(window_pidtid(own_hwnd,C.byref(pid))==tid and pid.value==originals[role].pid)
        return outer,client,dpi,cls
    def attest_marker(role,body,prior):
        title=TITLE_A if role==1 else TITLE_B
        outer,client,dpi,cls=exact_owned_window(role,body.own_hwnd,body.identity.tid,title,
                                               None if prior is None else prior.actual_class)
        need(outer==body.outer and client==body.client and dpi==body.dpi and body.session==host_session
             and outer[:2]==((24,24) if role==1 else (24,560)))
        actual=AttestedMarker(body,marker_compiler_receipt.sha256,cls);need(actual.valid())
        if prior is not None:need(actual==prior)
        return actual
    def ask_marker(role,phase,prior=None):
        need(role in (1,2))
        slot=fresh_slot()
        cmd=marker_command(role,phase,run,slot,marker_compiler_receipt.sha256,originals[role],
                           0 if prior is None else prior.body.own_hwnd)
        send(role,cmd)
        if phase==1:resume(role)
        if phase==5:release((role,"in","host"));live()
        raw=read_exact(role,"out",192)
        body=marker_receipt(raw,role,phase,run,slot,marker_compiler_receipt.sha256,originals[role],
                            None if prior is None else prior.body)
        # At close phase the exact owned STA verified paint immediately
        # before its own close and wrote the fixed receipt; handle may now
        # disappear. Later independent original exit + EOF + no window.
        return prior if phase==5 else attest_marker(role,body,prior)
    try:
        stage="host_preflight"
        need(any(run))
        if not same_dpi(thread_dpi(),PMV2):need(set_dpi(PMV2))
        need(same_dpi(thread_dpi(),PMV2) and same_dpi(process_dpi(get_current_process()),PMV2))
        host_session=own_session(os.getpid());station=get_station();need(_valid_handle(station))
        flags=Uof();n=DWORD()
        need(get_object_info(station,1,C.byref(flags),C.sizeof(flags),C.byref(n))
             and n.value==C.sizeof(flags) and flags.flags&1)
        desktop_check(get_current_tid(),os.getpid())
        stage="held_fixed_images"
        hold_image("marker-image",marker_image,marker_compiler_receipt)
        hold_image("rust-image",rust_image,rust_compiler_receipt)
        live()
        stage="host_job"
        job=adopt("job",create_job(None,None));flags=DWORD()
        need(get_handle(job,C.byref(flags)) and not flags.value&HANDLE_INHERIT)
        limits=Extended();limits.basic.flags=JOB_LIMIT_FLAGS;limits.basic.activeLimit=3
        need(set_job(job,9,C.byref(limits),C.sizeof(limits)))
        confirmed=Extended();n=DWORD()
        need(query_job(job,9,C.byref(confirmed),C.sizeof(confirmed),C.byref(n))
             and n.value==C.sizeof(confirmed) and confirmed.basic.flags==JOB_LIMIT_FLAGS and confirmed.basic.activeLimit==3)
        assert_counts(0,0);watchdog=threading.Thread(target=watch,daemon=True);watchdog.start();live()
        stage="three_suspended_originals"
        for role in FIXED_ROLES:fixed_launch(role)
        for role in FIXED_ROLES:role_live(role)
        assert_counts(3,3)
        # Separate outer supervisor independently checks its exact own four
        # live PID membership while all three original roles remain
        # CREATE_SUSPENDED. No marker or Rust role has resumed here.
        stage="outer_membership_barrier"
        confirm_three_suspended_originals(tuple(
            OuterOriginal(originals[role].pid,originals[role].tid,originals[role].birth)
            for role in FIXED_ROLES))
        live();need(not resumed)
        for role in FIXED_ROLES:role_live(role)
        assert_counts(3,3)
        stage="owned_marker_first_paint"
        a=ask_marker(1,1);b=ask_marker(2,1);need(disjoint(a.body.outer,b.body.outer))
        role_live(1);role_live(2);role_live(3);assert_counts(3,3)
        stage="rust_init"
        slot=fresh_slot()
        resume(3)
        send(3,host_reply(1,run,slot,bytes(32),rust_compiler_receipt.sha256,originals[3],0,a,b))
        owner=None;owner_outer=None
        for phase,stage_name in ((2,"pre_picker"),(3,"pre_capture"),(4,"post_capture"),(5,"finish_owner")):
            stage=stage_name
            req=rust_request(read_exact(3,"err",160),phase,run,slot,rust_compiler_receipt.sha256,originals[3],a,b,owner)
            if phase!=5:
                outer,client,dpi,cls=exact_owned_window(3,req.owner_hwnd,req.owner_tid,OWNER_TITLE,OWNER_CLASS)
                need(outer==(960,24,1580,424) and get_foreground()==req.owner_hwnd
                     and disjoint(outer,a.body.outer) and disjoint(outer,b.body.outer))
                if owner_outer is None:owner_outer=outer
                else:need(outer==owner_outer)
                # Each phase obtains fresh same-epoch own paint from BOTH
                # already held exact original marker processes.
                a=ask_marker(1,phase,a);b=ask_marker(2,phase,b)
                # Recheck actual owner after marker wait, before returning
                # the host phase proof to the consuming Rust caller.
                outer2,client2,dpi2,cls2=exact_owned_window(3,req.owner_hwnd,req.owner_tid,OWNER_TITLE,OWNER_CLASS)
                need((outer2,client2,dpi2,cls2)==(outer,client,dpi,cls)
                     and get_foreground()==req.owner_hwnd and disjoint(a.body.outer,b.body.outer))
            else:
                # Only compare original scalar from exact prior phase.
                # No query of class, title, PID or replacement if it exists.
                need(owner is not None and req==owner and not is_window(req.owner_hwnd))
            owner=req;old=slot;slot=fresh_slot()
            for role in FIXED_ROLES:role_live(role)
            assert_counts(3,3)
            send(3,host_reply(phase,run,slot,old,rust_compiler_receipt.sha256,originals[3],owner.owner_tid,a,b))
        release((3,"in","host"));live()
        stage="rust_original_exit"
        wait_clean(3);eof(3,"err");read_closed_libtest();need(owner is not None and not is_window(owner.owner_hwnd))
        assert_counts(3,2)
        stage="marker_original_self_close"
        for role,prior in ((1,a),(2,b)):
            role_live(role);attest_marker(role,prior.body,prior)
            ask_marker(role,5,prior);wait_clean(role);eof(role,"out");eof(role,"err")
            need(not is_window(prior.body.own_hwnd));assert_counts(3,1 if role==1 else 0)
        stage="final_current_and_cleanup"
        bytes_from_retained_image("marker-image",marker_image,marker_compiler_receipt)
        bytes_from_retained_image("rust-image",rust_image,rust_compiler_receipt)
        assert_counts(3,0);live();stop.set();watchdog.join(CLEANUP_SECONDS)
        need(not watchdog.is_alive() and not watch_state and time.monotonic()<deadline)
        accepted=True
    except Exception:
        accepted=False
    finally:
        stop.set()
        if watchdog is not None:
            try:
                watchdog.join(CLEANUP_SECONDS)
                if watchdog.is_alive():cleanup|=HOST_WATCH
            except Exception:cleanup|=HOST_WATCH
        if not accepted and _valid_handle(job):
            # If the independent watcher has not returned, do not race its
            # still-borrowed original job handle. Outer containment must
            # terminate/retire this checker; the result stays uncertain.
            watcher_joined=watchdog is None or not watchdog.is_alive()
            if watcher_joined:
                try:
                    if not terminate_job(job,STAGE_C_CLEANUP):cleanup|=HOST_JOB
                except Exception:cleanup|=HOST_JOB
            else:cleanup|=HOST_JOB
            if set(originals)!=attempted:cleanup|=HOST_LAUNCH
            cd=time.monotonic()+CLEANUP_SECONDS
            for role in FIXED_ROLES:
                for kind,mask in (("process",HOST_PROCESS),("thread",HOST_THREAD)):
                    h=book.get((role,kind))
                    if h is not None:
                        try:
                            if wait_one(h,_remaining_ms(cd))!=WAIT_OBJECT_0:cleanup|=mask
                        except Exception:cleanup|=mask
            if watcher_joined and set(originals)==attempted:
                try:assert_counts(len(originals),0)
                except Exception:cleanup|=HOST_COUNTS
            else:cleanup|=HOST_COUNTS
        # All synchronous reads/writes occur on this owning host thread;
        # if blocked, independent watcher + hard hosted step ends the job.
        # Unknown unreturned launch or failed close is typed uncertainty.
        for role in FIXED_ROLES:
            for which in ("in","out","err"):
                release((role,which,"child"));release((role,which,"host"))
            release((role,"thread"));release((role,"process"))
        release("rust-image");release("marker-image")
        if watchdog is None or not watchdog.is_alive():release("job")
        if book:cleanup|=HOST_CLOSE
    # Cleanup remains mandatory even after expiry. A late final close
    # cannot turn the previous in-deadline stage into a positive role result.
    return FixedHostOutcome(bool(accepted and cleanup==0 and
        time.monotonic()<deadline and not watch_state),stage,cleanup)
