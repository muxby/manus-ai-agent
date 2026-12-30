//! Held pure ordering/identity contract for the future native marker store.
//! The parent ordering contract performs no filesystem, locking, networking
//! or provider work; native gate receipts require actual adapter evidence.
//! Linux's held child module below derives private evidence from actual
//! retained native handles. Other platforms have no production factories.
use crate::local_inference_marker_format::{MarkerRecord, StartupAssessment, MARKER_LEN};
use std::sync::{Arc, Weak};

const MAX_LIVE_GENERATION_IDENTITIES: usize = 128;

// Tokens represent identities already established by a future trusted native
// adapter. An allocation is NOT itself a directory, OS lock or file proof.
struct NamespaceIdentity {
    directory: Arc<()>,
    lock: Arc<()>,
}
struct OperationIdentity {
    namespace: Arc<NamespaceIdentity>,
    generation: Arc<()>,
    expected: MarkerRecord,
}
pub(crate) struct StoreOperation(Arc<OperationIdentity>);

// No unchecked production bootstrap or proof factory. The future native
// adapter must retain the same pinned directory + exclusive app-lifetime
// lock handles and independently verify the actual startup assessment.
pub(crate) struct VerifiedLockedStartup {
    namespace: Arc<NamespaceIdentity>,
    assessment: StartupAssessment,
}
// Future binder consumes the exact actual native gate MarkerWritePermit,
// and exact MarkerClearPermit (requiring already established terminal or
// never-issued state), respectively. Not interchangeable or user supplied.
pub(crate) struct ExactGateWriteClaim {
    namespace: Arc<NamespaceIdentity>,
    generation: Arc<()>,
    expected: MarkerRecord,
}
pub(crate) struct ExactGateClearClaim {
    namespace: Arc<NamespaceIdentity>,
    generation: Arc<()>,
    expected: MarkerRecord,
}

// Ordered factual attestations; no public boolean -> proof conversion.
// Each actual future mint must revalidate lock/directory identity and the
// exact active gate operation at the real OS boundary. Never let a renderer,
// model, untrusted path, synthetic fact, generic OK or abort construct these.
enum EvidenceKind {
    CreatedExclusive { file: Arc<()> },
    WrittenExact { file: Arc<()>, bytes: [u8; MARKER_LEN] },
    FileSynced { file: Arc<()> },
    ParentSyncedAfterWrite { file: Arc<()> },
    FinalWriteReadback { file: Arc<()>, bytes: [u8; MARKER_LEN] },
    ReopenedOriginalForClear { file: Arc<()>, bytes: [u8; MARKER_LEN] },
    UnlinkedExact { file: Arc<()> },
    ParentSyncedAfterClear { file: Arc<()> },
    FinalExactAbsence,
}
pub(crate) struct VerifiedStoreEvidence {
    namespace: Arc<NamespaceIdentity>,
    operation: Arc<OperationIdentity>,
    kind: EvidenceKind,
}
pub(crate) struct VerifiedNamespaceFault(Arc<NamespaceIdentity>);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum StoreError {
    Sealed,
    WrongPhase,
    StaleOperation,
    StaleGateClaim,
    WrongNamespace,
    EvidenceMismatch,
    IdentityLimit,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum StoreObservation {
    Progress,
    WriteSequenceObserved,
    ClearSequenceObserved,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum WriteStep { Create, Bytes, FileSync, ParentSync, Readback }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ClearStep { Reopen, Unlink, ParentSync, Absence }
struct Writing {
    operation: Arc<OperationIdentity>,
    file: Option<Arc<()>>,
    next: WriteStep,
}
struct DurableMarker {
    operation: Arc<OperationIdentity>,
    file: Arc<()>,
}
struct Clearing {
    operation: Arc<OperationIdentity>,
    marker: DurableMarker,
    next: ClearStep,
}
enum State {
    Ready,
    Writing(Writing),
    Durable(DurableMarker),
    Clearing(Clearing),
    Sealed,
}
pub(crate) struct StoreProtocol {
    namespace: Arc<NamespaceIdentity>,
    state: State,
    // A retained old generation identity may not be reused after its marker
    // clears. Weak identities can only be dropped when no strong owner holds
    // them; bound adversarial retained identities and seal instead of grow.
    used: Vec<Weak<()>>,
}

impl StoreProtocol {
    pub(crate) fn from_startup(proof: VerifiedLockedStartup) -> Self {
        // An unresolved or ambiguous startup can never write or clear.
        // No auto-restore, deletion or reset path exists in this contract.
        let state = match proof.assessment {
            StartupAssessment::NoMarkerObserved => State::Ready,
            StartupAssessment::Unresolved(_) | StartupAssessment::Blocked(_) => State::Sealed,
        };
        Self { namespace: proof.namespace, state, used: Vec::new() }
    }

    fn exact_namespace(&self, candidate: &Arc<NamespaceIdentity>) -> bool {
        Arc::ptr_eq(&self.namespace, candidate)
            && Arc::ptr_eq(&self.namespace.directory, &candidate.directory)
            && Arc::ptr_eq(&self.namespace.lock, &candidate.lock)
    }

    pub(crate) fn begin_write(&mut self, claim: ExactGateWriteClaim) -> Result<StoreOperation,StoreError> {
        if matches!(&self.state, State::Sealed) { return Err(StoreError::Sealed); }
        if !matches!(&self.state, State::Ready) { return Err(StoreError::WrongPhase); }
        if !self.exact_namespace(&claim.namespace) { return Err(StoreError::WrongNamespace); }
        self.used.retain(|previous| previous.strong_count() != 0);
        if self.used.iter().any(|previous| previous.upgrade().is_some_and(|g| Arc::ptr_eq(&g,&claim.generation))) {
            return Err(StoreError::StaleGateClaim);
        }
        if self.used.len() >= MAX_LIVE_GENERATION_IDENTITIES {
            self.state = State::Sealed;
            return Err(StoreError::IdentityLimit);
        }
        self.used.push(Arc::downgrade(&claim.generation));
        let operation=Arc::new(OperationIdentity {
            namespace: Arc::clone(&self.namespace), generation: claim.generation, expected: claim.expected,
        });
        self.state=State::Writing(Writing { operation:Arc::clone(&operation),file:None,next:WriteStep::Create });
        Ok(StoreOperation(operation))
    }

    pub(crate) fn begin_clear(&mut self, claim: ExactGateClearClaim) -> Result<StoreOperation,StoreError> {
        if matches!(&self.state, State::Sealed) { return Err(StoreError::Sealed); }
        if !self.exact_namespace(&claim.namespace) { return Err(StoreError::WrongNamespace); }
        let State::Durable(marker) = &self.state else { return Err(StoreError::WrongPhase); };
        if !Arc::ptr_eq(&marker.operation.generation, &claim.generation) {
            return Err(StoreError::StaleGateClaim);
        }
        if marker.operation.expected != claim.expected {
            self.state=State::Sealed;return Err(StoreError::EvidenceMismatch);
        }
        let operation=Arc::new(OperationIdentity {
            namespace:Arc::clone(&self.namespace),generation:claim.generation,expected:claim.expected,
        });
        // Move the exact retained marker/file identity into clear; no
        // transient externally visible Ready state or new-write authority.
        let old=std::mem::replace(&mut self.state,State::Sealed);
        let State::Durable(marker)=old else { return Err(StoreError::WrongPhase); };
        self.state=State::Clearing(Clearing{operation:Arc::clone(&operation),marker,next:ClearStep::Reopen});
        Ok(StoreOperation(operation))
    }

    fn active_operation(&self) -> Option<&Arc<OperationIdentity>> {
        match &self.state {
            State::Writing(w)=>Some(&w.operation),
            State::Clearing(c)=>Some(&c.operation),
            _=>None,
        }
    }

    pub(crate) fn accept(&mut self, proof:VerifiedStoreEvidence)->Result<StoreObservation,StoreError>{
        if matches!(&self.state,State::Sealed){return Err(StoreError::Sealed);}
        let Some(active)=self.active_operation() else{return Err(StoreError::StaleOperation);};
        // A foreign/obsolete receipt cannot advance or revoke another exact
        // operation. Ambiguous evidence ABOUT the current operation seals.
        if !Arc::ptr_eq(active,&proof.operation){return Err(StoreError::StaleOperation);}
        if !self.exact_namespace(&proof.namespace) ||
            !Arc::ptr_eq(&proof.operation.namespace,&proof.namespace){
            self.state=State::Sealed;return Err(StoreError::WrongNamespace);
        }
        let transition=match &mut self.state {
            State::Writing(w)=>w.accept(proof.kind),
            State::Clearing(c)=>c.accept(proof.kind),
            _=>Err(StoreError::WrongPhase),
        };
        match transition{
            Ok(None)=>Ok(StoreObservation::Progress),
            Ok(Some((state,observation)))=>{self.state=state;Ok(observation)}
            Err(error)=>{self.state=State::Sealed;Err(error)}
        }
    }

    pub(crate) fn unknown(&mut self, operation:&StoreOperation)->Result<(),StoreError>{
        if matches!(&self.state,State::Sealed){return Err(StoreError::Sealed);}
        let active=match &self.state{
            State::Durable(m)=>Some(&m.operation),
            _=>self.active_operation(),
        }.ok_or(StoreError::StaleOperation)?;
        if !Arc::ptr_eq(active,&operation.0){return Err(StoreError::StaleOperation);}
        self.state=State::Sealed;Ok(())
    }
    pub(crate) fn namespace_fault(&mut self, fault:VerifiedNamespaceFault)->Result<(),StoreError>{
        if !self.exact_namespace(&fault.0){return Err(StoreError::WrongNamespace);}
        self.state=State::Sealed;Ok(())
    }
}

type Transition=Result<Option<(State,StoreObservation)>,StoreError>;
impl Writing {
    fn same_file(&self,candidate:&Arc<()>)->bool{
        self.file.as_ref().is_some_and(|file|Arc::ptr_eq(file,candidate))
    }
    fn accept(&mut self,kind:EvidenceKind)->Transition{
        use EvidenceKind::*;
        match(self.next,kind){
            (WriteStep::Create,CreatedExclusive{file})=>{
                self.file=Some(file);self.next=WriteStep::Bytes;
            }
            (WriteStep::Bytes,WrittenExact{file,bytes}) if self.same_file(&file)&&bytes==self.operation.expected.encode()=>{
                self.next=WriteStep::FileSync;
            }
            (WriteStep::FileSync,FileSynced{file}) if self.same_file(&file)=>{
                self.next=WriteStep::ParentSync;
            }
            (WriteStep::ParentSync,ParentSyncedAfterWrite{file}) if self.same_file(&file)=>{
                self.next=WriteStep::Readback;
            }
            (WriteStep::Readback,FinalWriteReadback{file,bytes}) if self.same_file(&file)&&bytes==self.operation.expected.encode()=>{
                return Ok(Some((State::Durable(DurableMarker{operation:Arc::clone(&self.operation),file}),StoreObservation::WriteSequenceObserved)));
            }
            _=>return Err(StoreError::EvidenceMismatch),
        }
        Ok(None)
    }
}
impl Clearing {
    fn same_file(&self,candidate:&Arc<()>)->bool{Arc::ptr_eq(&self.marker.file,candidate)}
    fn accept(&mut self,kind:EvidenceKind)->Transition{
        use EvidenceKind::*;
        match(self.next,kind){
            (ClearStep::Reopen,ReopenedOriginalForClear{file,bytes}) if self.same_file(&file)&&bytes==self.operation.expected.encode()=>{
                self.next=ClearStep::Unlink;
            }
            (ClearStep::Unlink,UnlinkedExact{file}) if self.same_file(&file)=>{
                self.next=ClearStep::ParentSync;
            }
            (ClearStep::ParentSync,ParentSyncedAfterClear{file}) if self.same_file(&file)=>{
                self.next=ClearStep::Absence;
            }
            (ClearStep::Absence,FinalExactAbsence)=>{
                return Ok(Some((State::Ready,StoreObservation::ClearSequenceObserved)));
            }
            _=>return Err(StoreError::EvidenceMismatch),
        }
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_inference_marker_format::{BlockedReason, StartupAssessment};
    fn namespace()->Arc<NamespaceIdentity>{
        Arc::new(NamespaceIdentity{directory:Arc::new(()),lock:Arc::new(())})
    }
    fn record()->MarkerRecord{let mut nonce=[1u8;16];nonce[6]=0x40;nonce[8]=0x80;MarkerRecord::new(11434,nonce).unwrap()}
    fn fixture()->(StoreProtocol,Arc<NamespaceIdentity>,Arc<()>){
        let ns=namespace();let g=Arc::new(());
        (StoreProtocol::from_startup(VerifiedLockedStartup{namespace:Arc::clone(&ns),assessment:StartupAssessment::NoMarkerObserved}),ns,g)
    }
    fn write_claim(ns:&Arc<NamespaceIdentity>,g:&Arc<()>)->ExactGateWriteClaim{
        ExactGateWriteClaim{namespace:Arc::clone(ns),generation:Arc::clone(g),expected:record()}
    }
    fn clear_claim(ns:&Arc<NamespaceIdentity>,g:&Arc<()>)->ExactGateClearClaim{
        ExactGateClearClaim{namespace:Arc::clone(ns),generation:Arc::clone(g),expected:record()}
    }
    fn evidence(ns:&Arc<NamespaceIdentity>,op:&StoreOperation,kind:EvidenceKind)->VerifiedStoreEvidence{
        VerifiedStoreEvidence{namespace:Arc::clone(ns),operation:Arc::clone(&op.0),kind}
    }
    fn step(store:&mut StoreProtocol,ns:&Arc<NamespaceIdentity>,op:&StoreOperation,kind:EvidenceKind)->StoreObservation{
        store.accept(evidence(ns,op,kind)).unwrap()
    }
    fn write(store:&mut StoreProtocol,ns:&Arc<NamespaceIdentity>,g:&Arc<()>)->(StoreOperation,Arc<()>){
        let op=store.begin_write(write_claim(ns,g)).unwrap();
        let file=Arc::new(());
        for kind in [
            EvidenceKind::CreatedExclusive{file:Arc::clone(&file)},
            EvidenceKind::WrittenExact{file:Arc::clone(&file),bytes:record().encode()},
            EvidenceKind::FileSynced{file:Arc::clone(&file)},
            EvidenceKind::ParentSyncedAfterWrite{file:Arc::clone(&file)},
        ]{assert_eq!(step(store,ns,&op,kind),StoreObservation::Progress);}
        assert_eq!(step(store,ns,&op,EvidenceKind::FinalWriteReadback{file:Arc::clone(&file),bytes:record().encode()}),StoreObservation::WriteSequenceObserved);
        (op,file)
    }
    fn clear(store:&mut StoreProtocol,ns:&Arc<NamespaceIdentity>,g:&Arc<()>,file:&Arc<()>)->StoreOperation{
        let op=store.begin_clear(clear_claim(ns,g)).unwrap();
        for kind in [
            EvidenceKind::ReopenedOriginalForClear{file:Arc::clone(file),bytes:record().encode()},
            EvidenceKind::UnlinkedExact{file:Arc::clone(file)},
            EvidenceKind::ParentSyncedAfterClear{file:Arc::clone(file)},
        ]{assert_eq!(step(store,ns,&op,kind),StoreObservation::Progress);}
        assert_eq!(step(store,ns,&op,EvidenceKind::FinalExactAbsence),StoreObservation::ClearSequenceObserved);
        op
    }
    #[test]
    fn unresolved_or_uncertain_startup_cannot_write_or_clear(){
        for assessment in [StartupAssessment::Unresolved(record()),StartupAssessment::Blocked(BlockedReason::ReadOrScanUncertain)]{
            let ns=namespace();let g=Arc::new(());
            let mut s=StoreProtocol::from_startup(VerifiedLockedStartup{namespace:Arc::clone(&ns),assessment});
            assert!(matches!(s.begin_write(write_claim(&ns,&g)),Err(StoreError::Sealed)));
            assert!(matches!(s.begin_clear(clear_claim(&ns,&g)),Err(StoreError::Sealed)));
        }
    }
    #[test]
    fn exact_durable_steps_before_clear_and_exact_new_generation_only_after_absence(){
        let(mut s,ns,g)=fixture();let(_,file)=write(&mut s,&ns,&g);
        assert!(matches!(s.begin_write(write_claim(&ns,&Arc::new(()))),Err(StoreError::WrongPhase)));
        clear(&mut s,&ns,&g,&file);
        assert!(matches!(s.begin_write(write_claim(&ns,&g)),Err(StoreError::StaleGateClaim)));
        assert!(s.begin_write(write_claim(&ns,&Arc::new(()))).is_ok());
    }
    #[test]
    fn create_write_file_parent_readback_cannot_skip_or_repeat_any_current_step(){
        let(mut s,ns,g)=fixture();let op=s.begin_write(write_claim(&ns,&g)).unwrap();let file=Arc::new(());
        assert_eq!(s.accept(evidence(&ns,&op,EvidenceKind::FileSynced{file})),Err(StoreError::EvidenceMismatch));
        assert!(matches!(s.begin_write(write_claim(&ns,&Arc::new(()))),Err(StoreError::Sealed)));
        let(mut s,ns,g)=fixture();let op=s.begin_write(write_claim(&ns,&g)).unwrap();let file=Arc::new(());
        step(&mut s,&ns,&op,EvidenceKind::CreatedExclusive{file:Arc::clone(&file)});
        assert_eq!(s.accept(evidence(&ns,&op,EvidenceKind::CreatedExclusive{file})),Err(StoreError::EvidenceMismatch));
    }
    #[test]
    fn wrong_file_identity_or_exact_written_bytes_seals_current_operation(){
        for wrong_file in [false,true] {
            let(mut s,ns,g)=fixture();let op=s.begin_write(write_claim(&ns,&g)).unwrap();let file=Arc::new(());
            step(&mut s,&ns,&op,EvidenceKind::CreatedExclusive{file:Arc::clone(&file)});
            let mut bytes=record().encode();if !wrong_file{bytes[0]^=1;}
            let reported=if wrong_file{Arc::new(())}else{file};
            assert_eq!(s.accept(evidence(&ns,&op,EvidenceKind::WrittenExact{file:reported,bytes})),Err(StoreError::EvidenceMismatch));
            assert!(matches!(s.begin_write(write_claim(&ns,&Arc::new(()))),Err(StoreError::Sealed)));
        }
    }
    #[test]
    fn final_write_readback_cannot_precede_parent_sync_or_accept_changed_bytes(){
        for skip_sync in [false,true]{
            let(mut s,ns,g)=fixture();let op=s.begin_write(write_claim(&ns,&g)).unwrap();let file=Arc::new(());
            assert!(matches!(s.begin_clear(clear_claim(&ns,&g)),Err(StoreError::WrongPhase)));
            step(&mut s,&ns,&op,EvidenceKind::CreatedExclusive{file:Arc::clone(&file)});
            step(&mut s,&ns,&op,EvidenceKind::WrittenExact{file:Arc::clone(&file),bytes:record().encode()});
            step(&mut s,&ns,&op,EvidenceKind::FileSynced{file:Arc::clone(&file)});
            if !skip_sync{step(&mut s,&ns,&op,EvidenceKind::ParentSyncedAfterWrite{file:Arc::clone(&file)});}
            let mut bytes=record().encode();if !skip_sync{bytes[66]^=1;}
            assert_eq!(s.accept(evidence(&ns,&op,EvidenceKind::FinalWriteReadback{file,bytes})),Err(StoreError::EvidenceMismatch));
            assert!(matches!(s.begin_clear(clear_claim(&ns,&g)),Err(StoreError::Sealed)));
        }
    }
    #[test]
    fn namespace_mismatch_for_current_evidence_seals_but_foreign_claim_cannot_create(){
        let(mut s,ns,g)=fixture();let other=namespace();
        assert!(matches!(s.begin_write(write_claim(&other,&g)),Err(StoreError::WrongNamespace)));
        let op=s.begin_write(write_claim(&ns,&g)).unwrap();
        assert_eq!(s.accept(evidence(&other,&op,EvidenceKind::CreatedExclusive{file:Arc::new(())})),Err(StoreError::WrongNamespace));
        assert!(matches!(s.begin_write(write_claim(&ns,&Arc::new(()))),Err(StoreError::Sealed)));
    }
    #[test]
    fn clear_cannot_use_foreign_ticket_or_wrong_marker_record(){
        let(mut s,ns,g)=fixture();let _=write(&mut s,&ns,&g);
        assert!(matches!(s.begin_clear(clear_claim(&ns,&Arc::new(()))),Err(StoreError::StaleGateClaim)));
        let mut claim=clear_claim(&ns,&g);claim.expected=MarkerRecord::new(9090,[1,1,1,1,1,1,0x40,1,0x80,1,1,1,1,1,1,1]).unwrap();
        assert!(matches!(s.begin_clear(claim),Err(StoreError::EvidenceMismatch)));
        assert!(matches!(s.begin_clear(clear_claim(&ns,&g)),Err(StoreError::Sealed)));
    }
    #[test]
    fn clear_requires_original_file_contents_then_unlink_parent_sync_and_absence(){
        let(mut s,ns,g)=fixture();let(_,file)=write(&mut s,&ns,&g);let op=s.begin_clear(clear_claim(&ns,&g)).unwrap();
        assert_eq!(s.accept(evidence(&ns,&op,EvidenceKind::ReopenedOriginalForClear{file:Arc::new(()),bytes:record().encode()})),Err(StoreError::EvidenceMismatch));
        let(mut s,ns,g)=fixture();let(_,file)=write(&mut s,&ns,&g);let op=s.begin_clear(clear_claim(&ns,&g)).unwrap();
        step(&mut s,&ns,&op,EvidenceKind::ReopenedOriginalForClear{file:Arc::clone(&file),bytes:record().encode()});
        step(&mut s,&ns,&op,EvidenceKind::UnlinkedExact{file});
        assert_eq!(s.accept(evidence(&ns,&op,EvidenceKind::FinalExactAbsence)),Err(StoreError::EvidenceMismatch));
    }
    #[test]
    fn stale_write_receipt_cannot_advance_or_revoke_current_clear(){
        let(mut s,ns,g)=fixture();let(old,file)=write(&mut s,&ns,&g);let op=s.begin_clear(clear_claim(&ns,&g)).unwrap();
        assert_eq!(s.accept(evidence(&ns,&old,EvidenceKind::FinalWriteReadback{file:Arc::clone(&file),bytes:record().encode()})),Err(StoreError::StaleOperation));
        assert_eq!(s.unknown(&old),Err(StoreError::StaleOperation));
        step(&mut s,&ns,&op,EvidenceKind::ReopenedOriginalForClear{file:Arc::clone(&file),bytes:record().encode()});
        step(&mut s,&ns,&op,EvidenceKind::UnlinkedExact{file:Arc::clone(&file)});
        step(&mut s,&ns,&op,EvidenceKind::ParentSyncedAfterClear{file});
        assert_eq!(step(&mut s,&ns,&op,EvidenceKind::FinalExactAbsence),StoreObservation::ClearSequenceObserved);
    }
    #[test]
    fn unknown_write_or_persisted_handoff_seals_all_following_operations(){
        let(mut s,ns,g)=fixture();let op=s.begin_write(write_claim(&ns,&g)).unwrap();s.unknown(&op).unwrap();
        assert!(matches!(s.begin_write(write_claim(&ns,&Arc::new(()))),Err(StoreError::Sealed)));
        let(mut s,ns,g)=fixture();let(op,_)=write(&mut s,&ns,&g);s.unknown(&op).unwrap();
        assert!(matches!(s.begin_clear(clear_claim(&ns,&g)),Err(StoreError::Sealed)));
    }
    #[test]
    fn unknown_clear_after_unlink_cannot_be_unsealed_by_late_absence(){
        let(mut s,ns,g)=fixture();let(_,file)=write(&mut s,&ns,&g);let op=s.begin_clear(clear_claim(&ns,&g)).unwrap();
        step(&mut s,&ns,&op,EvidenceKind::ReopenedOriginalForClear{file:Arc::clone(&file),bytes:record().encode()});
        step(&mut s,&ns,&op,EvidenceKind::UnlinkedExact{file:Arc::clone(&file)});
        s.unknown(&op).unwrap();
        assert_eq!(s.accept(evidence(&ns,&op,EvidenceKind::ParentSyncedAfterClear{file})),Err(StoreError::Sealed));
        assert_eq!(s.accept(evidence(&ns,&op,EvidenceKind::FinalExactAbsence)),Err(StoreError::Sealed));
        assert!(matches!(s.begin_write(write_claim(&ns,&Arc::new(()))),Err(StoreError::Sealed)));
    }
    #[test]
    fn retained_generation_identity_capacity_is_bounded_and_dead_owners_can_retire(){
        let (mut s,ns,_)=fixture();
        // Retain prior internal gate identities to exercise bounded replay
        // storage. These are synthetic in-memory identities, not real I/O.
        let owners:Vec<Arc<()>>=(0..MAX_LIVE_GENERATION_IDENTITIES).map(|_|Arc::new(())).collect();
        for g in &owners{let(_,file)=write(&mut s,&ns,g);clear(&mut s,&ns,g,&file);}
        assert_eq!(s.used.len(),MAX_LIVE_GENERATION_IDENTITIES);
        assert!(matches!(s.begin_write(write_claim(&ns,&Arc::new(()))),Err(StoreError::IdentityLimit)));
        assert!(matches!(s.begin_write(write_claim(&ns,&Arc::new(()))),Err(StoreError::Sealed)));
        let(mut s,ns,_)=fixture();
        for _ in 0..MAX_LIVE_GENERATION_IDENTITIES+1{
            let g=Arc::new(());let(_,file)=write(&mut s,&ns,&g);clear(&mut s,&ns,&g,&file);
        }
        assert!(s.used.len()<=1);
    }
    #[test]
    fn namespace_fault_stickily_seals_ready_and_active_without_unlock_bypass(){
        let(mut s,ns,g)=fixture();
        assert_eq!(s.namespace_fault(VerifiedNamespaceFault(namespace())),Err(StoreError::WrongNamespace));
        let op=s.begin_write(write_claim(&ns,&g)).unwrap();
        s.namespace_fault(VerifiedNamespaceFault(Arc::clone(&ns))).unwrap();
        assert_eq!(s.accept(evidence(&ns,&op,EvidenceKind::CreatedExclusive{file:Arc::new(())})),Err(StoreError::Sealed));
        assert!(matches!(s.begin_write(write_claim(&ns,&Arc::new(()))),Err(StoreError::Sealed)));
        let(mut ready,ns,g)=fixture();ready.namespace_fault(VerifiedNamespaceFault(Arc::clone(&ns))).unwrap();
        assert!(matches!(ready.begin_write(write_claim(&ns,&g)),Err(StoreError::Sealed)));
    }
}


// Synthetic exact identity/fact construction for the composition tests
// ONLY. Production I/O, OS lock and native gate proof constructors remain
// unimplemented. These fixture methods are not available outside cfg(test).
#[cfg(test)]
pub(crate) mod composition_fixture {
    use super::*;
    pub(crate) struct SyntheticNamespace(Arc<NamespaceIdentity>);
    impl SyntheticNamespace{
        pub(crate) fn new()->Self{
            Self(Arc::new(NamespaceIdentity{directory:Arc::new(()),lock:Arc::new(())}))
        }
        pub(crate) fn startup(&self,assessment:StartupAssessment)->StoreProtocol{
            StoreProtocol::from_startup(VerifiedLockedStartup{namespace:Arc::clone(&self.0),assessment})
        }
        pub(crate) fn write_claim(&self,generation:&Arc<()>,expected:MarkerRecord)->ExactGateWriteClaim{
            ExactGateWriteClaim{namespace:Arc::clone(&self.0),generation:Arc::clone(generation),expected}
        }
        pub(crate) fn clear_claim(&self,generation:&Arc<()>,expected:MarkerRecord)->ExactGateClearClaim{
            ExactGateClearClaim{namespace:Arc::clone(&self.0),generation:Arc::clone(generation),expected}
        }
        pub(crate) fn fault(&self,store:&mut StoreProtocol)->Result<(),StoreError>{
            store.namespace_fault(VerifiedNamespaceFault(Arc::clone(&self.0)))
        }
        pub(crate) fn evidence(&self,op:&StoreOperation,step:SyntheticStep,file:&Arc<()>,record:&MarkerRecord)->VerifiedStoreEvidence{
            let f=||Arc::clone(file);
            let kind=match step{
                SyntheticStep::Create=>EvidenceKind::CreatedExclusive{file:f()},
                SyntheticStep::Write=>EvidenceKind::WrittenExact{file:f(),bytes:record.encode()},
                SyntheticStep::FileSync=>EvidenceKind::FileSynced{file:f()},
                SyntheticStep::ParentSyncWrite=>EvidenceKind::ParentSyncedAfterWrite{file:f()},
                SyntheticStep::Readback=>EvidenceKind::FinalWriteReadback{file:f(),bytes:record.encode()},
                SyntheticStep::Reopen=>EvidenceKind::ReopenedOriginalForClear{file:f(),bytes:record.encode()},
                SyntheticStep::Unlink=>EvidenceKind::UnlinkedExact{file:f()},
                SyntheticStep::ParentSyncClear=>EvidenceKind::ParentSyncedAfterClear{file:f()},
                SyntheticStep::Absent=>EvidenceKind::FinalExactAbsence,
            };
            VerifiedStoreEvidence{namespace:Arc::clone(&self.0),operation:Arc::clone(&op.0),kind}
        }
    }
    #[derive(Clone,Copy)]
    pub(crate) enum SyntheticStep{Create,Write,FileSync,ParentSyncWrite,Readback,Reopen,Unlink,ParentSyncClear,Absent}
}

// Actual Linux-only fixed broker namespace adapter. It remains included only
// through the isolated source target; main.rs and IPC are unchanged.
#[cfg(target_os = "linux")]
#[path = "local_inference_linux_store.rs"]
pub(crate) mod linux_native;
