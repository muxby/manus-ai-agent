"""HELD Stage C exact outer containment wire, source-only. NOT FOR EXECUTION.

Pure fixed-format codec for one parent-owned actual checker and its three
fixed suspended original roles. No native API, paths, handles, imports of
role implementations, process creation, file writes, runtime or CLI.
The original retained parent job/channel and child host are separate
authorities. A decoded byte receipt alone authorizes no activity.
"""
from dataclasses import dataclass
import hashlib
import struct

FRAME = 256
OUTER_FRAME = 320
VERSION = 1
ROLE = 4
COMMIT = 0x3243534D
OUTER_SECONDS = 75
OUTER_NS = OUTER_SECONDS * 1_000_000_000
OUTER_FLAGS = 0x3F

class OuterRefused(ValueError):
    pass

def need(value):
    if not value:
        raise OuterRefused("fixed outer receipt refused")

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

def _roles(binding, roles):
    need(type(binding) is Binding and binding.valid()
         and type(roles) is tuple and len(roles)==3
         and all(type(o) is Original and o.valid() for o in roles))
    all_originals=(binding.checker,*roles)
    need(len({o.pid for o in all_originals})==4
         and len({o.tid for o in all_originals})==4)
    return roles

def _frame(binding, magic, phase, status, roles=None):
    need(type(binding) is Binding and binding.valid())
    # There is no generic frame type, arbitrary role, or status flag.
    need((magic,phase,status) in ((b"MNSC2INI",1,0),(b"MNSC2RDY",2,1),
         (b"MNSC2ACK",3,1),(b"MNSC2END",4,1),(b"MNSC2SUP",5,1)))
    need((phase==1 and roles is None) or
         (phase!=1 and _roles(binding,roles) is roles))
    b=bytearray(FRAME)
    b[:8]=magic
    struct.pack_into("<HBBB",b,8,VERSION,ROLE,phase,status)
    b[16:32],b[32:64]=binding.run,binding.slot
    b[64:96],b[96:128],b[128:160]=(
        binding.python_sha,binding.checker_sha,binding.parent_seal_sha)
    struct.pack_into("<IIQQ",b,160,binding.checker.pid,binding.checker.tid,
                     binding.checker.birth,binding.absolute_ns)
    if roles is not None:
        for off,o in zip((184,200,216),roles):
            struct.pack_into("<IIQ",b,off,o.pid,o.tid,o.birth)
    struct.pack_into("<I",b,248,COMMIT)
    return bytes(b)

def init_frame(binding):
    return _frame(binding,b"MNSC2INI",1,0)

def parse_init(raw, own, python_sha, checker_sha, parent_seal_sha, now_ns):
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

def ready_frame(binding, roles):
    return _frame(binding,b"MNSC2RDY",2,1,_roles(binding,roles))

def parse_ready(raw,binding,now_ns):
    need(type(raw) is bytes and len(raw)==FRAME)
    roles=tuple(Original(*struct.unpack_from("<IIQ",raw,off))
                for off in (184,200,216))
    need(raw==ready_frame(binding,roles))
    before_deadline(binding,now_ns)
    return roles

def ack_frame(binding,roles):
    return _frame(binding,b"MNSC2ACK",3,1,_roles(binding,roles))

def require_ack(raw,binding,roles,now_ns):
    need(type(raw) is bytes and raw==ack_frame(binding,roles))
    before_deadline(binding,now_ns)

def end_frame(binding,roles):
    return _frame(binding,b"MNSC2END",4,1,_roles(binding,roles))

def require_end(raw,binding,roles,now_ns):
    need(type(raw) is bytes and raw==end_frame(binding,roles))
    before_deadline(binding,now_ns)

def outer_frame(binding,roles,child_end):
    # This is a serialization only, not an outer native or ACL proof.
    # The parent may call it only after exact original exits, job counts,
    # pipe closure, handle cleanup, current source and one post-ACL check.
    need(type(child_end) is bytes and child_end==end_frame(binding,roles))
    b=bytearray(OUTER_FRAME)
    b[:FRAME]=_frame(binding,b"MNSC2SUP",5,1,_roles(binding,roles))
    b[256:288]=hashlib.sha256(child_end).digest()
    struct.pack_into("<IIII",b,288,4,0,0,OUTER_FLAGS)
    struct.pack_into("<I",b,316,COMMIT)
    return bytes(b)

def require_outer(raw,child_end,binding,roles):
    # Later passive final verifier checks exact exclusive parent receipt plus
    # the independently current source/ACL/images. It is not a runtime action.
    need(type(raw) is bytes and len(raw)==OUTER_FRAME
         and raw==outer_frame(binding,roles,child_end))

def parse_outer_pair(outer,child_end,python_sha,checker_sha,parent_seal_sha):
    # Final verifier reconstructs the closed pair from its own exact files.
    # The actual runtime authority came from retained original handles,
    # not these scalar records or a synthetic invocation.
    need(type(outer) is bytes and len(outer)==OUTER_FRAME
         and type(child_end) is bytes and len(child_end)==FRAME)
    pid,tid,birth,at=struct.unpack_from("<IIQQ",child_end,160)
    binding=Binding(child_end[16:32],child_end[32:64],child_end[64:96],
        child_end[96:128],child_end[128:160],Original(pid,tid,birth),at)
    need(binding.valid() and binding.python_sha==python_sha
         and binding.checker_sha==checker_sha
         and binding.parent_seal_sha==parent_seal_sha)
    roles=tuple(Original(*struct.unpack_from("<IIQ",child_end,off))
                for off in (184,200,216))
    require_outer(outer,child_end,binding,roles)
    return binding,roles
