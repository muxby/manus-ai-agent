#![cfg(windows)]

//! User-confirmed, one-frame Windows Graphics Capture. No command or model
//! API receives an HWND, window title, picker entries, or persistent token.
use std::{
    convert::Infallible,
    ffi::c_void,
    sync::mpsc::{self, SyncSender},
    time::Duration,
};
use windows::{
    core::{HSTRING, PCWSTR},
    Foundation::Metadata::ApiInformation,
    Graphics::Capture::GraphicsCaptureSession,
    Win32::{
        Foundation::{CloseHandle, FILETIME, HANDLE, HWND},
        Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
        System::Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
        UI::{
            Controls::{
                TaskDialogIndirect, TASKDIALOG_BUTTON, TASKDIALOGCONFIG,
                TDCBF_CANCEL_BUTTON, TDF_ALLOW_DIALOG_CANCELLATION,
                TDF_NO_DEFAULT_RADIO_BUTTON, TDF_POSITION_RELATIVE_TO_WINDOW,
            },
            WindowsAndMessaging::{
                GetClassNameW, GetForegroundWindow, GetShellWindow, GetWindowTextLengthW, GetWindowTextW,
                GetWindowThreadProcessId, IsIconic, IsWindow,
            },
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

const FIRST_OPTION: i32 = 1000;
const CAPTURE_BUTTON: i32 = 100;
const MAX_CANDIDATES: usize = 20;
const MAX_SOURCE_PIXELS: usize = 16_000_000;
const MAX_SOURCE_SIDE: u32 = 8192;

const UNAVAILABLE: &str =
    "Native capture needs Windows 11 24H2 or newer and a graphics session that supports single-window sharing.";
const CHANGED: &str =
    "That window closed, moved, or changed. Choose it again while it is visible.";
const NO_FRAME: &str = "Windows did not provide a usable frame for the selected window.";
mod gate;
use gate::{CaptureGate, RESTART_MESSAGE};
pub use gate::Reservation;

static CAPTURE_GATE: CaptureGate = CaptureGate::new();

pub fn capture_state() -> &'static str {
    CAPTURE_GATE.state()
}

pub fn reserve_capture() -> Result<Reservation<'static>, &'static str> {
    CAPTURE_GATE.reserve()
}

struct Process(HANDLE);
impl Drop for Process {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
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

fn creation_time(process_id: u32) -> Option<u64> {
    let p = Process(unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process_id).ok()? });
    let mut birth = FILETIME::default();
    let mut exit = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();
    unsafe { GetProcessTimes(p.0, &mut birth, &mut exit, &mut kernel, &mut user).ok()? };
    Some((u64::from(birth.dwHighDateTime) << 32) | u64::from(birth.dwLowDateTime))
}

fn identity(window: Window) -> Option<WindowIdentity> {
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

    let mut process_id = 0;
    let thread_id = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut process_id)) };
    if thread_id == 0 || process_id == 0 || process_id == std::process::id() {
        return None;
    }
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
        process_id,
        thread_id,
        process_started: creation_time(process_id)?,
        title,
        class,
        bounds: [rect.left, rect.top, rect.right, rect.bottom],
    })
}

fn safe_label(target: &WindowIdentity) -> String {
    let title: String = target
        .title
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}'))
        .take(105)
        .collect();
    let [x, y, right, bottom] = target.bounds;
    // Escape Windows dialog accelerator characters. Geometry distinguishes
    // two windows that happen to have the same title.
    format!("{}  ({} × {}, position {}, {})", title.replace('&', "&&"), right - x, bottom - y, x, y)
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
        .take(MAX_CANDIDATES)
        .collect();
    if candidates.is_empty() {
        return Err("No visible eligible application window is open.");
    }

    let title = HSTRING::from("Manus · Windows window preview");
    let heading = HSTRING::from("Choose one window for a local snapshot");
    let explanation = HSTRING::from(
        "Select a window, then choose Take one snapshot. Nothing is recorded, saved, sent to the model, or clicked.",
    );
    let capture = HSTRING::from("Take one snapshot");
    let labels: Vec<_> = candidates.iter().map(|candidate| HSTRING::from(safe_label(candidate))).collect();
    let radio: Vec<_> = labels.iter().enumerate().map(|(index, label)| TASKDIALOG_BUTTON {
        nButtonID: FIRST_OPTION + index as i32,
        pszButtonText: PCWSTR(label.as_ptr()),
    }).collect();
    let button = TASKDIALOG_BUTTON {
        nButtonID: CAPTURE_BUTTON,
        pszButtonText: PCWSTR(capture.as_ptr()),
    };

    let options = TASKDIALOGCONFIG {
        cbSize: std::mem::size_of::<TASKDIALOGCONFIG>() as u32,
        hwndParent: owner,
        dwFlags: TDF_ALLOW_DIALOG_CANCELLATION | TDF_NO_DEFAULT_RADIO_BUTTON | TDF_POSITION_RELATIVE_TO_WINDOW,
        dwCommonButtons: TDCBF_CANCEL_BUTTON,
        pszWindowTitle: PCWSTR(title.as_ptr()),
        pszMainInstruction: PCWSTR(heading.as_ptr()),
        pszContent: PCWSTR(explanation.as_ptr()),
        cButtons: 1,
        pButtons: &button,
        nDefaultButton: CAPTURE_BUTTON,
        cRadioButtons: radio.len() as u32,
        pRadioButtons: radio.as_ptr(),
        ..Default::default()
    };
    let (mut pressed, mut option) = (0, 0);
    verify_foreground_owner(owner)?;
    // SAFETY: Native strings and button arrays outlive the synchronous modal.
    unsafe { TaskDialogIndirect(&options, Some(&mut pressed), Some(&mut option), None) }
        .map_err(|_| "The native window picker could not open.")?;
    if pressed != CAPTURE_BUTTON {
        return Ok(None);
    }
    let index = option.checked_sub(FIRST_OPTION).and_then(|n| usize::try_from(n).ok());
    let selected = index.and_then(|n| candidates.into_iter().nth(n));
    selected.map(Selection).ok_or("No window was selected. Nothing was captured.").map(Some)
}

// This conversion runs on the WinRT capture thread immediately before
// creating the session. A stale HWND must not be accepted merely because
// it was valid when the consent dialog opened.
struct CaptureTarget(WindowIdentity);

impl TryInto<GraphicsCaptureItemType> for CaptureTarget {
    type Error = &'static str;

    fn try_into(self) -> Result<GraphicsCaptureItemType, Self::Error> {
        let window = Window::from_raw_hwnd(self.0.hwnd as *mut c_void);
        if identity(window).as_ref() != Some(&self.0) {
            return Err(CHANGED);
        }
        let target: GraphicsCaptureItemType = window.try_into().map_err(|_| NO_FRAME)?;
        if identity(window).as_ref() != Some(&self.0) || !matches!(target, GraphicsCaptureItemType::Window(_)) {
            return Err(CHANGED);
        }
        Ok(target)
    }
}

type FrameResult = Result<Vec<u8>, &'static str>;
struct SnapshotJob {
    selected: WindowIdentity,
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
        let result = if identity(window).as_ref() == Some(&self.0.selected) {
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
    let mut pixels = Vec::with_capacity(w as usize * h as usize * 4);
    for y in 0..h {
        for x in 0..w {
            let index = ((y * height / h) * width + x * width / w) as usize * 4;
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

/// Blocking, single-use. Always requests the OS border. Does not capture a
/// monitor or try to restore, activate or manipulate the selected application.
pub fn capture_once(selection: Selection, reservation: Reservation<'_>) -> FrameResult {
    let selected = selection.0;
    let window = Window::from_raw_hwnd(selected.hwnd as *mut c_void);
    if identity(window).as_ref() != Some(&selected) {
        return Err(CHANGED);
    }
    let (sender, receiver) = mpsc::sync_channel(1);
    let settings = Settings::new(
        CaptureTarget(selected.clone()),
        CursorCaptureSettings::WithoutCursor,
        DrawBorderSettings::WithBorder,
        SecondaryWindowSettings::Exclude,
        MinimumUpdateIntervalSettings::Default,
        DirtyRegionSettings::Default,
        ColorFormat::Rgba8,
        SnapshotJob { selected: selected.clone(), sender },
    );
    let capture = FirstFrame::start_free_threaded(settings).map_err(|_| NO_FRAME)?;
    let result = receiver.recv_timeout(Duration::from_secs(4)).unwrap_or(Err(NO_FRAME));
    if capture.stop().is_err() {
        // The capture library can return before joining its worker on error.
        // Discard any pixels and refuse further capture until process exit.
        reservation.shutdown_unconfirmed();
        return Err(RESTART_MESSAGE);
    }
    if identity(window).as_ref() != Some(&selected) {
        return Err(CHANGED);
    }
    result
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
