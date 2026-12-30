# Held typed durable marker format proposal (pure QA only)

**No store, filesystem, lock, provider, terminal/clear receipt, IPC, permission or gate implemented by this crate.** Existing actual H76 v1 codec/marker names are imported unchanged for independent compatibility/negative testing. New format values are data only. The purpose is to eliminate a fake TCP port when a separately selected future private stdio backend may need the same global native admission.

## One namespace and one pending leaf

Keep exactly the original private app-state singleton namespace, native cooperating-process exclusive lock and exact marker leaf:
- local-inference-v1.lock
- local-inference-v1.pending

The names are fixed regardless of binary version or provider. In particular do not introduce a v2 pending file, second lock/directory, per-backend namespace or alias. The old binary must not be able to see an absent legacy leaf while a v2 operation is pending. Old H76 v1 record remains the exact original 67-byte port + opaque nonce format; existing code unchanged. The proposed new v2 record can occupy that *same* leaf only through a future actual native broker and supported locked verified store. V2 is a typed private resource identity with no port field.

| Byte range | Exact format |
| --- | --- |
| 0–15 | Existing magic MANUS-LIG-MARKER |
| 16 | Version 2 |
| 17 | Fixed backend kind (1 = separately selected managed private stdio; 2 = separately selected managed private Ollama namespace candidate, still unsupported) |
| 18–19 | Zero reserved |
| 20–51 | Exact approved runtime installation manifest digest, 32 bytes (nonzero) |
| 52–83 | Exact approved model artifact digest, 32 bytes (nonzero) |
| 84–115 | Exact approved confinement/protocol-policy manifest digest, 32 bytes (nonzero) |
| 116–131 | Fresh opaque actual generation nonce, UUID-v4 bit shape (shape alone is not real ownership or freshness) |
| 132–163 | SHA-256 of preceding 132 bytes (corruption check, **not authenticity**) |

No endpoint/port alias, prompt, literal, output, path, user ID, credential, or private chat/session content. The actual selected revision/document/root/member/purpose/attempt/ticket and real process association belong in one private native broker/sidecar, **not** constructed from this byte format, installation label or model output. Actual native generation must associate its own freshly minted nonce with the exact current selected installed artifact and policy identity. Backend resources do not provide distinct physical admission slots. This supports honest identity in the same singleton; known digests are not provider or user authority.

## Migration and negative semantics

- A future actual new store under that *same* exclusive namespace lock may inspect v1 and v2 with a conservative exact bounded scanner (actual length/type/identity/no-follow/provenance and at most max supported length + 1 bytes before parse, not read an unbounded file). Any unresolved known v1 or v2 marker **globally blocks all backends**, not just the recorded port/model/recipient. Unknown version/kind, truncated/oversized, bad checksum, mismatched/zero resource, malformed nonce, reserved bits, unexpected leaf/alias/object, lock/path uncertainty or scan/read uncertainty also globally block. No conversion, deletion, repair, reset, retry, guessed completion or fallback from startup. A claimed absent byte-format observation is merely unverified absence; this pure module cannot authorize startup or publish ready.
- Concrete future native gap: existing local_inference_linux_store.rs/LinuxStartupReceipt and local_inference_gate_state.rs/from_linux_startup currently represent unresolved inventory as a list of ports, and current GenerationIdentity, Recipient and exact Linux write/clear association are v1-shaped. They cannot truthfully represent a private stdio resource. A separately reviewed new native startup proof must distinguish actually locked verified absence from unresolved any typed/legacy versus blocked inventory, **without encoding stdio as a port or passing an empty port list for v2**. Likewise the private generation ticket/store record association must be typed end-to-end while preserving the same singleton and irrevocable global unknown seal. Existing ordinary recipient parsing and v1 store behavior remain unchanged in this fixture. A value parsed by this crate is not that future native startup proof.
- A previous v1 binary reading a v2 marker on the same original leaf encounters an unsupported/oversize/version record and must fail closed; this fixture exercises its unchanged real format classifier on full v2 bytes and read-cap/truncated prefixes. Genuine installer/upgrade/downgrade and actual old/new process lock/namespace interleaving must be verified before rollout, with all original plus added six-purpose callers. Never begin v2 on another lock during migration; do not install/activate a new route while any v1/v2/unknown marker persists.
- Exact parsed record comparison is necessary but never sufficient for actual removal. Real store must independently authenticate original pinned file object's custody/identity, expected native generation+store namespace and exact clear phase with a verified actual terminal or never-issued fact, same file under retained lock, unlink + parent sync + confirmed absence. Unknown operation or interrupted sync/restart still seals. Neither format decode, equal hashes, a different selected provider, application restart, child self-report, HTTP/EOF nor UI closure is removal permission. No positive fake native receipt is included here.
- Actual supported Linux app-owned persistent store still requires the already held H76 conservative ext-family/XFS/Btrfs requirements and genuine file/object/lock/parent-sync/ownership proofs. Current isolated overlay/tmpfs is not that proof. Windows/macOS require their own native installed-platform authority, durable namespace/lock and verified recovery. No broad host mount or relaxed marker filesystem. Keep app H76 source, protected paths, current registration and product behavior unchanged.

## Pure standalone QA

~~~sh
cargo test --offline --locked --manifest-path src-tauri/tests/owned_marker_v2/Cargo.toml
~~~

Tests compare the actual unchanged v1 codec and classifier with proposed v2 format data, global unresolved classifications, exact same old names, all truncations/trailing bytes, unknown field/kind/version, corruption and recomputed checksum negatives, alternative leaf/claimed namespace/inventory, valid typed backend distinctions and record mismatch including generation nonce. No test can demonstrate actual locked filesystem startup, native issuer, successful dispatch, termination, durable clear or release; do not infer such proof. The only positive operation is format parsing/byte comparison. No actual storage or user state is touched.

## Actual locked offline pure test evidence

Exact tested fixture source commit 949fff40ca2a319fa93a24d9c1ef73e09376e51e; actual Rust 1.101.0 run passed **13/13** (9 imported exact unchanged H76 v1 format tests + 4 new v2 pure negative/compatibility classification tests), 0 failures/ignored. Test log digest 0dc186b7889d2707df44d5260912e4178b15975b31a0b59a333818c1ae3f7c28; actual v1 source digest 02f3eb099ee5a5a94c29f20649e4d461d087194ad56b6eee9bf8d2914b32a643; v2 pure source digest 07eaf26eb23c15c0cd76296e2b5d90c7d5d6b21a40696924e35b80484244dfb1. The runtime owner independently reviewed the global-held/same-lock compatibility design. These are format tests only; no actual marker file, native process, supported durable startup/removal, receipt or release was exercised.
