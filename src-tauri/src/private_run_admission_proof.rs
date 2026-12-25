#![cfg(test)]
//! TEST-ONLY native admission proof. The actual ordinary RunGate is nested
//! under the same Mutex as this experiment's private reservation. No code
//! here is compiled into a production app, IPC, registry, native network,
//! desktop cursor, workspace write, user data, provider or consent path.
//! Native synthetic JoinHandle witnesses model *local native producer* join,
//! not a remote server completing, a renderer claiming join, or user consent.
use super::RunGate;
use std::collections::HashSet;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc,
};
use std::thread::{self, JoinHandle};

const MAX_RETIRED_ORDINARY_IDS: usize = 65_536;
static NEXT_INSTANCE: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Refusal {
    Busy,
    Invalid,
    Stale,
    Reused,
    Exhausted,
    Unconfirmed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Document {
    instance: u64,
    epoch: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Key {
    document: Document,
    sequence: u64,
}

// Private fields and no Serialize/Deserialize/IPC constructors. These exact
// owner identities cannot be inferred from a caller's textual run ID. A
// duplicate exact current token is still the same owner, never a new grant.
#[derive(Clone, Debug, PartialEq, Eq)]
struct OrdinaryOwner {
    key: Key,
    run_id: String,
    session_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct PrivateOwner {
    key: Key,
    session_id: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PrivatePhase {
    Reserved,
    Active,
    Draining,
    DetachedDraining,
}

struct PrivateSlot {
    owner: PrivateOwner,
    phase: PrivatePhase,
    producer_key: Option<Key>,
    cancelled: Option<Arc<AtomicBool>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum StopReceipt {
    ReleasedUnused,
    Draining,
    AlreadyDraining,
}

// No Clone and no public constructor for producer ownership or join proof.
// In this test-only model a join witness is created only after an actual
// native synthetic thread joined. A caller cannot mark arbitrary events done.
struct ProducerPermit {
    owner_key: Key,
    producer_key: Key,
    cancelled: Arc<AtomicBool>,
}

struct StopFlag(Arc<AtomicBool>);

impl StopFlag {
    fn requested(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }
}

struct OwnedSyntheticProducer {
    owner_key: Key,
    producer_key: Key,
    thread: JoinHandle<()>,
}

struct JoinedProducer {
    owner_key: Key,
    producer_key: Key,
}

impl ProducerPermit {
    // Test-only actual native thread, no tool or network path. A cancellation
    // already observed before the thread starts suppresses its inert work.
    // A claimed operation racing later Stop still needs a real join; this
    // does NOT prove cancellation rolls back an already-dispatched effect.
    fn spawn(self, inert_work: impl FnOnce(StopFlag) + Send + 'static) -> OwnedSyntheticProducer {
        let Self {
            owner_key,
            producer_key,
            cancelled,
        } = self;
        let thread = thread::spawn(move || {
            let flag = StopFlag(cancelled);
            if !flag.requested() {
                inert_work(flag);
            }
        });
        OwnedSyntheticProducer {
            owner_key,
            producer_key,
            thread,
        }
    }
}

impl OwnedSyntheticProducer {
    fn join(self) -> Result<JoinedProducer, Refusal> {
        let Self {
            owner_key,
            producer_key,
            thread,
        } = self;
        // A panic is an unconfirmed outcome: do not synthesize a successful
        // native join receipt or release admission based on it.
        thread.join().map_err(|_| Refusal::Unconfirmed)?;
        Ok(JoinedProducer {
            owner_key,
            producer_key,
        })
    }
}

// One process-local policy owner. Its callers must hold ONE common native
// mutex. Ordinary starts use the existing actual RunGate, but the proof
// refuses old run-ID reuse and tracks the exact native-owned instance.
struct ProofGate {
    ordinary: RunGate,
    ordinary_owner: Option<OrdinaryOwner>,
    retired_ordinary_ids: HashSet<String>,
    max_retired_ordinary_ids: usize,
    private: Option<PrivateSlot>,
    document: Document,
    sequence: u64,
    sealed: bool,
}

impl ProofGate {
    fn new(max_retired_ordinary_ids: usize) -> Result<Self, Refusal> {
        if max_retired_ordinary_ids == 0 || max_retired_ordinary_ids > MAX_RETIRED_ORDINARY_IDS {
            return Err(Refusal::Invalid);
        }
        // Native-generated fixture incarnation, never caller input; checked
        // overflow refuses instead of making an old owner valid again.
        let instance = NEXT_INSTANCE
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |n| n.checked_add(1))
            .map_err(|_| Refusal::Exhausted)?;
        Ok(Self {
            ordinary: RunGate::default(),
            ordinary_owner: None,
            retired_ordinary_ids: HashSet::new(),
            max_retired_ordinary_ids,
            private: None,
            document: Document { instance, epoch: 1 },
            sequence: 0,
            sealed: false,
        })
    }

    fn document(&self) -> Document {
        self.document
    }

    fn busy(&self) -> bool {
        self.ordinary.running(None) || self.private.is_some()
    }

    fn admission_current(&self, document: Document) -> Result<(), Refusal> {
        if self.sealed {
            Err(Refusal::Exhausted)
        } else if self.document != document {
            Err(Refusal::Stale)
        } else {
            Ok(())
        }
    }

    fn next_key(&mut self) -> Result<Key, Refusal> {
        if self.sealed {
            return Err(Refusal::Exhausted);
        }
        let Some(sequence) = self.sequence.checked_add(1) else {
            self.sealed = true;
            return Err(Refusal::Exhausted);
        };
        self.sequence = sequence;
        Ok(Key {
            document: self.document,
            sequence,
        })
    }

    fn start_ordinary(
        &mut self,
        document: Document,
        run_id: &str,
        session_id: &str,
    ) -> Result<OrdinaryOwner, Refusal> {
        self.admission_current(document)?;
        // This is the exclusivity decision, not a separately acquired check
        // of is_agent_running(). A private Reserved/Active/Draining owner
        // always blocks normal start under this same owner lock.
        if self.busy() {
            return Err(Refusal::Busy);
        }
        if run_id.is_empty() || run_id.len() > 128 || session_id.is_empty() {
            return Err(Refusal::Invalid);
        }
        if self.retired_ordinary_ids.contains(run_id) {
            return Err(Refusal::Reused);
        }
        if self.retired_ordinary_ids.len() >= self.max_retired_ordinary_ids {
            self.sealed = true;
            return Err(Refusal::Exhausted);
        }
        let key = self.next_key()?;
        // Existing ordinary implementation; retire only genuinely accepted
        // IDs (including later emit failure, abort, terminal or reset).
        self.ordinary
            .start(run_id.to_owned(), session_id.to_owned())
            .map_err(|_| Refusal::Invalid)?;
        let owner = OrdinaryOwner {
            key,
            run_id: run_id.to_owned(),
            session_id: session_id.to_owned(),
        };
        self.retired_ordinary_ids.insert(run_id.to_owned());
        self.ordinary_owner = Some(owner.clone());
        Ok(owner)
    }

    fn ordinary_matches_session(&self, run_id: &str, session_id: &str) -> bool {
        // The existing ordinary-only workspace matching semantics remain
        // distinct: a private owner does not create a RunScope or authority.
        self.ordinary.matches_session(run_id, session_id)
    }

    fn finish_ordinary(&mut self, owner: &OrdinaryOwner) -> bool {
        if self.ordinary_owner.as_ref() != Some(owner)
            || !self.ordinary.matches_session(&owner.run_id, &owner.session_id)
        {
            return false;
        }
        if self.ordinary.finish(&owner.run_id).is_none() {
            return false;
        }
        self.ordinary_owner = None;
        true
    }

    fn reserve_private(
        &mut self,
        document: Document,
        session_id: &str,
    ) -> Result<PrivateOwner, Refusal> {
        self.admission_current(document)?;
        if self.busy() {
            return Err(Refusal::Busy);
        }
        // Fixture validates only inert session metadata. The future trusted
        // Root must still prove the actual selected current session/recipient.
        if session_id.is_empty()
            || session_id.len() > 160
            || session_id.chars().any(char::is_control)
        {
            return Err(Refusal::Invalid);
        }
        let owner = PrivateOwner {
            key: self.next_key()?,
            session_id: session_id.to_owned(),
        };
        self.private = Some(PrivateSlot {
            owner: owner.clone(),
            phase: PrivatePhase::Reserved,
            producer_key: None,
            cancelled: None,
        });
        Ok(owner)
    }

    fn claim_private(
        &mut self,
        document: Document,
        owner: &PrivateOwner,
    ) -> Result<ProducerPermit, Refusal> {
        self.admission_current(document)?;
        let Some(slot) = self.private.as_ref() else {
            return Err(Refusal::Stale);
        };
        if slot.owner != *owner
            || owner.key.document != document
            || slot.phase != PrivatePhase::Reserved
        {
            return Err(Refusal::Stale);
        }
        let producer_key = self.next_key()?;
        let cancelled = Arc::new(AtomicBool::new(false));
        let slot = self.private.as_mut().ok_or(Refusal::Stale)?;
        slot.phase = PrivatePhase::Active;
        slot.producer_key = Some(producer_key);
        slot.cancelled = Some(Arc::clone(&cancelled));
        Ok(ProducerPermit {
            owner_key: owner.key,
            producer_key,
            cancelled,
        })
    }

    fn private_current(&self, document: Document, owner: &PrivateOwner) -> bool {
        self.admission_current(document).is_ok()
            && owner.key.document == document
            && self.private.as_ref().is_some_and(|slot| {
                slot.owner == *owner
                    && slot.phase == PrivatePhase::Active
                    && slot
                        .cancelled
                        .as_ref()
                        .is_some_and(|flag| !flag.load(Ordering::Acquire))
            })
    }

    fn stop_private(
        &mut self,
        document: Document,
        owner: &PrivateOwner,
    ) -> Result<StopReceipt, Refusal> {
        // Stop exact existing ownership is still allowed on sealed admission.
        if self.document != document || owner.key.document != document {
            return Err(Refusal::Stale);
        }
        let slot = self.private.as_ref().ok_or(Refusal::Stale)?;
        if slot.owner != *owner {
            return Err(Refusal::Stale);
        }
        match slot.phase {
            PrivatePhase::Reserved => {
                self.private = None;
                Ok(StopReceipt::ReleasedUnused)
            }
            PrivatePhase::Active => {
                let slot = self.private.as_mut().ok_or(Refusal::Stale)?;
                slot.phase = PrivatePhase::Draining;
                if let Some(flag) = &slot.cancelled {
                    flag.store(true, Ordering::Release);
                }
                Ok(StopReceipt::Draining)
            }
            PrivatePhase::Draining => Ok(StopReceipt::AlreadyDraining),
            PrivatePhase::DetachedDraining => Err(Refusal::Stale),
        }
    }

    fn joined_private(&mut self, witness: JoinedProducer) -> bool {
        // Native-owned join proof may complete after a document was detached.
        // No renderer document callback or generic terminal can make it.
        let exact = self.private.as_ref().is_some_and(|slot| {
            slot.owner.key == witness.owner_key
                && slot.producer_key == Some(witness.producer_key)
                && matches!(
                    slot.phase,
                    PrivatePhase::Active
                        | PrivatePhase::Draining
                        | PrivatePhase::DetachedDraining
                )
        });
        if exact {
            self.private = None;
        }
        exact
    }

    fn document_started(&mut self) -> Result<Document, Refusal> {
        // Preserve the current ordinary native reset behavior in this proof;
        // a future Root still needs separately proven renderer producer
        // closure before private work. Do not infer this from a native reset.
        let _ = self.ordinary.reset_for_document_load();
        self.ordinary_owner = None;
        if self
            .private
            .as_ref()
            .is_some_and(|slot| slot.phase == PrivatePhase::Reserved)
        {
            self.private = None;
        } else if let Some(slot) = self.private.as_mut() {
            slot.phase = PrivatePhase::DetachedDraining;
            if let Some(flag) = &slot.cancelled {
                flag.store(true, Ordering::Release);
            }
        }
        // No old document identity can appear current again. Overflow
        // invalidates existing work above and seals all future admission.
        let Some(epoch) = self.document.epoch.checked_add(1) else {
            self.sealed = true;
            return Err(Refusal::Exhausted);
        };
        self.document.epoch = epoch;
        self.admission_current(self.document)?;
        Ok(self.document)
    }

    fn phase(&self) -> Option<PrivatePhase> {
        self.private.as_ref().map(|slot| slot.phase)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Barrier, Mutex};

    fn gate() -> ProofGate {
        ProofGate::new(MAX_RETIRED_ORDINARY_IDS).unwrap()
    }

    #[test]
    fn concurrent_actual_mutex_ordinary_and_private_reservation_have_exactly_one_winner() {
        for _ in 0..32 {
            let gate = Arc::new(Mutex::new(gate()));
            let document = gate.lock().unwrap().document();
            let start = Arc::new(Barrier::new(3));
            let a = {
                let (gate, start) = (Arc::clone(&gate), Arc::clone(&start));
                thread::spawn(move || {
                    start.wait();
                    let result = gate.lock().unwrap()
                        .start_ordinary(document, "normal-run", "session-a");
                    result
                })
            };
            let b = {
                let (gate, start) = (Arc::clone(&gate), Arc::clone(&start));
                thread::spawn(move || {
                    start.wait();
                    let result = gate.lock().unwrap().reserve_private(document, "session-a");
                    result
                })
            };
            start.wait();
            let (ordinary, private) = (a.join().unwrap(), b.join().unwrap());
            let mut gate = gate.lock().unwrap();
            match (ordinary, private) {
                (Ok(owner), Err(Refusal::Busy)) => {
                    assert!(gate.ordinary_matches_session("normal-run", "session-a"));
                    assert!(gate.finish_ordinary(&owner));
                }
                (Err(Refusal::Busy), Ok(owner)) => {
                    assert_eq!(gate.phase(), Some(PrivatePhase::Reserved));
                    assert!(!gate.ordinary_matches_session("normal-run", "session-a"));
                    assert_eq!(
                        gate.stop_private(document, &owner),
                        Ok(StopReceipt::ReleasedUnused)
                    );
                }
                other => panic!("unexpected synthetic mutex result: {:?}", other),
            }
            assert!(!gate.busy());
        }
    }

    #[test]
    fn concurrent_two_private_reservations_never_claim_second_owner() {
        for _ in 0..16 {
            let gate = Arc::new(Mutex::new(gate()));
            let document = gate.lock().unwrap().document();
            let start = Arc::new(Barrier::new(3));
            let handles: Vec<_> = ["session-a", "session-b"]
                .iter()
                .map(|session| {
                    let (gate, start) = (Arc::clone(&gate), Arc::clone(&start));
                    let session = *session;
                    thread::spawn(move || {
                        start.wait();
                        let result = gate.lock().unwrap().reserve_private(document, session);
                        result
                    })
                })
                .collect();
            start.wait();
            let outcomes: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
            assert_eq!(outcomes.iter().filter(|r| r.is_ok()).count(), 1);
            assert_eq!(outcomes.iter().filter(|r| **r == Err(Refusal::Busy)).count(), 1);
            let owner = outcomes.into_iter().find_map(Result::ok).unwrap();
            let mut gate = gate.lock().unwrap();
            assert_eq!(gate.phase(), Some(PrivatePhase::Reserved));
            assert_eq!(
                gate.stop_private(document, &owner),
                Ok(StopReceipt::ReleasedUnused)
            );
            assert!(!gate.busy());
        }
    }

    #[test]
    fn concurrent_document_reload_and_old_reservation_cannot_leave_old_authority_current() {
        for _ in 0..16 {
            let gate = Arc::new(Mutex::new(gate()));
            let old = gate.lock().unwrap().document();
            let start = Arc::new(Barrier::new(3));
            let reserve = {
                let (gate, start) = (Arc::clone(&gate), Arc::clone(&start));
                thread::spawn(move || {
                    start.wait();
                    let result = gate.lock().unwrap().reserve_private(old, "old-session");
                    result
                })
            };
            let reload = {
                let (gate, start) = (Arc::clone(&gate), Arc::clone(&start));
                thread::spawn(move || {
                    start.wait();
                    let result = gate.lock().unwrap().document_started();
                    result
                })
            };
            start.wait();
            let reserved = reserve.join().unwrap();
            let current = reload.join().unwrap().unwrap();
            let mut gate = gate.lock().unwrap();
            assert_ne!(old, current);
            assert!(!gate.busy());
            match reserved {
                Ok(old_owner) => {
                    // Reservation won before native navigation; reload
                    // retired the unused owner before this thread joined.
                    assert!(matches!(
                        gate.claim_private(old, &old_owner),
                        Err(Refusal::Stale)
                    ));
                    assert_eq!(gate.stop_private(current, &old_owner), Err(Refusal::Stale));
                }
                Err(Refusal::Stale) => {}
                Err(other) => panic!("unexpected reload race refusal: {:?}", other),
            }
            assert!(gate.reserve_private(current, "new-session").is_ok());
        }
    }

    #[test]
    fn concurrent_same_textual_ordinary_id_cannot_be_reused_after_winner_closes() {
        let gate = Arc::new(Mutex::new(gate()));
        let doc = gate.lock().unwrap().document();
        let start = Arc::new(Barrier::new(3));
        let handles: Vec<_> = ["s1", "s2"]
            .iter()
            .map(|session| {
                let (gate, start) = (Arc::clone(&gate), Arc::clone(&start));
                let session = *session;
                thread::spawn(move || {
                    start.wait();
                    let result = gate.lock().unwrap().start_ordinary(doc, "same", session);
                    result
                })
            })
            .collect();
        start.wait();
        let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
        assert_eq!(results.iter().filter(|r| **r == Err(Refusal::Busy)).count(), 1);
        let accepted = results.into_iter().find_map(Result::ok).unwrap();
        let mut gate = gate.lock().unwrap();
        assert!(gate.finish_ordinary(&accepted));
        for session in ["s1", "s2"] {
            assert_eq!(gate.start_ordinary(doc, "same", session), Err(Refusal::Reused));
        }
        let next_doc = gate.document_started().unwrap();
        assert_eq!(gate.start_ordinary(next_doc, "same", "s1"), Err(Refusal::Reused));
        assert!(!gate.busy());
    }

    #[test]
    fn real_stop_claim_race_either_releases_unused_or_drains_exact_native_producer_until_join() {
        for _ in 0..32 {
            let mut inner = gate();
            let document = inner.document();
            let owner = inner.reserve_private(document, "session-a").unwrap();
            let gate = Arc::new(Mutex::new(inner));
            let start = Arc::new(Barrier::new(3));
            let claim = {
                let (gate, start, owner) =
                    (Arc::clone(&gate), Arc::clone(&start), owner.clone());
                thread::spawn(move || {
                    start.wait();
                    let result = gate.lock().unwrap().claim_private(document, &owner);
                    result
                })
            };
            let stop = {
                let (gate, start, owner) =
                    (Arc::clone(&gate), Arc::clone(&start), owner.clone());
                thread::spawn(move || {
                    start.wait();
                    let result = gate.lock().unwrap().stop_private(document, &owner);
                    result
                })
            };
            start.wait();
            let claim = claim.join().unwrap();
            let stop = stop.join().unwrap();
            match claim {
                Ok(permit) => {
                    assert_eq!(stop, Ok(StopReceipt::Draining));
                    {
                        let mut gate = gate.lock().unwrap();
                        assert_eq!(gate.phase(), Some(PrivatePhase::Draining));
                        assert_eq!(gate.start_ordinary(document, "next", "s"), Err(Refusal::Busy));
                        assert_eq!(gate.reserve_private(document, "s"), Err(Refusal::Busy));
                    }
                    // Stop won before this claimed test thread was spawned.
                    let ran = Arc::new(AtomicBool::new(false));
                    let producer = permit.spawn({
                        let ran = Arc::clone(&ran);
                        move |_| ran.store(true, Ordering::Release)
                    });
                    let witness = producer.join().unwrap();
                    assert!(!ran.load(Ordering::Acquire));
                    assert!(gate.lock().unwrap().joined_private(witness));
                }
                Err(Refusal::Stale) => {
                    assert_eq!(stop, Ok(StopReceipt::ReleasedUnused));
                }
                Err(other) => panic!("unexpected inert claim refusal: {:?}", other),
            }
            assert!(!gate.lock().unwrap().busy());
        }
    }

    #[test]
    fn stop_does_not_release_active_native_thread_before_actual_join() {
        let mut gate = gate();
        let document = gate.document();
        let owner = gate.reserve_private(document, "session-a").unwrap();
        let permit = gate.claim_private(document, &owner).unwrap();
        assert!(gate.private_current(document, &owner));
        assert!(matches!(gate.claim_private(document, &owner), Err(Refusal::Stale)));
        let entered = Arc::new(Barrier::new(2));
        let release = Arc::new(Barrier::new(2));
        let observed_stop = Arc::new(AtomicBool::new(false));
        let producer = permit.spawn({
            let (entered, release, observed_stop) = (
                Arc::clone(&entered),
                Arc::clone(&release),
                Arc::clone(&observed_stop),
            );
            move |flag| {
                entered.wait();
                release.wait();
                observed_stop.store(flag.requested(), Ordering::Release);
            }
        });
        entered.wait();
        let stop = gate.stop_private(document, &owner);
        let repeat = gate.stop_private(document, &owner);
        let current = gate.private_current(document, &owner);
        let busy = gate.busy();
        let ordinary_while_held = gate.start_ordinary(document, "next", "s");
        let private_while_held = gate.reserve_private(document, "s");
        release.wait();
        let witness = producer.join().unwrap();
        assert_eq!(stop, Ok(StopReceipt::Draining));
        assert_eq!(repeat, Ok(StopReceipt::AlreadyDraining));
        assert!(!current);
        assert!(busy);
        assert_eq!(ordinary_while_held, Err(Refusal::Busy));
        assert_eq!(private_while_held, Err(Refusal::Busy));
        assert!(observed_stop.load(Ordering::Acquire));
        assert!(gate.joined_private(witness));
        assert!(!gate.busy());
        assert!(gate.start_ordinary(document, "next", "s").is_ok());
    }

    #[test]
    fn navigation_retires_unused_private_and_holds_detached_active_until_native_join() {
        let mut gate = gate();
        let old_document = gate.document();
        let unused = gate.reserve_private(old_document, "session-a").unwrap();
        let current_document = gate.document_started().unwrap();
        assert_ne!(current_document, old_document);
        assert!(!gate.busy());
        assert!(matches!(
            gate.claim_private(old_document, &unused),
            Err(Refusal::Stale)
        ));
        let active = gate.reserve_private(current_document, "session-a").unwrap();
        let permit = gate.claim_private(current_document, &active).unwrap();
        let entered = Arc::new(Barrier::new(2));
        let release = Arc::new(Barrier::new(2));
        let producer = permit.spawn({
            let (entered, release) = (Arc::clone(&entered), Arc::clone(&release));
            move |flag| {
                entered.wait();
                release.wait();
                assert!(flag.requested());
            }
        });
        entered.wait();
        let next_document = gate.document_started();
        let phase = gate.phase();
        let old_current = gate.private_current(current_document, &active);
        let old_stop = gate.stop_private(current_document, &active);
        let (new_stop, ordinary, private) = match next_document {
            Ok(document) => (
                gate.stop_private(document, &active),
                gate.start_ordinary(document, "normal", "s"),
                gate.reserve_private(document, "s"),
            ),
            Err(error) => (Err(error), Err(error), Err(error)),
        };
        release.wait();
        let joined = producer.join().unwrap();
        let new_document = next_document.unwrap();
        assert_eq!(phase, Some(PrivatePhase::DetachedDraining));
        assert!(!old_current);
        assert_eq!(old_stop, Err(Refusal::Stale));
        assert_eq!(new_stop, Err(Refusal::Stale));
        assert_eq!(ordinary, Err(Refusal::Busy));
        assert_eq!(private, Err(Refusal::Busy));
        assert!(gate.joined_private(joined));
        assert!(!gate.busy());
        assert!(gate.reserve_private(new_document, "s").is_ok());
    }

    #[test]
    fn forged_stale_and_foreign_native_witnesses_cannot_release_new_private_owner() {
        let mut a = gate();
        let doc_a = a.document();
        let old = a.reserve_private(doc_a, "s").unwrap();
        let joined = a.claim_private(doc_a, &old).unwrap().spawn(|_| {}).join().unwrap();
        // Test-module-only fabricated replay; no production constructor.
        let old_owner_key = joined.owner_key;
        let old_producer_key = joined.producer_key;
        assert!(a.joined_private(joined));
        let current = a.reserve_private(doc_a, "s").unwrap();
        let current_permit = a.claim_private(doc_a, &current).unwrap();
        assert!(!a.joined_private(JoinedProducer {
            owner_key: old_owner_key,
            producer_key: old_producer_key,
        }));
        assert!(a.private_current(doc_a, &current));
        assert!(!a.joined_private(JoinedProducer {
            owner_key: current.key,
            producer_key: old_producer_key,
        }));
        assert_eq!(a.stop_private(doc_a, &old), Err(Refusal::Stale));

        let mut b = gate();
        let doc_b = b.document();
        let foreign = b.reserve_private(doc_b, "s").unwrap();
        let foreign_join = b.claim_private(doc_b, &foreign).unwrap().spawn(|_| {}).join().unwrap();
        assert!(!a.joined_private(JoinedProducer {
            owner_key: foreign_join.owner_key,
            producer_key: foreign_join.producer_key,
        }));
        assert!(a.private_current(doc_a, &current));
        assert!(b.joined_private(foreign_join));
        assert!(a.joined_private(current_permit.spawn(|_| {}).join().unwrap()));
    }

    #[test]
    fn ordinary_duplicate_ids_and_old_exact_owner_remain_retired_even_after_reset_or_emit_failure() {
        let mut gate = gate();
        let doc1 = gate.document();
        let first = gate.start_ordinary(doc1, "same-id", "s").unwrap();
        // Simulated emit failure/abort closes actual ordinary slot but not
        // retirement. An unrelated rejected busy attempt did not spend an ID.
        assert_eq!(gate.start_ordinary(doc1, "retryable", "s"), Err(Refusal::Busy));
        assert!(gate.finish_ordinary(&first));
        assert_eq!(gate.start_ordinary(doc1, "same-id", "s"), Err(Refusal::Reused));
        let second = gate.start_ordinary(doc1, "retryable", "other").unwrap();
        let doc2 = gate.document_started().unwrap();
        assert_eq!(gate.start_ordinary(doc2, "retryable", "other"), Err(Refusal::Reused));
        assert_eq!(gate.start_ordinary(doc1, "fresh", "s"), Err(Refusal::Stale));
        let private = gate.reserve_private(doc2, "s").unwrap();
        assert!(!gate.finish_ordinary(&first));
        assert!(!gate.finish_ordinary(&second));
        assert!(!gate.ordinary_matches_session("same-id", "s"));
        assert!(!gate.ordinary_matches_session("retryable", "other"));
        assert_eq!(gate.phase(), Some(PrivatePhase::Reserved));
        assert_eq!(gate.stop_private(doc2, &private), Ok(StopReceipt::ReleasedUnused));
        let fresh = gate.start_ordinary(doc2, "fresh", "s").unwrap();
        assert!(!gate.finish_ordinary(&first));
        assert!(gate.ordinary_matches_session("fresh", "s"));
        assert!(gate.finish_ordinary(&fresh));
    }

    #[test]
    fn bounded_retirement_and_counter_overflow_refuse_without_eviction_or_reuse() {
        let mut gate = ProofGate::new(2).unwrap();
        let doc = gate.document();
        for id in ["one", "two"] {
            let owner = gate.start_ordinary(doc, id, "s").unwrap();
            assert!(gate.finish_ordinary(&owner));
        }
        assert_eq!(gate.start_ordinary(doc, "one", "s"), Err(Refusal::Reused));
        assert_eq!(gate.start_ordinary(doc, "three", "s"), Err(Refusal::Exhausted));
        assert_eq!(gate.retired_ordinary_ids.len(), 2);
        assert!(gate.retired_ordinary_ids.contains("one"));
        assert!(gate.retired_ordinary_ids.contains("two"));
        assert_eq!(gate.reserve_private(doc, "s"), Err(Refusal::Exhausted));
        assert_eq!(gate.document_started(), Err(Refusal::Exhausted));

        let mut counter = ProofGate::new(2).unwrap();
        let doc = counter.document();
        counter.sequence = u64::MAX;
        assert_eq!(counter.reserve_private(doc, "s"), Err(Refusal::Exhausted));
        assert!(!counter.busy());
        assert_eq!(counter.start_ordinary(doc, "new", "s"), Err(Refusal::Exhausted));
    }

    #[test]
    fn failed_claim_counter_exhaustion_stays_reserved_and_dropped_permit_stays_unconfirmed() {
        let mut exhausted = gate();
        let doc = exhausted.document();
        let owner = exhausted.reserve_private(doc, "s").unwrap();
        exhausted.sequence = u64::MAX;
        assert!(matches!(
            exhausted.claim_private(doc, &owner),
            Err(Refusal::Exhausted)
        ));
        assert_eq!(exhausted.phase(), Some(PrivatePhase::Reserved));
        assert_eq!(exhausted.stop_private(doc, &owner), Ok(StopReceipt::ReleasedUnused));
        assert!(!exhausted.busy());
        assert_eq!(exhausted.reserve_private(doc, "s"), Err(Refusal::Exhausted));

        let mut dropped = gate();
        let doc = dropped.document();
        let owner = dropped.reserve_private(doc, "s").unwrap();
        let permit = dropped.claim_private(doc, &owner).unwrap();
        // Dropping a claim is not evidence that a producer never dispatched.
        // The conservative gate requires a real native joined witness.
        drop(permit);
        assert_eq!(dropped.stop_private(doc, &owner), Ok(StopReceipt::Draining));
        assert_eq!(dropped.reserve_private(doc, "s"), Err(Refusal::Busy));
        assert_eq!(dropped.start_ordinary(doc, "normal", "s"), Err(Refusal::Busy));
    }

    #[test]
    fn document_epoch_overflow_detaches_existing_private_and_seals_future_admission() {
        let mut gate = gate();
        gate.document.epoch = u64::MAX;
        let doc = gate.document();
        let owner = gate.reserve_private(doc, "s").unwrap();
        let permit = gate.claim_private(doc, &owner).unwrap();
        assert_eq!(gate.document_started(), Err(Refusal::Exhausted));
        assert_eq!(gate.phase(), Some(PrivatePhase::DetachedDraining));
        assert!(!gate.private_current(doc, &owner));
        assert_eq!(gate.reserve_private(doc, "s"), Err(Refusal::Exhausted));
        let producer = permit.spawn(|_| panic!("cancelled inert work must not start"));
        assert!(gate.joined_private(producer.join().unwrap()));
        assert!(!gate.busy());
        assert_eq!(gate.start_ordinary(doc, "new", "s"), Err(Refusal::Exhausted));
    }

    #[test]
    fn invalid_or_foreign_document_metadata_cannot_reserve() {
        let mut a = gate();
        let b = gate();
        let doc = a.document();
        assert_eq!(a.reserve_private(b.document(), "s"), Err(Refusal::Stale));
        for invalid in ["", "s\n", "s\u{0000}"] {
            assert_eq!(a.reserve_private(doc, invalid), Err(Refusal::Invalid));
        }
        assert_eq!(a.reserve_private(doc, &"x".repeat(161)), Err(Refusal::Invalid));
        assert_eq!(a.start_ordinary(doc, "", "s"), Err(Refusal::Invalid));
        assert!(!a.busy());
        assert!(a.reserve_private(doc, "s").is_ok());
    }

    #[test]
    fn unconfirmed_native_producer_panic_and_poisoned_mutex_fail_closed() {
        let mut gate = gate();
        let doc = gate.document();
        let owner = gate.reserve_private(doc, "s").unwrap();
        let producer = gate.claim_private(doc, &owner).unwrap().spawn(|_| panic!("inert native producer failure"));
        assert!(matches!(producer.join(), Err(Refusal::Unconfirmed)));
        assert_eq!(gate.stop_private(doc, &owner), Ok(StopReceipt::Draining));
        assert_eq!(gate.start_ordinary(doc, "new", "s"), Err(Refusal::Busy));
        assert_eq!(gate.reserve_private(doc, "s"), Err(Refusal::Busy));

        let mutex = Arc::new(Mutex::new(gate));
        let poisoned = {
            let mutex = Arc::clone(&mutex);
            thread::spawn(move || {
                let _guard = mutex.lock().unwrap();
                panic!("synthetic mutex poison");
            })
        };
        assert!(poisoned.join().is_err());
        // Future native handler refuses a poisoned lock; it must not recover
        // guessed ownership and allow a replacement producer.
        assert!(mutex.lock().is_err());
    }
}
