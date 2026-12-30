//! Held format/negative-classification proposal only. No filesystem,
//! namespace, lock, process, terminal/clear, consent or Gate integration.
//! Existing H76 marker names and actual v1 codec are unchanged/reused.
#![forbid(unsafe_code)]
#[path = "../../../src/local_inference_marker_format.rs"]
mod legacy;
use sha2::{Digest, Sha256};

const MAGIC: &[u8; 16] = b"MANUS-LIG-MARKER";
const VERSION: u8 = 2;
const KIND: usize = 17;
const INSTALL: usize = 20;
const MODEL: usize = 52;
const POLICY: usize = 84;
const NONCE: usize = 116;
const BODY: usize = 132;
const LEN: usize = 164;
// Same singleton leaf and lock as actual v1. Deliberately no v2 filename
// or per-backend namespace; old unresolved markers remain globally held.
const MARKER_LEAF: &str = legacy::MARKER_BASENAME;
const LOCK_LEAF: &str = legacy::LOCK_BASENAME;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u8)]
enum ManagedBackend {
    PrivateStdio = 1,
    PrivateOllama = 2,
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct FormatV2 {
    backend: ManagedBackend,
    installation: [u8; 32],
    model: [u8; 32],
    policy: [u8; 32],
    generation_nonce: [u8; 16],
}
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum FormatError {
    Length,
    Magic,
    Version,
    Kind,
    Reserved,
    Digest,
    Resource,
    Nonce,
}

impl FormatV2 {
    // This is only a byte-format value. Do not call a successful parse/match
    // native admission, write/dispatch/terminal/clear or verified absence.
    fn new(
        backend: ManagedBackend,
        installation: [u8; 32],
        model: [u8; 32],
        policy: [u8; 32],
        generation_nonce: [u8; 16],
    ) -> Result<Self, FormatError> {
        if installation == [0; 32] || model == [0; 32] || policy == [0; 32] {
            return Err(FormatError::Resource);
        }
        if generation_nonce[6] & 0xf0 != 0x40 || generation_nonce[8] & 0xc0 != 0x80 {
            return Err(FormatError::Nonce);
        }
        Ok(Self {
            backend,
            installation,
            model,
            policy,
            generation_nonce,
        })
    }
    fn encode(&self) -> [u8; LEN] {
        let mut b = [0; LEN];
        b[..16].copy_from_slice(MAGIC);
        b[16] = VERSION;
        b[KIND] = self.backend as u8; // 18..20 reserved zeros
        b[INSTALL..MODEL].copy_from_slice(&self.installation);
        b[MODEL..POLICY].copy_from_slice(&self.model);
        b[POLICY..NONCE].copy_from_slice(&self.policy);
        b[NONCE..BODY].copy_from_slice(&self.generation_nonce);
        let checksum = Sha256::digest(&b[..BODY]);
        b[BODY..].copy_from_slice(&checksum);
        b
    }
}
fn parse_v2(b: &[u8]) -> Result<FormatV2, FormatError> {
    if b.len() != LEN {
        return Err(FormatError::Length);
    }
    if b[..16] != MAGIC[..] {
        return Err(FormatError::Magic);
    }
    if b[16] != VERSION {
        return Err(FormatError::Version);
    }
    let backend = match b[KIND] {
        1 => ManagedBackend::PrivateStdio,
        2 => ManagedBackend::PrivateOllama,
        _ => return Err(FormatError::Kind),
    };
    if b[18..20] != [0, 0] {
        return Err(FormatError::Reserved);
    }
    if b[BODY..] != Sha256::digest(&b[..BODY])[..] {
        return Err(FormatError::Digest);
    }
    FormatV2::new(
        backend,
        b[INSTALL..MODEL].try_into().unwrap(),
        b[MODEL..POLICY].try_into().unwrap(),
        b[POLICY..NONCE].try_into().unwrap(),
        b[NONCE..BODY].try_into().unwrap(),
    )
}
// Format equality does not prove either actual file value, identity, owner,
// retained phase, actual terminal, authorized unlink, or directory sync.
fn same_format_value(bytes: &[u8], expected: &FormatV2) -> bool {
    parse_v2(bytes).is_ok_and(|v| &v == expected)
}

// All supplied observations are explicitly UNVERIFIED format/data only.
// Classification never grants startup, admits a generation or clears.
enum ClaimedInventory<'a> {
    Absent { leaf: &'a str },
    RegularBytes { leaf: &'a str, bytes: &'a [u8] },
    NamespaceOrLockUnverified,
    ReadOrScanUncertain,
    UnexpectedObjectOrEntry,
    AmbiguousInventory,
}
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum FormatStartup {
    ClaimedAbsenceRequiresActualLockedProof,
    GloballyHeldLegacyV1,
    GloballyHeldManagedV2,
    GloballyHeldUnknown,
}
fn classify(observation: ClaimedInventory<'_>) -> FormatStartup {
    use FormatStartup::*;
    match observation {
        ClaimedInventory::Absent { leaf } if leaf == MARKER_LEAF => {
            ClaimedAbsenceRequiresActualLockedProof
        }
        ClaimedInventory::RegularBytes { leaf, bytes } if leaf == MARKER_LEAF => {
            if bytes.len() == legacy::MARKER_LEN && legacy::parse_marker(bytes).is_ok() {
                return GloballyHeldLegacyV1;
            }
            if parse_v2(bytes).is_ok() {
                return GloballyHeldManagedV2;
            }
            GloballyHeldUnknown
        }
        _ => GloballyHeldUnknown,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn nonce(x: u8) -> [u8; 16] {
        let mut n = [x; 16];
        n[6] = 0x40 | (x & 15);
        n[8] = 0x80 | (x & 63);
        n
    }
    fn fixture(kind: ManagedBackend) -> FormatV2 {
        FormatV2::new(kind, [1; 32], [2; 32], [3; 32], nonce(9)).unwrap()
    }
    fn observed(bytes: &[u8]) -> FormatStartup {
        classify(ClaimedInventory::RegularBytes {
            leaf: MARKER_LEAF,
            bytes,
        })
    }
    fn recompute(b: &mut [u8; LEN]) {
        let d = Sha256::digest(&b[..BODY]);
        b[BODY..].copy_from_slice(&d);
    }
    #[test]
    fn legacy_and_both_typed_backends_are_unresolved_globally_in_same_leaf() {
        assert_eq!(MARKER_LEAF, "local-inference-v1.pending");
        assert_eq!(LOCK_LEAF, "local-inference-v1.lock");
        let old = legacy::MarkerRecord::new(11434, nonce(4)).unwrap().encode();
        assert_eq!(observed(&old), FormatStartup::GloballyHeldLegacyV1);
        for kind in [ManagedBackend::PrivateStdio, ManagedBackend::PrivateOllama] {
            let v = fixture(kind);
            let bytes = v.encode();
            assert_eq!(parse_v2(&bytes), Ok(v));
            assert_eq!(observed(&bytes), FormatStartup::GloballyHeldManagedV2);
            // The actual unchanged older format and startup classifier reject a
            // v2 record; its bounded scan prefix cannot masquerade as v1 either.
            for supplied in [
                &bytes[..],
                &bytes[..legacy::MARKER_LEN + 1],
                &bytes[..legacy::MARKER_LEN],
            ] {
                assert!(legacy::parse_marker(supplied).is_err());
                assert!(matches!(
                    legacy::assess_startup(legacy::StartupObservation::ClaimedRegularBytes {
                        leaf: MARKER_LEAF,
                        bytes: supplied
                    }),
                    legacy::StartupAssessment::Blocked(_)
                ));
            }
        }
    }
    #[test]
    fn all_truncations_extra_bytes_unknown_version_and_malformed_resource_fail_closed() {
        let valid = fixture(ManagedBackend::PrivateStdio).encode();
        for n in 0..LEN {
            assert_eq!(observed(&valid[..n]), FormatStartup::GloballyHeldUnknown);
        }
        let mut x = valid.to_vec();
        x.push(0);
        assert_eq!(observed(&x), FormatStartup::GloballyHeldUnknown);
        for (offset, value) in [
            (0, 0),
            (16, 99),
            (KIND, 3),
            (18, 1),
            (NONCE + 6, 0),
            (NONCE + 8, 0),
        ] {
            let mut x = valid;
            x[offset] = value;
            recompute(&mut x);
            assert_eq!(
                observed(&x),
                FormatStartup::GloballyHeldUnknown,
                "semantic malformed at {offset}"
            );
        }
        for start in [INSTALL, MODEL, POLICY] {
            let mut x = valid;
            x[start..start + 32].fill(0);
            recompute(&mut x);
            assert_eq!(observed(&x), FormatStartup::GloballyHeldUnknown);
        }
        let mut x = valid;
        x[MODEL] ^= 1;
        assert_eq!(observed(&x), FormatStartup::GloballyHeldUnknown);
    }
    #[test]
    fn exact_type_model_installation_policy_and_nonce_must_match_format_value_only() {
        let known = fixture(ManagedBackend::PrivateStdio);
        let bytes = known.encode();
        assert!(same_format_value(&bytes, &known));
        let old = legacy::MarkerRecord::new(11434, nonce(9)).unwrap().encode();
        assert!(!same_format_value(&old, &known));
        let mut variants = [
            known.clone(),
            known.clone(),
            known.clone(),
            known.clone(),
            known.clone(),
        ];
        variants[0].backend = ManagedBackend::PrivateOllama;
        variants[1].installation = [4; 32];
        variants[2].model = [4; 32];
        variants[3].policy = [4; 32];
        variants[4].generation_nonce = nonce(10);
        for other in variants {
            assert!(!same_format_value(&other.encode(), &known));
        }
        // Equal format values alone are not a release: known marker still
        // classifies globally held even when all bytes exactly match.
        assert_eq!(observed(&bytes), FormatStartup::GloballyHeldManagedV2);
    }
    #[test]
    fn alternate_leaf_or_uncertain_inventory_cannot_open_an_independent_backend() {
        use FormatStartup::*;
        let bytes = fixture(ManagedBackend::PrivateOllama).encode();
        for leaf in [
            "",
            "local-inference-v2.pending",
            "stdio.pending",
            "local-inference-v1.PENDING",
            LOCK_LEAF,
            "../local-inference-v1.pending",
            "local-inference-v1.pending.tmp",
        ] {
            assert_eq!(
                classify(ClaimedInventory::Absent { leaf }),
                GloballyHeldUnknown
            );
            assert_eq!(
                classify(ClaimedInventory::RegularBytes {
                    leaf,
                    bytes: &bytes
                }),
                GloballyHeldUnknown
            );
        }
        for x in [
            ClaimedInventory::NamespaceOrLockUnverified,
            ClaimedInventory::ReadOrScanUncertain,
            ClaimedInventory::UnexpectedObjectOrEntry,
            ClaimedInventory::AmbiguousInventory,
        ] {
            assert_eq!(classify(x), GloballyHeldUnknown);
        }
        assert_eq!(
            classify(ClaimedInventory::Absent { leaf: MARKER_LEAF }),
            ClaimedAbsenceRequiresActualLockedProof
        );
    }
}
