use manus_held_count_parity::{
    bounded_raw_wrapper_count, check_assigned_utf16, check_assigned_utf8, Reject,
};
use serde_json::Value;

fn fixtures() -> Value {
    serde_json::from_str(include_str!("../fixtures/js-oracle.json")).unwrap()
}

#[test]
fn hundred_and_two_actual_js_wrapper_and_assigned_fence_observations() {
    let f = fixtures();
    let vectors = f["vectors"].as_array().unwrap();
    assert_eq!(vectors.len(), 102);
    for row in vectors {
        let id = row["id"].as_str().unwrap();
        let units: Vec<_> = if let Some(s) = row["text"].as_str() {
            assert!(row.get("utf16").is_none(), "{id}: ambiguous encoding");
            s.encode_utf16().collect()
        } else {
            row["utf16"]
                .as_array()
                .unwrap()
                .iter()
                .map(|unit| u16::try_from(unit.as_u64().unwrap()).unwrap())
                .collect()
        };
        let ordinary = u16::try_from(row["expectedOrdinaryCount"].as_u64().unwrap()).unwrap();
        let eligible = row["assignedEligible"].as_bool().unwrap();
        assert_eq!(
            bounded_raw_wrapper_count(&units),
            Some(ordinary),
            "{id}: ordinary JS"
        );
        let held = check_assigned_utf16(&units);
        assert_eq!(held.is_ok(), eligible, "{id}: actual assigned fence");
        if eligible {
            assert_eq!(held, Ok(ordinary), "{id}: accepted exact count");
        }
        if let Ok(s) = String::from_utf16(&units) {
            let utf8 = check_assigned_utf8(s.as_bytes());
            assert_eq!(utf8.is_ok(), eligible, "{id}: transported scalar");
            if eligible {
                assert_eq!(utf8, Ok(ordinary), "{id}: exact UTF-8 count");
            }
        } else {
            assert!(!eligible);
            assert!(held.is_err(), "{id}: must not repair malformed string");
        }
    }
}

#[test]
fn five_noncanonical_or_malformed_transport_byte_sequences_refused() {
    let f = fixtures();
    let vectors = f["invalidUtf8"].as_array().unwrap();
    assert_eq!(vectors.len(), 5);
    for row in vectors {
        let bytes: Vec<_> = row["bytes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|b| u8::try_from(b.as_u64().unwrap()).unwrap())
            .collect();
        assert_eq!(
            check_assigned_utf8(&bytes),
            Err(Reject::MalformedUnicode),
            "{}",
            row["id"]
        );
    }
}
