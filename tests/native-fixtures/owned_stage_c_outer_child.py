"""HELD one-sample standalone original-checker startup comparator.

SOURCE ONLY; NOT FOR EXECUTION until exact separately reviewed diagnostic.
This fixed child reads only its own interpreter, script, full checker and
parent-envelope digests. No full checker or staged module is loaded.
No subprocess, role, host, window, capture, input or continuation.
"""
import sys

def need(v):
    if not v:
        raise ValueError("fixed startup refused")

def _lexical_key(p):
    # Drive-rooted Windows paths only. Same fixed hosted checkout/temporary
    # roots, never device, UNC, relative, ADS or dot-traversal names.
    need(type(p) is str and "\0" not in p and len(p)>=3)
    q=p.replace("/","\\")
    tail=q[3:].rstrip("\\")
    parts=tail.split("\\") if tail else ()
    need(q[0] in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
         and q[1:3]==":\\" and ":" not in q[2:]
         and all(x and x not in (".","..") and not x.endswith(("."," ")) for x in parts))
    return q.rstrip("\\").casefold()

def _outside(p,roots):
    k=_lexical_key(p)
    return all(k!=r and not k.startswith(r+"\\") for r in roots)

def _early_final(p,allow_missing_zip=False):
    # Builtin Windows CPython final-path primitive (also used by ntpath's
    # realpath) before any non-builtin import. Only the usual absent
    # pythonXY.zip stdlib slot may resolve its existing parent instead.
    _lexical_key(p)
    q=p.replace("/","\\")
    tail=""
    try:
        final=nt._getfinalpathname(q)
    except FileNotFoundError:
        parent,sep,leaf=q.rpartition("\\")
        need(allow_missing_zip and bool(sep) and leaf.casefold()==
             "python"+str(sys.version_info.major)+str(sys.version_info.minor)+".zip")
        if len(parent)==2 and parent[1]==":":parent+="\\"
        _lexical_key(parent)
        final=nt._getfinalpathname(parent)
        tail="\\"+leaf
    need(type(final) is str and final.startswith("\\\\?\\"))
    final=final[4:]
    _lexical_key(final)
    resolved=final.rstrip("\\")+tail if tail else final
    _lexical_key(resolved)
    return resolved

def _early_paths(cwd):
    # Check lexical and physical aliases before any non-builtin imports.
    # -I -S already excludes script dir, cwd, PYTHONPATH and site hooks.
    # Treat every unexpected, unresolved or staged path as refusal.
    need(len(sys.argv)==4 and sys.argv[2]=="startup-child"
         and type(sys.path) is list and 0<len(sys.path)<=16)
    values=(sys.argv[1],sys.argv[3],cwd)
    roots=tuple(_lexical_key(p) for p in values)+tuple(
        _lexical_key(_early_final(p)) for p in values)
    need(all(_outside(p,roots) and _outside(_early_final(p,True),roots)
             for p in sys.path))
    return tuple(sys.path)

def _flags():
    need(sys.platform=="win32" and sys.getwindowsversion().build>=26100
         and sys.version_info>=(3,10) and sys.flags.isolated==1
         and sys.flags.no_site==1 and sys.dont_write_bytecode
         and "nt" in sys.builtin_module_names)

# No fixed staged module or parent checker is imported. Only exact
# standalone __main__ entry ever reaches the native-own primitives.
if __name__!="__main__":
    raise SystemExit(1)
try:
    _flags()
    import nt
    need(nt.__spec__.origin=="built-in")
    early_cwd=nt.getcwd()
    early_paths=_early_paths(early_cwd)
    import os
    import stat
    import time
    import struct
    import hashlib
    import ctypes as C
    from ctypes import wintypes as W
except BaseException:
    raise SystemExit(1) from None

FRAME=256
OUTER_NS=75_000_000_000
COMMIT=0x3543534D
STD_IDS=(0xfffffff6,0xfffffff5,0xfffffff4)
FIXED_MODULES=("owned_stage_c_outer_wire","owned_stage_c_outer_supervisor",
               "owned_stage_c_outer_child","owned_stage_c_host",
               "owned_stage_c_wire","owned_stage_c_compile_check")

def _u32(v):
    return type(v) is int and 0<v<1<<32

def _u64(v):
    return type(v) is int and 0<v<1<<64

def _seal(v,n):
    return type(v) is bytes and len(v)==n and any(v)

def _own_valid(v):
    return type(v) is tuple and len(v)==3 and _u32(v[0]) and _u32(v[1]) and _u64(v[2])

def _before(absolute,now):
    need(_u64(absolute) and _u64(now) and 0<absolute-now<=OUTER_NS)

def _frame(magic,run,slot,python,checker,parent,bootstrap,own,absolute):
    # Independently canonical counterpart of the exact parent's MNSC5 wire.
    need(type(magic) is bytes and magic in (b"MNSC5INI",b"MNSC5PHS")
         and _seal(run,16) and _seal(slot,32)
         and all(_seal(x,32) for x in (python,checker,parent,bootstrap))
         and _own_valid(own) and _u64(absolute))
    phase=0 if magic==b"MNSC5INI" else 1
    b=bytearray(FRAME)
    b[:8]=magic
    struct.pack_into("<HBBB",b,8,1,5,phase,phase)
    b[16:32],b[32:64]=run,slot
    b[64:96],b[96:128],b[128:160]=python,checker,parent
    struct.pack_into("<IIQQ",b,160,*own,absolute)
    b[184:216]=bootstrap
    struct.pack_into("<I",b,248,COMMIT)
    return bytes(b)

def _parse_init(raw,python,checker,parent,bootstrap,own,now):
    need(type(raw) is bytes and len(raw)==FRAME)
    pid,tid,birth,absolute=struct.unpack_from("<IIQQ",raw,160)
    run,slot=raw[16:32],raw[32:64]
    need((pid,tid,birth)==own and raw==_frame(b"MNSC5INI",run,slot,
             python,checker,parent,bootstrap,own,absolute))
    _before(absolute,now)
    return run,slot,absolute

def _physical(value,file=False):
    # Same strict physical path contract as the parent/checker Path helper,
    # without loading pathlib: realpath(strict=True) and lstat of the
    # exact leaf plus every ancestor, rejecting every reparse/symlink.
    _lexical_key(value)
    need(os.path.isabs(value) and os.path.normpath(value)==value
         and os.path.realpath(value,strict=True)==value)
    p=value;leaf=True
    while True:
        s=os.lstat(p)
        need(not stat.S_ISLNK(s.st_mode)
             and not (getattr(s,"st_file_attributes",0)&0x400)
             and (stat.S_ISREG(s.st_mode) if file and leaf else stat.S_ISDIR(s.st_mode)))
        parent=os.path.dirname(p)
        if parent==p:
            break
        need(bool(parent) and len(parent)<len(p))
        p=parent;leaf=False
    return value

def _identity(s):
    return (s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns)

def _stable_digest(path,maximum,single=False):
    path=_physical(path,True);before=os.stat(path)
    need(type(maximum) is int and 0<before.st_size<=maximum
         and (not single or before.st_nlink==1))
    h=hashlib.sha256();used=0
    with open(path,"rb") as f:
        start=os.fstat(f.fileno())
        need(_identity(start)==_identity(before) and (not single or start.st_nlink==1))
        for block in iter(lambda:f.read(1024*1024),b""):
            used+=len(block);need(used<=maximum);h.update(block)
        end=os.fstat(f.fileno())
        need(_identity(end)==_identity(before) and (not single or end.st_nlink==1))
    after=os.stat(_physical(path,True))
    need(used==before.st_size and _identity(after)==_identity(before)
         and (not single or after.st_nlink==1))
    return h.digest(),_identity(after)

def _named_root(value,temp,prefix):
    path=_physical(value)
    name=os.path.basename(path)
    tail=name[len(prefix):]
    need(os.path.dirname(path)==temp and name.startswith(prefix) and bool(tail)
         and all(c in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789" for c in tail))
    return path

def _fixed_paths():
    # No arbitrary path selector. All four read slots have fixed names,
    # and the only variable roots were already exact in the trusted parent.
    need(os.name=="nt" and os.getcwd()==early_cwd
         and os.environ.get("RUNNER_ENVIRONMENT")=="github-hosted"
         and os.environ.get("RUNNER_OS")=="Windows"
         and os.environ.get("GITHUB_EVENT_NAME")=="pull_request"
         and os.environ.get("GITHUB_REPOSITORY")=="muxby/manus-ai-agent")
    temp=_physical(os.environ["RUNNER_TEMP"]);repo=_physical(early_cwd)
    need(_physical(os.environ["GITHUB_WORKSPACE"])==repo)
    proof=_named_root(sys.argv[1],temp,"wgc-stage-c-role-compile.")
    owned=_named_root(sys.argv[3],temp,"wgc-stage-c-owned.")
    need(proof!=owned and _outside(proof,(_lexical_key(repo),))
         and _outside(owned,(_lexical_key(repo),)))
    directory=_physical(os.path.join(proof,"role_modules"))
    bootstrap=_physical(os.path.join(directory,"owned_stage_c_outer_child.py"),True)
    need(_physical(sys.argv[0],True)==bootstrap and _physical(__file__,True)==bootstrap)
    checker=_physical(os.path.join(proof,"check.py"),True)
    envelope=_physical(os.path.join(proof,"actual-parent-seal.json"),True)
    roots=tuple(_lexical_key(p) for p in (proof,owned,repo,directory))
    # Repeat the lexical barrier and check physical aliases of existing
    # sys.path entries. Standard library zip slots can legitimately be absent;
    # realpath(non-strict) on those is used only as an additional exclusion.
    need(tuple(sys.path)==early_paths and all(_outside(p,roots) and
         _outside(os.path.realpath(p,strict=False),roots) for p in sys.path))
    return bootstrap,checker,envelope

class _FixedStartup:
    def __init__(self):
        need(C.sizeof(C.c_void_p)==8 and C.sizeof(C.c_wchar)==2
             and C.sizeof(W.DWORD)==4 and C.sizeof(W.BOOL)==4)
        self.kernel=C.WinDLL("kernel32.dll",use_last_error=True,winmode=0x00000800)
        H=W.HANDLE;D=W.DWORD;B=W.BOOL;P=C.c_void_p
        class FT(C.Structure):
            _fields_=[("low",D),("high",D)]
        need(C.sizeof(FT)==8 and FT.low.offset==0 and FT.high.offset==4)
        self.FT=FT
        def bind(name,rest,args):
            fn=getattr(self.kernel,name);fn.restype=rest;fn.argtypes=args
            return fn
        self.image=bind("GetModuleFileNameW",D,[H,W.LPWSTR,D])
        self.get_std=bind("GetStdHandle",H,[D])
        self.get_handle=bind("GetHandleInformation",B,[H,C.POINTER(D)])
        self.set_handle=bind("SetHandleInformation",B,[H,D,D])
        self.file_type=bind("GetFileType",D,[H])
        self.get_process=bind("GetCurrentProcess",H,[])
        self.get_pid=bind("GetCurrentProcessId",D,[])
        self.get_tid=bind("GetCurrentThreadId",D,[])
        self.get_times=bind("GetProcessTimes",B,[H,*([C.POINTER(FT)]*4)])
        self.in_job=bind("IsProcessInJob",B,[H,H,C.POINTER(B)])
        self.read=bind("ReadFile",B,[H,P,D,C.POINTER(D),P])
        self.write=bind("WriteFile",B,[H,P,D,C.POINTER(D),P])
        self.stds=tuple(self.get_std(n) for n in STD_IDS)
        need(len(set(self.stds))==3 and all(type(h) is int and 0<h<2**63
                                             for h in self.stds))
        for h in self.stds:
            bits=D()
            need(self.file_type(h)==3 and self.get_handle(h,C.byref(bits))
                 and self.set_handle(h,1,0))
        self.own=self._own()
        self.absolute=None
        self.init_attempted=False
        self.sample_attempted=False
        self._verify()
    def _own(self):
        p=self.get_process()
        born,exited,kernel,user=(self.FT() for _ in range(4))
        member=W.BOOL()
        need(self.in_job(p,None,C.byref(member)) and member.value
             and self.get_times(p,C.byref(born),C.byref(exited),
                                C.byref(kernel),C.byref(user)))
        o=(self.get_pid(),self.get_tid(),born.low|(born.high<<32))
        need(_own_valid(o) and o[0]==os.getpid())
        return o
    def _verify(self):
        if self.absolute is not None:_before(self.absolute,time.monotonic_ns())
        need(self._own()==self.own and tuple(self.get_std(n) for n in STD_IDS)==self.stds)
        for h in self.stds:
            bits=W.DWORD()
            need(self.get_handle(h,C.byref(bits)) and not bits.value&1
                 and self.file_type(h)==3)
        if self.absolute is not None:_before(self.absolute,time.monotonic_ns())
    def own_python_digest(self):
        self._verify()
        buf=C.create_unicode_buffer(32768);n=self.image(None,buf,len(buf))
        need(0<n<len(buf) and n==len(buf.value))
        actual=_physical(buf.value,True)
        expected=_physical(sys.executable,True)
        need(os.path.basename(actual).casefold()=="python.exe"
             and os.path.normcase(actual)==os.path.normcase(expected))
        actual_receipt=_stable_digest(actual,512*1024*1024)
        measured=_stable_digest(expected,512*1024*1024)
        need(actual_receipt==measured)
        self._verify()
        return measured[0]
    def read_init(self,python,checker,parent,bootstrap):
        need(not self.init_attempted and self.absolute is None and not self.sample_attempted)
        self.init_attempted=True
        b=bytearray()
        # Parent's earlier independent original watchdog bounds this first
        # read and all minimal pre-INIT startup, before local time arrives.
        while len(b)<FRAME:
            self._verify()
            n=W.DWORD();maximum=FRAME-len(b);buf=C.create_string_buffer(maximum)
            need(self.read(self.stds[0],buf,maximum,C.byref(n),None)
                 and 0<n.value<=maximum)
            b.extend(buf.raw[:n.value])
        self._verify()
        run,slot,absolute=_parse_init(bytes(b),python,checker,parent,bootstrap,
                                      self.own,time.monotonic_ns())
        self.absolute=absolute
        self._verify()
        return run,slot
    def sample_and_refuse(self,run,slot,python,checker,parent,bootstrap):
        need(self.init_attempted and self.absolute is not None and not self.sample_attempted)
        self.sample_attempted=True
        self._verify()
        raw=_frame(b"MNSC5PHS",run,slot,python,checker,parent,bootstrap,self.own,self.absolute)
        n=W.DWORD();buf=C.create_string_buffer(raw,len(raw))
        _before(self.absolute,time.monotonic_ns())
        need(self.write(self.stds[2],buf,len(raw),C.byref(n),None) and n.value==len(raw))
        self._verify()
        # Hold the sole original checker for the parent's one exact count.
        # No continuation is possible. Any byte/error or exact EOF refuses;
        # parent mandatory private-job termination may precede this return.
        b=C.create_string_buffer(1);n=W.DWORD()
        _before(self.absolute,time.monotonic_ns())
        ok=self.read(self.stds[0],b,1,C.byref(n),None)
        need(not ok and C.get_last_error()==109 and n.value==0)
        self._verify()
        need(False)

def _main():
    _flags()
    bootstrap,checker,envelope=_fixed_paths()
    own=_FixedStartup()
    python=own.own_python_digest()
    checker_sha=_stable_digest(checker,512*1024)[0]
    bootstrap_sha=_stable_digest(bootstrap,65536,single=True)[0]
    parent=_stable_digest(envelope,4*1024*1024)[0]
    run,slot=own.read_init(python,checker_sha,parent,bootstrap_sha)
    # This observes the necessary minimal imports/own identity and raw
    # receipt work, not bare interpreter startup or fixed mechanism cause.
    need("subprocess" not in sys.modules and all(n not in sys.modules for n in FIXED_MODULES)
         and tuple(sys.path)==early_paths)
    own.sample_and_refuse(run,slot,python,checker_sha,parent,bootstrap_sha)
    need(False)

try:
    _main()
except BaseException:
    raise SystemExit(1) from None
raise SystemExit(1)
