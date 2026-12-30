# Held native count-parity verifier (QA only)

This standalone crate answers one narrow question: for the bounded literal a future assigned helper would accept, does a pure native calculation match the real JS `util.wordCount` numeric result? It is **not** registered with Tauri/the app/toolbox, does not execute any other tool or model, requests no permission, and cannot issue or verify operational, audit, execution, consent or generation receipts.

### Distinct boundaries

- The existing wrapper in `src/lib/tauri.ts` splits on ECMAScript `/\s+/` and discards empty fields. Nonbreaking space, U+2028/U+2029 and U+FEFF separate ordinary words; U+0085, U+200B and U+180E do not. Punctuation and graphemes do not introduce word boundaries. Rust's generic whitespace splitter does not reproduce this contract.
- The narrower **assigned-literal** validator in `src/agent-core/genuineTeamContracts.ts` also rejects blank input, Cc/Cf/Cs/Zl/Zp and either size limit over 1024 UTF-16 units/UTF-8 bytes. The raw wrapper's answer on a rejected input is **not** an eligible assigned result. Lossy surrogate replacement, Unicode normalization, trimming-as-rewriting and stripping a BOM would change the reviewed bytes; this fixture does none of those. NFC and NFD scalar strings are both allowed when individually valid, and remain distinct inputs. Invalid UTF-8/overlong encodings and malformed surrogate pairs are refused. An admitted count is in 1..512.
- The production utility has a wider input domain. The standalone raw-wrapper oracle intentionally caps at 4096 UTF-16 units to test accepted/rejected fixture boundaries without accepting arbitrary-size input. Production behavior outside the checked domain is not tested or changed here.

### Reproduce

Run from a trusted checkout with a local trusted Node on PATH, cached locked Rust dev dependencies, and no application session/credentials:

```sh
cargo test --offline --locked --manifest-path src-tauri/tests/owned_count_parity/Cargo.toml
```

The library has no runtime dependencies. Tests use the exact existing Rust regex 1.12.3 and serde_json. The 102 JS ordinary-count/assigned-eligibility vectors and 5 malformed UTF-8 inputs in `fixtures/js-oracle.json` are byte-identical to the held renderer team's cross-checked corpus (SHA-256 `b1359557833bc8a58ea00d0b8912921095f2b87f722608d069734f7fafe29073`). The associated renderer tests exercise the actual JS wrapper/composer/plan input. Rust tests compare the independent implementation on those same values; they do not invoke the actual app.

A separate fixed local JS enumerator emits all separator/forbidden ranges. The Rust test compares them with its tables for **all 1,114,112 code-point values**, and compares every valid scalar to the pinned H76 exclusion regex. It fails on an engine/table difference instead of silently widening the route. Current evidence was collected with Node 24.24.0, ICU 78.3 / Unicode 17; repeat for each actual supported engine or Unicode upgrade before making a parity claim. No proof about WebView versions, cross-platform Tauri integration or real user input is implied.

### Future operation boundary (not implemented)

One actual approved operation must execute once through the existing audited wrapper. A future native count-only adapter would need a trusted current native document, accepted root, immutable plan/member and selection, a one-time exact visible count-operation approval, and a corresponding native completion record bound to that exact invocation and input. Do not run the JS and native calculations twice on behalf of an action, or adopt the unrelated dead native stats command with its different output. A matching integer, a JS WeakMap or fixture vector is **not** authority to release a generation, approve an answer or present a result. On missing native authority the route remains held. See the adjacent `owned_supervisor/NATIVE_TWO_MEMBER_PLAN.md` design.
