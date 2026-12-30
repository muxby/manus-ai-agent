"""HELD Stage C fixed zero-role preflight localization host. NOT FOR EXECUTION.

Only the exact separately sealed diagnostic checker may call the passive
preflight below. This variant has no role launcher or role I/O, no role
thread-start, window selection, capture, input, action approval, positive
terminal or generic process interface. It retains the original two fixed
image holds and empty inner job preflight. Every outcome refuses.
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

from owned_stage_c_outer_wire import need
from owned_stage_c_outer_child import confirm_fixed_localization_checkpoint

MARKER_NAME = "owned-marker-stage-c.exe"
RUST_NAME = "owned-stagec-rust.exe"
HOST_SECONDS = 45
CLEANUP_SECONDS = 2
JOB_LIMIT_FLAGS = 0x2000 | 0x0008
STAGE_C_EXPIRY = 0xB401
STAGE_C_CLEANUP = 0xB402
HANDLE_INHERIT = 1
PMV2 = -4

# Same closed cleanup categories; no role handles exist in this variant.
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
    """Held zero-role preflight. No caller-supplied image/argument/target/handle.

    Only exact separately reviewed checker may invoke this private function
    after source, PE, compiler, private inventory and immutable-copy checks.
    This held diagnostic can only refuse; no role creation is present.
    """
    global _HOST_ATTEMPTED
    need(not _HOST_ATTEMPTED)
    _HOST_ATTEMPTED=True # zero-role host cannot be retried after refusal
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
    # Same originally held prelaunch DLL load. No DWM window API is
    # bound or called in this variant; retaining the load avoids silently
    # removing that existing pre-A initialization when localizing.
    dwm = C.WinDLL("dwmapi.dll", use_last_error=True, winmode=0x00000800)
    HANDLE=W.HANDLE;DWORD=W.DWORD;BOOL=W.BOOL;SIZE=C.c_size_t;PVOID=C.c_void_p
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
    class Uof(C.Structure):
        _fields_=[("inherit",BOOL),("reserved",BOOL),("flags",DWORD)]
    layouts=((Basic,64,(0,8,16,24,32,40,48,56,60)),
             (Io,48,(0,8,16,24,32,40)),(Extended,144,(0,64,112,120,128,136)),
             (Accounting,48,(0,8,16,24,32,36,40,44)),
             (Uof,12,(0,4,8)))
    need(all(C.sizeof(cls)==size and tuple(getattr(cls,n).offset for n,_ in cls._fields_)==off
             for cls,size,off in layouts))
    def bind(dll,name,rest,args):
        f=getattr(dll,name);f.restype=rest;f.argtypes=args;return f
    create_job=bind(kernel,"CreateJobObjectW",HANDLE,[PVOID,W.LPCWSTR])
    set_job=bind(kernel,"SetInformationJobObject",BOOL,[HANDLE,C.c_int,PVOID,DWORD])
    query_job=bind(kernel,"QueryInformationJobObject",BOOL,[HANDLE,C.c_int,PVOID,DWORD,C.POINTER(DWORD)])
    terminate_job=bind(kernel,"TerminateJobObject",BOOL,[HANDLE,DWORD])
    get_handle=bind(kernel,"GetHandleInformation",BOOL,[HANDLE,C.POINTER(DWORD)])
    file_type=bind(kernel,"GetFileType",DWORD,[HANDLE])
    read_file=bind(kernel,"ReadFile",BOOL,[HANDLE,PVOID,DWORD,C.POINTER(DWORD),PVOID])
    create_file=bind(kernel,"CreateFileW",HANDLE,[W.LPCWSTR,DWORD,DWORD,PVOID,DWORD,DWORD,HANDLE])
    get_file_size=bind(kernel,"GetFileSizeEx",BOOL,[HANDLE,C.POINTER(C.c_int64)])
    set_file_pointer=bind(kernel,"SetFilePointerEx",BOOL,[HANDLE,C.c_int64,C.POINTER(C.c_int64),DWORD])
    final_path=bind(kernel,"GetFinalPathNameByHandleW",DWORD,[HANDLE,W.LPWSTR,DWORD,DWORD])
    get_current_tid=bind(kernel,"GetCurrentThreadId",DWORD,[])
    get_current_process=bind(kernel,"GetCurrentProcess",HANDLE,[])
    process_session=bind(kernel,"ProcessIdToSessionId",BOOL,[DWORD,C.POINTER(DWORD)])
    close_handle=bind(kernel,"CloseHandle",BOOL,[HANDLE])

    set_dpi=bind(user,"SetProcessDpiAwarenessContext",BOOL,[PVOID])
    thread_dpi=bind(user,"GetThreadDpiAwarenessContext",PVOID,[])
    process_dpi=bind(user,"GetDpiAwarenessContextForProcess",PVOID,[HANDLE])
    same_dpi=bind(user,"AreDpiAwarenessContextsEqual",BOOL,[PVOID,PVOID])
    open_input=bind(user,"OpenInputDesktop",HANDLE,[DWORD,BOOL,DWORD])
    close_desktop=bind(user,"CloseDesktop",BOOL,[HANDLE])
    get_thread_desktop=bind(user,"GetThreadDesktop",HANDLE,[DWORD])
    get_station=bind(user,"GetProcessWindowStation",HANDLE,[])
    get_object_info=bind(user,"GetUserObjectInformationW",BOOL,[HANDLE,C.c_int,PVOID,DWORD,C.POINTER(DWORD)])

    # Book owns only the two fixed held images and private empty job.
    # No numeric value received on wire is adopted or closed.
    book={}; cleanup=0
    stage="host_preflight";job=None;watchdog=None
    stop=threading.Event();watch_state={};deadline=time.monotonic()+HOST_SECONDS
    run=secrets.token_bytes(16);need(any(run))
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
    def own_session(pid):
        s=DWORD();need(process_session(pid,C.byref(s)) and s.value!=0);return s.value
    def desktop_name(h):
        need(_valid_handle(h));n=DWORD();buf=C.create_unicode_buffer(256)
        need(get_object_info(h,2,buf,C.sizeof(buf),C.byref(n))
             and 2<=n.value<=C.sizeof(buf) and n.value%2==0)
        name=buf.value;need(name and len(name)<len(buf) and n.value==(len(name)+1)*2);return name
    host_session=0;station=None
    def desktop_check(tid,pid):
        nonlocal cleanup
        # Same originally held passive own session/station/desktop checks.
        # No role process or window is created by this variant.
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
    def checkpoint(phase):
        # No role identities or handles occur in this six-group domain.
        need(type(phase) is int and phase in (3,4,5,6))
        live()
        if phase in (3,4):
            need(job is None and not book)
        elif phase==5:
            need(job is None and set(book)=={"marker-image","rust-image"})
        else:
            need(_valid_handle(job) and set(book)=={"marker-image","rust-image","job"})
            assert_counts(0,0);live()
        confirm_fixed_localization_checkpoint(phase,())
        # Final no-continuation is unconditional even if child returns.
        need(phase<6)
        live()
    try:
        # Native bindings and original inner clock/entropy are initialized
        # at their original source point. This phase is before host DPI.
        stage="checkpoint_native_setup"
        checkpoint(3)
        stage="host_preflight"
        need(any(run))
        if not same_dpi(thread_dpi(),PMV2):need(set_dpi(PMV2))
        need(same_dpi(thread_dpi(),PMV2) and same_dpi(process_dpi(get_current_process()),PMV2))
        host_session=own_session(os.getpid());station=get_station();need(_valid_handle(station))
        flags=Uof();n=DWORD()
        need(get_object_info(station,1,C.byref(flags),C.sizeof(flags),C.byref(n))
             and n.value==C.sizeof(flags) and flags.flags&1)
        desktop_check(get_current_tid(),os.getpid())
        stage="checkpoint_host_desktop"
        checkpoint(4)
        stage="held_fixed_images"
        hold_image("marker-image",marker_image,marker_compiler_receipt)
        hold_image("rust-image",rust_image,rust_compiler_receipt)
        live()
        stage="checkpoint_held_images"
        checkpoint(5)
        stage="host_job"
        job=adopt("job",create_job(None,None));flags=DWORD()
        need(get_handle(job,C.byref(flags)) and not flags.value&HANDLE_INHERIT)
        limits=Extended();limits.basic.flags=JOB_LIMIT_FLAGS;limits.basic.activeLimit=3
        need(set_job(job,9,C.byref(limits),C.sizeof(limits)))
        confirmed=Extended();n=DWORD()
        need(query_job(job,9,C.byref(confirmed),C.sizeof(confirmed),C.byref(n))
             and n.value==C.sizeof(confirmed) and confirmed.basic.flags==JOB_LIMIT_FLAGS and confirmed.basic.activeLimit==3)
        assert_counts(0,0);watchdog=threading.Thread(target=watch,daemon=True);watchdog.start();live()
        stage="checkpoint_empty_job"
        checkpoint(6)
        need(False)
    except Exception:
        pass
    finally:
        stop.set()
        if watchdog is not None:
            try:
                watchdog.join(CLEANUP_SECONDS)
                if watchdog.is_alive():cleanup|=HOST_WATCH
            except Exception:cleanup|=HOST_WATCH
        if _valid_handle(job):
            # If the independent watcher has not returned, do not race its
            # still-borrowed original job handle. Outer containment must
            # terminate/retire this checker; the result stays uncertain.
            watcher_joined=watchdog is None or not watchdog.is_alive()
            if watcher_joined:
                try:
                    if not terminate_job(job,STAGE_C_CLEANUP):cleanup|=HOST_JOB
                except Exception:cleanup|=HOST_JOB
            else:cleanup|=HOST_JOB
            # No role process/thread/pipe handle can exist in this variant.
            # Keep the original empty-job accounting proof and hard cleanup.
            cd=time.monotonic()+CLEANUP_SECONDS
            if watcher_joined:
                try:assert_counts(0,0)
                except Exception:cleanup|=HOST_COUNTS
            else:cleanup|=HOST_COUNTS
        release("rust-image");release("marker-image")
        if watchdog is None or not watchdog.is_alive():release("job")
        if book:cleanup|=HOST_CLOSE
    # Exact diagnostic counts or complete cleanup never create acceptance.
    return FixedHostOutcome(False,stage,cleanup)
