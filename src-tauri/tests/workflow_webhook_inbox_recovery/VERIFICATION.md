# Reconstructed webhook inbox: exact isolated QA verification

**PASS, held fixture only.** Exact tested source commit
`a6daface53a69debb078aeba78268494b94821a0`, tree
`5992578ab7d3c312e340b0336cc347985d19fe1d`, source-only reconstruction
parent `ecb58bba3d272e4e9e6eaa96fca56f9b61b4072c`, published workflow V3
base `3393afed604fb673b511eb9d3ba03416e28b7b9f`.
This verification document is added afterward; source and lock bytes
remain identical to the exact tested tree. No product/native registration,
dependency manifest/lock, protected code, CI, or main change.

## Evidence and environment

* One locked offline Linux x86_64 run, 2026-12-31 08:59:42–09:01:05 UTC,
  actual Cargo exit 0. Official SHA-verified Rust 1.101.0
  `4fe83d837d4fb63f0c49e9bf5c74ea07cb8ced25`, Cargo 1.101.0
  `6b5fa4792519f6f5da5af5cc67d7f00ae8170532`.
* One build job and test thread, private isolated fixture copy, actual
  bundled SQLite and real loopback sockets, 180s execution watchdog.
  Compile 1m16s; one pure framing test and four actual socket/SQLite cases,
  1/1 + 4/4 passed, 0 failed/skipped, actual integration 5.95s.
* Exact product-pinned fixture lock, 84 registry tuples, 48 verified
  Linux-closure archives (47 official downloads, one verified exact reused),
  112 authentic exact index lines; no version/checksum drift. One earlier
  genuine fresh lock generation exit101 on original yanked
  pin-project-lite0.2.17; separate lock-preserving offline resolution exit0
  "Locking 0 packages" retained that original locked pin. No un-yank.
* Exact nine tested-file SHA256s, all acquired archive hashes and authentic
  index line hashes rechecked before and after the one run. Independent
  second read-only QA verification of exact source/cache/log and four owned
  actual SQLite DBs. No rerun.

## Actual observations

1. Exact bounded rejected-body framing: complete real HTTP 403 on delayed
   wrong bearer, wrong Host and Origin and withheld declared small frame.
   Ambiguous/oversized and malformed/extra payload refused; actual full
   HTTP responses required, ECONNRESET is never a success.
2. Real local authenticated HTTP202 transient admission followed by
   independently queried actual SQLite row with observed wall timestamps.
   Replay409; wrong owner epoch and preset revision denied; exact one-use
   metadata CAS and repeat denied; joined revoke and real TCP refusal.
3. Independent actual SQLite writer lock outlasted offer; stale consume
   refused while row pending. Real transient cap8, overflow429, durable
   pending1 then total9, replay409, eight revoked pending rows. No hidden
   transfer or execution.
4. Actual TCP ECONNREFUSED while an independent SQLite writer still held an
   active row, proving listener-first retirement before DB unlock. Joined
   actor/listener, correct durable revoke; explicit new lease, old bearer
   and stale reference denied; actual expiry row and joined listener.
5. Actual active-row conflict and unknown schema version refused without
   reset; exact rows retained. Independent QA aggregate: five leases,
   thirteen events (two consumed, ten revoked, one expired), zero pending,
   no FK or invalid timestamp violations, inert schema only. One version2
   DB is the deliberate unknown-schema test, not accepted configuration.

## Exact evidence digests

No raw fixture DB, logs, binary, secret, archive, model or user data in this
repository verification snapshot. The retained private QA evidence has:

- raw exact gate log SHA256 `db1b1f6ad22ff2cdc569c36f99bef6261a3e05dc4fd83c0cc33dc1ff062f344c`
- actual independent SQL receipt manifest SHA256 `736b8cd58400a3956186c11d4244c24235c1b542786816a225e0bcdd7a2bd6f4`
- independent second QA row-summary SHA256 `a9aad90fab76782876e9a01cebbeb6e0b5fe67b17c5edc4f8733c4e2171b7e73`
- exact archive receipt manifest SHA256 `e32f74d8511a886de4ec775cdf25930935ddadedf4207cb500ded7f3c9d25642`
- exact authentic index-line receipt SHA256 `98b5bd9530eb65cec4faabd34f635b6aad6bbe80f604d6adcf13278ba244806c`

Tested file pins:

```
850444c77919c0cc9649e8b3478fced0614be9638b688d79f41c7711a5a43232  Cargo.toml
5e0c78e4db591fd82b82277abd4c0163a990157bee10d20db1ef51ae0fec2c33  Cargo.lock
ebbbb09f612c2ff6f68e5a27480679245a6de8760c059a05897ea39e22b2d07d  Cargo.lock.seed
5e297c68c24de60b1ad51ada74041139158244ee888eb94686f807700ee14886  provisional-product-lock.tsv
2ce0b7cd2ba6f9fdca3fb21608b4f8d75a318c429983f3216a12e340a4c3857b  linux-lock-edge-inventory.tsv
4dcc4d135840e67dbceec5e847313a1f0202f37d849b1b08542b5b32bb6ae91f  README.md
dabcd239f33947fbfadeed45a67154beef789dd1ee5e5774e279437abeab17fb  src/lib.rs
81d13135ce87803446921d6f5ade09ec04ce663c3d4bc71e4f7653673d2696a1  src/transport.rs
53cf2a12841367bdaf6a7c9664f753bebde9e42b7de015123c0f01f466ec4b24  tests/actual_ingress.rs
```

## Limitations

This is a **new** reconstructed held proof after a reset. The prior
historical 1/3 socket→inbox attempt with two actual ECONNRESET failures
remains a failed historical attempt, not restored evidence. A synthetic
fixture owner/offer is not native trusted consent; HTTP202 is not a durable
ACK or a permission grant, and metadata consume is not a queue/model/tool
action. No installed native app, app-closed background scheduling, OS
crash/power-loss durability, arbitrary webhook payload, external network
listener or autonomous execution is demonstrated or enabled. Integration
requires separately reviewed actual native owner/consent lifecycle and
registration; this fixture is not registered with the product or CI.
