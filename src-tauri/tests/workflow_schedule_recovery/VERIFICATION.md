# Reconstructed scheduler and owned process recovery: exact QA verification

**PASS, held fixture only.** Exact tested source commit
`553413ce3ced51477d8d5bee237e2eb60c54f3de`, tree
`ab2f00c97b53469045669ffd9ad6d757a80dc7f2`; provisional reconstruction
parent `42695f06c23dc94e1f185993209c5773267fec53`, original published V3
base `3393afed604fb673b511eb9d3ba03416e28b7b9f`. This verification-only
document is added afterward; all ten exact tested source/lock files remain
byte identical. No installed scheduler, native registration, shared product
manifest/lock, protected path, main or CI change.

## Actual one-run evidence

* One exact locked offline Linux x86_64 fixture run, 2026-12-31
  09:18:57–09:19:51 UTC, Cargo exit 0, official SHA-verified Rust/Cargo
  1.101.0. One build job/test thread, private isolated fixture paths,
  180s execution watchdog. Cold compile 49.18s (two manifest
  unused-dependency warnings for test-only modules). **7 actual parent
  cases passed, 0 failed; 1 intentionally ignored helper explicitly
  invoked as four actual separately owned child processes**, integration
  5.14s. No rerun or changed assertion.
* Metadata-only lock-preserving workspace prune from preceding verified
  fixture lock, "Locking 0 packages", 11 unrelated pins removed; 73 exact
  previous/product tuples, 33 conservative active Linux archive hashes
  already available. No new download or dependency drift. Source/lock
  and existing verified archive/index hashes checked before and after.
* Actual host timer thread: real first due recorded 15ms after wall due;
  actual timer thread ended and joined before durable clean pause;
  actual wall passed ordinal2 without another receipt while paused.
  Explicit fresh synthetic owner/epoch resume gave actual missed2;
  later actual ordinal3 due 3ms after wall due, exact exhaustion and
  one inert metadata CAS. Wrong owner/revision denied.
* Actual timer thread joined before revoke, actual future due wall time
  passed without receipt. Stale rearm refused. Actual active-row conflict,
  schedule cap8 and deliberate unknown schema v2 refusal with exact rows
  preserved; no silent reinitialization.
* Four exact actual owned current-test-executable children, each ready at
  real SQLite transaction boundary. Two actual independent SQLite writer
  BUSY refusals while uncommitted children alive, two actual independent
  writer acquisitions/rollbacks while committed children alive. Actual
  parent-owned Child kill and actual wait SIGKILL in all four, not an
  arbitrary PID. Actual independent row read before/after each death.
  Uncommitted due ordinal and consume transaction rolled back; committed
  due ordinal and committed consume survived. Explicit controlled
  fixture-only follow-on created one receipt/CAS without duplicate;
  consumed unknown acknowledgement never reissued.
* Independent second read-only QA: seven exact owned synthetic DBs,
  14 schedule rows (7 paused, 2 revoked, 5 exhausted), seven actual
  receipt rows (6 due, 1 missed; 3 consumed, 4 pending inert metadata),
  exact ordinal and timestamp relations, no still-active epoch or
  foreign-key violation. No raw marker content, secret, credential,
  incoming text or command. QA verified exact original/execution files,
  active cache/archive hashes, all four child-ready/actual writer/wait
  receipts and terminal rows.

## Exact evidence digests

Separate private retained/redacted fixture evidence, no raw DB, marker,
log, binary, archive, model or user data in this repository snapshot:

- raw one-run gate log SHA256 `385e52f459adfa624673c3b08a6a249f686d5097f3163c0b1248fc73f8061c61`
- durable redacted gate log SHA256 `ebf3abd093f1b7a47fd89d5b5da84bf86a4b310299f73b39e8f43658fdaaad05`
- durable redacted row and owned-child receipt SHA256 `1c04715eedd3a500c03e6bc981d054bfde92e4aafceafadfea0a02feb8aadcbd`
- independent second QA row/process summary SHA256 `1b18425458739526fb1274621ea3a3155c6b27d809e24d608b019f0013c84e54`
- verified existing archive receipt SHA256 `e32f74d8511a886de4ec775cdf25930935ddadedf4207cb500ded7f3c9d25642`
- authentic existing index-line receipt SHA256 `98b5bd9530eb65cec4faabd34f635b6aad6bbe80f604d6adcf13278ba244806c`

Tested file pins:

```
8df008c5dedc9f2855bb6876dd3b40debd09973810150d4da047646b58a0bf7b  Cargo.toml
ed7be6b0dafde47a271557d275e912657b82c56ae7799f0ca7e58ca76053335f  Cargo.lock
fa43c26e4b64143e8c72bb6aee0fc317470a39934d4d35e47c08b40ee89a5bb5  Cargo.lock.seed
183add4dc7d114b695185022ec6fed0ab2d4d87959cbdd42ad79d94763227d29  linux-lock-edge-inventory.tsv
40f11583b180a22e168fd51a6463df00519d30b66b58fe66420a9ad57861928b  README.md
a728241cf2b50eecf8644bd23fed851c6c73d82166595ecf5cf1c768449dafc5  src/fixture.rs
2935f58b990b7456fa6e148e690df95782ccae059a6a57394c66a31bdcf45026  src/host.rs
2f6e7577beb117a47db785a4ea7d154ca1e35f320f4867e8cf92f71536ab3d94  src/lib.rs
426231726ef236e31a1fba3e9886e8d09f1b2449fab1e19bccc2370aa7cb188e  src/store.rs
adcf6289b7a50e50517fe2831611e001de677f535c1676a6c3122f13a2f4d7d9  src/tests.rs
```

## Scope limitation

New reconstruction after a reset, not recovered or recounted earlier
historical proof. Real SQLite rollback/commit process recovery is **not**
OS crash or power-loss durability. Synthetic fixture owner/row offer and
metadata acknowledgement are not a current native user consent, permission,
provider generation lease or enqueue. No actual application/native
scheduler registration, trusted desktop ownership, closed-app service,
incoming webhook execution, tool/model dispatch or autonomous operation
is demonstrated or enabled. Future integration requires separately
reviewed exact native ownership/consent lifecycle and ordinary fresh
current user workflow/permission flow. Standalone test crate is not
registered with the product or CI.
