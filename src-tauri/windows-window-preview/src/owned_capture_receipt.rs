//! Inert diagnostic-only passive capture-frame receipt proposal.
//! No native API calls, capture initiation, Selection construction, input,
//! title/catalog export, path, media transfer or product command. A later
//! exact owned-window test arms only after actual consent and independent
//! original target identity proof, then uses ordinary capture_once.
//! This is local observation, not authorization or OS attestation.
#![cfg(test)]

use std::sync::{Arc,Mutex};
use super::{capture_state,FrameResult,WindowIdentity};
use super::owned_marker_png::{CaptureEpoch,FixtureEpoch,MarkerGeneration};

const MAX_PNG_BYTES:usize=3*1024*1024;

// The private lease token is process-local identity, never an OS handle
// or wire-supplied value. This diagnostic is one-shot per process.
struct Core {
    token:Arc<()>,
    selected:WindowIdentity,
}
struct Stamp {
    source:[u32;2],
    output:[u32;2],
    allocation:usize,
    len:usize,
}
impl Stamp {
    fn new(source:[u32;2],output:[u32;2],png:&Vec<u8>)->Option<Self> {
        // Exact fixed Marker A first proof is unscaled and bounded. Do not
        // obtain its dimensions from the encoded image's self-report.
        if source!=output || !(640..=960).contains(&source[0])
            || !(360..=640).contains(&source[1]) || png.is_empty()
            || png.len()>MAX_PNG_BYTES {return None;}
        let allocation=png.as_ptr() as usize;
        if allocation==0 {return None;}
        Some(Self {source,output,allocation,len:png.len()})
    }
    fn agrees(&self,png:&Vec<u8>)->bool {
        // Only compare a pointer observed from our own live Vec, never
        // dereference, serialize, use as authority, or accept from wire.
        self.allocation==png.as_ptr() as usize && self.len==png.len()
    }
}

enum State {
    Dormant,
    Armed(Core),
    Starting(Core),
    TargetBound(Core),
    Encoded(Core,Stamp),
    Sent(Core,Stamp),
    Complete(Core,Stamp),
    Refused,
    Spent,
}

impl State {
    fn refuse(self)->Self {
        match self {
            Self::Dormant|Self::Refused|Self::Spent=>self,
            _=>Self::Refused,
        }
    }
    fn start(self,selected:&WindowIdentity)->Self {
        match self {
            Self::Armed(c) if &c.selected==selected=>Self::Starting(c),
            other=>other.refuse(),
        }
    }
    fn target(self,selected:&WindowIdentity)->Self {
        match self {
            Self::Starting(c) if &c.selected==selected=>Self::TargetBound(c),
            other=>other.refuse(),
        }
    }
    fn encoded(self,source:[u32;2],output:[u32;2],png:&Vec<u8>)->Self{
        match self {
            Self::TargetBound(c)=>match Stamp::new(source,output,png) {
                Some(s)=>Self::Encoded(c,s),
                None=>Self::Refused,
            },
            // Do not invent a claim of exactly one underlying frame
            // callback. After the first successful send, later callbacks
            // cannot replace its receipt; ordinary stop remains required.
            same @ (Self::Sent(..)|Self::Complete(..))=>same,
            other=>other.refuse(),
        }
    }
    fn sent(self,successful:bool)->Self{
        match self {
            Self::Encoded(c,s) if successful=>Self::Sent(c,s),
            Self::Sent(..)|Self::Complete(..)=>self,
            other=>other.refuse(),
        }
    }
    fn returned(self,selected:&WindowIdentity,result:&FrameResult)->Self{
        // This hook can be called only after actual capture.stop returned
        // Ok and original post-stop identity checked. No synthetic result
        // can make the product return a frame or bypass its gate.
        match self {
            Self::Sent(c,s) if &c.selected==selected && result.as_ref().is_ok_and(|p|s.agrees(p))
                =>Self::Complete(c,s),
            other=>other.refuse(),
        }
    }
    fn finish(self,token:&Arc<()>,png:&Vec<u8>,ready:bool)->(Self,Option<Stamp>){
        match self {
            Self::Complete(c,s) if Arc::ptr_eq(&c.token,token)&&s.agrees(png)&&ready
                =>(Self::Spent,Some(s)),
            Self::Dormant=>(Self::Dormant,None),
            Self::Spent=>(Self::Spent,None),
            _=>(Self::Refused,None),
        }
    }
    fn token(&self)->Option<&Arc<()>>{
        match self {
            Self::Armed(c)|Self::Starting(c)|Self::TargetBound(c)
            |Self::Encoded(c,_)|Self::Sent(c,_)|Self::Complete(c,_)=>Some(&c.token),
            _=>None,
        }
    }
}

static STATE:Mutex<State>=Mutex::new(State::Dormant);

fn transition(f:impl FnOnce(State)->State) {
    // Short local-only update, no OS call or waiting on IPC. Poison or
    // unavailable state produces no positive receipt. Product release
    // compilation contains neither this state nor any hook.
    if let Ok(mut state)=STATE.lock() {
        let old=std::mem::replace(&mut *state,State::Refused);
        *state=f(old);
    }
}

// Move-only, private one-shot receipt lease. Drop retires any still-live
// observation for this exact token, never resets to Dormant.
pub(super) struct CaptureReceiptLease<'a> {
    token:Arc<()>,
    fixture:&'a FixtureEpoch,
    capture:&'a CaptureEpoch<'a>,
}

impl Drop for CaptureReceiptLease<'_> {
    fn drop(&mut self) {
        transition(|state|{
            if state.token().is_some_and(|token|Arc::ptr_eq(token,&self.token)) {State::Refused}
            else {state}
        });
    }
}

// Move-only, private mint. No constructor outside this observer; the
// unique consumed lease mints this once with the exact actual returned Vec,
// its original fixture/capture epochs, and actual selected-frame scalars.
pub(super) struct VerifiedCapturedStill<'a> {
    fixture:&'a FixtureEpoch,
    capture:&'a CaptureEpoch<'a>,
    source:[u32;2],
    output:[u32;2],
    png:Option<Vec<u8>>,
}
impl<'a> VerifiedCapturedStill<'a> {
    pub(super) fn consume(mut self)->Option<(&'a FixtureEpoch,&'a CaptureEpoch<'a>,[u32;2],[u32;2],Vec<u8>)> {
        // Moves exact bytes once into the diagnostic decoder. No clone,
        // replacement constructor, image export or native authority.
        Some((self.fixture,self.capture,self.source,self.output,self.png.take()?))
    }
}
impl Drop for VerifiedCapturedStill<'_> {
    fn drop(&mut self) {
        if let Some(bytes)=self.png.as_mut(){bytes.fill(0);}
    }
}

// Parent test caller must already have the actual opaque selection returned
// by the normal owned modal, exact independent original target identity,
// and its genuine paint/consent receipts. This observer does not verify
// those facts and cannot start capture.
pub(super) fn arm<'a>(expected:&WindowIdentity,fixture:&'a FixtureEpoch,capture:&'a CaptureEpoch<'a>)
    ->Option<CaptureReceiptLease<'a>>
{
    let token=Arc::new(());
    let mut state=STATE.lock().ok()?;
    if !matches!(&*state,State::Dormant)
        || fixture.generation!=MarkerGeneration::A || !std::ptr::eq(capture.fixture,fixture) {
        let old=std::mem::replace(&mut *state,State::Refused);
        *state=match old {State::Dormant=>State::Refused,other=>other.refuse()};
        return None;
    }
    *state=State::Armed(Core {token:Arc::clone(&token),selected:expected.clone()});
    Some(CaptureReceiptLease {token,fixture,capture})
}

// Hook only after existing capture preflight checked actual selected identity.
pub(super) fn note_start(selected:&WindowIdentity){
    transition(|state|state.start(selected));
}
// Hook only after actual WGC item conversion succeeded and the existing
// second identity check and Window-only variant check passed.
pub(super) fn note_target(selected:&WindowIdentity){
    transition(|state|state.target(selected));
}
// Hook only after existing encode_frame wrote complete local PNG; source
// and output dimensions are actual local variables from that exact frame.
pub(super) fn note_encoded(source:[u32;2],output:[u32;2],png:&Vec<u8>){
    transition(|state|state.encoded(source,output,png));
}
// Actual first channel try_send success, observed without altering result.
pub(super) fn note_sent(successful:bool){
    transition(|state|state.sent(successful));
}
// Actual capture.stop Ok + existing final same-identity verification; use
// the actual FrameResult about to be returned, never construct it here.
pub(super) fn note_returned(selected:&WindowIdentity,result:&FrameResult){
    transition(|state|state.returned(selected,result));
}

// Consume the actual returned Vec observation after the real reservation
// drop released the gate. A move of Vec preserves the allocation identity;
// no copy or newly fabricated bytes can qualify as the same live allocation.
// This does not assert byte identity under a hostile in-process mutation:
// caller must hand the exact returned, unmodified Vec directly to decoder.
pub(super) fn take<'a>(lease:CaptureReceiptLease<'a>,mut returned_png:Vec<u8>)->Option<VerifiedCapturedStill<'a>>{
    let mut state=match STATE.lock(){
        Ok(state)=>state,
        Err(_)=>{returned_png.fill(0);return None;}
    };
    let current=std::mem::replace(&mut *state,State::Refused);
    let (next,stamp)=current.finish(&lease.token,&returned_png,capture_state()=="ready");
    *state=next;
    // Drop the lock before the lease's Drop callback can retire its token.
    drop(state);
    if let Some(s)=stamp {
        Some(VerifiedCapturedStill {
            fixture:lease.fixture,capture:lease.capture,
            source:s.source,output:s.output,png:Some(returned_png),
        })
    } else {
        returned_png.fill(0);
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Only local synthetic values, never actual HWNDs or OS attestations.
    fn identity(id:u32)->WindowIdentity{
        WindowIdentity {hwnd:1,process_id:id,thread_id:2,process_started:3,
            title:"fixed owned synthetic test".into(),class:"fixed synthetic".into(),bounds:[0,0,660,400]}
    }
    fn armed(i:&WindowIdentity)->State{
        State::Armed(Core {token:Arc::new(()),selected:i.clone()})
    }
    fn sent(i:&WindowIdentity,png:&Vec<u8>)->State{
        armed(i).start(i).target(i).encoded([660,400],[660,400],png).sent(true)
    }
    #[test]
    fn passive_shape_observer_requires_exact_full_ordered_return() {
        let i=identity(11);let png=vec![1,2,3];let state=sent(&i,&png);
        let result:FrameResult=Ok(png);
        assert!(matches!(state.returned(&i,&result),State::Complete(..)));
    }
    #[test]
    fn wrong_owned_identity_or_missing_stage_refuses() {
        let i=identity(11);let j=identity(12);let p=vec![1];
        assert!(matches!(armed(&i).start(&j),State::Refused));
        assert!(matches!(armed(&i).start(&i).target(&j),State::Refused));
        assert!(matches!(armed(&i).start(&i).encoded([660,400],[660,400],&p),State::Refused));
        assert!(matches!(armed(&i).start(&i).target(&i).sent(true),State::Refused));
    }
    #[test]
    fn differing_dimensions_failed_send_and_wrong_allocation_refuse() {
        let i=identity(11);let p=vec![1,2,3];
        assert!(matches!(armed(&i).start(&i).target(&i).encoded([661,400],[660,400],&p),State::Refused));
        assert!(matches!(armed(&i).start(&i).target(&i).encoded([660,400],[660,400],&p).sent(false),State::Refused));
        let state=sent(&i,&p);
        let copied:FrameResult=Ok(p.clone());
        assert!(matches!(state.returned(&i,&copied),State::Refused));
    }
    #[test]
    fn completed_stamp_mints_once_and_wrong_token_gate_or_allocation_refuses() {
        let i=identity(11);let p=vec![1,2,3];
        let state=sent(&i,&p);let token=Arc::clone(state.token().unwrap());
        let result:FrameResult=Ok(p);
        let complete=state.returned(&i,&result);
        let bytes=result.as_ref().unwrap();
        let (spent,stamp)=complete.finish(&token,bytes,true);
        assert!(matches!(&spent,State::Spent)&&stamp.is_some());
        assert!(spent.finish(&token,bytes,true).1.is_none());

        let q=vec![4,5,6];let state=sent(&i,&q);
        let other:FrameResult=Ok(q);let complete=state.returned(&i,&other);
        assert!(complete.finish(&Arc::new(()),other.as_ref().unwrap(),true).1.is_none());

        let q=vec![7,8,9];let state=sent(&i,&q);let token=Arc::clone(state.token().unwrap());
        let other:FrameResult=Ok(q);let complete=state.returned(&i,&other);
        assert!(complete.finish(&token,other.as_ref().unwrap(),false).1.is_none());

        let q=vec![10,11,12];let state=sent(&i,&q);let token=Arc::clone(state.token().unwrap());
        let other:FrameResult=Ok(q);let complete=state.returned(&i,&other);
        let copied=other.as_ref().unwrap().clone();
        assert!(complete.finish(&token,&copied,true).1.is_none());
    }
    #[test]
    fn later_callback_cannot_replace_first_successful_send() {
        let i=identity(11);let p=vec![1,2,3];let other=vec![4,5,6];
        let state=sent(&i,&p).encoded([660,400],[660,400],&other).sent(false);
        let result:FrameResult=Ok(p);
        assert!(matches!(state.returned(&i,&result),State::Complete(..)));
    }
}
