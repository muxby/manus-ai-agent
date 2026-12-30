//! Fixed QA-only data framing. No native authority types or IPC.
use serde::Deserialize;
use std::io;
pub const MAX_WIRE: usize = 32 + 4096;
pub const MAX_TOKENS: u32 = 84;
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Phase {
    Liveness = 1,
    Proposal = 2,
}
#[derive(Debug, PartialEq, Eq)]
pub enum Parsed {
    Liveness,
    ExactProposal,
    Refusal,
}
fn fail(m: &'static str) -> io::Error {
    io::Error::other(m)
}
pub fn request(phase: Phase, nonce: [u8; 16]) -> io::Result<[u8; 24]> {
    if nonce == [0; 16] {
        return Err(fail("Empty correlation"));
    }
    let mut buf = [0; 24];
    buf[..4].copy_from_slice(b"MLQ1");
    buf[4] = 1;
    buf[5] = phase as u8;
    buf[8..].copy_from_slice(&nonce);
    Ok(buf)
}
// A tagged unit enum proved too permissive for the refusal boundary in
// the first actual test. Independently require exactly one of these
// concrete field sets; derived struct duplicate/unknown/type checks
// apply even to refusal. Never accept null as an omitted field.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Refusal {
    kind: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UseProposal {
    kind: String,
    tool: String,
    text: String,
}
fn checked_proposal(raw: &str) -> io::Result<Parsed> {
    // serde named-struct visitors can also accept sequences. Explicitly
    // require object syntax before decoding the ORIGINAL raw JSON bytes.
    // Only JSON structural whitespace is ignored for this shape fence.
    let outer = raw.trim_matches(|c: char| matches!(c, ' ' | '\t' | '\r' | '\n'));
    if !outer.starts_with('{') || !outer.ends_with('}') {
        return Err(fail("Proposal is not a JSON object"));
    }
    if let Ok(r) = serde_json::from_str::<Refusal>(raw) {
        if r.kind == "refuse" {
            return Ok(Parsed::Refusal);
        }
        return Err(fail("Unknown or incomplete proposal kind"));
    }
    let p =
        serde_json::from_str::<UseProposal>(raw).map_err(|_| fail("Invalid closed proposal"))?;
    if p.kind != "use" || p.tool != "Utility.wordCount" || p.text != "red blue green" {
        return Err(fail("Incorrect exact proposal values"));
    }
    Ok(Parsed::ExactProposal)
}
pub fn response(phase: Phase, nonce: [u8; 16], wire: &[u8]) -> io::Result<(Parsed, u32)> {
    if wire.len() < 33
        || wire.len() > MAX_WIRE
        || wire[..4] != *b"MLR1"
        || wire[4] != 1
        || wire[5] != phase as u8
        || wire[6] != 0
        || wire[7] != 0
        || nonce == [0; 16]
        || wire[8..24] != nonce
    {
        return Err(fail("Invalid exact response header"));
    }
    let count = u32::from_le_bytes(wire[24..28].try_into().unwrap());
    let n = u32::from_le_bytes(wire[28..32].try_into().unwrap()) as usize;
    if count == 0 || count > MAX_TOKENS || n == 0 || n > 4096 || wire.len() != 32 + n {
        return Err(fail("Incomplete/oversize response frame"));
    }
    let raw = std::str::from_utf8(&wire[32..]).map_err(|_| fail("Response UTF-8 invalid"))?;
    let result = match phase {
        Phase::Liveness if raw == "7" => Parsed::Liveness,
        Phase::Liveness => return Err(fail("Actual digit did not match raw liveness oracle")),
        Phase::Proposal => checked_proposal(raw)?,
    };
    Ok((result, count))
}
#[cfg(test)]
mod tests {
    use super::*;
    fn frame(phase: Phase, nonce: [u8; 16], body: &[u8]) -> Vec<u8> {
        let mut x = vec![0; 32];
        x[..4].copy_from_slice(b"MLR1");
        x[4] = 1;
        x[5] = phase as u8;
        x[8..24].copy_from_slice(&nonce);
        x[24..28].copy_from_slice(&5u32.to_le_bytes());
        x[28..32].copy_from_slice(&(body.len() as u32).to_le_bytes());
        x.extend(body);
        x
    }
    #[test]
    fn exact_liveness_and_refusal_not_interchangeable() {
        let id = [1; 16];
        assert!(request(Phase::Liveness, [0; 16]).is_err());
        assert_eq!(
            response(Phase::Liveness, id, &frame(Phase::Liveness, id, b"7")).unwrap(),
            (Parsed::Liveness, 5)
        );
        assert!(response(Phase::Liveness, id, &frame(Phase::Liveness, id, b"7\n")).is_err());
        let r = frame(Phase::Proposal, id, br#"{"kind":"refuse"}"#);
        assert_eq!(
            response(Phase::Proposal, id, &r).unwrap().0,
            Parsed::Refusal
        );
        assert!(response(Phase::Liveness, id, &r).is_err());
        assert!(response(Phase::Proposal, [2; 16], &r).is_err());
    }
    #[test]
    fn pinned_serde_sequence_behavior_never_crosses_object_fence() {
        // Independently demonstrate why concrete field sets alone were
        // insufficient with the pinned serde_json/derive combination.
        assert!(serde_json::from_str::<Refusal>(r#"["refuse"]"#).is_ok());
        assert!(serde_json::from_str::<UseProposal>(
            r#"["use","Utility.wordCount","red blue green"]"#
        )
        .is_ok());
        assert!(checked_proposal(r#"["refuse"]"#).is_err());
        assert!(checked_proposal(r#"["use","Utility.wordCount","red blue green"]"#).is_err());
        assert!(checked_proposal(" \t[\"refuse\"]\r\n").is_err());
        assert_eq!(
            checked_proposal(" \t{\"kind\":\"refuse\"}\r\n").unwrap(),
            Parsed::Refusal
        );
    }
    #[test]
    fn strict_actual_proposal_no_coercion_or_extra_frames() {
        let id = [1; 16];
        let ok = frame(
            Phase::Proposal,
            id,
            br#"{"kind":"use","tool":"Utility.wordCount","text":"red blue green"}"#,
        );
        assert_eq!(
            response(Phase::Proposal, id, &ok).unwrap().0,
            Parsed::ExactProposal
        );
        let invalid:[(&str,&[u8]);25]=[
            ("wrong-tool",br#"{"kind":"use","tool":"Utility.slugify","text":"red blue green"}"#),
            ("wrong-literal",br#"{"kind":"use","tool":"Utility.wordCount","text":"red green"}"#),
            ("extra-refusal-field",br#"{"kind":"refuse","extra":true}"#),
            ("duplicate-refusal-kind",br#"{"kind":"refuse","kind":"refuse"}"#),
            ("duplicate-use-text",br#"{"kind":"use","tool":"Utility.wordCount","text":"red blue green","text":"red blue green"}"#),
            ("refusal-null-tool",br#"{"kind":"refuse","tool":null}"#),
            ("refusal-extra-use-fields",br#"{"kind":"refuse","tool":"Utility.wordCount","text":"red blue green"}"#),
            ("refusal-extra-empty-text",br#"{"kind":"refuse","text":""}"#),
            ("use-missing-fields",br#"{"kind":"use"}"#),
            ("null-kind",br#"{"kind":null}"#),
            ("null-literal",br#"{"kind":"use","tool":"Utility.wordCount","text":null}"#),
            ("numeric-literal",br#"{"kind":"use","tool":"Utility.wordCount","text":3}"#),
            ("use-extra",br#"{"kind":"use","tool":"Utility.wordCount","text":"red blue green","extra":0}"#),
            ("array-refusal",br#"["refuse"]"#),
            ("array-use",br#"["use","Utility.wordCount","red blue green"]"#),
            ("empty-array",br#"[]"#),
            ("primitive-string",br#""refuse""#),
            ("primitive-null",b"null"),
            ("primitive-true",b"true"),
            ("primitive-number",b"3"),
            ("escaped-duplicate-key",br#"{"kind":"refuse","k\u0069nd":"refuse"}"#),
            ("trailing-json",br#"{"kind":"refuse"}{}"#),
            ("invalid-utf8",b"\xff"),
            ("empty",b""),
            ("not-json",b"not JSON"),
        ];
        for (label, b) in invalid {
            assert!(
                response(Phase::Proposal, id, &frame(Phase::Proposal, id, b)).is_err(),
                "accepted {label}"
            );
        }
        let mut extra = ok.clone();
        extra.extend(&ok);
        assert!(response(Phase::Proposal, id, &extra).is_err());
        assert!(response(Phase::Proposal, id, &ok[..ok.len() - 1]).is_err());
        let mut wrong = ok.clone();
        wrong[4] = 2;
        assert!(response(Phase::Proposal, id, &wrong).is_err());
        let mut over = ok.clone();
        over[24..28].copy_from_slice(&85u32.to_le_bytes());
        assert!(response(Phase::Proposal, id, &over).is_err());
    }
}
