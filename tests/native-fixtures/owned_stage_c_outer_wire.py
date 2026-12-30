"""HELD Stage C fixed one-sample standalone startup wire. SOURCE ONLY; NOT FOR EXECUTION.

Distinct refusal-only domain: one original checker, no native role,
no continuation, READY/ACK/END, accepted terminal or action authority.
"""
from dataclasses import dataclass
import struct

FRAME = 256
VERSION = 1
ROLE = 5
COMMIT = 0x3543534D
OUTER_SECONDS = 75
OUTER_NS = OUTER_SECONDS * 1_000_000_000

class OuterRefused(ValueError):
    pass

def need(value):
    if not value:
        raise OuterRefused("fixed startup receipt refused")

def _u32(v):
    return type(v) is int and 0 < v < 1 << 32

def _u64(v):
    return type(v) is int and 0 < v < 1 << 64

def _seal(v, length):
    return type(v) is bytes and len(v) == length and any(v)

@dataclass(frozen=True)
class Original:
    pid: int
    tid: int
    birth: int
    def valid(self):
        return _u32(self.pid) and _u32(self.tid) and _u64(self.birth)

@dataclass(frozen=True)
class Binding:
    run: bytes
    slot: bytes
    python_sha: bytes
    checker_sha: bytes
    parent_seal_sha: bytes
    bootstrap_sha: bytes
    checker: Original
    absolute_ns: int
    def valid(self):
        return (_seal(self.run,16) and _seal(self.slot,32)
                and _seal(self.python_sha,32) and _seal(self.checker_sha,32)
                and _seal(self.parent_seal_sha,32) and _seal(self.bootstrap_sha,32)
                and type(self.checker) is Original and self.checker.valid()
                and _u64(self.absolute_ns))

def before_deadline(binding, now_ns):
    need(type(binding) is Binding and binding.valid() and _u64(now_ns)
         and 0 < binding.absolute_ns-now_ns <= OUTER_NS)

def _frame(binding, magic):
    need(type(binding) is Binding and binding.valid() and type(magic) is bytes)
    if magic==b"MNSC5INI":
        phase,status=0,0
    else:
        need(magic==b"MNSC5PHS")
        phase,status=1,1
    b=bytearray(FRAME)
    b[:8]=magic
    struct.pack_into("<HBBB",b,8,VERSION,ROLE,phase,status)
    b[16:32],b[32:64]=binding.run,binding.slot
    b[64:96],b[96:128],b[128:160]=(
        binding.python_sha,binding.checker_sha,binding.parent_seal_sha)
    struct.pack_into("<IIQQ",b,160,binding.checker.pid,binding.checker.tid,
                     binding.checker.birth,binding.absolute_ns)
    b[184:216]=binding.bootstrap_sha
    # 216..247 are permanently zero. No role identities or handles.
    struct.pack_into("<I",b,248,COMMIT)
    return bytes(b)

def init_frame(binding):
    return _frame(binding,b"MNSC5INI")

def parse_init(raw,own,python_sha,checker_sha,parent_seal_sha,bootstrap_sha,now_ns):
    need(type(raw) is bytes and len(raw)==FRAME
         and type(own) is Original and own.valid())
    pid,tid,birth,absolute_ns=struct.unpack_from("<IIQQ",raw,160)
    binding=Binding(raw[16:32],raw[32:64],raw[64:96],raw[96:128],
                    raw[128:160],raw[184:216],Original(pid,tid,birth),absolute_ns)
    need(binding.valid() and binding.checker==own
         and binding.python_sha==python_sha and binding.checker_sha==checker_sha
         and binding.parent_seal_sha==parent_seal_sha
         and binding.bootstrap_sha==bootstrap_sha and raw==init_frame(binding))
    before_deadline(binding,now_ns)
    return binding

def phase_frame(binding):
    return _frame(binding,b"MNSC5PHS")

def parse_phase(raw,binding,now_ns):
    # One exact paused checkpoint. The only legal result is an observation,
    # never permission to continue or launch another original.
    need(type(raw) is bytes and len(raw)==FRAME and raw==phase_frame(binding))
    before_deadline(binding,now_ns)
    return ()
