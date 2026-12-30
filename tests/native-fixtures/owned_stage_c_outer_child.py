"""HELD actual-only Stage C outer checker child channel. NOT FOR EXECUTION.

No launcher, CLI, generic request, raw wire-handle adoption, process lookup,
window activity or source execution. The separate exact actual checker may
bind the original inherited std pipes once, and the fixed actual-only host
may cross the one before-first-marker outer membership barrier. The parent
owns original checker process/thread and outer job termination.
"""
import ctypes as C
from ctypes import wintypes as W
import os
import sys
import time

from owned_stage_c_outer_wire import (
    Binding, Original, FRAME, before_deadline, parse_init, ready_frame,
    require_ack, end_frame, need,
)

_CHANNEL = None
_BIND_ATTEMPTED = False

class _FixedChild:
    def __init__(self, python_sha, checker_sha, parent_sha):
        need(os.name=="nt" and sys.getwindowsversion().build>=26100
             and sys.flags.isolated==1 and sys.dont_write_bytecode
             and sys.version_info>=(3,10) and C.sizeof(C.c_void_p)==8
             and C.sizeof(W.DWORD)==4 and C.sizeof(W.BOOL)==4
             and os.environ.get("RUNNER_ENVIRONMENT")=="github-hosted"
             and os.environ.get("RUNNER_OS")=="Windows"
             and os.environ.get("GITHUB_EVENT_NAME")=="pull_request"
             and os.environ.get("GITHUB_REPOSITORY")=="muxby/manus-ai-agent")
        self.kernel=C.WinDLL("kernel32.dll",use_last_error=True,winmode=0x00000800)
        H=W.HANDLE;D=W.DWORD;B=W.BOOL;P=C.c_void_p
        class FT(C.Structure):
            _fields_=[("low",D),("high",D)]
        need(C.sizeof(FT)==8 and FT.low.offset==0 and FT.high.offset==4)
        self.FT=FT
        def bind(name,rest,args):
            fn=getattr(self.kernel,name);fn.restype=rest;fn.argtypes=args
            return fn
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
        self.stds=tuple(self.get_std(n) for n in (0xfffffff6,0xfffffff5,0xfffffff4))
        need(len(set(self.stds))==3 and all(type(h) is int and 0<h<2**63
                                             for h in self.stds))
        # Only the original standard pipe handles; the parent supplied a
        # literal HANDLE_LIST and still retains its opposite private ends.
        # Retire inheritance now so no inner role can inherit an outer pipe.
        for h in self.stds:
            bits=D()
            need(self.file_type(h)==3 and self.get_handle(h,C.byref(bits))
                 and self.set_handle(h,1,0))
        self.own=self._identity()
        self.binding=None
        self.roles=None
        self.phase=0
        self._verify()
        # Outer parent's earlier independent watcher bounds this first read
        # before the child's absolute time arrives. No native role exists yet.
        raw=self._read_frame(initial=True)
        self.binding=parse_init(raw,self.own,python_sha,checker_sha,parent_sha,
                                time.monotonic_ns())
        self.phase=1
        self._verify()
    def _identity(self):
        p=self.get_process()
        born,exited,kernel,user=(self.FT() for _ in range(4))
        member=W.BOOL()
        need(self.in_job(p,None,C.byref(member)) and member.value
             and self.get_times(p,C.byref(born),C.byref(exited),
                                C.byref(kernel),C.byref(user)))
        o=Original(self.get_pid(),self.get_tid(),born.low|(born.high<<32))
        need(o.valid() and o.pid==os.getpid())
        return o
    def _verify(self):
        if self.binding is not None:
            before_deadline(self.binding,time.monotonic_ns())
        need(self._identity()==self.own and tuple(self.get_std(n) for n in
             (0xfffffff6,0xfffffff5,0xfffffff4))==self.stds)
        for h in self.stds:
            bits=W.DWORD()
            need(self.get_handle(h,C.byref(bits)) and not bits.value&1
                 and self.file_type(h)==3)
        if self.binding is not None:
            before_deadline(self.binding,time.monotonic_ns())
    def _read_frame(self,initial=False):
        need((initial and self.binding is None and self.phase==0)
             or (not initial and self.binding is not None and self.phase==2))
        b=bytearray()
        while len(b)<FRAME:
            self._verify()
            n=W.DWORD();maximum=FRAME-len(b);buf=C.create_string_buffer(maximum)
            if self.binding is not None:
                before_deadline(self.binding,time.monotonic_ns())
            need(self.read(self.stds[0],buf,maximum,C.byref(n),None)
                 and 0<n.value<=maximum)
            b.extend(buf.raw[:n.value])
        self._verify()
        return bytes(b)
    def _write_frame(self,raw):
        need(type(raw) is bytes and len(raw)==FRAME)
        self._verify()
        n=W.DWORD();buf=C.create_string_buffer(raw,len(raw))
        before_deadline(self.binding,time.monotonic_ns())
        need(self.write(self.stds[2],buf,len(raw),C.byref(n),None)
             and n.value==len(raw))
        self._verify()
    def _terminal_input(self):
        self._verify()
        b=C.create_string_buffer(1);n=W.DWORD()
        before_deadline(self.binding,time.monotonic_ns())
        ok=self.read(self.stds[0],b,1,C.byref(n),None)
        need(not ok and C.get_last_error()==109 and n.value==0)
        self._verify()
    def barrier(self,roles):
        need(self.phase==1 and self.roles is None)
        self._verify()
        # Retire phase before sending; refusal is never retried. HOST owns
        # exact three still-suspended original handles and rechecks them
        # after this call; the parent checks actual outer job membership.
        self.phase=2
        self._write_frame(ready_frame(self.binding,roles))
        raw=self._read_frame()
        require_ack(raw,self.binding,roles,time.monotonic_ns())
        self._terminal_input()
        self.roles=roles
        self.phase=3
        self._verify()
    def prepare(self):
        need(self.phase==3 and self.roles is not None)
        self._verify()
        self.phase=4
        return end_frame(self.binding,self.roles)
    def send_terminal(self,raw):
        need(self.phase==4 and self.roles is not None
             and raw==end_frame(self.binding,self.roles))
        self._verify()
        self.phase=5
        self._write_frame(raw)
        self._verify()
        # Borrowed std handles are not independently closed; original
        # checker exit and exact EOF are independently observed by parent.

def bind_fixed_outer_child(python_sha,checker_sha,parent_seal_sha):
    global _CHANNEL,_BIND_ATTEMPTED
    need(_CHANNEL is None and not _BIND_ATTEMPTED)
    _BIND_ATTEMPTED=True # even an invalid initial read is terminal
    # Exact digests were independently measured from parent-sealed physical
    # Python image, private checker and bounded actual-parent-seal.json.
    _CHANNEL=_FixedChild(python_sha,checker_sha,parent_seal_sha)
    return _CHANNEL.binding

def verify_fixed_outer_child_before_host():
    # Existing outer absolute time, original identity and pipes only.
    # No authority, phase advancement, new budget or role action.
    need(type(_CHANNEL) is _FixedChild and _CHANNEL.phase==1
         and _CHANNEL.roles is None)
    _CHANNEL._verify()

def verify_fixed_outer_child_after_host():
    # The trusted actual checker calls after full host accepted and pure
    # local post-seals. This check alone is not a successful host receipt.
    need(type(_CHANNEL) is _FixedChild and _CHANNEL.phase==3
         and _CHANNEL.roles is not None)
    _CHANNEL._verify()

def confirm_three_suspended_originals(roles):
    need(type(_CHANNEL) is _FixedChild)
    _CHANNEL.barrier(roles)

def prepare_fixed_outer_terminal():
    # Only trusted actual checker invokes after complete fixed host
    # accepted and pure local after-seals; no OS or file authority here.
    need(type(_CHANNEL) is _FixedChild)
    return _CHANNEL.prepare()

def send_fixed_outer_terminal(raw):
    # Parent also requires the exclusive actual-child-terminal.receipt
    # containing these exact 256 bytes, original child exit0 and outer
    # exact accounting; the byte frame alone is not success authority.
    need(type(_CHANNEL) is _FixedChild)
    _CHANNEL.send_terminal(raw)
