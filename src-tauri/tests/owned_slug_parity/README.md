# Held native slug-parity verifier (QA only)

Independent pure native compatibility check for the existing actual JS Utility.slugify wrapper. **Not** a replacement utility, registered command, approved operation, native receipt or worker path. The prior count-parity fixture is unchanged; this crate is separate and has no runtime dependencies.

The actual wrapper computes whole-string default lowercase followed by replacing each non-ASCII-alphanumeric run with a hyphen and removing leading/trailing hyphen. This is not Rust Unicode alphanumeric selection, locale-aware casing, Unicode normalization, NFKD or transliteration. [ECMAScript default lowercase](https://tc39.es/ecma262/multipage/text-processing.html#sec-string.prototype.tolowercase) and pinned Unicode 17 [special casing](https://www.unicode.org/Public/17.0.0/ucd/SpecialCasing.txt) inform the projection, which is tested independently against live JS. In the verified scalar range, only U+0130 (dotted I) → ASCII i plus combining-dot separator, and U+212A (Kelvin sign) → ASCII k retain ASCII from non-ASCII input. Default contextual Greek sigma mappings remain non-ASCII. Source is not rewritten: NFC/NFD remain distinct; ASCII range case lowercases, each other run projects to a separator. Examples:

- AİB → ai-b (the dotted I contributes i and a separator).
- Crème brûlée → cr-me-br-l-e (no transliteration).
- éx → x, whereas decomposed e + U+0301 + x → e-x.
- 東京 or punctuation-only literal → the legitimate empty string, if otherwise eligible. Empty string is not refusal, missing result, numeric zero or a permission.

The assigned fence is the exact same approved bounded valid Unicode input as the count-only QA oracle: nonblank, ≤1024 original UTF-8 bytes and ≤1024 UTF-16 units, no Cc/Cf/Cs/Zl/Zp, strict scalar conversion and no loss/replacement. Every projected output byte fits that bound. U+0085 is forbidden (not JS whitespace); U+FEFF is JS whitespace and also forbidden. Ordinary JS outside this assigned subset may process lone surrogate units and other rejected inputs; the bounded raw-wrapper test comparator reproduces their ASCII projection, but cannot authorize assignment. No scope or accepted input is widened by these tests.

## Reproduce (offline QA only)

From repository root, using a trusted Node on PATH and locked cached Rust dev dependencies:

~~~sh
cargo test --offline --locked --manifest-path src-tauri/tests/owned_slug_parity/Cargo.toml
~~~

- Exact independently provided 59 JS wrapper/assignment-fence vectors + 5 malformed UTF-8 transport fixtures, SHA-256 of fixtures/js-oracle.json: 70c31b818818dbc224f163dfa3d7e7d78d4084d6dc64b5d65ae365f84c2bb19c. Includes eligible empty outputs, real text bytes, non-ASCII/case cases, byte boundary and invalid UTF-16. Both raw-wrapper and assignment outcomes are checked.
- One live Node script evaluates the exact JS expression and assignment/category predicates on all **1,114,112 code-point values** (including lone surrogate values as JS UTF-16), separately as standalone and enclosed by ASCII A…Z (2,228,224 exact comparisons). Each point emits one fixed bounded 14-byte record containing both literal outputs and eligibility/class flags; native compares each actual full short string, including empty, and each fence/whitespace/forbidden flag directly rather than a lossy aggregate. All valid scalar exclusions also match pinned H76 regex 1.12.3. The script has no input files, arbitrary code, network or operations. Requires verified Node Unicode 17; an engine/version/category difference fails rather than silently changing accepted inputs.
- Separate strict byte/Unicode boundary tests ensure no lossy decode or normalization, legitimate empty versus error, U+0130/U+212A and ordinary-versus-assigned distinctions. Actual tool names/code and model/renderer layers remain unchanged.

Actual local Node v24.24.0 (Unicode17), Rust 1.101.0, locked offline final: **4/4 tests**, 0 failed, 0 ignored; unit group including exhaustive checks 4.08s, two vector tests fresh. The first wall-limited run timed out while the initial aggregate-check implementation was running after a clean build; it is not a completed pass. The final fixed-record direct comparisons cover the same complete values and contexts, not a weaker assertion.

These results do not establish every installed WebView version or cross-platform compatibility forever. Verify actual supported browser engines and version/category semantics on updates. No user-tool execution, native consent issuer, audit ACK, private operation receipt, durable generation admission or provider route proved or minted here. Future single-root count/slug members must have separate genuine typed operation/receipt identity; do not use equal output strings or numeric recomputation to invent the other member's result.
