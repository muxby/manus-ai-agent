#![cfg(windows)]

//! User-confirmed, one-frame Windows Graphics Capture. No command or model
//! API receives an HWND, window title, picker entries, or persistent token.
use std::{
    convert::Infallible,
    ffi::c_void,
    sync::{Arc, mpsc::{self, SyncSender}},
    time::{Duration, Instant},
};
use windows::{
    core::HSTRING,
    Foundation::Metadata::ApiInformation,
    Graphics::Capture::GraphicsCaptureSession,
    Win32::{
        Foundation::HWND,
        Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
        UI::WindowsAndMessaging::{
            GetClassNameW, GetForegroundWindow, GetShellWindow, GetWindowTextLengthW, GetWindowTextW,
            GetWindowThreadProcessId, IsIconic, IsWindow,
        },
    },
};
use windows_capture::{
    capture::{Context, GraphicsCaptureApiHandler},
    frame::Frame,
    graphics_capture_api::InternalCaptureControl,
    settings::{
        ColorFormat, CursorCaptureSettings, DirtyRegionSettings, DrawBorderSettings, GraphicsCaptureItemType,
        MinimumUpdateIntervalSettings, SecondaryWindowSettings, Settings,
    },
    window::Window,
};

mod freefall_mapping;
mod freefall_sample;
mod selected_process;
use selected_process::{with_live_process_birth, RetainedProcess, WindowProcessOwner};

const MAX_SOURCE_PIXELS: usize = 16_000_000;
const MAX_SOURCE_SIDE: u32 = 8192;

const UNAVAILABLE: &str =
    "Native capture needs Windows 11 24H2 or newer and a graphics session that supports single-window sharing.";
const CHANGED: &str =
    "That window closed, moved, or changed. Choose it again while it is visible.";
const NO_FRAME: &str = "Windows did not provide a usable frame for the selected window.";
mod gate;
mod picker;
mod picker_layout;
mod control_review;
pub use control_review::{ControlCancellation, ControlReview, ApprovedControl, ControlCompletion, ControlOutcome,
    prepare_control_review, choose_control, invoke_approved_control};
use gate::{CaptureGate, RESTART_MESSAGE};
pub use gate::Reservation;

static CAPTURE_GATE: CaptureGate = CaptureGate::new();

pub fn capture_state() -> &'static str {
    CAPTURE_GATE.state()
}

pub fn reserve_capture() -> Result<Reservation<'static>, &'static str> {
    CAPTURE_GATE.reserve()
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct WindowIdentity {
    hwnd: isize,
    process_id: u32,
    thread_id: u32,
    process_started: u64,
    title: String,
    class: String,
    bounds: [i32; 4],
}

fn eligible_window(window: Window) -> Option<()> {
    let hwnd = HWND(window.as_raw_hwnd());
    if !unsafe { IsWindow(Some(hwnd)).as_bool() }
        || unsafe { IsIconic(hwnd).as_bool() }
        || hwnd == unsafe { GetShellWindow() }
        || !window.is_valid()
    {
        return None;
    }

    let mut cloaked = 0u32;
    unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut c_void,
            std::mem::size_of::<u32>() as u32,
        )
        .ok()?
    };
    if cloaked != 0 {
        return None;
    }
    Some(())
}

fn window_owner(hwnd: HWND) -> Option<WindowProcessOwner> {
    let mut process_id = 0;
    let thread_id = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut process_id)) };
    if process_id == std::process::id() {
        return None;
    }
    WindowProcessOwner::new(process_id, thread_id)
}

fn identity(window: Window) -> Option<WindowIdentity> {
    eligible_window(window)?;
    let hwnd = HWND(window.as_raw_hwnd());
    let expected = window_owner(hwnd)?;
    // Retain the already identified process object's restricted handle
    // while collecting this one metadata receipt. Recheck the exact
    // currently eligible HWND's owner before/after metadata and the final
    // same-handle live birth; do not assemble an internally mixed identity.
    with_live_process_birth(
        expected,
        || {
            eligible_window(window)?;
            window_owner(hwnd)
        },
        |process_started| observed_metadata(window, hwnd, expected, process_started),
    )
}

fn observed_metadata(
    window: Window,
    hwnd: HWND,
    owner: WindowProcessOwner,
    process_started: u64,
) -> Option<WindowIdentity> {
    let mut class_chars = [0; 128];
    let class_len = unsafe { GetClassNameW(hwnd, &mut class_chars) };
    if !(1..127).contains(&class_len) {
        return None;
    }
    let class = String::from_utf16(&class_chars[..class_len as usize]).ok()?;
    if matches!(class.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
        return None;
    }

    let mut title_chars = [0; 257];
    let title_len = unsafe { GetWindowTextLengthW(hwnd) };
    if !(1..=255).contains(&title_len) || unsafe { GetWindowTextW(hwnd, &mut title_chars) } != title_len {
        return None;
    }
    let title = String::from_utf16(&title_chars[..title_len as usize]).ok()?;
    if title.trim().is_empty() {
        return None;
    }
    let rect = window.rect().ok()?;
    let width = u32::try_from(rect.right.checked_sub(rect.left)?).ok()?;
    let height = u32::try_from(rect.bottom.checked_sub(rect.top)?).ok()?;
    if !source_size_ok(width, height) {
        return None;
    }
    Some(WindowIdentity {
        hwnd: hwnd.0 as isize,
        process_id: owner.process_id(),
        thread_id: owner.thread_id(),
        process_started,
        title,
        class,
        bounds: [rect.left, rect.top, rect.right, rect.bottom],
    })
}

fn exact_owner(selected: &WindowIdentity) -> Option<WindowProcessOwner> {
    WindowProcessOwner::new(selected.process_id, selected.thread_id)
}

// Post-selection checks use only the retained original process and expected
// P/T. In particular, a reused HWND must not open a newly discovered PID or
// collect its title/class/geometry before the scalar owner check.
fn selected_identity(window: Window, selected: &WindowIdentity, process: &RetainedProcess) -> Option<WindowIdentity> {
    let hwnd = HWND(window.as_raw_hwnd());
    if hwnd.0 as isize != selected.hwnd { return None; }
    let expected = exact_owner(selected)?;
    if window_owner(hwnd) != Some(expected) { return None; }
    process.observe(expected, || {
        if window_owner(hwnd) != Some(expected) { return None; }
        eligible_window(window)?;
        window_owner(hwnd)
    }, |birth| {
        if birth != selected.process_started || window_owner(hwnd) != Some(expected) { return None; }
        observed_metadata(window, hwnd, expected, birth)
    })
}

/// Opaque, expiring, single-use capability retained only by the native
/// control-review opt-in. It carries no public HWND, title or coordinates.
pub struct PreviewTarget {
    selected: WindowIdentity,
    process: Arc<RetainedProcess>,
    expires: Instant,
}

impl PreviewTarget {
    fn current(&self) -> bool {
        Instant::now() < self.expires && selected_identity(
            Window::from_raw_hwnd(self.selected.hwnd as *mut c_void),
            &self.selected, &self.process).as_ref() == Some(&self.selected)
    }
}

/// The native facade keeps the target, never serializes it to the renderer.
pub struct PreviewWithTarget {
    pub png: Vec<u8>,
    pub target: Option<PreviewTarget>,
}

/// Opaque, consumed selection; constructible only by the native modal.
pub struct Selection(WindowIdentity);

fn verify_supported() -> Result<(), &'static str> {
    let supported = ApiInformation::IsPropertyPresent(
        &HSTRING::from("Windows.Graphics.Capture.GraphicsCaptureSession"),
        &HSTRING::from("IncludeSecondaryWindows"),
    )
    .unwrap_or(false)
        && GraphicsCaptureSession::IsSupported().unwrap_or(false);
    if supported { Ok(()) } else { Err(UNAVAILABLE) }
}

fn verify_foreground_owner(owner: HWND) -> Result<(), &'static str> {
    let mut owner_process = 0;
    if !unsafe { IsWindow(Some(owner)).as_bool() }
        || unsafe { GetWindowThreadProcessId(owner, Some(&mut owner_process)) } == 0
        || owner_process != std::process::id()
    {
        return Err("The Manus window is no longer available.");
    }
    if unsafe { GetForegroundWindow() } != owner {
        return Err("Open the local window picker from the focused Manus window.");
    }
    Ok(())
}

/// Run on the application's Windows UI thread. Titles never leave this dialog.
pub fn choose_once(owner: isize, _: &Reservation<'_>) -> Result<Option<Selection>, &'static str> {
    let owner = HWND(owner as *mut c_void);
    // Check the actual top-level owner, not cached keyboard focus on the
    // parent: the focused receiver can be a WebView2 child after Cancel.
    verify_foreground_owner(owner)?;
    verify_supported()?;
    let candidates: Vec<_> = Window::enumerate()
        .map_err(|_| "Windows could not list application windows for this picker.")?
        .into_iter()
        .filter_map(identity)
        .take(picker_layout::MAX_CHOICES + 1)
        .collect();
    if candidates.is_empty() {
        return Err("No visible eligible application window is open.");
    }

    let labels = picker_layout::verified_catalog_labels(
        candidates.iter().map(|target| (target.title.as_str(), target.bounds)),
    ).map_err(|reason| reason.notice())?;
    verify_foreground_owner(owner)?;
    match picker::choose_index(owner, &labels) {
        picker_layout::PickerResult::Cancelled => Ok(None),
        picker_layout::PickerResult::NoSelection => Err("No window was selected. Nothing was captured."),
        picker_layout::PickerResult::Selected(index) => candidates.into_iter().nth(index)
            .map(Selection).map(Some).ok_or(CHANGED),
        picker_layout::PickerResult::Failed(reason) => Err(reason.notice()),
    }
}

// This conversion runs on the WinRT capture thread immediately before
// creating the session. A stale HWND must not be accepted merely because
// it was valid when the consent dialog opened.
struct CaptureTarget(WindowIdentity, Arc<RetainedProcess>);

impl TryInto<GraphicsCaptureItemType> for CaptureTarget {
    type Error = &'static str;

    fn try_into(self) -> Result<GraphicsCaptureItemType, Self::Error> {
        let window = Window::from_raw_hwnd(self.0.hwnd as *mut c_void);
        if selected_identity(window, &self.0, &self.1).as_ref() != Some(&self.0) {
            return Err(CHANGED);
        }
        let target: GraphicsCaptureItemType = window.try_into().map_err(|_| NO_FRAME)?;
        if selected_identity(window, &self.0, &self.1).as_ref() != Some(&self.0) || !matches!(target, GraphicsCaptureItemType::Window(_)) {
            return Err(CHANGED);
        }
        Ok(target)
    }
}

type FrameResult = Result<Vec<u8>, &'static str>;
struct SnapshotJob {
    selected: WindowIdentity,
    process: Arc<RetainedProcess>,
    sender: SyncSender<FrameResult>,
}
struct FirstFrame(SnapshotJob);

impl GraphicsCaptureApiHandler for FirstFrame {
    type Flags = SnapshotJob;
    type Error = Infallible;

    fn new(ctx: Context<Self::Flags>) -> Result<Self, Self::Error> {
        Ok(Self(ctx.flags))
    }

    fn on_frame_arrived(&mut self, frame: &mut Frame, controls: InternalCaptureControl) -> Result<(), Self::Error> {
        let window = Window::from_raw_hwnd(self.0.selected.hwnd as *mut c_void);
        let result = if selected_identity(window, &self.0.selected, &self.0.process).as_ref() == Some(&self.0.selected) {
            encode_frame(frame)
        } else {
            Err(CHANGED)
        };
        let _ = self.0.sender.try_send(result);
        controls.stop();
        Ok(())
    }

    fn on_closed(&mut self) -> Result<(), Self::Error> {
        let _ = self.0.sender.try_send(Err(CHANGED));
        Ok(())
    }
}

fn source_size_ok(width: u32, height: u32) -> bool {
    let pixels = (width as usize).checked_mul(height as usize);
    (1..=MAX_SOURCE_SIDE).contains(&width)
        && (1..=MAX_SOURCE_SIDE).contains(&height)
        && pixels.is_some_and(|n| n <= MAX_SOURCE_PIXELS)
}

fn encode_frame(frame: &mut Frame) -> FrameResult {
    let (width, height) = (frame.width(), frame.height());
    if !source_size_ok(width, height) {
        return Err("That window is too large to preview safely.");
    }
    let source = frame.buffer().map_err(|_| NO_FRAME)?;
    let mut unpadded = Vec::new();
    let rgba = source.as_nopadding_buffer(&mut unpadded);
    let expected = width as usize * height as usize * 4;
    if rgba.len() != expected {
        return Err(NO_FRAME);
    }
    let scale = (960.0 / f64::from(width)).min(640.0 / f64::from(height)).min(1.0);
    let w = ((f64::from(width) * scale).round() as u32).max(1);
    let h = ((f64::from(height) * scale).round() as u32).max(1);
    // Sample at the center of each preview pixel, the same point used by
    // the Freefall dry-run guide. The region is in the selected bitmap only.
    let (columns, rows) = freefall_sample::sample_grid([width, height], [w, h]).ok_or(NO_FRAME)?;
    let mut pixels = Vec::with_capacity(w as usize * h as usize * 4);
    for sy in rows {
        for &sx in &columns {
            let index = (sy * width as usize + sx) * 4;
            let pixel = &rgba[index..index + 4];
            if pixel[3] == 0 {
                pixels.extend_from_slice(&[0, 0, 0, 0]);
            } else {
                pixels.extend_from_slice(pixel);
            }
        }
    }
    let mut png = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png, w, h);
        encoder.set_color(png::ColorType::Rgba);
        let mut writer = encoder.write_header().map_err(|_| NO_FRAME)?;
        writer.write_image_data(&pixels).map_err(|_| NO_FRAME)?;
    }
    Ok(png)
}

fn discard_frame<T>(result: FrameResult, reason: &'static str) -> Result<T, &'static str> {
    // Do not keep a captured result on refusal. Clearing this owned buffer
    // is best effort; OS/allocator/decoder copies are not claimed to be erased.
    if let Ok(mut png) = result {
        png.fill(0);
    }
    Err(reason)
}

/// Blocking, single-use. Always requests the OS border. Does not capture a
/// monitor or try to restore, activate or manipulate the selected application.
pub fn capture_once(selection: Selection, reservation: Reservation<'_>) -> FrameResult {
    capture_selected(selection, reservation, false).map(|result| result.png)
}

/// Same real one-window WGC path; only a separate native opt-in keeps the
/// selected target for one later, separately confirmed semantic control.
pub fn capture_once_with_target(selection: Selection, reservation: Reservation<'_>)
    -> Result<PreviewWithTarget, &'static str> {
    capture_selected(selection, reservation, true)
}

fn capture_selected(selection: Selection, reservation: Reservation<'_>, keep_target: bool)
    -> Result<PreviewWithTarget, &'static str> {
    let selected = selection.0;
    let window = Window::from_raw_hwnd(selected.hwnd as *mut c_void);
    let hwnd = HWND(window.as_raw_hwnd());
    let process = Arc::new(RetainedProcess::bind(exact_owner(&selected).ok_or(CHANGED)?,
        selected.process_started, || window_owner(hwnd)).ok_or(CHANGED)?);
    if selected_identity(window, &selected, &process).as_ref() != Some(&selected) {
        return Err(CHANGED);
    }
    let (sender, receiver) = mpsc::sync_channel(1);
    let settings = Settings::new(
        CaptureTarget(selected.clone(), Arc::clone(&process)),
        CursorCaptureSettings::WithoutCursor,
        DrawBorderSettings::WithBorder,
        SecondaryWindowSettings::Exclude,
        MinimumUpdateIntervalSettings::Default,
        DirtyRegionSettings::Default,
        ColorFormat::Rgba8,
        SnapshotJob { selected: selected.clone(), process: Arc::clone(&process), sender },
    );
    let capture = FirstFrame::start_free_threaded(settings).map_err(|_| NO_FRAME)?;
    let result = receiver.recv_timeout(Duration::from_secs(4)).unwrap_or(Err(NO_FRAME));
    if capture.stop().is_err() {
        // The capture library can return before joining its worker on error.
        // Discard any pixels and refuse further capture until process exit.
        reservation.shutdown_unconfirmed();
        return discard_frame(result, RESTART_MESSAGE);
    }
    if selected_identity(window, &selected, &process).as_ref() != Some(&selected) {
        return discard_frame(result, CHANGED);
    }
    let png = result?;
    let target = if keep_target { Instant::now().checked_add(Duration::from_secs(90)).map(|expires|
        PreviewTarget { selected, process, expires }) } else { None };
    Ok(PreviewWithTarget { png, target })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_size_rejects_oversize_and_zero_frames() {
        assert!(source_size_ok(3840, 2160));
        assert!(!source_size_ok(10000, 3000));
        assert!(!source_size_ok(4096, 8192));
        assert!(!source_size_ok(0, 720));
    }
}
