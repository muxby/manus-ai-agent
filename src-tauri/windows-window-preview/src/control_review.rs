//! One user-selected UIA Invoke inside the exact selected WGC window.
//! Reuses the narrow InvokePattern arm from Freefall clients/windows/src/win/ax.rs
//! lines 307–309, blob a1cb6a69d19c2ece8afa464e5fa929fb5ab1c8a8, and its
//! CUIAutomation/timeout approach from win/input.rs lines 459–475,
//! blob aaaa1526b9f5de187509720bf9480f264cd1f24b, at
//! 9c899c04a16f013cac4e5ec325580dcf4c4253e4. MIT, Copyright (c) 2026
//! Freefall contributors; see public/licenses/freefall-mit.txt.
//! Unlike upstream process-scoped AX, this never enumerates desktop roots
//! or accepts a model control/coordinate. No toggle, focus, typing,
//! pointer, background-message or other fallback is reachable.
use std::{
    collections::HashSet,
    ffi::c_void,
    sync::{Arc, atomic::{AtomicU8, Ordering}, mpsc::{self, Receiver, SyncSender}},
    thread,
    time::{Duration, Instant},
};
use windows::{
    core::Interface,
    Win32::{
        Foundation::{HWND, RECT},
        System::{
            Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
                COINIT_MULTITHREADED},
            Ole::{SafeArrayDestroy, SafeArrayGetDim, SafeArrayGetElemsize, SafeArrayGetElement,
                SafeArrayGetLBound, SafeArrayGetUBound, SafeArrayGetVartype},
            Variant::{VT_BOOL, VT_I4},
        },
        UI::{
            Accessibility::{CUIAutomation8, IUIAutomation, IUIAutomation2, IUIAutomationCondition,
                IUIAutomationElement, IUIAutomationInvokePattern, IUIAutomationTreeWalker,
                TreeScope_Children, UIA_ButtonControlTypeId, UIA_ComboBoxControlTypeId,
                UIA_DocumentControlTypeId, UIA_EditControlTypeId, UIA_InvokePatternId,
                UIA_IsEnabledPropertyId, UIA_IsOffscreenPropertyId, UIA_IsPasswordPropertyId,
                UIA_PROPERTY_ID},
            WindowsAndMessaging::{GetAncestor, GetWindowThreadProcessId, GA_ROOT},
        },
    },
};
use super::{PreviewTarget, Reservation, CAPTURE_GATE, verify_foreground_owner,
    gate::CaptureGate,
    picker, picker_layout::{MAX_CHOICES, PickerResult}};

const REVIEW_TIME: Duration = Duration::from_secs(30);
const UIA_TIMEOUT_MS: u32 = 2_000;
const MAX_DEPTH: usize = 16;
const MAX_NODES: usize = 192;
const MAX_RUNTIME_ID: usize = 64;
const PENDING: u8 = 0;
const CANCELLED: u8 = 1;
const CLAIMED: u8 = 2;
const COMPLETED: u8 = 3;
const CLAIMED_REVOKED: u8 = 4;
const CHANGED: &str = "The selected window or button changed, or the review expired. Nothing was requested.";
const UNAVAILABLE: &str = "Windows could not verify an eligible button in the selected window. Nothing was requested.";
const UNCERTAIN: &str = "Windows did not confirm the native review stopped. Close and reopen Manus before another native review.";

#[derive(Clone)]
pub struct ControlCancellation {
    state: Arc<AtomicU8>,
    gate: &'static CaptureGate,
}
impl ControlCancellation {
    pub fn new() -> Self { Self { state: Arc::new(AtomicU8::new(PENDING)), gate: &CAPTURE_GATE } }
    #[cfg(test)]
    fn for_gate(gate: &'static CaptureGate) -> Self { Self { state: Arc::new(AtomicU8::new(PENDING)), gate } }
    pub fn cancel(&self) {
        loop {
            let state = self.state.load(Ordering::Acquire);
            let next = match state {
                PENDING => CANCELLED,
                CLAIMED => CLAIMED_REVOKED,
                _ => return,
            };
            if self.state.compare_exchange(state, next, Ordering::AcqRel, Ordering::Acquire).is_ok() {
                if next == CLAIMED_REVOKED { self.gate.shutdown_unconfirmed(); }
                return;
            }
        }
    }
    pub fn is_pending(&self) -> bool { self.state.load(Ordering::Acquire) == PENDING }
    /// Failure only: the facade could not deliver an already-claimed result.
    pub fn mark_uncertain(&self) {
        if self.claimed() { self.gate.shutdown_unconfirmed(); }
    }
    fn claimed(&self) -> bool {
        matches!(self.state.load(Ordering::Acquire), CLAIMED | COMPLETED | CLAIMED_REVOKED)
    }
    fn returnable(&self) -> bool { self.state.load(Ordering::Acquire) == CLAIMED }
    fn claim(&self) -> bool {
        self.state.compare_exchange(PENDING, CLAIMED, Ordering::AcqRel, Ordering::Acquire).is_ok()
    }
    fn complete_claim(&self) -> bool {
        self.state.compare_exchange(CLAIMED, COMPLETED, Ordering::AcqRel, Ordering::Acquire).is_ok()
    }
}
impl Default for ControlCancellation {
    fn default() -> Self { Self::new() }
}

#[derive(Debug, Clone, Copy, Eq, PartialEq)]
pub enum ControlOutcome {
    // Invoke returned successfully and the same target could still be read.
    // The app's semantic/business effect has not been proven.
    RequestReturned,
    // A request may have been issued. Never automatically retry this.
    RequestUncertain,
}

type Outcome = Result<ControlOutcome, &'static str>;
type Catalogue = Result<Vec<String>, &'static str>;

/// No COM element, window handle, or chosen index leaves the crate.
/// Labels are kept in this native review for the actual owned modal only.
pub struct ControlReview {
    labels: Vec<String>,
    choice: Option<SyncSender<usize>>,
    result: Receiver<WorkerTerminal>,
    cancellation: ControlCancellation,
    deadline: Instant,
    completed: bool,
}
impl Drop for ControlReview {
    fn drop(&mut self) { if !self.completed { self.cancellation.cancel(); } }
}
pub struct ApprovedControl {
    review: ControlReview,
    index: usize,
}

/// Holds the same process reservation until the original native facade has
/// acknowledged a current terminal result. If a worker unwinds, a terminal
/// cannot be sent, or an async caller drops it after claim, seal restart
/// before the original reservation's Drop can expose READY.
struct ActionCustody {
    reservation: Reservation<'static>,
    cancellation: ControlCancellation,
    acknowledged: bool,
}
impl Drop for ActionCustody {
    fn drop(&mut self) {
        if self.cancellation.claimed() && !self.acknowledged { self.reservation.shutdown_unconfirmed(); }
    }
}
struct WorkerTerminal { outcome: Outcome, custody: ActionCustody, deadline: Instant }

/// Opaque completion carries the original reservation across a native
/// result handoff. Only the current facade can finish it. Dropping it after
/// an actual claim is an uncertain result and sticks restart-required.
pub struct ControlCompletion {
    terminal: Option<WorkerTerminal>,
}
impl ControlCompletion {
    pub fn finish(mut self) -> ControlOutcome {
        let Some(mut terminal) = self.terminal.take() else { return ControlOutcome::RequestUncertain; };
        let returned = terminal.outcome == Ok(ControlOutcome::RequestReturned)
            && Instant::now() < terminal.deadline && terminal.custody.cancellation.complete_claim()
            && Instant::now() < terminal.deadline;
        if !returned { terminal.custody.reservation.shutdown_unconfirmed(); }
        terminal.custody.acknowledged = true;
        if returned { ControlOutcome::RequestReturned } else { ControlOutcome::RequestUncertain }
    }
}

fn remaining(deadline: Instant) -> Duration {
    deadline.saturating_duration_since(Instant::now())
}
fn guard(target: &PreviewTarget, cancellation: &ControlCancellation, deadline: Instant,
    owner_current: &(dyn Fn() -> bool + Send + Sync)) -> Result<(), &'static str> {
    if !cancellation.is_pending() || Instant::now() >= deadline || !owner_current() || !target.current()
        || !owner_current() || !cancellation.is_pending() || Instant::now() >= deadline {
        return Err(CHANGED);
    }
    Ok(())
}

struct Apartment;
impl Apartment {
    fn enter() -> Result<Self, &'static str> {
        // The dedicated worker owns a real MTA. All interfaces are released
        // before its apartment exits; no permanent global COM count.
        if unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_err() { return Err(UNAVAILABLE); }
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) { unsafe { CoUninitialize() }; }
}

fn automation() -> Result<IUIAutomation, &'static str> {
    // Freefall uses CUIAutomation8 for its UIA timeouts, and the
    // ordinary InvokePattern on that client. Require timeouts and disable
    // auto-focus rather than silently downgrading to an unbounded client.
    let uia: IUIAutomation = unsafe { CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER) }
        .map_err(|_| UNAVAILABLE)?;
    let bounded: IUIAutomation2 = uia.cast().map_err(|_| UNAVAILABLE)?;
    unsafe {
        bounded.SetConnectionTimeout(UIA_TIMEOUT_MS).map_err(|_| UNAVAILABLE)?;
        bounded.SetTransactionTimeout(UIA_TIMEOUT_MS).map_err(|_| UNAVAILABLE)?;
        bounded.SetAutoSetFocus(false).map_err(|_| UNAVAILABLE)?;
        if bounded.ConnectionTimeout().map_err(|_| UNAVAILABLE)? != UIA_TIMEOUT_MS
            || bounded.TransactionTimeout().map_err(|_| UNAVAILABLE)? != UIA_TIMEOUT_MS
            || bounded.AutoSetFocus().map_err(|_| UNAVAILABLE)?.as_bool() {
            return Err(UNAVAILABLE);
        }
    }
    Ok(uia)
}

fn strict_bool(element: &IUIAutomationElement, id: UIA_PROPERTY_ID) -> Option<bool> {
    // ignoreDefaultValue=true is deliberate: an unsupported password
    // property must not be turned into a convenient default false.
    let value = unsafe { element.GetCurrentPropertyValueEx(id, true) }.ok()?;
    if value.vt() != VT_BOOL { return None; }
    // SAFETY: the tag is exactly VT_BOOL, and only canonical VARIANT_BOOL
    // values are accepted; no by-reference/coercion/unknown fallback.
    match unsafe { value.Anonymous.Anonymous.Anonymous.boolVal.0 } {
        0 => Some(false), -1 => Some(true), _ => None,
    }
}

fn runtime_id(element: &IUIAutomationElement) -> Result<Vec<i32>, &'static str> {
    let array = unsafe { element.GetRuntimeId() }.map_err(|_| UNAVAILABLE)?;
    if array.is_null() { return Err(UNAVAILABLE); }
    let result = (|| -> Result<Vec<i32>, &'static str> {
        // The documented UIA runtime ID is a one-dimensional int SAFEARRAY.
        // Do not copy an unbounded, differently typed or invalid array.
        if unsafe { SafeArrayGetDim(array) } != 1 || unsafe { SafeArrayGetElemsize(array) } != 4
            || unsafe { SafeArrayGetVartype(array) }.ok() != Some(VT_I4) { return Err(UNAVAILABLE); }
        let lo = unsafe { SafeArrayGetLBound(array, 1) }.map_err(|_| UNAVAILABLE)?;
        let hi = unsafe { SafeArrayGetUBound(array, 1) }.map_err(|_| UNAVAILABLE)?;
        let count = (i64::from(hi) - i64::from(lo) + 1).try_into().map_err(|_| UNAVAILABLE)?;
        if !(1..=MAX_RUNTIME_ID).contains(&count) { return Err(UNAVAILABLE); }
        let mut id = Vec::with_capacity(count);
        for index in lo..=hi {
            let mut part = 0i32;
            unsafe { SafeArrayGetElement(array, &index, (&mut part as *mut i32).cast::<c_void>()) }
                .map_err(|_| UNAVAILABLE)?;
            id.push(part);
        }
        Ok(id)
    })();
    // GetRuntimeId transferred the SAFEARRAY; destroy on every return.
    if unsafe { SafeArrayDestroy(array) }.is_err() { return Err(UNAVAILABLE); }
    result
}

fn rect(r: RECT) -> Option<[i32; 4]> {
    let w = r.right.checked_sub(r.left)?;
    let h = r.bottom.checked_sub(r.top)?;
    (w > 0 && h > 0 && w <= 8192 && h <= 8192).then_some([r.left,r.top,r.right,r.bottom])
}
fn contains(outer: [i32;4], inner: [i32;4]) -> bool {
    outer[0] <= inner[0] && outer[1] <= inner[1] && inner[2] <= outer[2] && inner[3] <= outer[3]
}
fn known_pid(element: &IUIAutomationElement, target: &PreviewTarget) -> bool {
    // This scalar check precedes any other property on an encountered
    // element. No discovered PID/handle is opened or queried for metadata.
    unsafe { element.CurrentProcessId() }.ok().and_then(|p| u32::try_from(p).ok())
        == Some(target.selected.process_id)
}
fn native_child_thread(hwnd: HWND, target: &PreviewTarget) -> Option<u32> {
    if hwnd.0 as isize == 0 || hwnd.0 as isize == target.selected.hwnd { return None; }
    let mut pid = 0u32;
    let tid = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if tid == 0 || pid != target.selected.process_id { return None; }
    if unsafe { GetAncestor(hwnd, GA_ROOT) }.0 as isize != target.selected.hwnd
        || !target.current() { return None; }
    let mut after = 0u32;
    (unsafe { GetWindowThreadProcessId(hwnd, Some(&mut after)) } == tid
        && after == pid && unsafe { GetAncestor(hwnd, GA_ROOT) }.0 as isize == target.selected.hwnd)
        .then_some(tid)
}

// Scalar owner/handle relation first, before password, labels, geometry or
// runtime metadata. A virtual ancestor is allowed only on a freshly checked
// ancestry path; it can never be an actionable candidate in this slice.
fn element_scope(element: &IUIAutomationElement, target: &PreviewTarget) -> bool {
    if !known_pid(element, target) { return false; }
    let Ok(hwnd) = (unsafe { element.CurrentNativeWindowHandle() }) else { return false; };
    let raw = hwnd.0 as isize;
    if raw == 0 || raw == target.selected.hwnd { return target.current(); }
    native_child_thread(hwnd, target).is_some()
}

#[derive(Debug, Eq, PartialEq)]
struct RootIdentity { id: Vec<i32>, bounds: [i32;4] }
fn root_identity(uia: &IUIAutomation, target: &PreviewTarget, live: &impl Fn() -> Result<(), &'static str>)
    -> Result<(IUIAutomationElement, RootIdentity), &'static str> {
    live()?;
    // Direct Freefall ElementFromHandle read, narrowed to the one HWND
    // selected by the actual native modal. Never GetRootElement/EnumWindows.
    let root = unsafe { uia.ElementFromHandle(HWND(target.selected.hwnd as *mut c_void)) }
        .map_err(|_| UNAVAILABLE)?;
    if !known_pid(&root, target) || unsafe { root.CurrentNativeWindowHandle() }.ok()
        .map(|h| h.0 as isize) != Some(target.selected.hwnd) { return Err(CHANGED); }
    if strict_bool(&root, UIA_IsPasswordPropertyId) != Some(false)
        || strict_bool(&root, UIA_IsEnabledPropertyId) != Some(true)
        || strict_bool(&root, UIA_IsOffscreenPropertyId) != Some(false) { return Err(UNAVAILABLE); }
    let bounds = rect(unsafe { root.CurrentBoundingRectangle() }.map_err(|_| UNAVAILABLE)?)
        .ok_or(UNAVAILABLE)?;
    if !contains(target.selected.bounds, bounds) { return Err(CHANGED); }
    let id = runtime_id(&root)?;
    live()?;
    Ok((root, RootIdentity { id, bounds }))
}

fn safe_ancestor(element: &IUIAutomationElement, target: &PreviewTarget) -> bool {
    if !element_scope(element, target) { return false; }
    let Ok(kind) = (unsafe { element.CurrentControlType() }) else { return false; };
    if kind.0 == 0 || kind == UIA_EditControlTypeId || kind == UIA_ComboBoxControlTypeId
        || kind == UIA_DocumentControlTypeId { return false; }
    strict_bool(element, UIA_IsPasswordPropertyId) == Some(false)
        && strict_bool(element, UIA_IsEnabledPropertyId) == Some(true)
        && strict_bool(element, UIA_IsOffscreenPropertyId) == Some(false)
}

fn under_exact_root(
    uia: &IUIAutomation, walker: &IUIAutomationTreeWalker, root: &IUIAutomationElement,
    root_id: &RootIdentity, element: &IUIAutomationElement, target: &PreviewTarget,
    live: &impl Fn() -> Result<(), &'static str>,
) -> Result<bool, &'static str> {
    // Raw ancestry (not just control view) is checked anew; a password or
    // unsupported ancestor vetoes the button. Stop at the exact chosen root,
    // never traverse beyond it or read another process's properties.
    let mut current = element.clone();
    for _ in 0..=MAX_DEPTH {
        live()?;
        if !safe_ancestor(&current, target) { return Ok(false); }
        let id = runtime_id(&current)?;
        if id == root_id.id {
            let matches = unsafe { uia.CompareElements(&current, root) }.ok().map(|b| b.as_bool()) == Some(true)
                && unsafe { current.CurrentNativeWindowHandle() }.ok().map(|h| h.0 as isize) == Some(target.selected.hwnd);
            live()?;
            return Ok(matches);
        }
        current = match unsafe { walker.GetParentElement(&current) } {
            Ok(parent) => parent, Err(_) => return Ok(false),
        };
    }
    Ok(false)
}

#[derive(Debug, Eq, PartialEq)]
struct ControlIdentity {
    runtime: Vec<i32>,
    name: String,
    hwnd: isize,
    tid: u32,
    bounds: [i32;4],
}
struct Candidate { identity: ControlIdentity, element: IUIAutomationElement }

fn observe_button(
    uia: &IUIAutomation, walker: &IUIAutomationTreeWalker, root: &IUIAutomationElement,
    root_id: &RootIdentity, element: &IUIAutomationElement, target: &PreviewTarget,
    live: &impl Fn() -> Result<(), &'static str>,
) -> Result<Option<ControlIdentity>, &'static str> {
    live()?;
    if !element_scope(element, target) || strict_bool(element, UIA_IsPasswordPropertyId) != Some(false)
        || unsafe { element.CurrentControlType() }.ok() != Some(UIA_ButtonControlTypeId)
        || strict_bool(element, UIA_IsEnabledPropertyId) != Some(true)
        || strict_bool(element, UIA_IsOffscreenPropertyId) != Some(false) {
        return Ok(None);
    }
    // First product slice: only native HWND-backed buttons. Virtual,
    // editable, password, process-external and unsupported controls refuse.
    let Some(hwnd) = (unsafe { element.CurrentNativeWindowHandle() }).ok() else { return Ok(None); };
    let Some(tid) = native_child_thread(hwnd, target) else { return Ok(None); };
    if !under_exact_root(uia, walker, root, root_id, element, target, live)? { return Ok(None); }
    let Some(bounds) = (unsafe { element.CurrentBoundingRectangle() }).ok().and_then(rect) else { return Ok(None); };
    if !contains(root_id.bounds, bounds) { return Ok(None); }
    let raw = unsafe { element.CurrentName() }.map_err(|_| UNAVAILABLE)?;
    if raw.len() > 128 { return Ok(None); }
    let Ok(name) = String::from_utf16(&raw) else { return Ok(None); };
    if label_part(&name).is_none() { return Ok(None); }
    let runtime = runtime_id(element)?;
    live()?;
    if native_child_thread(hwnd, target) != Some(tid) || !known_pid(element, target) { return Ok(None); }
    Ok(Some(ControlIdentity { runtime, name, hwnd: hwnd.0 as isize, tid, bounds }))
}

fn label_part(raw: &str) -> Option<String> {
    // Never erase an invisible/bidi/control character or silently truncate
    // action text. Both target and button name must be fully representable.
    if raw.encode_utf16().count() > 64 || raw.chars().any(|c| c.is_control()
        || matches!(c, '\u{00ad}' | '\u{034f}' | '\u{061c}' | '\u{180e}'
            | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')) {
        return None;
    }
    let text = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    (!text.is_empty()).then_some(text)
}
fn choice_labels(target: &PreviewTarget, candidates: &[Candidate]) -> Result<Vec<String>, &'static str> {
    let title = label_part(&target.selected.title).ok_or(UNAVAILABLE)?;
    if !(1..=MAX_CHOICES).contains(&candidates.len()) { return Err(UNAVAILABLE); }
    let mut seen = HashSet::new();
    let mut ids = HashSet::new();
    let mut labels = Vec::with_capacity(candidates.len());
    for c in candidates {
        let name = label_part(&c.identity.name).ok_or(UNAVAILABLE)?;
        let label = format!("Window: {title}  |  Button: {name}");
        if !seen.insert(label.clone()) || !ids.insert(c.identity.runtime.clone()) { return Err(UNAVAILABLE); }
        labels.push(label);
    }
    Ok(labels)
}

fn read_children(
    uia: &IUIAutomation, walker: &IUIAutomationTreeWalker, condition: &IUIAutomationCondition,
    root: &IUIAutomationElement, root_id: &RootIdentity, parent: &IUIAutomationElement,
    target: &PreviewTarget, live: &impl Fn() -> Result<(), &'static str>,
    depth: usize, budget: &mut usize, candidates: &mut Vec<Candidate>,
) -> Result<(), &'static str> {
    live()?;
    if depth >= MAX_DEPTH { return Err(UNAVAILABLE); }
    if !under_exact_root(uia, walker, root, root_id, parent, target, live)? { return Err(CHANGED); }
    // Adapt Freefall's control view to bounded direct children of the
    // selected root; unlike its process-wide subtree cache, never read a
    // foreign node's metadata or materialize a desktop/process-wide tree.
    let children = unsafe { parent.FindAll(TreeScope_Children, condition) }.map_err(|_| UNAVAILABLE)?;
    let count = usize::try_from(unsafe { children.Length() }.map_err(|_| UNAVAILABLE)?)
        .map_err(|_| UNAVAILABLE)?;
    if count > *budget { return Err(UNAVAILABLE); }
    *budget -= count;
    for i in 0..count {
        live()?;
        let child = unsafe { children.GetElement(i32::try_from(i).map_err(|_| UNAVAILABLE)?) }
            .map_err(|_| UNAVAILABLE)?;
        if !safe_ancestor(&child, target) {
            continue; // no other metadata and no descent into this subtree
        }
        if let Some(identity) = observe_button(uia, walker, root, root_id, &child, target, live)? {
            // The exact upstream InvokePattern branch, no other patterns.
            if unsafe { child.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) }.is_ok() {
                if candidates.len() == MAX_CHOICES { return Err(UNAVAILABLE); }
                candidates.push(Candidate { identity, element: child.clone() });
            }
        }
        read_children(uia, walker, condition, root, root_id, &child, target, live,
            depth + 1, budget, candidates)?;
    }
    Ok(())
}

fn run_worker(
    target: PreviewTarget, cancellation: ControlCancellation, deadline: Instant,
    owner: isize, owner_current: Arc<dyn Fn() -> bool + Send + Sync>,
    catalogue: &mut Option<SyncSender<Catalogue>>, choice: Receiver<usize>,
) -> Outcome {
    let live = || guard(&target, &cancellation, deadline, &*owner_current);
    live()?;
    let _apartment = Apartment::enter()?;
    let uia = automation()?;
    let condition = unsafe { uia.ControlViewCondition() }.map_err(|_| UNAVAILABLE)?;
    let walker = unsafe { uia.RawViewWalker() }.map_err(|_| UNAVAILABLE)?;
    let (root, root_id) = root_identity(&uia, &target, &live)?;
    let mut candidates = Vec::new();
    let mut budget = MAX_NODES;
    read_children(&uia, &walker, &condition, &root, &root_id, &root, &target, &live,
        0, &mut budget, &mut candidates)?;
    let labels = choice_labels(&target, &candidates)?;
    live()?;
    // One catalogue on a private same-process channel to the native modal.
    catalogue.take().ok_or(UNAVAILABLE)?.try_send(Ok(labels)).map_err(|_| CHANGED)?;
    let index = choice.recv_timeout(remaining(deadline)).map_err(|_| CHANGED)?;
    live()?;
    let selected = candidates.get(index).ok_or(CHANGED)?;
    // Fresh selected root and exact runtime/owner/state/ancestry immediately
    // before the single user-approved pattern request. No cached-only act.
    let (fresh_root, fresh_id) = root_identity(&uia, &target, &live)?;
    if fresh_id != root_id || unsafe { uia.CompareElements(&root, &fresh_root) }.ok()
        .map(|b| b.as_bool()) != Some(true) { return Err(CHANGED); }
    let current = || observe_button(&uia, &walker, &fresh_root, &fresh_id,
        &selected.element, &target, &live);
    if current()?.as_ref() != Some(&selected.identity) { return Err(CHANGED); }
    // Direct Freefall win/ax.rs InvokePattern arm, split so the final
    // target/consent/deadline checks occur after obtaining the live pattern.
    let pattern = unsafe { selected.element.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId) }
        .map_err(|_| CHANGED)?;
    if current()?.as_ref() != Some(&selected.identity) { return Err(CHANGED); }
    live()?;
    // The actual original Manus owner must still have native foreground
    // after the modal, and the facade's native document/visibility binding
    // must still match now. No focus change is attempted.
    if !owner_current() { return Err(CHANGED); }
    verify_foreground_owner(HWND(owner as *mut c_void))?;
    if !cancellation.is_pending() || Instant::now() >= deadline { return Err(CHANGED); }
    // One linearized native grant: revoke before the CAS suppresses it.
    // After claim the provider may act/block, so no retry or undo claim.
    if !cancellation.claim() { return Err(CHANGED); }
    if Instant::now() >= deadline { return Ok(ControlOutcome::RequestUncertain); }
    let outcome = unsafe { pattern.Invoke() };
    // A provider HRESULT is NOT a proof that its app's business effect
    // happened. Another observed window or an uncertain return is reported.
    if outcome.is_ok() && cancellation.returnable() && Instant::now() < deadline
        && owner_current() && target.current() && owner_current() && cancellation.returnable()
        && Instant::now() < deadline {
        Ok(ControlOutcome::RequestReturned)
    } else {
        Ok(ControlOutcome::RequestUncertain)
    }
}

/// Begin a bounded review on a dedicated MTA, never a renderer or model.
/// One process reservation covers the whole worker lifetime and prevents
/// another native capture/review while this operation is unresolved.
pub fn prepare_control_review(target: PreviewTarget, cancellation: ControlCancellation,
    reservation: Reservation<'static>, owner: isize, owner_current: Arc<dyn Fn() -> bool + Send + Sync>)
    -> Result<ControlReview, &'static str> {
    let deadline = target.expires.min(Instant::now().checked_add(REVIEW_TIME).ok_or(CHANGED)?);
    verify_foreground_owner(HWND(owner as *mut c_void))?;
    guard(&target, &cancellation, deadline, &*owner_current)?;
    let (catalog_tx, catalog_rx) = mpsc::sync_channel(1);
    let (choice_tx, choice_rx) = mpsc::sync_channel(1);
    let (result_tx, result_rx) = mpsc::sync_channel(1);
    let worker_cancel = cancellation.clone();
    thread::Builder::new().name("manus-control-review".into()).spawn(move || {
        // Construct custody before any native worker code. Unwind/lost
        // terminal after claim sticks restart before reservation release.
        let custody = ActionCustody { reservation, cancellation: worker_cancel.clone(), acknowledged: false };
        let mut catalogue = Some(catalog_tx);
        let mut outcome = run_worker(target, worker_cancel, deadline, owner, owner_current, &mut catalogue, choice_rx);
        if custody.cancellation.claimed() && Instant::now() >= deadline {
            outcome = Ok(ControlOutcome::RequestUncertain);
        }
        // All COM holders have returned. A claimed uncertain outcome sticks
        // before sending; even a successful terminal must retain custody
        // until the original facade acknowledges an exact current result.
        if custody.cancellation.claimed() && outcome != Ok(ControlOutcome::RequestReturned) {
            custody.reservation.shutdown_unconfirmed();
        }
        if let Some(tx) = catalogue { let _ = tx.try_send(Err(outcome.err().unwrap_or(UNAVAILABLE))); }
        let _ = result_tx.try_send(WorkerTerminal { outcome, custody, deadline });
    }).map_err(|_| UNAVAILABLE)?;
    match catalog_rx.recv_timeout(remaining(deadline)) {
        Ok(Ok(labels)) => Ok(ControlReview { labels, choice: Some(choice_tx), result: result_rx,
            cancellation, deadline, completed: false }),
        Ok(Err(reason)) => { cancellation.cancel(); Err(reason) }
        Err(_) => { cancellation.cancel(); CAPTURE_GATE.shutdown_unconfirmed(); Err(UNCERTAIN) }
    }
}

/// Real native user choice on the foreground Manus UI thread. The caller
/// cannot manufacture the opaque ApprovedControl or pass a renderer index.
pub fn choose_control(owner: isize, review: ControlReview) -> Result<Option<ApprovedControl>, &'static str> {
    if !review.cancellation.is_pending() || Instant::now() >= review.deadline { return Err(CHANGED); }
    let hwnd = HWND(owner as *mut c_void);
    verify_foreground_owner(hwnd)?;
    let result = picker::choose_control_index(hwnd, &review.labels);
    if !review.cancellation.is_pending() || Instant::now() >= review.deadline { return Err(CHANGED); }
    match result {
        PickerResult::Selected(index) if index < review.labels.len() =>
            Ok(Some(ApprovedControl { review, index })),
        PickerResult::Cancelled => Ok(None),
        _ => Err(CHANGED),
    }
}

/// After the facade rechecks the original document/owner, consume exactly
/// the native modal's one approval. No raw action selector or replay.
pub fn invoke_approved_control(mut approved: ApprovedControl) -> Result<ControlCompletion, &'static str> {
    if !approved.review.cancellation.is_pending() || Instant::now() >= approved.review.deadline {
        return Err(CHANGED);
    }
    let tx = approved.review.choice.take().ok_or(CHANGED)?;
    tx.try_send(approved.index).map_err(|_| CHANGED)?;
    drop(tx);
    match approved.review.result.recv_timeout(remaining(approved.review.deadline)) {
        Ok(terminal) => {
            approved.review.completed = true;
            if !terminal.custody.cancellation.claimed() {
                return Err(terminal.outcome.err().unwrap_or(UNAVAILABLE));
            }
            Ok(ControlCompletion { terminal: Some(terminal) })
        }
        Err(_) => {
            approved.review.cancellation.cancel();
            CAPTURE_GATE.shutdown_unconfirmed();
            approved.review.completed = true;
            if approved.review.cancellation.claimed() { Ok(ControlCompletion { terminal: None }) }
            else { Err(UNCERTAIN) }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancel_and_claim_are_one_way_and_mutually_exclusive() {
        static A: CaptureGate = CaptureGate::new();
        static B: CaptureGate = CaptureGate::new();
        static C: CaptureGate = CaptureGate::new();
        let a = ControlCancellation::for_gate(&A);
        let b = a.clone();
        b.cancel();
        assert!(!a.is_pending() && !a.claim() && !a.claimed());
        let c = ControlCancellation::for_gate(&B);
        assert!(c.claim() && !c.claim() && c.claimed());
        assert!(c.complete_claim() && !c.returnable());
        c.cancel();
        assert!(c.claimed() && !c.is_pending() && B.state() == "ready");
        let revoked = ControlCancellation::for_gate(&C);
        assert!(revoked.claim());
        revoked.cancel();
        assert!(!revoked.returnable() && !revoked.complete_claim() && C.state() == "restart-required");
    }

    #[test]
    fn lost_claimed_completion_seals_before_reservation_release() {
        static GATE: CaptureGate = CaptureGate::new();
        let cancel = ControlCancellation::for_gate(&GATE);
        let reservation = GATE.reserve().unwrap();
        assert!(cancel.claim());
        let completion = ControlCompletion { terminal: Some(WorkerTerminal {
            outcome: Ok(ControlOutcome::RequestReturned),
            custody: ActionCustody { reservation, cancellation: cancel, acknowledged: false },
            deadline: Instant::now() + Duration::from_secs(1),
        }) };
        drop(completion);
        assert_eq!(GATE.state(), "restart-required");
    }

    #[test]
    fn exact_current_ack_releases_only_successful_return_and_uncertain_sticks() {
        static GOOD: CaptureGate = CaptureGate::new();
        static BAD: CaptureGate = CaptureGate::new();
        let good = ControlCancellation::for_gate(&GOOD);
        let reservation = GOOD.reserve().unwrap();
        assert!(good.claim());
        let completion = ControlCompletion { terminal: Some(WorkerTerminal {
            outcome: Ok(ControlOutcome::RequestReturned),
            custody: ActionCustody { reservation, cancellation: good, acknowledged: false },
            deadline: Instant::now() + Duration::from_secs(1),
        }) };
        assert_eq!(completion.finish(), ControlOutcome::RequestReturned);
        assert_eq!(GOOD.state(), "ready");
        let bad = ControlCancellation::for_gate(&BAD);
        let reservation = BAD.reserve().unwrap();
        assert!(bad.claim());
        let completion = ControlCompletion { terminal: Some(WorkerTerminal {
            outcome: Ok(ControlOutcome::RequestUncertain),
            custody: ActionCustody { reservation, cancellation: bad, acknowledged: false },
            deadline: Instant::now() + Duration::from_secs(1),
        }) };
        assert_eq!(completion.finish(), ControlOutcome::RequestUncertain);
        assert_eq!(BAD.state(), "restart-required");
    }

    #[test]
    fn late_claimed_terminal_never_acknowledges_a_return() {
        static LATE: CaptureGate = CaptureGate::new();
        let cancellation = ControlCancellation::for_gate(&LATE);
        let reservation = LATE.reserve().unwrap();
        assert!(cancellation.claim());
        let completion = ControlCompletion { terminal: Some(WorkerTerminal {
            outcome: Ok(ControlOutcome::RequestReturned),
            custody: ActionCustody { reservation, cancellation, acknowledged: false },
            deadline: Instant::now(),
        }) };
        assert_eq!(completion.finish(), ControlOutcome::RequestUncertain);
        assert_eq!(LATE.state(), "restart-required");
    }

    #[test]
    fn action_labels_are_never_truncated_or_invisibly_rewritten() {
        assert_eq!(label_part("Press me").as_deref(), Some("Press me"));
        assert_eq!(label_part("  Press  me  ").as_deref(), Some("Press me"));
        for value in ["", " ", "Click\u{202e}now", "Hidden\u{200b}", "Line\nBreak"] {
            assert!(label_part(value).is_none());
        }
        assert!(label_part(&"a".repeat(65)).is_none());
    }

    #[test]
    fn physical_control_rectangle_stays_inside_root() {
        assert!(contains([0,0,100,100], [10,10,20,20]));
        assert!(!contains([0,0,100,100], [-1,10,20,20]));
        assert!(rect(RECT {left:2,top:3,right:2,bottom:4}).is_none());
    }
}
