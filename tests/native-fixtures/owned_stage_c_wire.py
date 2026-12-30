"""Held Stage C fixed marker/host/Rust wire codec. No OS or transport calls.

No action authority, paths, arbitrary selectors, handle adoption, logging, or
provider. Actual parent independently verifies every original and owned window.
This file is provisional compile/source review only; do not execute or publish
a synthetic success as a native receipt.
"""
from dataclasses import dataclass
import re
import struct

MARKER_COMMAND_BYTES = 128
MARKER_RECEIPT_BYTES = 192
RUST_REQUEST_BYTES = 160
HOST_REPLY_BYTES = 640
COMMIT = 0x3143534d
TITLE_A = "MANUS INSPECTION FIXTURE TARGET A"
TITLE_B = "MANUS INSPECTION FIXTURE DECOY B"
CLIENT = (0, 0, 640, 360)


class Refused(ValueError):
    pass


def need(value):
    if not value:
        raise Refused("fixed-stage-c-wire-refused")


def u32(value):
    return type(value) is int and 0 < value < 2**32


def u64(value):
    return type(value) is int and 0 < value < 2**64


def hwnd(value):
    return type(value) is int and 0 < value < 2**63


def seal(value, size):
    return type(value) is bytes and len(value) == size and any(value)


def rect(value):
    return (type(value) is tuple and len(value) == 4
            and all(type(x) is int and -(2**31) <= x < 2**31 for x in value)
            and 0 < value[2] - value[0] <= 8192
            and 0 < value[3] - value[1] <= 8192)


@dataclass(frozen=True)
class Identity:
    pid: int
    tid: int
    birth: int

    def valid(self):
        return u32(self.pid) and u32(self.tid) and u64(self.birth)


@dataclass(frozen=True)
class MarkerBody:
    role: int
    identity: Identity
    own_hwnd: int
    outer: tuple
    client: tuple
    dpi: int
    session: int

    def valid(self):
        return (type(self.role) is int and self.role in (1, 2) and self.identity.valid()
                and hwnd(self.own_hwnd) and rect(self.outer)
                and 640 <= self.outer[2]-self.outer[0] <= 960
                and 360 <= self.outer[3]-self.outer[1] <= 640
                and self.client == CLIENT and type(self.dpi) is int
                and 48 <= self.dpi <= 768 and u32(self.session))


@dataclass(frozen=True)
class AttestedMarker:
    body: MarkerBody
    image_sha: bytes
    actual_class: str

    def valid(self):
        # This is a pure field-shape check, NOT attestation by construction.
        # Host only mints from independently retained original verification.
        return (self.body.valid() and seal(self.image_sha, 32)
                and type(self.actual_class) is str
                and re.fullmatch(r"[A-Za-z0-9._#-]{1,127}", self.actual_class)
                is not None)


def header(magic, role, phase, status, run, slot, image, size):
    need(type(magic) is bytes and len(magic) == 8 and type(role) is int and role in (1, 2, 3)
         and type(phase) is int and phase in (1, 2, 3, 4, 5)
         and type(status) is int and status in (0, 1)
         and seal(run, 16) and seal(slot, 32) and seal(image, 32))
    b = bytearray(size)
    b[:8] = magic
    struct.pack_into("<HBBB", b, 8, 1, role, phase, status)
    b[16:32], b[32:64], b[64:96] = run, slot, image
    return b


def exact_header(raw, size, magic, role, phase, status, run, slot, image):
    need(type(raw) is bytes and len(raw) == size and raw[:8] == magic
         and raw[8:13] == struct.pack("<HBBB", 1, role, phase, status)
         and raw[13:16] == bytes(3) and seal(run, 16) and raw[16:32] == run
         and seal(slot, 32) and raw[32:64] == slot
         and seal(image, 32) and raw[64:96] == image)


def marker_command(role, phase, run, slot, image, original, own_hwnd):
    need(role in (1, 2) and original.valid()
         and ((phase == 1 and own_hwnd == 0)
              or (phase in (2, 3, 4, 5) and hwnd(own_hwnd))))
    b = header(b"MNSC1CMD", role, phase, 0, run, slot, image, MARKER_COMMAND_BYTES)
    struct.pack_into("<IIQQI", b, 96, original.pid, original.tid,
                     original.birth, own_hwnd, COMMIT)
    return bytes(b)


def marker_receipt(raw, role, phase, run, slot, image, original, prior=None):
    need(role in (1, 2) and original.valid())
    exact_header(raw, MARKER_RECEIPT_BYTES, b"MNSC1MKR", role, phase, 1,
                 run, slot, image)
    need(raw[160:188] == bytes(28)
         and struct.unpack_from("<I", raw, 188)[0] == COMMIT)
    pid, tid, birth, own_hwnd = struct.unpack_from("<IIQQ", raw, 96)
    outer = struct.unpack_from("<4i", raw, 120)
    client = struct.unpack_from("<4i", raw, 136)
    dpi, session = struct.unpack_from("<II", raw, 152)
    body = MarkerBody(role, Identity(pid, tid, birth), own_hwnd, outer,
                      client, dpi, session)
    need(body.valid() and body.identity == original)
    if phase == 1:
        need(prior is None)
    else:
        need(phase in (2, 3, 4, 5) and prior is not None and body == prior)
    return body


def pair_valid(a, b):
    return (a.valid() and b.valid() and a.body.role == 1 and b.body.role == 2
            and a.body.identity.pid != b.body.identity.pid
            and a.body.identity.tid != b.body.identity.tid
            and a.body.own_hwnd != b.body.own_hwnd
            and a.body.session == b.body.session
            and a.image_sha == b.image_sha)


def descriptor(attested):
    need(attested.valid())
    body = attested.body
    c = attested.actual_class.encode("ascii", "strict")
    b = bytearray(240)
    b[0], b[1] = body.role, len(c)
    struct.pack_into("<QIIQ", b, 8, body.own_hwnd, body.identity.pid,
                     body.identity.tid, body.identity.birth)
    struct.pack_into("<4i", b, 32, *body.outer)
    struct.pack_into("<4i", b, 48, *body.client)
    struct.pack_into("<II", b, 64, body.dpi, body.session)
    b[72:104], b[104:104+len(c)] = attested.image_sha, c
    return b


def host_reply(phase, run, new_slot, previous_slot, rust_build, rust_original,
               rust_owner_tid, a, b):
    need(pair_valid(a, b) and rust_original.valid()
         and rust_original.pid not in (a.body.identity.pid, b.body.identity.pid)
         and ((phase == 1 and rust_owner_tid == 0 and previous_slot == bytes(32))
              or (phase in (2, 3, 4, 5) and u32(rust_owner_tid)
                  and seal(previous_slot, 32) and new_slot != previous_slot)))
    out = header(b"MNSC1HST", 3, phase, 1, run, new_slot, rust_build, HOST_REPLY_BYTES)
    struct.pack_into("<IIQ", out, 96, rust_original.pid, rust_owner_tid,
                     rust_original.birth)
    out[112:352], out[352:592] = descriptor(a), descriptor(b)
    out[592:624] = previous_slot
    struct.pack_into("<I", out, 624, COMMIT)
    return bytes(out)


@dataclass(frozen=True)
class RustRequest:
    owner_hwnd: int
    owner_tid: int


def rust_request(raw, phase, run, expected_slot, rust_build, rust_original,
                 a, b, prior=None):
    need(phase in (2, 3, 4, 5) and pair_valid(a, b) and rust_original.valid()
         and rust_original.pid not in (a.body.identity.pid, b.body.identity.pid))
    exact_header(raw, RUST_REQUEST_BYTES, b"MNSC1REQ", 3, phase, 0,
                 run, expected_slot, rust_build)
    need(raw[136:156] == bytes(20)
         and struct.unpack_from("<I", raw, 156)[0] == COMMIT)
    pid, native_tid, birth, owner_hwnd, a_hwnd, b_hwnd = struct.unpack_from("<IIQQQQ", raw, 96)
    need(pid == rust_original.pid and birth == rust_original.birth
         and u32(native_tid) and hwnd(owner_hwnd)
         and a_hwnd == a.body.own_hwnd and b_hwnd == b.body.own_hwnd
         and owner_hwnd not in (a_hwnd, b_hwnd))
    # The actual libtest UI owner TID is NOT equated to the retained
    # original Rust primary thread; host independently checks its HWND.
    result = RustRequest(owner_hwnd, native_tid)
    if phase == 2:
        need(prior is None)
    else:
        need(prior is not None and result == prior)
    return result
