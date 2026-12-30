//! Pure QA oracle, not an app command, implementation, approval or receipt.
//! It deliberately cannot access a run, workspace, registry or model.
#![forbid(unsafe_code)]

pub const MAX_EXACT_UNITS: usize = 1024;
pub const MAX_EXACT_BYTES: usize = 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reject {
    TooLong,
    MalformedUnicode,
    ForbiddenScalar,
    Blank,
}

// ECMAScript WhiteSpace + LineTerminator, not Rust char::is_whitespace().
// U+FEFF separates JS words; U+0085 doesn't. Both are disallowed in an
// assigned literal but MUST still differ for the raw-wrapper comparison.
fn es_separator(u: u32) -> bool {
    matches!(u, 0x0009..=0x000d | 0x0020 | 0x00a0 | 0x1680 |
        0x2000..=0x200a | 0x2028..=0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff)
}

// Explicit fixed Cc/Cf/Cs/Zl/Zp subset table for this QA build. Never
// silently narrow it using is_control()/is_whitespace(). Generated
// classes are independently compared over the whole Unicode range to a
// live ECMAScript engine in the standalone differential test.
fn assigned_forbidden(u: u32) -> bool {
    matches!(u, 0x0000..=0x001f | 0x007f..=0x009f | 0x00ad |
        0x0600..=0x0605 | 0x061c | 0x06dd | 0x070f | 0x0890..=0x0891 |
        0x08e2 | 0x180e | 0x200b..=0x200f | 0x2028..=0x202e |
        0x2060..=0x2064 | 0x2066..=0x206f | 0xd800..=0xdfff |
        0xfeff | 0xfff9..=0xfffb | 0x110bd | 0x110cd | 0x13430..=0x1343f |
        0x1bca0..=0x1bca3 | 0x1d173..=0x1d17a | 0xe0001 | 0xe0020..=0xe007f)
}

#[derive(Default)]
struct Scan {
    previous_word: bool,
    words: u16,
    bytes: usize,
}

impl Scan {
    fn take(&mut self, c: char) -> Result<(), Reject> {
        self.bytes += c.len_utf8();
        if self.bytes > MAX_EXACT_BYTES {
            return Err(Reject::TooLong);
        }
        if assigned_forbidden(c as u32) {
            return Err(Reject::ForbiddenScalar);
        }
        let word = !es_separator(c as u32);
        if word && !self.previous_word {
            self.words += 1;
        }
        self.previous_word = word;
        Ok(())
    }
    fn finish(self) -> Result<u16, Reject> {
        if self.words == 0 {
            Err(Reject::Blank)
        } else {
            // A word and each intervening separator occupy >=1 input byte.
            debug_assert!(self.words <= 512);
            Ok(self.words)
        }
    }
}

/// Returns only a test scalar under the assigned-input intersection. Never
/// decode with replacement, trim/normalize/case-fold a submitted string,
/// interpret a JSON escape literally or treat a leading BOM as insignificant.
pub fn check_assigned_utf16(units: &[u16]) -> Result<u16, Reject> {
    if units.len() > MAX_EXACT_UNITS {
        return Err(Reject::TooLong);
    }
    let mut scan = Scan::default();
    for decoded in char::decode_utf16(units.iter().copied()) {
        scan.take(decoded.map_err(|_| Reject::MalformedUnicode)?)?;
    }
    scan.finish()
}

/// An equivalent scalar sequence transported as *strict* UTF-8. Overlong
/// encodings, CESU-8 surrogate bytes and truncation are not repaired.
pub fn check_assigned_utf8(bytes: &[u8]) -> Result<u16, Reject> {
    if bytes.len() > MAX_EXACT_BYTES {
        return Err(Reject::TooLong);
    }
    let text = std::str::from_utf8(bytes).map_err(|_| Reject::MalformedUnicode)?;
    let mut scan = Scan::default();
    for c in text.chars() {
        scan.take(c)?;
    }
    scan.finish()
}

/// Bounded QA-only comparison with ordinary JS split(/\s+/).filter(Boolean).
/// Even lone JS surrogates count as nonseparator units here. This is *not*
/// the assigned-input gate and cannot authorize model/tool use.
pub fn bounded_raw_wrapper_count(units: &[u16]) -> Option<u16> {
    // Permit out-of-contract boundary cases in a bounded test oracle only.
    if units.len() > 4096 {
        return None;
    }
    let mut words = 0u16;
    let mut previous_word = false;
    for &u in units {
        let word = !es_separator(u32::from(u));
        if word && !previous_word {
            words += 1;
        }
        previous_word = word;
    }
    Some(words)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn raw_and_assigned_channels_are_not_interchangeable() {
        assert_eq!(bounded_raw_wrapper_count(&[97, 0xfeff, 98]), Some(2));
        assert_eq!(bounded_raw_wrapper_count(&[97, 0x85, 98]), Some(1));
        assert_eq!(bounded_raw_wrapper_count(&[0xd800]), Some(1));
        assert_eq!(bounded_raw_wrapper_count(&vec![97; 4097]), None);
        assert_eq!(
            check_assigned_utf16(&[97, 0x85, 98]),
            Err(Reject::ForbiddenScalar)
        );
        assert_eq!(
            check_assigned_utf16(&[0xd800]),
            Err(Reject::MalformedUnicode)
        );
        assert_eq!(
            check_assigned_utf16(&[0xdc00]),
            Err(Reject::MalformedUnicode)
        );
        assert_eq!(check_assigned_utf8(b"a\0b"), Err(Reject::ForbiddenScalar));
        assert_eq!(
            check_assigned_utf8(" \u{a0} ".as_bytes()),
            Err(Reject::Blank)
        );
        assert_eq!(check_assigned_utf8("x\u{a0}y".as_bytes()), Ok(2));
    }
    #[test]
    fn exact_utf_bytes_and_limits_no_lossy_or_normalized_alias() {
        for sample in [
            &b"\xc0\xa0"[..],
            b"\xed\xa0\x80",
            b"\xf4\x90\x80\x80",
            b"\xf0\x9f",
            b"\xff",
        ] {
            assert_eq!(check_assigned_utf8(sample), Err(Reject::MalformedUnicode));
        }
        for sample in ["é", "e\u{301}", "🔵 中"] {
            let u: Vec<_> = sample.encode_utf16().collect();
            assert_eq!(
                check_assigned_utf8(sample.as_bytes()),
                check_assigned_utf16(&u)
            );
            assert!(check_assigned_utf16(&u).is_ok());
        }
        // A normalization step would fit the decomposed string under the
        // byte budget. Exact-input validation must instead reject it.
        assert_eq!(check_assigned_utf8("é".repeat(342).as_bytes()), Ok(1));
        assert_eq!(
            check_assigned_utf8("e\u{301}".repeat(342).as_bytes()),
            Err(Reject::TooLong)
        );
        assert_eq!(check_assigned_utf16(&vec![97; 1025]), Err(Reject::TooLong));
        assert_eq!(check_assigned_utf8(&b"a ".repeat(512)), Ok(512));
    }
    #[test]
    fn live_js_engine_all_codepoints_no_widening() {
        let output = std::process::Command::new("node")
            .arg("tests/oracle-ranges.mjs")
            .env_clear()
            .env(
                "PATH",
                std::env::var_os("PATH").expect("trusted test Node on PATH"),
            )
            .env("LANG", "C")
            .current_dir(env!("CARGO_MANIFEST_DIR"))
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "fixed JS class enumerator could not run"
        );
        let reference: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        fn mask(ranges: &serde_json::Value) -> Vec<bool> {
            let mut out = vec![false; 0x110000];
            for pair in ranges.as_array().unwrap() {
                let lo = pair[0].as_u64().unwrap() as usize;
                let hi = pair[1].as_u64().unwrap() as usize;
                for bit in &mut out[lo..=hi] {
                    assert!(!*bit);
                    *bit = true;
                }
            }
            out
        }
        let (w, f) = (mask(&reference["separator"]), mask(&reference["forbidden"]));
        let h76 = regex::Regex::new(r"[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]").unwrap();
        let mut utf = [0; 4];
        for i in 0..0x110000 {
            if let Some(c) = char::from_u32(i as u32) {
                assert_eq!(
                    assigned_forbidden(i as u32),
                    h76.is_match(c.encode_utf8(&mut utf)),
                    "pinned H76 assigned exclusion differs at U+{i:04X}"
                );
            }
            assert_eq!(
                es_separator(i as u32),
                w[i],
                "JS whitespace class differs at U+{i:04X}"
            );
            assert_eq!(
                assigned_forbidden(i as u32),
                f[i],
                "JS assigned exclusion differs at U+{i:04X}"
            );
        }
    }
}
