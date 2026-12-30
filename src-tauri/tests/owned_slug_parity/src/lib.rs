//! Independent pure held slug QA oracle. Not a registered utility, model
//! adapter, approval, result receipt, or authority to execute an operation.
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

// Same immutable assigned fence as the independently verified count fixture.
// These two fixed tables are independently compared with the actual Node
// Unicode classes and the pinned H76 regex over the complete scalar range.
fn es_separator(u: u32) -> bool {
    matches!(u, 0x0009..=0x000d | 0x0020 | 0x00a0 | 0x1680 |
        0x2000..=0x200a | 0x2028..=0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff)
}
fn assigned_forbidden(u: u32) -> bool {
    matches!(u, 0x0000..=0x001f | 0x007f..=0x009f | 0x00ad |
        0x0600..=0x0605 | 0x061c | 0x06dd | 0x070f | 0x0890..=0x0891 |
        0x08e2 | 0x180e | 0x200b..=0x200f | 0x2028..=0x202e |
        0x2060..=0x2064 | 0x2066..=0x206f | 0xd800..=0xdfff |
        0xfeff | 0xfff9..=0xfffb | 0x110bd | 0x110cd | 0x13430..=0x1343f |
        0x1bca0..=0x1bca3 | 0x1d173..=0x1d17a | 0xe0001 | 0xe0020..=0xe007f)
}

#[derive(Default)]
struct Projection {
    out: String,
    separator_pending: bool,
}
impl Projection {
    fn separator(&mut self) {
        self.separator_pending = true;
    }
    fn ascii(&mut self, c: char) {
        if self.separator_pending && !self.out.is_empty() {
            self.out.push('-');
        }
        self.separator_pending = false;
        self.out.push(c);
    }
    // Exact projection of Unicode 17 default whole-string lowercase
    // followed by the existing ASCII alnum filter. Of non-ASCII inputs,
    // only Kelvin sign and dotted capital I emit retained ASCII. Dotted I
    // also emits the mark, meaning a separator before the next retained
    // letter. Contextual default final sigma remains non-ASCII in either
    // form. No NFKD, normalization, transliteration, locale, trim rewrite or
    // Rust generic Unicode alphanumeric semantics.
    fn scalar(&mut self, c: char) {
        match c {
            'A'..='Z' => self.ascii(c.to_ascii_lowercase()),
            'a'..='z' | '0'..='9' => self.ascii(c),
            '\u{212a}' => self.ascii('k'),
            '\u{0130}' => {
                self.ascii('i');
                self.separator();
            }
            _ => self.separator(),
        }
    }
    fn finish(self) -> String {
        self.out
    }
}

#[derive(Default)]
struct AdmittedScan {
    projected: Projection,
    bytes: usize,
    nonblank: bool,
}
impl AdmittedScan {
    fn take(&mut self, c: char) -> Result<(), Reject> {
        self.bytes += c.len_utf8();
        if self.bytes > MAX_EXACT_BYTES {
            return Err(Reject::TooLong);
        }
        if assigned_forbidden(c as u32) {
            return Err(Reject::ForbiddenScalar);
        }
        self.nonblank |= !es_separator(c as u32);
        self.projected.scalar(c);
        Ok(())
    }
    fn finish(self) -> Result<String, Reject> {
        if !self.nonblank {
            return Err(Reject::Blank);
        }
        let out = self.projected.finish();
        // U+0130 occupies two UTF-8 bytes before projection, and emits at
        // most i and a separator; remaining scalars emit ≤source bytes.
        if out.len() > MAX_EXACT_BYTES {
            return Err(Reject::TooLong);
        }
        Ok(out) // Ok("") is a legitimate string, not denial or no result.
    }
}

pub fn check_assigned_utf16(units: &[u16]) -> Result<String, Reject> {
    if units.len() > MAX_EXACT_UNITS {
        return Err(Reject::TooLong);
    }
    let mut scan = AdmittedScan::default();
    for scalar in char::decode_utf16(units.iter().copied()) {
        scan.take(scalar.map_err(|_| Reject::MalformedUnicode)?)?;
    }
    scan.finish()
}
pub fn check_assigned_utf8(bytes: &[u8]) -> Result<String, Reject> {
    if bytes.len() > MAX_EXACT_BYTES {
        return Err(Reject::TooLong);
    }
    let text = std::str::from_utf8(bytes).map_err(|_| Reject::MalformedUnicode)?;
    let mut scan = AdmittedScan::default();
    for c in text.chars() {
        scan.take(c)?;
    }
    scan.finish()
}

// Bounded comparison only, not an assignment policy. Ordinary JS strings
// may contain lone surrogates; JS's ASCII filter treats those as separators.
pub fn bounded_raw_wrapper_slug(units: &[u16]) -> Option<String> {
    if units.len() > 4096 {
        return None;
    }
    let mut state = Projection::default();
    for scalar in char::decode_utf16(units.iter().copied()) {
        match scalar {
            Ok(c) => state.scalar(c),
            Err(_) => state.separator(),
        }
    }
    Some(state.finish())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_normalization_or_locale_and_empty_is_not_missing() {
        for (x, y) in [
            ("AİB", "ai-b"),
            ("KİK", "ki-k"),
            ("Crème brûlée", "cr-me-br-l-e"),
            ("éx", "x"),
            ("e\u{301}x", "e-x"),
            ("ΟΣ AΣZ", "a-z"),
            ("東京", ""),
            ("?!", ""),
            ("2", "2"),
            ("a\u{a0}B", "a-b"),
        ] {
            assert_eq!(check_assigned_utf8(x.as_bytes()), Ok(y.to_owned()));
        }
        assert_eq!(check_assigned_utf8(" ".as_bytes()), Err(Reject::Blank));
        assert_eq!(
            check_assigned_utf8("a\u{feff}b".as_bytes()),
            Err(Reject::ForbiddenScalar)
        );
        assert_eq!(
            check_assigned_utf8("a\u{85}b".as_bytes()),
            Err(Reject::ForbiddenScalar)
        );
        assert_eq!(
            bounded_raw_wrapper_slug(&[65, 0xd800, 90]),
            Some("a-z".to_owned())
        );
        assert_eq!(
            check_assigned_utf16(&[65, 0xd800, 90]),
            Err(Reject::MalformedUnicode)
        );
        assert_eq!(
            check_assigned_utf8("İ".repeat(512).as_bytes())
                .unwrap()
                .len(),
            1023
        );
        assert_eq!(
            check_assigned_utf8("İ".repeat(513).as_bytes()),
            Err(Reject::TooLong)
        );
        assert_eq!(
            check_assigned_utf8("a".repeat(1024).as_bytes())
                .unwrap()
                .len(),
            1024
        );
        assert_eq!(
            check_assigned_utf8("a".repeat(1025).as_bytes()),
            Err(Reject::TooLong)
        );
        assert_eq!(bounded_raw_wrapper_slug(&vec![65; 4097]), None);
    }
    #[test]
    fn exhaustive_actual_js_scalar_context_and_fence() {
        // Test-local independent JS reference, no authority or source inputs.
        let output = std::process::Command::new("node")
            .arg("tests/oracle-exhaustive.mjs")
            .env_clear()
            .env(
                "PATH",
                std::env::var_os("PATH").expect("trusted Node on PATH"),
            )
            .env("LANG", "C")
            .current_dir(env!("CARGO_MANIFEST_DIR"))
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "fixed ECMAScript oracle unavailable"
        );
        // Each code point has exactly one 14-byte record; compare every
        // ordinary standalone/context result and eligibility directly.
        let end = output
            .stdout
            .iter()
            .position(|&b| b == b'\n')
            .expect("oracle header");
        assert!(end <= 256);
        let metadata: serde_json::Value = serde_json::from_slice(&output.stdout[..end]).unwrap();
        assert_eq!(metadata["unicode"].as_str(), Some("17.0"));
        let records = &output.stdout[end + 1..];
        const WIDTH: usize = 14;
        assert_eq!(records.len(), 0x110000 * WIDTH);
        let h76 = regex::Regex::new(r"[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]").unwrap();
        let mut units = [0u16; 2];
        let mut bytes = [0u8; 4];
        // All code-point values including the surrogate range, represented
        // in JS as one lone UTF-16 unit for those invalid-scalar values.
        for cp in 0..0x110000u32 {
            let value = if let Some(c) = char::from_u32(cp) {
                assert_eq!(
                    assigned_forbidden(cp),
                    h76.is_match(c.encode_utf8(&mut bytes))
                );
                c.encode_utf16(&mut units)
            } else {
                units[0] = cp as u16;
                &mut units[..1]
            };
            let mut context = [65u16; 4];
            context[1..1 + value.len()].copy_from_slice(value);
            context[1 + value.len()] = 90;
            let offset = cp as usize * WIDTH;
            let exact = &records[offset..offset + WIDTH];
            for (i, text) in [&*value, &context[..value.len() + 2]]
                .into_iter()
                .enumerate()
            {
                let rec = &exact[i * 6..i * 6 + 6];
                let len = rec[0] as usize;
                assert!(len <= 4 && rec[1 + len..5].iter().all(|&b| b == 0));
                let js = std::str::from_utf8(&rec[1..1 + len]).unwrap();
                assert_eq!(
                    bounded_raw_wrapper_slug(text).as_deref(),
                    Some(js),
                    "ordinary at U+{cp:04X}, context {i}"
                );
                assert!(rec[5] <= 1);
                let actual = check_assigned_utf16(text);
                assert_eq!(
                    actual.is_ok(),
                    rec[5] == 1,
                    "assigned fence at U+{cp:04X}, context {i}"
                );
                if let Ok(v) = actual {
                    assert_eq!(v, js);
                }
            }
            assert_eq!(
                u8::from(es_separator(cp)),
                exact[12],
                "ES separator U+{cp:04X}"
            );
            assert_eq!(
                u8::from(assigned_forbidden(cp)),
                exact[13],
                "assigned exclusion U+{cp:04X}"
            );
        }
    }
}
