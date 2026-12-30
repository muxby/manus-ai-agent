//! Pure held durable-marker FORMAT, not a filesystem implementation.
//! A parsed record or supplied observation is NEVER a verified startup,
//! persistence, clear, transport, or server-termination receipt. There is
//! intentionally no conversion to the native gate's private proof types.
//! The future actual app-owned, locked, no-follow durable store must
//! independently establish object provenance, persistence and removal.
use sha2::{Digest, Sha256};

// Exactly one fixed pending leaf for the entire single-active local broker.
// Never accept a user/model path, alternate case, suffix, temp file or alias.
// The actual dedicated directory, process lock and regular-file identity
// are external prerequisites; these names are not permission to access them.
pub(crate) const MARKER_BASENAME: &str = "local-inference-v1.pending";
pub(crate) const LOCK_BASENAME: &str = "local-inference-v1.lock";
const MAGIC: &[u8; 16] = b"MANUS-LIG-MARKER";
const VERSION: u8 = 1;
const VERSION_OFFSET: usize = 16;
const PORT_OFFSET: usize = 17;
const NONCE_OFFSET: usize = 19;
const BODY_LEN: usize = 35;
pub(crate) const MARKER_LEN: usize = 67;

// Fixed binary schema, exact bytes only:
// [0..16) magic, [16] version, [17..19) nonzero u16 BE effective port,
// [19..35) opaque RFC4122 variant / v4 shaped nonce, [35..67) SHA-256
// of the preceding 35 bytes. Digest detects corruption, NOT authenticity.
// No URL, prompt, model, user ID, credential, path, or raw provider output.
#[derive(Clone, PartialEq, Eq)]
#[cfg_attr(test, derive(Debug))]
pub(crate) struct MarkerRecord {
    port: u16,
    nonce: [u8; 16],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum MarkerError {
    Length,
    Magic,
    Version,
    Digest,
    Port,
    Nonce,
}

impl MarkerRecord {
    // This is only a format value. A future native lock/transport owner must
    // supply a genuinely fresh independently minted random nonce and bind it
    // to the exact generation ticket; shape validation alone is not proof.
    pub(crate) fn new(port: u16, nonce: [u8; 16]) -> Result<Self, MarkerError> {
        if port == 0 { return Err(MarkerError::Port); }
        if nonce[6] & 0xf0 != 0x40 || nonce[8] & 0xc0 != 0x80 {
            return Err(MarkerError::Nonce);
        }
        Ok(Self { port, nonce })
    }

    pub(crate) fn port(&self) -> u16 { self.port }

    pub(crate) fn encode(&self) -> [u8; MARKER_LEN] {
        let mut bytes = [0u8; MARKER_LEN];
        bytes[..MAGIC.len()].copy_from_slice(MAGIC);
        bytes[VERSION_OFFSET] = VERSION;
        bytes[PORT_OFFSET..NONCE_OFFSET].copy_from_slice(&self.port.to_be_bytes());
        bytes[NONCE_OFFSET..BODY_LEN].copy_from_slice(&self.nonce);
        let digest = Sha256::digest(&bytes[..BODY_LEN]);
        bytes[BODY_LEN..].copy_from_slice(&digest);
        bytes
    }
}

pub(crate) fn parse_marker(bytes: &[u8]) -> Result<MarkerRecord, MarkerError> {
    // Bound before indexing, allocating, decoding or hashing. Actual store
    // must ALSO cap the read to MARKER_LEN+1 bytes, not read an unbounded file.
    if bytes.len() != MARKER_LEN { return Err(MarkerError::Length); }
    if bytes[..MAGIC.len()] != MAGIC[..] { return Err(MarkerError::Magic); }
    if bytes[VERSION_OFFSET] != VERSION { return Err(MarkerError::Version); }
    let digest = Sha256::digest(&bytes[..BODY_LEN]);
    if bytes[BODY_LEN..] != digest[..] { return Err(MarkerError::Digest); }
    let port = u16::from_be_bytes([bytes[PORT_OFFSET], bytes[PORT_OFFSET + 1]]);
    let mut nonce = [0u8; 16];
    nonce.copy_from_slice(&bytes[NONCE_OFFSET..BODY_LEN]);
    MarkerRecord::new(port, nonce)
}

// Byte/value comparison is necessary but not sufficient for a durable clear.
// The future native store must revalidate actual same open regular file,
// process lock, exact gate ticket/phase, and durable unlink + parent sync.
// This helper does not remove a file or create any private proof.
pub(crate) fn matches_expected_marker(bytes: &[u8], expected: &MarkerRecord) -> bool {
    parse_marker(bytes).is_ok_and(|parsed| &parsed == expected)
}

// These are supplied descriptive observations only. Anyone constructing an
// enum is NOT proving a lock, file kind, origin, absence or successful read.
// The actual future native store must establish those facts independently.
pub(crate) enum StartupObservation<'a> {
    ClaimedAbsent { leaf: &'a str },
    ClaimedRegularBytes { leaf: &'a str, bytes: &'a [u8] },
    LockOrDirectoryUnverified,
    ReadOrScanUncertain,
    UnexpectedObject,
    AmbiguousEntries,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum BlockedReason {
    InvalidLeaf,
    LockOrDirectoryUnverified,
    ReadOrScanUncertain,
    UnexpectedObject,
    AmbiguousEntries,
    InvalidMarker(MarkerError),
}

#[derive(PartialEq, Eq)]
#[cfg_attr(test, derive(Debug))]
pub(crate) enum StartupAssessment {
    // No marker was reported; NOT proof a clean startup is safe.
    NoMarkerObserved,
    // Any valid pending marker implies unresolved work. The gate must
    // start globally sealed, not merely block this first-hop recipient.
    Unresolved(MarkerRecord),
    // Cannot establish even the marker identity; refuse startup admission.
    Blocked(BlockedReason),
}

pub(crate) fn assess_startup(observation: StartupObservation<'_>) -> StartupAssessment {
    use StartupAssessment::*;
    match observation {
        StartupObservation::ClaimedAbsent { leaf } if leaf == MARKER_BASENAME => NoMarkerObserved,
        StartupObservation::ClaimedRegularBytes { leaf, bytes } if leaf == MARKER_BASENAME => {
            match parse_marker(bytes) {
                Ok(record) => Unresolved(record),
                Err(error) => Blocked(BlockedReason::InvalidMarker(error)),
            }
        }
        StartupObservation::ClaimedAbsent { .. } | StartupObservation::ClaimedRegularBytes { .. } =>
            Blocked(BlockedReason::InvalidLeaf),
        StartupObservation::LockOrDirectoryUnverified => Blocked(BlockedReason::LockOrDirectoryUnverified),
        StartupObservation::ReadOrScanUncertain => Blocked(BlockedReason::ReadOrScanUncertain),
        StartupObservation::UnexpectedObject => Blocked(BlockedReason::UnexpectedObject),
        StartupObservation::AmbiguousEntries => Blocked(BlockedReason::AmbiguousEntries),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn nonce() -> [u8; 16] {
        [0x01,0x23,0x45,0x67,0x89,0xab,0x4c,0xde,0x8f,0x10,0x32,0x54,0x76,0x98,0xba,0xdc]
    }
    fn rehash(bytes: &mut [u8; MARKER_LEN]) {
        let digest = Sha256::digest(&bytes[..BODY_LEN]);
        bytes[BODY_LEN..].copy_from_slice(&digest);
    }
    fn record() -> MarkerRecord { MarkerRecord::new(11434, nonce()).unwrap() }

    #[test]
    fn fixed_schema_exact_header_and_round_trip_no_variable_fields() {
        let r = record();
        let bytes = r.encode();
        assert_eq!(bytes.len(), 67);
        assert_eq!(&bytes[..16], b"MANUS-LIG-MARKER");
        assert_eq!(bytes[16], 1);
        assert_eq!(&bytes[17..19], &[0x2c, 0xaa]);
        assert_eq!(&bytes[19..35], &nonce());
        assert_eq!(parse_marker(&bytes), Ok(r.clone()));
        assert_eq!(parse_marker(&bytes).unwrap().encode(), bytes);
        for p in [1,80,443,65535] {
            let value = MarkerRecord::new(p, nonce()).unwrap();
            assert_eq!(parse_marker(&value.encode()).unwrap().port(), p);
        }
    }

    #[test]
    fn fixed_leaf_names_not_identifiers_or_paths_from_request() {
        assert_eq!(MARKER_BASENAME, "local-inference-v1.pending");
        assert_eq!(LOCK_BASENAME, "local-inference-v1.lock");
        assert_ne!(MARKER_BASENAME, LOCK_BASENAME);
        for name in ["", ".", "..", "../local-inference-v1.pending",
            "LOCAL-INFERENCE-V1.PENDING", "local-inference-v1.pending.tmp",
            "local-inference-v1.pending.", "local-inference-v1.pending:stream",
            "local-inference-v1.lock", "local-inference-v2.pending",
            "child/local-inference-v1.pending", "child\\local-inference-v1.pending"] {
            assert_eq!(assess_startup(StartupObservation::ClaimedAbsent { leaf:name }),
                StartupAssessment::Blocked(BlockedReason::InvalidLeaf));
            assert_eq!(assess_startup(StartupObservation::ClaimedRegularBytes { leaf:name, bytes:&record().encode() }),
                StartupAssessment::Blocked(BlockedReason::InvalidLeaf));
        }
    }

    #[test]
    fn refuses_every_truncation_extra_trailing_and_incompatible_format() {
        let bytes = record().encode();
        for length in 0..MARKER_LEN {
            assert_eq!(parse_marker(&bytes[..length]), Err(MarkerError::Length));
        }
        for tail in [vec![0], vec![b'\n'], vec![0;128]] {
            let mut more = bytes.to_vec();
            more.extend(tail);
            assert_eq!(parse_marker(&more), Err(MarkerError::Length));
        }
        assert_eq!(parse_marker(b"{\"port\":11434}"), Err(MarkerError::Length));
    }

    #[test]
    fn rejects_magic_or_version_even_with_recomputed_checksum() {
        let mut bytes = record().encode();
        bytes[0] ^= 1;
        rehash(&mut bytes);
        assert_eq!(parse_marker(&bytes), Err(MarkerError::Magic));
        let mut bytes = record().encode();
        bytes[VERSION_OFFSET] = 2;
        rehash(&mut bytes);
        assert_eq!(parse_marker(&bytes), Err(MarkerError::Version));
    }

    #[test]
    fn rejects_each_single_bit_byte_corruption_not_just_checksum_tail() {
        let exact = record().encode();
        for at in 0..MARKER_LEN {
            let mut corrupt = exact;
            corrupt[at] ^= 1;
            assert!(parse_marker(&corrupt).is_err());
        }
    }

    #[test]
    fn refuses_zero_port_and_non_v4_or_variant_nonce_even_with_valid_digest() {
        let mut bytes = record().encode();
        bytes[PORT_OFFSET..NONCE_OFFSET].copy_from_slice(&[0,0]);
        rehash(&mut bytes);
        assert_eq!(parse_marker(&bytes), Err(MarkerError::Port));
        let mut invalid = nonce(); invalid[6] = 0x5c;
        assert_eq!(MarkerRecord::new(1, invalid), Err(MarkerError::Nonce));
        let mut bytes = record().encode();
        bytes[NONCE_OFFSET+6] = 0x5c;
        rehash(&mut bytes);
        assert_eq!(parse_marker(&bytes), Err(MarkerError::Nonce));
        let mut bytes = record().encode();
        bytes[NONCE_OFFSET+8] = 0xcf;
        rehash(&mut bytes);
        assert_eq!(parse_marker(&bytes), Err(MarkerError::Nonce));
    }

    #[test]
    fn exact_expected_record_required_for_clear_comparison_no_receipt_minted() {
        let expected = record();
        assert!(matches_expected_marker(&expected.encode(), &expected));
        let other_port = MarkerRecord::new(9090, nonce()).unwrap();
        assert!(!matches_expected_marker(&other_port.encode(), &expected));
        let mut other_nonce = nonce(); other_nonce[0] ^= 0x10;
        let other = MarkerRecord::new(11434, other_nonce).unwrap();
        assert!(!matches_expected_marker(&other.encode(), &expected));
        let mut damaged = expected.encode(); damaged[MARKER_LEN-1]^=1;
        assert!(!matches_expected_marker(&damaged, &expected));
        assert!(!matches_expected_marker(&damaged[..MARKER_LEN-1], &expected));
    }

    #[test]
    fn only_reported_exact_absence_and_valid_pending_bytes_receive_candidates() {
        let exact = record();
        assert_eq!(assess_startup(StartupObservation::ClaimedAbsent { leaf:MARKER_BASENAME }), StartupAssessment::NoMarkerObserved);
        assert_eq!(assess_startup(StartupObservation::ClaimedRegularBytes { leaf:MARKER_BASENAME, bytes:&exact.encode() }),
            StartupAssessment::Unresolved(exact));
        assert_eq!(assess_startup(StartupObservation::ClaimedRegularBytes { leaf:MARKER_BASENAME, bytes:&[] }),
            StartupAssessment::Blocked(BlockedReason::InvalidMarker(MarkerError::Length)));
    }

    #[test]
    fn unknown_directory_lock_scan_regular_file_and_duplicate_alias_states_fail_closed() {
        for (observation, reason) in [
            (StartupObservation::LockOrDirectoryUnverified, BlockedReason::LockOrDirectoryUnverified),
            (StartupObservation::ReadOrScanUncertain, BlockedReason::ReadOrScanUncertain),
            (StartupObservation::UnexpectedObject, BlockedReason::UnexpectedObject),
            (StartupObservation::AmbiguousEntries, BlockedReason::AmbiguousEntries),
        ] {
            assert_eq!(assess_startup(observation), StartupAssessment::Blocked(reason));
        }
    }
}
