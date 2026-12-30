//! Test-only composition of the ACTUAL held pure gate, marker format and
//! store contract. This fixture is not a production adapter, OS lock,
//! durable filesystem, network dispatch or provider termination proof.
#![cfg(test)]
use crate::local_inference_gate_state::{
    self as gate, DocumentToken,OwnerToken,OwnerKind,Recipient,InferenceGate,
    GenerationTicket,MarkerWritePermit,DispatchPermit,MarkerClearPermit,GateError,
};
use crate::local_inference_marker_format::{MarkerRecord,StartupAssessment,BlockedReason};
use crate::local_inference_store_protocol::{self as store,StoreProtocol,StoreOperation,StoreError,StoreObservation};
use store::composition_fixture::{SyntheticNamespace,SyntheticStep};
use std::sync::Arc;

#[derive(Debug,PartialEq,Eq)]
enum BrokerError{Gate(GateError),Store(StoreError),Inactive,Stale,InvalidMarker}
impl From<GateError> for BrokerError{fn from(e:GateError)->Self{Self::Gate(e)}}
impl From<StoreError> for BrokerError{fn from(e:StoreError)->Self{Self::Store(e)}}

// Fictional fixture facts only; no constructor in a real app build.
enum Startup{IndependentLockedAbsence,IndependentLockedPending(MarkerRecord),Ambiguous}
impl Startup{
    fn assessment(&self)->StartupAssessment{
        match self{
            Self::IndependentLockedAbsence=>StartupAssessment::NoMarkerObserved,
            Self::IndependentLockedPending(record)=>StartupAssessment::Unresolved(record.clone()),
            Self::Ambiguous=>StartupAssessment::Blocked(BlockedReason::LockOrDirectoryUnverified),
        }
    }
}
struct Active{
    ticket:GenerationTicket,
    // This privately held in-memory identity maps the exact native gate
    // ticket to the store operation. No renderer or model mints it.
    generation:Arc<()>,
    record:MarkerRecord,
    file:Arc<()>,
    op:StoreOperation,
    write:Option<MarkerWritePermit>,
    dispatch:Option<DispatchPermit>,
    request:Option<Arc<()>>,
    clear:Option<MarkerClearPermit>,
}
struct OperationReceipt(Arc<()>);
#[derive(Clone,Copy)]
enum SyntheticTermination{VerifiedComplete,VerifiedNeverIssued}
struct SyntheticTerminalReceipt{
    generation:Arc<()>,
    request:Arc<()>,
    terminal:SyntheticTermination,
}

struct BrokerFixture{
    gate:InferenceGate,
    document:DocumentToken,
    namespace:SyntheticNamespace,
    store:StoreProtocol,
    active:Option<Active>,
}
impl BrokerFixture{
    fn startup(startup:Startup)->Result<Self,BrokerError>{
        let(gate,document)=gate::composition_fixture::startup(startup.assessment())?;
        let namespace=SyntheticNamespace::new();
        let store=namespace.startup(startup.assessment());
        Ok(Self{gate,document,namespace,store,active:None})
    }
    fn owner(&mut self,kind:OwnerKind)->Result<OwnerToken,BrokerError>{
        Ok(self.gate.register_owner(&self.document,kind)?)
    }
    fn retire_owner(&mut self,owner:&OwnerToken){self.gate.retire_owner(owner);}
    fn reload(&mut self){self.document=self.gate.replace_document();}
    fn begin(&mut self,owner:&OwnerToken,recipient:Recipient,record:MarkerRecord)->Result<OperationReceipt,BrokerError>{
        if gate::composition_fixture::recipient_port(&recipient)!=record.port(){return Err(BrokerError::InvalidMarker);}
        // Gate enforces real singleton semantics; do not substitute a second
        // independent renderer queue, per-model lock or manual bypass.
        let ticket=self.gate.reserve(owner,recipient)?;
        assert!(self.active.is_none(),"Synthetic adapter cannot replace an active operation");
        let write=self.gate.begin_marker_write(&ticket)?;
        let generation=Arc::new(());
        let op=match self.store.begin_write(self.namespace.write_claim(&generation,record.clone())){
            Ok(op)=>op,
            Err(error)=>{
                self.gate.record_unknown(&ticket).expect("Exact fixture gate must seal unknown marker lifecycle.");
                self.namespace.fault(&mut self.store).expect("Exact fixture namespace must seal.");
                return Err(error.into());
            }
        };
        let result=OperationReceipt(Arc::clone(&generation));
        self.active=Some(Active{ticket,generation,record,file:Arc::new(()),op,write:Some(write),dispatch:None,request:None,clear:None});
        Ok(result)
    }
    fn exact(&self,receipt:&OperationReceipt)->Result<(),BrokerError>{
        if !self.active.as_ref().is_some_and(|a|Arc::ptr_eq(&a.generation,&receipt.0)){return Err(BrokerError::Stale);}
        Ok(())
    }
    fn fail_current(&mut self){
        if let Some(active)=self.active.take(){
            self.gate.record_unknown(&active.ticket).expect("Exact fixture gate must seal unknown lifecycle.");
            // Store clear may already have reached Ready if gate handoff
            // failed; namespace fault seals that case as well.
            let retired=self.store.unknown(&active.op);
            assert!(matches!(retired,Ok(())|Err(StoreError::Sealed)|Err(StoreError::StaleOperation)));
            self.namespace.fault(&mut self.store).expect("Exact fixture namespace must seal.");
        }
    }
    fn step(&mut self,receipt:&OperationReceipt,step:SyntheticStep)->Result<StoreObservation,BrokerError>{
        self.exact(receipt)?;
        let active=self.active.as_ref().ok_or(BrokerError::Inactive)?;
        let fact=self.namespace.evidence(&active.op,step,&active.file,&active.record);
        let observed=match self.store.accept(fact){
            Ok(observed)=>observed,
            Err(error)=>{self.fail_current();return Err(error.into());}
        };
        // No caller-supplied boolean or standalone observation can advance
        // gate. Only the returned exact operation's ordered store sequence.
        let accepted=match observed{
            StoreObservation::Progress=>Ok(()),
            StoreObservation::WriteSequenceObserved=>{
                let Some(permit)=self.active.as_mut().and_then(|a|a.write.take())else{
                    self.fail_current();return Err(BrokerError::Stale);
                };
                gate::composition_fixture::simulated_marker_persisted(&mut self.gate,permit)
            }
            StoreObservation::ClearSequenceObserved=>{
                let Some(permit)=self.active.as_mut().and_then(|a|a.clear.take())else{
                    self.fail_current();return Err(BrokerError::Stale);
                };
                gate::composition_fixture::simulated_marker_cleared(&mut self.gate,permit)
            }
        };
        if let Err(error)=accepted{self.fail_current();return Err(error.into());}
        if observed==StoreObservation::ClearSequenceObserved{self.active=None;}
        Ok(observed)
    }
    fn dispatch_possible(&mut self,receipt:&OperationReceipt)->Result<(),BrokerError>{
        self.exact(receipt)?;
        let a=self.active.as_mut().ok_or(BrokerError::Inactive)?;
        // A reservation/permit marks only possible dispatch. No I/O occurs,
        // and it is not authority to POST after a later Stop or reload.
        let permit=self.gate.begin_dispatch(&a.ticket)?;
        a.dispatch=Some(permit);
        a.request=Some(Arc::new(()));
        Ok(())
    }
    fn accept_synthetic_terminal(&mut self,terminal:SyntheticTerminalReceipt)->Result<(),BrokerError>{
        let a=self.active.as_mut().ok_or(BrokerError::Stale)?;
        if !Arc::ptr_eq(&a.generation,&terminal.generation)||
            !a.request.as_ref().is_some_and(|request|Arc::ptr_eq(request,&terminal.request)){
            return Err(BrokerError::Stale);
        }
        let permit=a.dispatch.take().ok_or(BrokerError::Stale)?;
        a.request=None;
        let accepted=match terminal.terminal{
            SyntheticTermination::VerifiedComplete=>gate::composition_fixture::simulated_terminal(&mut self.gate,permit),
            SyntheticTermination::VerifiedNeverIssued=>gate::composition_fixture::simulated_never_issued(&mut self.gate,permit),
        };
        if let Err(error)=accepted{self.fail_current();return Err(error.into());}
        Ok(())
    }
    fn begin_clear(&mut self,receipt:&OperationReceipt)->Result<(),BrokerError>{
        self.exact(receipt)?;
        let a=self.active.as_mut().ok_or(BrokerError::Inactive)?;
        let permit=self.gate.begin_marker_clear(&a.ticket)?;
        match self.store.begin_clear(self.namespace.clear_claim(&a.generation,a.record.clone())){
            Ok(op)=>{a.op=op;a.clear=Some(permit);Ok(())}
            Err(error)=>{self.fail_current();Err(error.into())}
        }
    }
    fn unknown(&mut self,receipt:&OperationReceipt)->Result<(),BrokerError>{
        self.exact(receipt)?;
        self.fail_current();
        Ok(())
    }
}

const PURPOSES:[OwnerKind;4]=[
    OwnerKind::AgentRoot,OwnerKind::McpArgumentReview,OwnerKind::McpResultReview,OwnerKind::FreefallGuideReview
];
fn recipient(port:u16)->Recipient{Recipient::parse(&format!("http://localhost:{port}")).unwrap()}
fn record(port:u16,serial:u8)->MarkerRecord{
    let mut nonce=[serial;16];nonce[6]=0x40;nonce[8]=0x80;
    MarkerRecord::new(port,nonce).unwrap()
}
fn clear_startup()->BrokerFixture{BrokerFixture::startup(Startup::IndependentLockedAbsence).unwrap()}
fn write(b:&mut BrokerFixture,r:&OperationReceipt){
    for fact in [SyntheticStep::Create,SyntheticStep::Write,SyntheticStep::FileSync,SyntheticStep::ParentSyncWrite]{
        assert_eq!(b.step(r,fact),Ok(StoreObservation::Progress));
    }
    assert_eq!(b.step(r,SyntheticStep::Readback),Ok(StoreObservation::WriteSequenceObserved));
}
fn clear(b:&mut BrokerFixture,r:&OperationReceipt){
    b.begin_clear(r).unwrap();
    for fact in [SyntheticStep::Reopen,SyntheticStep::Unlink,SyntheticStep::ParentSyncClear]{
        assert_eq!(b.step(r,fact),Ok(StoreObservation::Progress));
    }
    assert_eq!(b.step(r,SyntheticStep::Absent),Ok(StoreObservation::ClearSequenceObserved));
}
// Test fixture makes explicit simulated terminal evidence, never derives it
// from an AbortSignal/HTTP EOF/User Stop or arbitrary successful response.
fn verified_fixture_terminal(b:&BrokerFixture,kind:SyntheticTermination)->SyntheticTerminalReceipt{
    let a=b.active.as_ref().unwrap();
    SyntheticTerminalReceipt{generation:Arc::clone(&a.generation),request:Arc::clone(a.request.as_ref().unwrap()),terminal:kind}
}
#[test]
fn all_four_generation_purposes_share_exact_one_native_broker_through_full_synthetic_sequence(){
    let mut b=clear_startup();let owners:Vec<OwnerToken>=PURPOSES.iter().map(|&kind|b.owner(kind).unwrap()).collect();
    for (index,owner) in owners.iter().enumerate(){
        let task=b.begin(owner,recipient(11434),record(11434,index as u8+1)).unwrap();
        assert_eq!(b.dispatch_possible(&task),Err(BrokerError::Gate(GateError::WrongPhase)));
        for other in &owners{assert!(matches!(b.begin(other,recipient(9999),record(9999,8)),Err(BrokerError::Gate(GateError::Busy))));}
        write(&mut b,&task);
        b.dispatch_possible(&task).unwrap();
        assert_eq!(b.begin_clear(&task),Err(BrokerError::Gate(GateError::WrongPhase)));
        for other in &owners{assert!(matches!(b.begin(other,recipient(9999),record(9999,8)),Err(BrokerError::Gate(GateError::Busy))));}
        let proof=verified_fixture_terminal(&b,SyntheticTermination::VerifiedComplete);
        b.accept_synthetic_terminal(proof).unwrap();
        // Even independently simulated termination is not durable clear.
        for other in &owners{assert!(matches!(b.begin(other,recipient(9999),record(9999,8)),Err(BrokerError::Gate(GateError::Busy))));}
        clear(&mut b,&task);
    }
}
#[test]
fn ordinary_reviewer_and_future_worker_are_distinct_generations_under_same_root_not_one_reusable_lease(){
    let mut b=clear_startup();let root=b.owner(OwnerKind::AgentRoot).unwrap();
    let first=b.begin(&root,recipient(11434),record(11434,1)).unwrap();
    write(&mut b,&first);b.dispatch_possible(&first).unwrap();
    let duplicate=verified_fixture_terminal(&b,SyntheticTermination::VerifiedComplete);
    let terminal=verified_fixture_terminal(&b,SyntheticTermination::VerifiedComplete);
    b.accept_synthetic_terminal(terminal).unwrap();clear(&mut b,&first);
    let later=b.begin(&root,recipient(11434),record(11434,2)).unwrap();
    assert_eq!(b.accept_synthetic_terminal(duplicate),Err(BrokerError::Stale));
    assert_eq!(b.step(&first,SyntheticStep::Create),Err(BrokerError::Stale));
    assert_eq!(b.unknown(&first),Err(BrokerError::Stale));
    write(&mut b,&later);b.dispatch_possible(&later).unwrap();
}
#[test]
fn exact_request_identity_required_even_for_same_generation_terminal_fixture(){
    let mut b=clear_startup();let root=b.owner(OwnerKind::AgentRoot).unwrap();
    let task=b.begin(&root,recipient(11434),record(11434,1)).unwrap();
    write(&mut b,&task);b.dispatch_possible(&task).unwrap();
    let mut wrong=verified_fixture_terminal(&b,SyntheticTermination::VerifiedComplete);
    wrong.request=Arc::new(());
    assert_eq!(b.accept_synthetic_terminal(wrong),Err(BrokerError::Stale));
    assert_eq!(b.begin_clear(&task),Err(BrokerError::Gate(GateError::WrongPhase)));
    let known=verified_fixture_terminal(&b,SyntheticTermination::VerifiedComplete);
    b.accept_synthetic_terminal(known).unwrap();clear(&mut b,&task);
}
#[test]
fn marker_record_recipient_mismatch_never_reserves_or_writes(){
    let mut b=clear_startup();let root=b.owner(OwnerKind::AgentRoot).unwrap();
    assert!(matches!(b.begin(&root,recipient(11434),record(1234,1)),Err(BrokerError::InvalidMarker)));
    assert!(b.begin(&root,recipient(11434),record(11434,1)).is_ok());
}
#[test]
fn stop_during_marker_write_never_dispatches_but_exact_known_nondelivery_can_clear(){
    let mut b=clear_startup();let root=b.owner(OwnerKind::AgentRoot).unwrap();
    let task=b.begin(&root,recipient(11434),record(11434,1)).unwrap();
    b.retire_owner(&root);write(&mut b,&task);
    assert_eq!(b.dispatch_possible(&task),Err(BrokerError::Gate(GateError::WrongPhase)));
    clear(&mut b,&task);
    assert!(matches!(b.begin(&root,recipient(11434),record(11434,2)),Err(BrokerError::Gate(GateError::StaleOwner))));
}
#[test]
fn reload_and_stop_do_not_settle_dispatched_generation_or_admit_manual_work(){
    let mut b=clear_startup();let root=b.owner(OwnerKind::AgentRoot).unwrap();
    let task=b.begin(&root,recipient(11434),record(11434,1)).unwrap();
    write(&mut b,&task);b.dispatch_possible(&task).unwrap();
    b.retire_owner(&root);b.reload();let manual=b.owner(OwnerKind::McpArgumentReview).unwrap();
    assert!(matches!(b.begin(&manual,recipient(9999),record(9999,2)),Err(BrokerError::Gate(GateError::Busy))));
    assert_eq!(b.begin_clear(&task),Err(BrokerError::Gate(GateError::WrongPhase)));
    let known=verified_fixture_terminal(&b,SyntheticTermination::VerifiedComplete);
    b.accept_synthetic_terminal(known).unwrap();clear(&mut b,&task);
    assert!(b.begin(&manual,recipient(9999),record(9999,2)).is_ok());
}
#[test]
fn independently_simulated_never_issued_requires_marker_clear_and_retires_exact_owner(){
    let mut b=clear_startup();let root=b.owner(OwnerKind::AgentRoot).unwrap();
    let task=b.begin(&root,recipient(11434),record(11434,1)).unwrap();
    write(&mut b,&task);b.dispatch_possible(&task).unwrap();
    let known=verified_fixture_terminal(&b,SyntheticTermination::VerifiedNeverIssued);
    b.accept_synthetic_terminal(known).unwrap();
    clear(&mut b,&task);
    assert!(matches!(b.begin(&root,recipient(11434),record(11434,2)),Err(BrokerError::Gate(GateError::StaleOwner))));
}
#[test]
fn unknown_generation_globally_seals_both_layers_and_late_terminal_never_recovers(){
    let mut b=clear_startup();let root=b.owner(OwnerKind::AgentRoot).unwrap();
    let task=b.begin(&root,recipient(11434),record(11434,1)).unwrap();
    write(&mut b,&task);b.dispatch_possible(&task).unwrap();
    let late=verified_fixture_terminal(&b,SyntheticTermination::VerifiedComplete);
    b.unknown(&task).unwrap();
    assert_eq!(b.accept_synthetic_terminal(late),Err(BrokerError::Stale));
    b.reload();let manual=b.owner(OwnerKind::FreefallGuideReview).unwrap();
    assert!(matches!(b.begin(&manual,recipient(11434),record(11434,2)),Err(BrokerError::Gate(GateError::Quarantined))));
    assert!(matches!(b.begin(&manual,recipient(9999),record(9999,2)),Err(BrokerError::Gate(GateError::Sealed))));
}
#[test]
fn unknown_or_out_of_order_marker_write_seals_gate_and_store_no_fallback_lane(){
    let mut b=clear_startup();let root=b.owner(OwnerKind::AgentRoot).unwrap();
    let task=b.begin(&root,recipient(11434),record(11434,1)).unwrap();
    assert!(matches!(b.step(&task,SyntheticStep::Readback),Err(BrokerError::Store(StoreError::EvidenceMismatch))));
    let manual=b.owner(OwnerKind::McpResultReview).unwrap();
    assert!(matches!(b.begin(&manual,recipient(9999),record(9999,2)),Err(BrokerError::Gate(GateError::Sealed))));
}
#[test]
fn unknown_durable_clear_never_releases_gate_before_final_absence(){
    let mut b=clear_startup();let root=b.owner(OwnerKind::AgentRoot).unwrap();
    let task=b.begin(&root,recipient(11434),record(11434,1)).unwrap();
    write(&mut b,&task);b.dispatch_possible(&task).unwrap();
    let terminal=verified_fixture_terminal(&b,SyntheticTermination::VerifiedComplete);b.accept_synthetic_terminal(terminal).unwrap();
    b.begin_clear(&task).unwrap();
    assert_eq!(b.step(&task,SyntheticStep::Reopen),Ok(StoreObservation::Progress));
    assert_eq!(b.step(&task,SyntheticStep::Unlink),Ok(StoreObservation::Progress));
    b.unknown(&task).unwrap();
    assert_eq!(b.step(&task,SyntheticStep::Absent),Err(BrokerError::Stale));
    let manual=b.owner(OwnerKind::McpArgumentReview).unwrap();
    assert!(matches!(b.begin(&manual,recipient(33000),record(33000,2)),Err(BrokerError::Gate(GateError::Sealed))));
}
#[test]
fn clear_gate_remains_busy_until_final_exact_absence_after_parent_sync(){
    let mut b=clear_startup();let root=b.owner(OwnerKind::AgentRoot).unwrap();
    let manual=b.owner(OwnerKind::McpArgumentReview).unwrap();
    let task=b.begin(&root,recipient(11434),record(11434,1)).unwrap();
    write(&mut b,&task);b.dispatch_possible(&task).unwrap();
    let terminal=verified_fixture_terminal(&b,SyntheticTermination::VerifiedComplete);b.accept_synthetic_terminal(terminal).unwrap();
    b.begin_clear(&task).unwrap();
    for fact in [SyntheticStep::Reopen,SyntheticStep::Unlink,SyntheticStep::ParentSyncClear]{
        assert_eq!(b.step(&task,fact),Ok(StoreObservation::Progress));
        assert!(matches!(b.begin(&manual,recipient(9999),record(9999,2)),Err(BrokerError::Gate(GateError::Busy))));
    }
    assert_eq!(b.step(&task,SyntheticStep::Absent),Ok(StoreObservation::ClearSequenceObserved));
    assert!(b.begin(&manual,recipient(9999),record(9999,2)).is_ok());
}
#[test]
fn startup_pending_marker_threat_globally_blocks_every_lane_and_ambiguous_never_constructs_broker(){
    assert!(matches!(BrokerFixture::startup(Startup::Ambiguous),Err(BrokerError::Gate(GateError::InvalidStartup))));
    let mut b=BrokerFixture::startup(Startup::IndependentLockedPending(record(11434,7))).unwrap();
    for kind in PURPOSES{
        let owner=b.owner(kind).unwrap();
        assert!(matches!(b.begin(&owner,recipient(11434),record(11434,2)),Err(BrokerError::Gate(GateError::Quarantined))));
        assert!(matches!(b.begin(&owner,recipient(9999),record(9999,2)),Err(BrokerError::Gate(GateError::Sealed))));
    }
}
