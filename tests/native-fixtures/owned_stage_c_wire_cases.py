"""HELD pure wire tests. NOT native acceptance; do not execute in source review."""
import struct
import unittest
from owned_stage_c_wire import (
    AttestedMarker, Identity, MarkerBody, Refused, COMMIT,
    marker_command, marker_receipt, host_reply, rust_request, pair_valid,
)

A=Identity(11,12,1001)
B=Identity(21,22,1002)
RUST=Identity(31,32,1003)
RUN=b"r"*16
SLOT1=b"a"*32
SLOT2=b"b"*32
IMAGE=b"i"*32
RUST_IMAGE=b"x"*32
CLIENT=(0,0,640,360)
MA=MarkerBody(1,A,101,(24,24,680,423),CLIENT,96,1)
MB=MarkerBody(2,B,102,(24,560,680,959),CLIENT,96,1)
AA=AttestedMarker(MA,IMAGE,"WindowsForms10.Window.8.app.0.a")
BB=AttestedMarker(MB,IMAGE,"WindowsForms10.Window.8.app.0.b")


def marker_response(body,phase,slot):
    b=bytearray(192);b[:8]=b"MNSC1MKR";struct.pack_into("<HBBB",b,8,1,body.role,phase,1)
    b[16:32],b[32:64],b[64:96]=RUN,slot,IMAGE
    struct.pack_into("<IIQQ",b,96,body.identity.pid,body.identity.tid,body.identity.birth,body.own_hwnd)
    struct.pack_into("<4i",b,120,*body.outer);struct.pack_into("<4i",b,136,*body.client)
    struct.pack_into("<II",b,152,body.dpi,body.session);struct.pack_into("<I",b,188,COMMIT)
    return bytes(b)


def rust_req(phase=2,slot=SLOT1,tid=33,owner=103):
    b=bytearray(160);b[:8]=b"MNSC1REQ";struct.pack_into("<HBBB",b,8,1,3,phase,0)
    b[16:32],b[32:64],b[64:96]=RUN,slot,RUST_IMAGE
    struct.pack_into("<IIQQQQ",b,96,RUST.pid,tid,RUST.birth,owner,MA.own_hwnd,MB.own_hwnd)
    struct.pack_into("<I",b,156,COMMIT);return bytes(b)


class ClosedCodec(unittest.TestCase):
    def test_exact_command_and_marker_readback(self):
        initial=marker_command(1,1,RUN,SLOT1,IMAGE,A,0)
        self.assertEqual(len(initial),128)
        self.assertEqual(initial[:13],b"MNSC1CMD\x01\x00\x01\x01\x00")
        self.assertEqual(struct.unpack_from("<IIQQI",initial,96),(11,12,1001,0,COMMIT))
        self.assertEqual(marker_receipt(marker_response(MA,1,SLOT1),1,1,RUN,SLOT1,IMAGE,A),MA)
        self.assertEqual(marker_receipt(marker_response(MA,2,SLOT2),1,2,RUN,SLOT2,IMAGE,A,MA),MA)

    def test_marker_rejects_wrong_length_role_phase_seals_original_commit_reserved(self):
        good=marker_response(MA,2,SLOT2)
        for at in (0,8,9,10,11,12,13,15,16,31,32,63,64,95,96,100,104,112,136,156,160,187,188):
            b=bytearray(good);b[at]^=1
            with self.assertRaises(Refused):marker_receipt(bytes(b),1,2,RUN,SLOT2,IMAGE,A,MA)
        for raw in (good[:-1],good+b"\0"):
            with self.assertRaises(Refused):marker_receipt(raw,1,2,RUN,SLOT2,IMAGE,A,MA)
        with self.assertRaises(Refused):marker_receipt(good,1,2,RUN,SLOT1,IMAGE,A,MA)

    def test_rust_init_pair_fixed_offsets_and_zero_padding(self):
        self.assertTrue(pair_valid(AA,BB))
        reply=host_reply(1,RUN,SLOT1,bytes(32),RUST_IMAGE,RUST,0,AA,BB)
        self.assertEqual(len(reply),640)
        self.assertEqual(reply[:13],b"MNSC1HST\x01\x00\x03\x01\x01")
        self.assertEqual(struct.unpack_from("<IIQ",reply,96),(RUST.pid,0,RUST.birth))
        self.assertEqual(reply[112],1);self.assertEqual(reply[352],2)
        self.assertEqual(reply[592:624],bytes(32))
        self.assertEqual(struct.unpack_from("<I",reply,624),(COMMIT,))
        self.assertEqual(reply[628:],bytes(12))

    def test_rust_request_exact_owner_and_fresh_phase_response(self):
        owner=rust_request(rust_req(),2,RUN,SLOT1,RUST_IMAGE,RUST,AA,BB)
        self.assertEqual((owner.owner_hwnd,owner.owner_tid),(103,33))
        reply=host_reply(2,RUN,SLOT2,SLOT1,RUST_IMAGE,RUST,33,AA,BB)
        self.assertEqual(reply[32:64],SLOT2);self.assertEqual(reply[592:624],SLOT1)
        self.assertEqual(rust_request(rust_req(3,SLOT2),3,RUN,SLOT2,RUST_IMAGE,RUST,AA,BB,owner),owner)
        for raw in (rust_req(3,SLOT1),rust_req(3,SLOT2,tid=34),rust_req(3,SLOT2,owner=104)):
            with self.assertRaises(Refused):rust_request(raw,3,RUN,SLOT2,RUST_IMAGE,RUST,AA,BB,owner)

    def test_rust_rejects_all_fixed_header_fields_seals_roles_and_reserved(self):
        good=rust_req()
        # Initial PRE_PICKER owns a fresh native UI TID and owner HWND,
        # which only the actual parent OS verification can attest. Do not
        # pretend an arbitrary changed but well-formed value is a parser error.
        for at in (0,8,9,10,11,12,13,15,16,31,32,63,64,95,96,104,120,128,136,155,156):
            b=bytearray(good);b[at]^=1
            with self.assertRaises(Refused):rust_request(bytes(b),2,RUN,SLOT1,RUST_IMAGE,RUST,AA,BB)
        for raw in (good[:-1],good+b"\0",rust_req(owner=MA.own_hwnd),rust_req(owner=MB.own_hwnd)):
            with self.assertRaises(Refused):rust_request(raw,2,RUN,SLOT1,RUST_IMAGE,RUST,AA,BB)

    def test_pair_shape_does_not_orphan_same_process_or_unsafe_class(self):
        for bad in (AttestedMarker(MB,b"z"*32,BB.actual_class),
                    AttestedMarker(MB,IMAGE,"evil/path"),
                    AttestedMarker(MarkerBody(2,A,102,MB.outer,CLIENT,96,1),IMAGE,BB.actual_class)):
            self.assertFalse(pair_valid(AA,bad))
        with self.assertRaises(Refused):host_reply(2,RUN,SLOT1,SLOT1,RUST_IMAGE,RUST,33,AA,BB)
