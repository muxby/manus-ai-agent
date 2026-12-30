"""HELD Stage C fixed zero-role preflight localization wire. SOURCE ONLY; NOT FOR EXECUTION.

Separate diagnostic-only domain. No original READY, action approval,
accepted terminal, process/handle, capture, input, network or CLI authority.
Only the exact parent/child of this held variant may exchange the fixed
six zero-role preflight checkpoints. A frame is never native membership proof.
"""
from dataclasses import dataclass
import struct

FRAME = 256
VERSION = 1
ROLE = 4
COMMIT = 0x3443534D
OUTER_SECONDS = 75
OUTER_NS = OUTER_SECONDS * 1_000_000_000

class OuterRefused(ValueError):
    pass

def need(value):
    if not value:
        raise OuterRefused("fixed localization receipt refused")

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
    checker: Original
    absolute_ns: int
    def valid(self):
        return (_seal(self.run,16) and _seal(self.slot,32)
                and _seal(self.python_sha,32) and _seal(self.checker_sha,32)
                and _seal(self.parent_seal_sha,32)
                and type(self.checker) is Original and self.checker.valid()
                and _u64(self.absolute_ns))

def before_deadline(binding, now_ns):
    need(type(binding) is Binding and binding.valid() and _u64(now_ns)
         and 0 < binding.absolute_ns-now_ns <= OUTER_NS)

def _prefix(binding, phase, roles):
    # No role identity can be encoded in this zero-role diagnostic.
    need(type(binding) is Binding and binding.valid()
         and type(phase) is int and 1 <= phase <= 6
         and type(roles) is tuple and len(roles)==0)
    return roles

def _frame(binding, magic, phase, roles):
    need(type(binding) is Binding and binding.valid()
         and type(phase) is int and type(magic) is bytes)
    if magic==b"MNSC4INI":
        need(phase==0 and type(roles) is tuple and len(roles)==0)
        status=0
    elif magic==b"MNSC4PHS":
        need(1<=phase<=6 and _prefix(binding,phase,roles) is roles)
        status=1
    else:
        # Only a phase-only continuation for the next fixed preflight
        # group. There is no continuation of final checkpoint six.
        need(magic==b"MNSC4CON" and 1<=phase<=5
             and _prefix(binding,phase,roles) is roles)
        status=1
    b=bytearray(FRAME)
    b[:8]=magic
    struct.pack_into("<HBBB",b,8,VERSION,ROLE,phase,status)
    b[16:32],b[32:64]=binding.run,binding.slot
    b[64:96],b[96:128],b[128:160]=(
        binding.python_sha,binding.checker_sha,binding.parent_seal_sha)
    struct.pack_into("<IIQQ",b,160,binding.checker.pid,binding.checker.tid,
                     binding.checker.birth,binding.absolute_ns)
    # All former role slots are permanently zero.
    struct.pack_into("<I",b,248,COMMIT)
    return bytes(b)

def init_frame(binding):
    return _frame(binding,b"MNSC4INI",0,())

def parse_init(raw,own,python_sha,checker_sha,parent_seal_sha,now_ns):
    need(type(raw) is bytes and len(raw)==FRAME
         and type(own) is Original and own.valid())
    pid,tid,birth,absolute_ns=struct.unpack_from("<IIQQ",raw,160)
    binding=Binding(raw[16:32],raw[32:64],raw[64:96],raw[96:128],
                    raw[128:160],Original(pid,tid,birth),absolute_ns)
    need(binding.valid() and binding.checker==own
         and binding.python_sha==python_sha and binding.checker_sha==checker_sha
         and binding.parent_seal_sha==parent_seal_sha and raw==init_frame(binding))
    before_deadline(binding,now_ns)
    return binding

def phase_frame(binding,phase,roles):
    return _frame(binding,b"MNSC4PHS",phase,roles)

def parse_phase(raw,binding,phase,prior_roles,now_ns):
    need(type(raw) is bytes and len(raw)==FRAME
         and type(phase) is int and 1<=phase<=6
         and type(prior_roles) is tuple and len(prior_roles)==0)
    roles=()
    need(raw==phase_frame(binding,phase,roles))
    before_deadline(binding,now_ns)
    return roles

def continue_frame(binding,phase,roles):
    return _frame(binding,b"MNSC4CON",phase,roles)

def require_continue(raw,binding,phase,roles,now_ns):
    need(type(raw) is bytes and len(raw)==FRAME
         and raw==continue_frame(binding,phase,roles))
    before_deadline(binding,now_ns)
