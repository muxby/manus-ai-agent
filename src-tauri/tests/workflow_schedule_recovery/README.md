# Held reconstructed scheduler wall timer and owned process recovery QA

Separate Linux standalone QA fixture, reconstructed after a lost executor
from the reviewed design, **not** a byte-exact recovery of the prior
historical fixture, logs, or tests. No product manifest/lock, app/native
registration, capabilities, protected paths, or CI. Direct source base:
published workflow V3 `3393afed604fb673b511eb9d3ba03416e28b7b9f`.
The separate recovered webhook fixture was actually tested; this scheduler
source is uncompiled until its own exact offline gate.

## Scope and authority

* Actual bounded host timer thread, actual system wall time, monotonic
  lifetime cutoff, no mocked clock. Explicit synthetic fixture start or
  clean resume only. Configure exact preset name/fingerprint, initial due,
  bounded interval/expiry/max<=8; actual observed wall time while holding
  immediate SQLite writer transaction. A due or already-elapsed missed
  ordinal produces only a metadata receipt, not a task, queue entry, input,
  tool, grant, model, provider, or transfer.
* Two strict versioned SQLite tables in exclusive fixture-owned scratch
  (directory0700, DB0600), exact validation/FK/invariants, 8 schedules/64
  receipts, unique schedule+ordinal, expected previous ordinal CAS. Fixed
  synthetic owner display name and actual fresh in-memory owner identity;
  each activation has fresh epoch, never reconstructed as real authority.
  Unknown schema, exhausted/revoked/expired/running/changed-revision
  activation refuses. No persisted secret/input/tool authority.
* Clean explicit pause or revoke: actual timer thread terminates and is
  joined **before** the durable terminal transition. No restored host on
  error/unknown acknowledgement. A paused receipt remains inert; explicit
  fresh synthetic resume marks all elapsed due ordinals as missed, future
  real time may create due receipts. No timer while paused; no automatic
  restart, expired catchup, app-closed service or autonomous execution.
  Unexpected disconnection/uncertainty leaves an unreconciled running row
  rather than granting fresh activation.
* Metadata review offer binds exact row/binding/owner pointer and short
  lifetime. Recheck actual time and pending state under SQLite writer
  transaction. Committed consume is terminal metadata only, not a
  permission, user review witness or enqueue. No automatically reissued
  authority after a lost acknowledgement.
* Owned process proof uses this **exact current test executable** as
  child, exact ignored helper, fixed opt-in marker/mode and exclusively
  created synthetic directory under the private fixture temporary root.
  No caller-selected PID; parent owns Child, waits for actual SQLite
  transaction readiness through that child's pipe, checks independent
  DB read and physical independent writer admission/refusal, kills only
  its exact Child handle and actually waits for Unix SIGKILL. Reopen and
  assert exact committed/rolled-back rows/ordinal/metadata CAS. Cleanup
  guard only operates on its own Child. DB row/epoch in child is a fixture
  transaction binding, never a native owner/consent capability.
* SQLite FULL synchronous and rollback-journal process results here are
  **not** OS crash/power-loss durability, native service/installation,
  actual user approval/consent or autonomous workflow dispatch. No actual
  registered host; future product needs separately verified native owner
  lifecycle, exact preset revision, durable authorization policy, fresh
  current user review and per-run tool/transfer approval. No webhook or
  other network listener in this crate.

## Intended one exact gate (not executed)

Seal exact sources and resolved lock against prior verified product pins.
Reuse only the already verified public archive/index subset from the
separate recovered webhook proof; no new downloads, source/version/checksum
drift, or product lock changes. The provisional seed is the previous exact
84-registry-tuple fixture lock with only the root package/direct deps replaced.
A separately reviewed lock-preserving offline workspace resolution can
prune irrelevant deps (do not refresh yanked pins). Final lock is not
claimed until actual resolution and independent subset verification.

Shared QA heavy lock, official Rust/Cargo1.101.0, isolated source copy,
private HOME/CARGO_HOME/TMPDIR/target, one build job and test thread,
locked offline, 180s outer execution watchdog after lock. One run only;
no retry, changed oracle or new archive if any failure. Hash source/lock/
verified cache before and after. Retain exact raw receipts and fixture-owned
synthetic DBs for independent read-only QA and durable checkpoint before
explicit scoped cleanup.

Expected **7 actual parent tests**, one intentionally ignored owned child
helper which the four actual process tests each invoke on real separate
owned processes. Do not count the ignored helper as an independent pass
without actual child readiness/kill/wait. No fake time, mocks, model, app,
network or external user profile.

1. Real host thread first actual due; deny wrong owner/revision; stop/join
   then durable pause. Actual wall passes next due with no new row; explicit
   fresh owner/epoch resume, missed ordinal2, actual future due3,
   exhausted/persistent ordinal3 unique. Exact inert receipt acknowledgment
   once; wrong owner/revision and repeat denied.
2. Real joined revoke before actual future due, wrong owner/revision
   denied, actual wall passes due with no receipt and rearm refused.
3. Actual SQLite active-row conflict and max8 schedules, invalid max-runs,
   deliberate unrecognized schema v2 refuses without silent reset.
4. Actual owned child uncommitted due transaction; independent reader sees
   old row and independent writer BUSY before kill, actual SIGKILL/wait,
   reopened rollback, explicit fixture-only follow-on commits one ordinal
   and no duplicate.
5. Actual owned child committed due transaction; independent reader sees
   committed row and writer can acquire before kill, actual SIGKILL/wait,
   committed ordinal survives and duplicate refused.
6. Actual owned child uncommitted metadata consume; independent reader
   pending and writer BUSY, actual SIGKILL/wait, rollback pending, a fresh
   synthetic review metadata CAS once, no duplicate.
7. Actual owned child committed consume with intentionally unavailable
   normal acknowledgement; independent reader consumed/writer acquired,
   actual SIGKILL/wait, terminal receipt remains consumed, no new offer.

Any timeout, wrong actual wall class/ordinal, unexpected extra receipt,
process marker/exit mismatch, DB/transaction/ownership/terminal mismatch,
cache/lock change or unsupported environment is failure, not a pass.

### Separate exact lock-preserving child (still uncompiled)

After the provisional source checkpoint, one metadata-only
`cargo update --workspace --offline` against the existing verified exact
local index/archive set succeeded, "Locking 0 packages"; removed 11 unused
registry identities. Final `Cargo.lock` SHA256
`ed7be6b0dafde47a271557d275e912657b82c56ae7799f0ca7e58ca76053335f`,
all 73 registry tuples exactly match both the prior verified webhook lock
and original product locked version/source/checksum. Conservative Linux
lock-edge inventory of 33 existing exact archives SHA256
`183add4dc7d114b695185022ec6fed0ab2d4d87959cbdd42ad79d94763227d29`.
All existing 48 full archive and 112 authentic index line hashes checked
before and after; none added, fetched or changed. Remaining target/feature
identities not acquired. No build/test/product registration or source
authority result in this lock child.
