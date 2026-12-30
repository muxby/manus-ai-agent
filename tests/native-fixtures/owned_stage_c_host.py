"""HELD Stage C fixed no-resume phase localization host. NOT FOR EXECUTION.

Only the exact separately sealed diagnostic checker may call the fixed
three-original, two-image suspended launcher below. There is no role
thread-start, role I/O, window selection, capture, input, action approval,
positive terminal or generic process interface. The parent may permit only
the next fixed suspended creation at its bounded diagnostic checkpoint.
All outcomes refuse and retire this owned job; no product acceptance.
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

from owned_stage_c_outer_wire import Original, need
from owned_stage_c_outer_child import confirm_fixed_localization_checkpoint

MARKER_NAME = "owned-marker-stage-c.exe"
RUST_NAME = "owned-stagec-rust.exe"
RUST_TEST = "owned_gui_caller::fixed_host_owned_window_capture"
FIXED_ROLES = (1, 2, 3)
HOST_SECONDS = 45
CLEANUP_SECONDS = 2
JOB_LIMIT_FLAGS = 0x2000 | 0x0008
STAGE_C_EXPIRY = 0xB401
STAGE_C_CLEANUP = 0xB402
HANDLE_INHERIT = 1
WAIT_OBJECT_0 = 0
WAIT_TIMEOUT = 258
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
    """Held no-resume orchestrator. No caller-supplied image/argument/target/handle.

    Only exact separately reviewed checker may invoke this private function
    after source, PE, compiler, private inventory and immutable-copy checks.
    This held diagnostic can only refuse; no role thread-start is present.
    """
    global _HOST_ATTEMPTED
    need(not _HOST_ATTEMPTED)
    _HOST_ATTEMPTED=True # no-resume host cannot be retried after refusal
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
    class Uof(C.Structure):
        _fields_=[("inherit",BOOL),("reserved",BOOL),("flags",DWORD)]
    layouts=((Ft,8,(0,4)),(Security,24,(0,8,16)),(Basic,64,(0,8,16,24,32,40,48,56,60)),
             (Io,48,(0,8,16,24,32,40)),(Extended,144,(0,64,112,120,128,136)),
             (Accounting,48,(0,8,16,24,32,36,40,44)),
             (Startup,104,(0,8,16,24,32,36,40,44,48,52,56,60,64,66,72,80,88,96)),
             (StartupEx,112,(0,104)),(Pi,24,(0,8,16,20)),
             (Uof,12,(0,4,8)))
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
    create_file=bind(kernel,"CreateFileW",HANDLE,[W.LPCWSTR,DWORD,DWORD,PVOID,DWORD,DWORD,HANDLE])
    get_file_size=bind(kernel,"GetFileSizeEx",BOOL,[HANDLE,C.POINTER(C.c_int64)])
    set_file_pointer=bind(kernel,"SetFilePointerEx",BOOL,[HANDLE,C.c_int64,C.POINTER(C.c_int64),DWORD])
    final_path=bind(kernel,"GetFinalPathNameByHandleW",DWORD,[HANDLE,W.LPWSTR,DWORD,DWORD])
    init_attrs=bind(kernel,"InitializeProcThreadAttributeList",BOOL,[PVOID,DWORD,DWORD,C.POINTER(SIZE)])
    update_attr=bind(kernel,"UpdateProcThreadAttribute",BOOL,[PVOID,DWORD,SIZE,PVOID,SIZE,PVOID,PVOID])
    delete_attrs=bind(kernel,"DeleteProcThreadAttributeList",None,[PVOID])
    create_process=bind(kernel,"CreateProcessW",BOOL,[W.LPCWSTR,W.LPWSTR,PVOID,PVOID,BOOL,DWORD,PVOID,W.LPCWSTR,C.POINTER(StartupEx),C.POINTER(Pi)])
    wait_one=bind(kernel,"WaitForSingleObject",DWORD,[HANDLE,DWORD])
    process_id=bind(kernel,"GetProcessId",DWORD,[HANDLE])
    thread_id=bind(kernel,"GetThreadId",DWORD,[HANDLE])
    get_current_tid=bind(kernel,"GetCurrentThreadId",DWORD,[])
    get_current_process=bind(kernel,"GetCurrentProcess",HANDLE,[])
    thread_process_id=bind(kernel,"GetProcessIdOfThread",DWORD,[HANDLE])
    process_times=bind(kernel,"GetProcessTimes",BOOL,[HANDLE,C.POINTER(Ft),C.POINTER(Ft),C.POINTER(Ft),C.POINTER(Ft)])
    image_name=bind(kernel,"QueryFullProcessImageNameW",BOOL,[HANDLE,DWORD,W.LPWSTR,C.POINTER(DWORD)])
    windows_dir=bind(kernel,"GetWindowsDirectoryW",DWORD,[W.LPWSTR,DWORD])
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

    # Book owns only returned originals. No numeric value received on wire
    # is ever adopted, closed, waited or used as an input recipient.
    book={}; cleanup=0; attempted=set(); originals={}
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
        identity=Original(pid,tid,(c.high<<32)|c.low);need(identity.valid());return identity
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
    def prefix_live(phase):
        # Fixed phase ordinals are source-only: 1 empty, 2 A, 3 A/B,
        # 4 A/B/Rust. The original same-job/handle checks are repeated
        # around the new paused checkpoint, never on an unknown member.
        need(type(phase) is int and 1<=phase<=4)
        known=FIXED_ROLES[:phase-1]
        need(set(originals)==attempted==set(known))
        live()
        for role in known:role_live(role)
        assert_counts(len(known),len(known));live()
        return tuple(originals[role] for role in known)
    def checkpoint(phase):
        prefix=prefix_live(phase)
        confirm_fixed_localization_checkpoint(phase,prefix)
        # Final checkpoint cannot return a continuation. This hard stop
        # remains even if the separately pinned child were to return.
        need(phase<4)
        need(prefix_live(phase)==prefix)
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
        stage="checkpoint_pre_a"
        checkpoint(1)
        for role in FIXED_ROLES:
            stage=("launch_a","launch_b","launch_rust")[role-1]
            fixed_launch(role)
            stage=("checkpoint_after_a","checkpoint_after_b","checkpoint_after_rust")[role-1]
            checkpoint(role+1)
        # There is no successful exit, no role thread-start, no role pipe
        # read/write, and no original action receipt anywhere below.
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
        # Synchronous fixed phase waits are on this owning host thread;
        # if blocked, independent watchers + hard hosted step end the job.
        # Unknown unreturned launch or failed close is typed uncertainty.
        for role in FIXED_ROLES:
            for which in ("in","out","err"):
                release((role,which,"child"));release((role,which,"host"))
            release((role,"thread"));release((role,"process"))
        release("rust-image");release("marker-image")
        if watchdog is None or not watchdog.is_alive():release("job")
        if book:cleanup|=HOST_CLOSE
    # Even exact checkpoint counts or complete cleanup cannot turn this
    # diagnostic into positive native execution or product evidence.
    return FixedHostOutcome(False,stage,cleanup)
