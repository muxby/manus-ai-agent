//! Local-only UI command. There are no IPC parameters for an HWND, list item,
//! filename, destination, or output action. Picking and granting happen in
//! the modal owned by the real, foreground Manus window.
use tauri::{ipc::Response, WebviewWindow};
#[cfg(windows)]
use tauri::Manager;
#[cfg(windows)]
use manus_windows_window_preview::{ControlCancellation, PreviewTarget};
#[cfg(any(windows, test))]
use std::sync::Arc;
#[cfg(windows)]
use std::sync::Mutex;

#[cfg(any(windows, test))]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum PreviewOrigin {
    TauriHttp,
    TauriHttps,
    TauriCustom,
    DevLoopback,
}

#[cfg(any(windows, test))]
fn local_preview_origin(url: &tauri::Url, dev: bool) -> Option<PreviewOrigin> {
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    match (url.scheme(), url.host_str(), url.port()) {
        ("http", Some("tauri.localhost"), None) => Some(PreviewOrigin::TauriHttp),
        ("https", Some("tauri.localhost"), None) => Some(PreviewOrigin::TauriHttps),
        ("tauri", Some("localhost"), None) => Some(PreviewOrigin::TauriCustom),
        ("http", Some("127.0.0.1"), Some(1420)) if dev => Some(PreviewOrigin::DevLoopback),
        _ => None,
    }
}

#[cfg(windows)]
fn trusted_preview_window(window: &WebviewWindow) -> bool {
    window.label() == "main"
        && window.url().is_ok_and(|url| local_preview_origin(&url, cfg!(debug_assertions)).is_some())
}

#[cfg(any(windows, test))]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct PreviewBinding {
    owner: isize,
    origin: PreviewOrigin,
}

#[cfg(any(windows, test))]
impl PreviewBinding {
    fn matches(self, observed: Option<Self>) -> bool {
        observed == Some(self)
    }
}

// Native-only one-use control review state. The renderer token is a
// capability to request another *native consent* dialog, never consent itself.
#[cfg(any(windows, test))]
trait CancelReview: Clone {
    fn cancel(&self);
    fn pending(&self) -> bool;
}

#[cfg(windows)]
impl CancelReview for ControlCancellation {
    fn cancel(&self) { ControlCancellation::cancel(self); }
    fn pending(&self) -> bool { self.is_pending() }
}

#[cfg(any(windows, test))]
type ReviewToken = [u8; 16];

#[cfg(any(windows, test))]
fn parse_review_token(value: &str) -> Option<ReviewToken> {
    if value.len() != 32 || !value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return None;
    }
    let mut token = [0; 16];
    for (i, byte) in token.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&value[2*i..2*i+2], 16).ok()?;
    }
    // The actual producer is UUIDv4. No alternate token encoding or value.
    (token[6] & 0xf0 == 0x40 && token[8] & 0xc0 == 0x80).then_some(token)
}

#[cfg(any(windows, test))]
fn control_snapshot_envelope(mut png: Vec<u8>, token: ReviewToken) -> Result<Vec<u8>, &'static str> {
    const PREFIX: usize = 32;
    if png.is_empty() || png.len() > 3_000_000 {
        png.fill(0);
        return Err("The host returned an invalid snapshot.");
    }
    let length = png.len();
    png.resize(length + PREFIX, 0);
    png.copy_within(0..length, PREFIX);
    png[..8].copy_from_slice(b"MNSCUIA1");
    png[8..24].copy_from_slice(&token);
    png[24..28].copy_from_slice(&(length as u32).to_le_bytes());
    png[28..32].fill(0);
    Ok(png)
}

#[cfg(any(windows, test))]
struct PendingReview<T> {
    token: ReviewToken,
    generation: u64,
    binding: PreviewBinding,
    target: T,
}
#[cfg(any(windows, test))]
struct ActiveReview<C> {
    token: ReviewToken,
    generation: u64,
    binding: PreviewBinding,
    cancel: C,
    retired: bool,
}

#[cfg(any(windows, test))]
struct ReviewLedger<T, C> {
    generation: u64,
    exhausted: bool,
    pending: Option<PendingReview<T>>,
    active: Option<ActiveReview<C>>,
}
#[cfg(any(windows, test))]
impl<T, C> Default for ReviewLedger<T, C> {
    fn default() -> Self {
        Self { generation: 0, exhausted: false, pending: None, active: None }
    }
}

#[cfg(any(windows, test))]
impl<T, C: CancelReview> ReviewLedger<T, C> {
    fn advance(&mut self) -> Option<u64> {
        self.pending = None;
        if let Some(active) = self.active.as_mut() {
            active.retired = true;
            active.cancel.cancel();
        }
        match self.generation.checked_add(1) {
            Some(next) if !self.exhausted => { self.generation = next; Some(next) }
            _ => { self.exhausted = true; None }
        }
    }

    fn current(&self, generation: u64) -> bool { !self.exhausted && self.generation == generation }

    fn begin_capture(&mut self) -> Option<u64> {
        // An unresolved facade action is not a new capture opportunity,
        // even if the worker has just released its native reservation.
        // Refusing a concurrent request must not retire the first one.
        if self.active.is_some() { return None; }
        self.advance()
    }

    fn install(&mut self, pending: PendingReview<T>) -> bool {
        if !self.current(pending.generation) || self.active.is_some() || self.pending.is_some() {
            return false;
        }
        self.pending = Some(pending);
        true
    }

    fn take(&mut self, token: ReviewToken, binding: PreviewBinding, cancel: C) -> Option<(T, u64)> {
        if self.active.is_some() || !cancel.pending() {
            return None;
        }
        let pending = self.pending.as_ref()?;
        if pending.token != token || !self.current(pending.generation) || pending.binding != binding {
            return None;
        }
        let pending = self.pending.take()?;
        let generation = pending.generation;
        self.active = Some(ActiveReview { token, generation, binding, cancel, retired: false });
        Some((pending.target, generation))
    }

    fn active(&self, token: ReviewToken, generation: u64, binding: PreviewBinding) -> bool {
        self.current(generation) && self.active.as_ref().is_some_and(|a| {
            a.token == token && a.generation == generation && a.binding == binding && !a.retired
        })
    }

    fn retire(&mut self, token: ReviewToken, generation: Option<u64>) {
        let matches = |candidate: u64| generation.is_none_or(|g| g == candidate);
        if self.pending.as_ref().is_some_and(|p| p.token == token && matches(p.generation)) {
            self.pending = None;
        }
        if let Some(active) = self.active.as_mut().filter(|a| a.token == token && matches(a.generation)) {
            active.retired = true;
            active.cancel.cancel();
        }
    }

    fn finish(&mut self, token: ReviewToken, generation: u64) {
        if self.active.as_ref().is_some_and(|a| a.token == token && a.generation == generation) {
            self.active = None;
        }
    }
}

// Keep the existing process reservation the first mutation boundary.
// A rejected concurrent native picker leaves the original generation
// and its eventual result untouched.
#[cfg(any(windows, test))]
fn reserve_then_generation<R>(reservation: Result<R, &'static str>, begin: impl FnOnce() -> Result<u64, &'static str>)
    -> Result<(R, u64), &'static str> {
    let reservation = reservation?;
    let generation = begin()?;
    Ok((reservation, generation))
}

#[derive(Clone, Default)]
pub struct PreviewControlState {
    #[cfg(windows)]
    inner: Arc<Mutex<ReviewLedger<PreviewTarget, ControlCancellation>>>,
}

impl PreviewControlState {
    pub fn retire_document(&self) {
        #[cfg(windows)]
        {
            // Poison is never cleared or used to grant; retirement still
            // cancels any previously live exact worker.
            let mut ledger = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let _ = ledger.advance();
        }
    }

    #[cfg(windows)]
    fn begin_capture(&self) -> Result<u64, &'static str> {
        self.inner.lock().map_err(|_| CONTROL_CHANGED)?
            .begin_capture().ok_or("Finish or dismiss the previous native control review before choosing another window.")
    }

    #[cfg(windows)]
    fn current(&self, generation: u64) -> bool {
        self.inner.lock().is_ok_and(|ledger| ledger.current(generation))
    }

    #[cfg(windows)]
    fn retire(&self, token: ReviewToken, generation: Option<u64>) {
        self.inner.lock().unwrap_or_else(|e| e.into_inner()).retire(token, generation);
    }

    #[cfg(windows)]
    fn install(&self, token: ReviewToken, generation: u64, binding: PreviewBinding, target: PreviewTarget) -> Result<(), &'static str> {
        if !self.inner.lock().map_err(|_| CONTROL_CHANGED)?.install(PendingReview {
            token, generation, binding, target,
        }) {
            return Err(CONTROL_CHANGED);
        }
        let state = self.clone();
        // A fixed retirement timer never holds a target or grants authority.
        // Native PreviewTarget independently enforces its original expiry.
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_secs(90)).await;
            state.retire(token, Some(generation));
        });
        Ok(())
    }

    #[cfg(windows)]
    fn take(&self, token: ReviewToken, binding: PreviewBinding) -> Result<(PreviewTarget, ReviewAttempt), &'static str> {
        let cancel = ControlCancellation::new();
        let (target, generation) = self.inner.lock().map_err(|_| CONTROL_CHANGED)?
            .take(token, binding, cancel.clone()).ok_or(CONTROL_CHANGED)?;
        let context = ReviewContext { state: self.clone(), token, generation, binding, cancel };
        Ok((target, ReviewAttempt(context)))
    }
}

#[cfg(windows)]
const CONTROL_CHANGED: &str = "This control review expired or changed. Choose a new window.";
#[cfg(windows)]
const CONTROL_REFUSED: &str = "No control action was confirmed. Choose a new window to review again.";

#[cfg(windows)]
#[derive(Clone)]
struct ReviewContext {
    state: PreviewControlState,
    token: ReviewToken,
    generation: u64,
    binding: PreviewBinding,
    cancel: ControlCancellation,
}
#[cfg(windows)]
impl ReviewContext {
    fn current(&self, window: &WebviewWindow) -> bool {
        let active = || self.state.inner.lock().is_ok_and(|ledger| ledger.active(self.token, self.generation, self.binding));
        active() && self.binding.matches(capture_binding(window)) && active()
    }
    fn can_review(&self, window: &WebviewWindow) -> bool {
        self.cancel.is_pending() && self.current(window) && self.cancel.is_pending()
    }
}
#[cfg(windows)]
struct ReviewAttempt(ReviewContext);
#[cfg(windows)]
impl Drop for ReviewAttempt {
    fn drop(&mut self) {
        self.0.cancel.cancel();
        self.0.state.inner.lock().unwrap_or_else(|e| e.into_inner())
            .finish(self.0.token, self.0.generation);
    }
}

#[cfg(windows)]
fn capture_binding(window: &WebviewWindow) -> Option<PreviewBinding> {
    // This is the owner of the consent UI, not the window being captured.
    // A window whose URL/visibility could not be checked is not trusted.
    if window.label() != "main"
        || window.is_visible().ok() != Some(true)
        || window.is_minimized().ok() != Some(false)
    {
        return None;
    }
    let origin = local_preview_origin(&window.url().ok()?, cfg!(debug_assertions))?;
    let owner = window.hwnd().ok()?.0 as isize;
    if owner == 0 {
        return None;
    }
    Some(PreviewBinding { owner, origin })
}

#[cfg(windows)]
const CONTEXT_CHANGED: &str =
    "The Manus preview changed or is no longer visible. No snapshot was kept.";

/// A renderer reload must reread the process latch before offering either
/// picker. This command does not enumerate windows, grant consent, or capture.
#[tauri::command]
pub fn native_window_preview_state(window: WebviewWindow) -> &'static str {
    #[cfg(windows)]
    if trusted_preview_window(&window) {
        return manus_windows_window_preview::capture_state();
    }
    let _ = window;
    "unavailable"
}

#[tauri::command]
pub async fn capture_native_window_preview(window: WebviewWindow, control_review: Option<bool>) -> Result<Response, String> {
    #[cfg(windows)]
    {
        use manus_windows_window_preview::{capture_once, capture_once_with_target, choose_once, reserve_capture};

        let binding = capture_binding(&window)
            .ok_or_else(|| "Open the local window picker from the focused Manus window.".to_owned())?;
        let state = window.state::<PreviewControlState>().inner().clone();
        let control_review = control_review == Some(true);
        let (reservation, generation) = reserve_then_generation(reserve_capture(), || state.begin_capture())
            .map_err(str::to_owned)?;
        let owner = binding.owner;
        let pick_window = window.clone();
        let pick_state = state.clone();
        let (send, receive) = tokio::sync::oneshot::channel();
        window.run_on_main_thread(move || {
            // The existing native picker checks the exact OS foreground owner.
            let selection = if pick_state.current(generation)
                && binding.matches(capture_binding(&pick_window)) {
                choose_once(owner, &reservation)
            } else { Err(CONTEXT_CHANGED) };
            let _ = send.send((reservation, selection));
        }).map_err(|_| "The Manus window is no longer available.".to_owned())?;
        let (reservation, selection) = receive.await.map_err(|_| "The picker closed without a result.".to_owned())?;
        if !state.current(generation) || !binding.matches(capture_binding(&window)) {
            return Err(CONTEXT_CHANGED.into());
        }
        let Some(selected) = selection.map_err(str::to_owned)? else {
            return Ok(Response::new(Vec::<u8>::new()));
        };
        let capture_window = window.clone();
        let capture_state = state.clone();
        let (mut png, target) = tokio::task::spawn_blocking(move || {
            if !capture_state.current(generation) || !binding.matches(capture_binding(&capture_window)) {
                return Err(CONTEXT_CHANGED);
            }
            if control_review {
                capture_once_with_target(selected, reservation).map(|captured| (captured.png, captured.target))
            } else {
                capture_once(selected, reservation).map(|png| (png, None))
            }
        })
            .await
            .map_err(|_| "Windows did not finish taking the snapshot.".to_owned())?
            .map_err(str::to_owned)?;
        if !state.current(generation) || !binding.matches(capture_binding(&window)) {
            png.fill(0);
            return Err(CONTEXT_CHANGED.into());
        }
        if !control_review {
            return Ok(Response::new(png));
        }
        let Some(target) = target else {
            png.fill(0);
            return Err("This window is not available for a control review. Choose a read-only snapshot instead.".into());
        };
        let token = *uuid::Uuid::new_v4().as_bytes();
        let mut envelope = control_snapshot_envelope(png, token).map_err(str::to_owned)?;
        if !binding.matches(capture_binding(&window))
            || state.install(token, generation, binding, target).is_err() {
            envelope.fill(0);
            return Err(CONTEXT_CHANGED.into());
        }
        // Native lease has no action authority: another exact native modal and
        // explicit one-shot confirmation are required even if token is replayed.
        if !state.current(generation) || !binding.matches(capture_binding(&window)) {
            state.retire(token, Some(generation));
            envelope.fill(0);
            return Err(CONTEXT_CHANGED.into());
        }
        Ok(Response::new(envelope))
    }
    #[cfg(not(windows))]
    {
        let _ = (window, control_review);
        Err("Native window capture is available only on supported Windows installations.".into())
    }
}

#[cfg(windows)]
async fn review_native_window_control_inner(window: WebviewWindow, token: String) -> Result<&'static str, String> {
        use manus_windows_window_preview::{
            choose_control, invoke_approved_control, prepare_control_review, reserve_capture, ControlOutcome,
        };
        let token = parse_review_token(&token).ok_or(CONTROL_CHANGED)?;
        let binding = capture_binding(&window).ok_or(CONTROL_CHANGED)?;
        let state = window.state::<PreviewControlState>().inner().clone();
        // The shared native reservation spans prepare, consent and one dispatch.
        // It never waits for another reservation or retries a provider.
        let reservation = reserve_capture().map_err(str::to_owned)?;
        let (target, attempt) = state.take(token, binding).map_err(str::to_owned)?;
        let context = attempt.0.clone();
        let prepare_context = context.clone();
        let prepare_window = window.clone();
        let review = tokio::task::spawn_blocking(move || {
            if !prepare_context.can_review(&prepare_window) { return Err(CONTROL_CHANGED); }
            let current_context = prepare_context.clone();
            let current_window = prepare_window.clone();
            let owner_current: Arc<dyn Fn() -> bool + Send + Sync> = Arc::new(move || {
                // Actual facade state and native WebView owner only. Neither
                // the opaque renderer token alone nor an event is approval.
                current_context.current(&current_window)
            });
            prepare_control_review(target, prepare_context.cancel.clone(), reservation,
                binding.owner, owner_current)
        }).await.map_err(|_| CONTROL_REFUSED)?.map_err(|_| CONTROL_REFUSED)?;
        if !context.can_review(&window) { return Err(CONTROL_CHANGED.into()); }
        let modal_context = context.clone();
        let modal_window = window.clone();
        let (send, receive) = tokio::sync::oneshot::channel();
        window.run_on_main_thread(move || {
            let approved = if modal_context.can_review(&modal_window) {
                choose_control(binding.owner, review)
            } else { Err(CONTROL_CHANGED) };
            let _ = send.send(approved);
        }).map_err(|_| CONTROL_REFUSED)?;
        let approved = receive.await.map_err(|_| CONTROL_REFUSED)?.map_err(|_| CONTROL_REFUSED)?;
        if !context.can_review(&window) { return Err(CONTROL_CHANGED.into()); }
        let Some(approved) = approved else { return Ok("cancelled"); };
        let dispatch_context = context.clone();
        let dispatch_window = window.clone();
        let outcome = tokio::task::spawn_blocking(move || {
            if !dispatch_context.can_review(&dispatch_window) { return Err(CONTROL_CHANGED); }
            // Native worker independently revalidates the selected target
            // and control then atomically claims the single approved action.
            invoke_approved_control(approved)
        }).await;
        // A claimed completion retains native custody until this exact
        // facade generation acknowledges it. Lost/stale completion Drop
        // seals the native gate instead of allowing another action/capture.
        let completion = match outcome {
            Ok(Ok(completion)) => completion,
            _ => return Ok("request-uncertain"),
        };
        if !context.current(&window) { drop(completion); return Ok("request-uncertain"); }
        let outcome = completion.finish();
        if !context.current(&window) {
            context.cancel.mark_uncertain();
            return Ok("request-uncertain");
        }
        Ok(match outcome {
            ControlOutcome::RequestReturned => "request-returned",
            ControlOutcome::RequestUncertain => "request-uncertain",
        })
}

#[tauri::command]
pub async fn review_native_window_control(window: WebviewWindow, token: String) -> &'static str {
    #[cfg(windows)]
    {
        // All errors from the pre-dispatch phases are non-actions. The
        // inner function classifies post-handoff uncertainty separately.
        review_native_window_control_inner(window, token).await.unwrap_or("refused")
    }
    #[cfg(not(windows))]
    {
        let _ = (window, token);
        "refused"
    }
}

#[tauri::command]
pub fn retire_native_window_control(window: WebviewWindow, token: String) {
    #[cfg(windows)]
    if trusted_preview_window(&window) {
        if let Some(token) = parse_review_token(&token) {
            window.state::<PreviewControlState>().retire(token, None);
        }
    }
    #[cfg(not(windows))]
    let _ = (window, token);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_window_preview_rejects_untrusted_and_non_dev_origins() {
        let origin = |input: &str, dev| local_preview_origin(&tauri::Url::parse(input).unwrap(), dev);
        assert_eq!(origin("http://tauri.localhost/", false), Some(PreviewOrigin::TauriHttp));
        assert_eq!(origin("https://tauri.localhost/index.html", false), Some(PreviewOrigin::TauriHttps));
        assert_eq!(origin("tauri://localhost/", false), Some(PreviewOrigin::TauriCustom));
        assert_eq!(origin("http://127.0.0.1:1420/", true), Some(PreviewOrigin::DevLoopback));
        for input in [
            "http://127.0.0.1:1420/", "http://tauri.localhost:1420/",
            "https://tauri.localhost.example.org/", "https://example.org/",
            "http://user:pass@tauri.localhost/", "http://127.0.0.1:9000/",
        ] {
            assert_eq!(origin(input, false), None);
        }
        assert_eq!(origin("http://127.0.0.1:9000/", true), None);
        assert_eq!(origin("https://tauri.localhost.example.org/", true), None);
    }

    #[test]
    fn native_preview_binding_model_refuses_changed_origin_owner_or_missing_visibility_check() {
        let initial = PreviewBinding { owner: 7, origin: PreviewOrigin::TauriHttp };
        assert!(initial.matches(Some(initial)));
        assert!(!initial.matches(None));
        assert!(!initial.matches(Some(PreviewBinding { owner: 8, ..initial })));
        assert!(!initial.matches(Some(PreviewBinding { origin: PreviewOrigin::TauriHttps, ..initial })));
        assert!(!initial.matches(Some(PreviewBinding { origin: PreviewOrigin::TauriCustom, ..initial })));
    }
    #[derive(Clone)]
    struct FakeCancel(Arc<std::sync::atomic::AtomicBool>);
    impl CancelReview for FakeCancel {
        fn cancel(&self) { self.0.store(true, std::sync::atomic::Ordering::SeqCst); }
        fn pending(&self) -> bool { !self.0.load(std::sync::atomic::Ordering::SeqCst) }
    }
    fn fake_cancel() -> FakeCancel { FakeCancel(Arc::new(std::sync::atomic::AtomicBool::new(false))) }
    fn fake_binding(owner: isize) -> PreviewBinding {
        PreviewBinding { owner, origin: PreviewOrigin::TauriHttps }
    }

    #[test]
    fn control_lease_single_use_exact_owner_generation_and_retirement() {
        let mut ledger = ReviewLedger::<usize, FakeCancel>::default();
        let g1 = ledger.advance().unwrap();
        let original = fake_binding(7);
        assert!(ledger.install(PendingReview { token: [1;16], generation: g1, binding: original, target: 10 }));
        assert!(ledger.take([2;16], original, fake_cancel()).is_none());
        assert!(ledger.take([1;16], fake_binding(8), fake_cancel()).is_none());
        ledger.retire([1;16], Some(g1+1));
        let cancel = fake_cancel();
        assert_eq!(ledger.take([1;16], original, cancel.clone()), Some((10,g1)));
        assert!(ledger.take([1;16], original, fake_cancel()).is_none());
        assert!(ledger.active([1;16], g1, original));
        assert!(cancel.pending());
        let g2 = ledger.advance().unwrap();
        assert!(!cancel.pending());
        assert!(!ledger.active([1;16], g1, original));
        assert!(!ledger.install(PendingReview { token: [2;16], generation: g2, binding: original, target: 11 }));
        ledger.finish([2;16], g1);
        assert!(ledger.active.is_some());
        ledger.finish([1;16], g1);
        assert!(ledger.install(PendingReview { token: [2;16], generation: g2, binding: original, target: 11 }));
        ledger.retire([1;16], None);
        ledger.retire([2;16], Some(g1));
        let cancel2 = fake_cancel();
        assert_eq!(ledger.take([2;16], original, cancel2.clone()), Some((11,g2)));
        ledger.retire([2;16], None);
        assert!(!cancel2.pending());
        assert!(!ledger.active([2;16], g2, original));
        ledger.finish([1;16], g1);
        assert!(ledger.active.is_some());
        ledger.finish([2;16], g2);
        assert!(ledger.active.is_none());
    }

    #[test]
    fn control_ledger_never_wraps_or_revives_capture() {
        let mut ledger = ReviewLedger::<usize, FakeCancel>::default();
        ledger.generation = u64::MAX;
        assert_eq!(ledger.advance(), None);
        assert!(!ledger.current(u64::MAX));
        assert!(!ledger.install(PendingReview { token: [1;16], generation: u64::MAX, binding: fake_binding(7), target: 1 }));
    }

    #[test]
    fn control_token_and_png_envelope_are_canonical_and_bounded() {
        let good = "0102030405064708890a0b0c0d0e0f10";
        let token = parse_review_token(good).unwrap();
        assert!(parse_review_token(&good.to_uppercase()).is_none());
        assert!(parse_review_token("00000000000000000000000000000000").is_none());
        assert!(parse_review_token("0102030405063708890a0b0c0d0e0f10").is_none());
        assert!(parse_review_token("0102030405064708090a0b0c0d0e0f10").is_none());
        assert!(parse_review_token("01020304-0506-4708-890a-0b0c0d0e0f10").is_none());
        assert!(control_snapshot_envelope(Vec::new(), token).is_err());
        assert!(control_snapshot_envelope(vec![0;3_000_001], token).is_err());
        let envelope = control_snapshot_envelope(vec![1,2,3], token).unwrap();
        assert_eq!(&envelope[..8], b"MNSCUIA1");
        assert_eq!(&envelope[8..24], &token);
        assert_eq!(&envelope[24..32], &[3,0,0,0,0,0,0,0]);
        assert_eq!(&envelope[32..], &[1,2,3]);
    }

    #[test]
    fn rejected_capture_cannot_retire_live_first_capture_or_action_generation() {
        let mut ledger = ReviewLedger::<usize, FakeCancel>::default();
        let (_, first) = reserve_then_generation(Ok(1u8), || ledger.begin_capture().ok_or("refused")).unwrap();
        let mut began = false;
        let denied = reserve_then_generation::<u8>(Err("busy"), || {
            began = true;
            ledger.begin_capture().ok_or("refused")
        });
        assert_eq!(denied, Err("busy"));
        assert!(!began);
        assert!(ledger.current(first));
        let binding = fake_binding(7);
        assert!(ledger.install(PendingReview { token: [1;16], generation: first, binding, target: 10 }));
        let cancel = fake_cancel();
        assert_eq!(ledger.take([1;16], binding, cancel.clone()), Some((10,first)));
        // The native worker might release immediately before the facade
        // acknowledges its result. A new reservation still cannot replace
        // the exact active review or cancel an already accepted result.
        assert_eq!(reserve_then_generation(Ok(2u8), || ledger.begin_capture().ok_or("refused")), Err("refused"));
        assert!(ledger.current(first) && ledger.active([1;16],first,binding) && cancel.pending());
        ledger.finish([1;16],first);
        assert_eq!(reserve_then_generation(Ok(3u8), || ledger.begin_capture().ok_or("refused")), Ok((3,first+1)));
    }

}
