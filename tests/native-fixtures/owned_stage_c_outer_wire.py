"""HELD fixed WinExe suspended-role membership comparator wire, source only.

One retained checker, three fixed suspended originals, one refusal-only observation.
No role resume, continuation, actual ACK/END or positive authority.
"""
from dataclasses import dataclass
import hashlib
import struct

FRAME=320
VERSION=1
ROLE=8
COMMIT=0x3843534D
OUTER_SECONDS=75
OUTER_NS=OUTER_SECONDS*1_000_000_000
MAX_QPC_FREQUENCY=18446744073

class OuterRefused(ValueError):
    pass

def need(value):
    if not value:
        raise OuterRefused("fixed WinExe suspended membership receipt refused")

def _u32(v):
    return type(v) is int and 0<v<1<<32

def _u64(v):
    return type(v) is int and 0<v<1<<64

def _seal(v,n):
    return type(v) is bytes and len(v)==n and any(v)

def _role_record(receipt,cap):
    # The fixed roles are actual held byte/native identities computed by
    # the trusted parent and independently reconstructed by the child.
    need(type(receipt) is tuple and len(receipt)==7)
    volume,links,index,size,created,written,sha=receipt
    need(type(volume) is int and 0<=volume<1<<32
         and type(links) is int and links==1 and _u64(index)
         and _u64(size) and size<=cap and _u64(created) and _u64(written)
         and _seal(sha,32))
    return struct.pack("<IIQQQQ",volume,links,index,size,created,written)+sha

def bundle_sha(parent_sha,compiler_sha,role_sha,acl_seal_sha,acl_check_sha,
               marker_receipt,rust_receipt):
    # Fixed order only; no path, selector, raw file identity or role authority.
    seals=(parent_sha,compiler_sha,role_sha,acl_seal_sha,acl_check_sha)
    need(all(_seal(v,32) for v in seals))
    marker=_role_record(marker_receipt,16*1024*1024)
    rust=_role_record(rust_receipt,512*1024*1024)
    return hashlib.sha256(b"MNSC8-SUSPENDED-BUNDLE\0"+b"".join(seals)+marker+rust).digest()

@dataclass(frozen=True)
class Original:
    pid:int
    tid:int
    birth:int
    def valid(self):
        return _u32(self.pid) and _u32(self.tid) and _u64(self.birth)

@dataclass(frozen=True)
class Binding:
    run:bytes
    slot:bytes
    image_sha:bytes
    checker_sha:bytes
    parent_bundle_sha:bytes
    source_sha:bytes
    checker:Original
    absolute_ns:int
    qpc_frequency:int
    session:int
    def valid(self):
        return (_seal(self.run,16) and _seal(self.slot,32)
                and all(_seal(v,32) for v in (self.image_sha,self.checker_sha,
                            self.parent_bundle_sha,self.source_sha))
                and type(self.checker) is Original and self.checker.valid()
                and _u64(self.absolute_ns) and type(self.qpc_frequency) is int
                and 0<self.qpc_frequency<=MAX_QPC_FREQUENCY and _u32(self.session))

def before_deadline(binding,now_ns):
    need(type(binding) is Binding and binding.valid() and _u64(now_ns)
         and 0<binding.absolute_ns-now_ns<=OUTER_NS)

def _roles(binding,roles):
    need(type(roles) is tuple and len(roles)==3 and
         all(type(v) is Original and v.valid() for v in roles))
    all_originals=(binding.checker,)+roles
    need(len({v.pid for v in all_originals})==4 and len({v.tid for v in all_originals})==4)

def _frame(binding,magic,roles=None):
    need(type(binding) is Binding and binding.valid() and type(magic) is bytes
         and magic in (b"MNSC8INI",b"MNSC8PHS"))
    phase=0 if magic==b"MNSC8INI" else 1
    if phase:_roles(binding,roles)
    else:need(roles is None)
    b=bytearray(FRAME);b[:8]=magic
    struct.pack_into("<HBBB",b,8,VERSION,ROLE,phase,phase)
    b[16:32],b[32:64]=binding.run,binding.slot
    b[64:96],b[96:128],b[128:160]=(
        binding.image_sha,binding.checker_sha,binding.parent_bundle_sha)
    struct.pack_into("<IIQQ",b,160,binding.checker.pid,binding.checker.tid,
                     binding.checker.birth,binding.absolute_ns)
    b[184:216]=binding.source_sha
    struct.pack_into("<Q",b,216,binding.qpc_frequency)
    if phase:
        for i,v in enumerate(roles):struct.pack_into("<IIQ",b,224+16*i,v.pid,v.tid,v.birth)
    struct.pack_into("<I",b,272,binding.session)
    # 276..311 zero; no handle or external path/selector.
    struct.pack_into("<I",b,312,COMMIT)
    return bytes(b)

def init_frame(binding):
    return _frame(binding,b"MNSC8INI")

def parse_init(raw,own,image_sha,checker_sha,parent_bundle_sha,source_sha,qpc_frequency,session,now_ns):
    need(type(raw) is bytes and len(raw)==FRAME and type(own) is Original and own.valid())
    pid,tid,birth,absolute=struct.unpack_from("<IIQQ",raw,160)
    qpc=struct.unpack_from("<Q",raw,216)[0]
    actual_session=struct.unpack_from("<I",raw,272)[0]
    b=Binding(raw[16:32],raw[32:64],raw[64:96],raw[96:128],
              raw[128:160],raw[184:216],Original(pid,tid,birth),absolute,qpc,actual_session)
    need(b.valid() and b.checker==own and b.image_sha==image_sha
         and b.checker_sha==checker_sha and b.parent_bundle_sha==parent_bundle_sha
         and b.source_sha==source_sha and b.qpc_frequency==qpc_frequency
         and b.session==session and raw==init_frame(b))
    before_deadline(b,now_ns)
    return b

def phase_frame(binding,roles):
    return _frame(binding,b"MNSC8PHS",roles)

def parse_phase(raw,binding,now_ns):
    need(type(raw) is bytes and len(raw)==FRAME and type(binding) is Binding and binding.valid())
    roles=tuple(Original(*struct.unpack_from("<IIQ",raw,224+16*i)) for i in range(3))
    need(raw==phase_frame(binding,roles))
    before_deadline(binding,now_ns)
    return roles
