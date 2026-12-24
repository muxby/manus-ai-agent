//! Local-only UI command. There are no IPC parameters for an HWND, list item,
//! filename, destination, or output action. Picking and granting happen in
//! the modal owned by the real, foreground Manus window.
use tauri::{ipc::Response, WebviewWindow};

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
pub async fn capture_native_window_preview(window: WebviewWindow) -> Result<Response, String> {
    #[cfg(windows)]
    {
        use manus_windows_window_preview::{capture_once, choose_once, reserve_capture};

        let binding = capture_binding(&window)
            .ok_or_else(|| "Open the local window picker from the focused Manus window.".to_owned())?;
        let reservation = reserve_capture().map_err(str::to_owned)?;
        let owner = binding.owner;
        let (send, receive) = tokio::sync::oneshot::channel();
        window.run_on_main_thread(move || {
            // The native picker verifies the exact OS foreground owner here.
            // WebView2 can restore child focus without a new parent focus event.
            let selection = choose_once(owner, &reservation);
            let _ = send.send((reservation, selection));
        }).map_err(|_| "The Manus window is no longer available.".to_owned())?;
        let (reservation, selection) = receive.await.map_err(|_| "The picker closed without a result.".to_owned())?;
        // A modal selection is only for the original local Manus WebView.
        // Recheck after consent and before the blocking capture is scheduled.
        if !binding.matches(capture_binding(&window)) {
            return Err(CONTEXT_CHANGED.into());
        }
        let Some(selected) = selection.map_err(str::to_owned)? else {
            return Ok(Response::new(Vec::<u8>::new()));
        };
        let capture_window = window.clone();
        let mut png = tokio::task::spawn_blocking(move || {
            // Recheck once more after the task queue, before opening WGC.
            if !binding.matches(capture_binding(&capture_window)) {
                return Err(CONTEXT_CHANGED);
            }
            capture_once(selected, reservation)
        })
            .await
            .map_err(|_| "Windows did not finish taking the snapshot.".to_owned())?
            .map_err(str::to_owned)?;
        // The app can navigate or close while WGC is running. Never return
        // pixels to a changed/unverifiable owner; clear our owned buffer.
        if !binding.matches(capture_binding(&window)) {
            png.fill(0);
            return Err(CONTEXT_CHANGED.into());
        }
        Ok(Response::new(png))
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        Err("Native window capture is available only on supported Windows installations.".into())
    }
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
}
