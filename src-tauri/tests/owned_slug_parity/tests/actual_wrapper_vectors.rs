use manus_held_slug_parity::{
    bounded_raw_wrapper_slug, check_assigned_utf16, check_assigned_utf8, Reject,
};
use serde_json::Value;
fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/js-oracle.json")).unwrap()
}
#[test]
fn exact_fifty_nine_actual_js_wrapper_and_fence_vectors() {
    let root = fixture();
    let rows = root["vectors"].as_array().unwrap();
    assert_eq!(rows.len(), 59);
    for row in rows {
        let id = row["id"].as_str().unwrap();
        let units: Vec<u16> = if let Some(text) = row["text"].as_str() {
            assert!(row.get("utf16").is_none(), "{id}: ambiguous input");
            text.encode_utf16().collect()
        } else {
            row["utf16"]
                .as_array()
                .unwrap()
                .iter()
                .map(|x| u16::try_from(x.as_u64().unwrap()).unwrap())
                .collect()
        };
        let expected = row["expectedOrdinarySlug"].as_str().unwrap().to_owned();
        let eligible = row["assignedEligible"].as_bool().unwrap();
        assert_eq!(
            bounded_raw_wrapper_slug(&units),
            Some(expected.clone()),
            "{id}: ordinary JS"
        );
        let got = check_assigned_utf16(&units);
        assert_eq!(got.is_ok(), eligible, "{id}: assigned fence");
        if eligible {
            assert_eq!(got, Ok(expected.clone()), "{id}: exact typed result");
        }
        if let Ok(text) = String::from_utf16(&units) {
            let native = check_assigned_utf8(text.as_bytes());
            assert_eq!(native.is_ok(), eligible, "{id}: scalar transport");
            if eligible {
                assert_eq!(native, Ok(expected), "{id}: exact UTF-8 result");
            }
        } else {
            assert!(!eligible);
            assert!(got.is_err(), "{id}: lossless refusal");
        }
    }
}
#[test]
fn five_invalid_utf8_transports_are_not_repaired() {
    let root = fixture();
    let rows = root["invalidUtf8"].as_array().unwrap();
    assert_eq!(rows.len(), 5);
    for row in rows {
        let x: Vec<u8> = row["bytes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| u8::try_from(v.as_u64().unwrap()).unwrap())
            .collect();
        assert_eq!(
            check_assigned_utf8(&x),
            Err(Reject::MalformedUnicode),
            "{}",
            row["id"]
        );
    }
}
