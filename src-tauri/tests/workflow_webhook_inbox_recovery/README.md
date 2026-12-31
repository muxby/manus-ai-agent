# Held reconstruction: authenticated loopback event to inert SQLite inbox

This is a standalone **Linux QA crate**, not part of the application build,
Tauri commands, capabilities, CI, ordinary tests or installed desktop.
It is reconstructed after an executor reset from the reviewed design and
published workflow V3 base `3393afed604fb673b511eb9d3ba03416e28b7b9f`,
not a byte-exact recovery of the lost held native files or their logs. The
prior historical loopback-to-inbox attempt had two genuine ECONNRESET
failures out of three cases. Those are not reclassified as passing.

## Exact scope

* Only IPv4 loopback, OS-selected port, explicit synthetic fixture setup,
  three independently OS-random UUIDv4 values as in-memory bearer, fixed
  canonical HTTP/1.1 POST path and JSON event-ID envelope. No arbitrary
  path, payload, Origin, cookie, transfer encoding, proxy headers, network
  forwarding, action callback or auto-run.
* At most one active connection, finite header/body/deadline/admission
  bounds, 8 transient notices and 64 distinct accepted event IDs per lease;
  replay refused, 200ms inter-event admission minimum. HTTP 202 means only
  transient admission, not a guarantee of durable import or permission.
* On a header refusal, a separate strict httparse framing inspection permits
  discarding only the remaining declared bytes of the same fixed route and
  HTTP version, one canonical Content-Length <=128, no Transfer-Encoding,
  bounded complete head, no extra bytes; at most 75ms of the 750ms overall
  deadline. Rejected data is not decoded, stored, echoed or used. Ambiguous,
  oversized, malformed or other-route input gets no such grace. Original
  status unchanged; best-effort write shutdown is not a proof of listener
  termination.
* Fixture-owned SQLite directory (exclusive creation at 0700, DB 0600), exact
  two-table version and metadata-only schema, foreign-key/invariant checks;
  immediate transactions, exact revision/fingerprint, 8 leases, 64 durable
  rows, at most 8 pending, fixed synthetic ownership label. Actual wall
  acceptance/import timestamps and monotonic lease. Durable pending and
  transient notice caps are separate; cannot import more while there is
  pending work. Unknown schema/active-row conflict fails closed. No token,
  body, offer, input, model, tool, queue or permission in storage.
* Same displayed synthetic owner does not equal same live epoch: Arc identity
  must match, exact preset binding and revision, exact short-lived per-row
  one-time offer. Revalidate time under actual SQLite writer lock and before
  CAS commit; retire metadata only. Offer is NOT a native consent witness
  and consume is NOT an enqueue or side effect beyond that local metadata.
  Uncertain acknowledgement cannot automatically reissue or replay a grant.
* Retire order: clear offers, retire and join actual listener, then durable
  pending/lease terminal transaction. If the DB operation fails, do not
  re-arm; active unreconciled row blocks future arming. On expiration or
  control-channel shutdown the actor retires; explicit new fixture lease
  gets a fresh bearer and no restoration. A Drop/abort is not proof of
  successful joined shutdown. There is no OS crash/power-loss proof.
* No native trusted owner issuer, installed dialog, native RunGate/root
  proof, durable user consent or persistent scheduled/closed-app service
  demonstrated here. No actual tool/model/automation execution permitted.
  Production integration remains held.

## Intended one exact run (not yet executed)

Freeze final exact source and dependency lock before review. Use shared
verified Rust 1.101.0 x86_64 from official pinned components, private
CARGO_HOME, CARGO_TARGET_DIR, fixture TMPDIR (private 0700), locked offline
dependencies independently verified against exact published product lock
pins. No change to that product lock. Acquire common QA heavy lock, after
explicit authorization. One build job, one test thread, outer execution
watchdog 180 seconds (not a queue wait timeout), no retry/alternate or oracle
changes if failed. Preserve stdout/stderr, exit status, SHA256 before/after
and exact fixture-generated paths/rows. Retain only owned synthetic DBs for
evidence review and explicit bounded cleanup; no user data.

Expected 1 pure framing case plus 4 real cases:
1. Actual socket complete 403 for delayed wrong bearer, wrong Host, Origin,
   and withheld small declared body; actual ambiguous/oversized rejection;
   actual malformed/extra JSON 400; no SQLite row. Actual 202->independent
   SQLite row and measured timestamps, 409 replay. Wrong epoch/revision
   denied. One exact local metadata offer CAS, repeat denied. Joined revoke,
   independent TCP ECONNREFUSED, exact inert schema/no bearer/body bytes.
2. Actual SQLite independent writer lock outlasts offer; stale consume
   refused and pending persists. Real transient 8/backpressure 429, durable
   1 then 9 after an exact fresh consume; duplicate409 and durable terminal
   rows. Actual listener/actor join and independent socket refusal.
3. Actual separate SQLite writer holds active DB row while actor revokes;
   independent TCP probe must get ECONNREFUSED before writer unlock. Real
   row retirement afterward. Explicit fresh lease only, wrong old bearer
   403 and stale offer denied; real expiry terminal row, actor joined and
   TCP refusal with control channel retained during expiry.
4. Actual active-row conflict and unknown schema version rejected without
   silent reset, rows preserved. Real valid original event and terminal
   revoke before deliberate synthetic schema mutation.

Any reset/EOF without the complete fixed HTTP status, timeout, SQL failure,
incorrect row, unexpected permission or nonjoined behavior is failure.
No test can call a product queue, model, provider or tool. No remote bind,
installed app launch, user consent or actual scheduled run.

## Dependency provenance

`Cargo.lock.seed` and `provisional-product-lock.tsv` are a **provisional
superset only** projected from published product lock SHA256
`e8086a2edb2ee73ca73202cdbbb45ad8e7ad8ff1d9d0fb79aa419073afcea32b`.
They retain its exact version/source/checksum tuples, including unrelated
feature/target edges. They are *not* a resolved fixture lock and must never
be represented as one. Narrowly derive and verify the actual fixture lock
against those pins before any build or test, no new dependency versions or
unbounded resolver fetch. Final exact lock and active-target archive set
need separate approval.

### Separate exact resolution child (still uncompiled)

The provisional source-only parent retains the initial genuine offline
`cargo generate-lockfile` exit 101 (official product pin
`pin-project-lite 0.2.17` is yanked). No version or checksum was altered.
One separately reviewed lock-preserving `cargo update --workspace --offline`
against the unchanged projected seed and exact authentic official sparse
index lines exited 0, "Locking 0 packages", removing 28 unused tuples.
The final `Cargo.lock` SHA256 is
`5e0c78e4db591fd82b82277abd4c0163a990157bee10d20db1ef51ae0fec2c33`;
all 84 registry identities exactly match the published product lock,
including the existing locked yanked version. No archive downloaded during
metadata-only resolution. The `linux-lock-edge-inventory.tsv` SHA256
`2ce0b7cd2ba6f9fdca3fb21608b4f8d75a318c429983f3216a12e340a4c3857b`
is a conservative 48-package Linux edge closure; features unified across
build/target edges can retain extra packages, so actual archive/build usage
must be reported separately. The other 36 target/feature-only identities
are not in the authorized acquisition. No dependency drift, product lock
change, application/native activation or test result in this lock child.
