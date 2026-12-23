//! Local-only UI command. There are no IPC parameters for an HWND, list item,
//! filename, destination, or output action. Picking and granting happen in
//! the modal owned by the real, foreground Manus window.
use tauri::{ipc::Response, WebviewWindow};

#[cfg(any(windows, test))]
fn local_preview_url(url: &tauri::Url, dev: bool) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match (url.scheme(), url.host_str(), url.port()) {
        ("http" | "https", Some("tauri.localhost"), None) => true,
        ("tauri", Some("localhost"), None) => true,
        ("http", Some("127.0.0.1"), Some(1420)) => dev,
        _ => false,
    }
}

#[cfg(windows)]
fn trusted_preview_window(window: &WebviewWindow) -> bool {
    window.label() == "main"
        && window.url().is_ok_and(|url| local_preview_url(&url, cfg!(debug_assertions)))
}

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

        if !trusted_preview_window(&window) {
            return Err("Open the local window picker from the focused Manus window.".into());
        }
        let reservation = reserve_capture().map_err(str::to_owned)?;
        let owner = window.hwnd().map_err(|_| "The Manus window handle is unavailable.".to_owned())?.0 as isize;
        let (send, receive) = tokio::sync::oneshot::channel();
        window.run_on_main_thread(move || {
            // The native picker verifies the exact OS foreground owner here.
            // WebView2 can restore child focus without a new parent focus event.
            let selection = choose_once(owner, &reservation);
            let _ = send.send((reservation, selection));
        }).map_err(|_| "The Manus window is no longer available.".to_owned())?;
        let (reservation, selection) = receive.await.map_err(|_| "The picker closed without a result.".to_owned())?;
        let Some(selected) = selection.map_err(str::to_owned)? else {
            return Ok(Response::new(Vec::<u8>::new()));
        };
        let png = tokio::task::spawn_blocking(move || capture_once(selected, reservation))
            .await
            .map_err(|_| "Windows did not finish taking the snapshot.".to_owned())?
            .map_err(str::to_owned)?;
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
        let allowed = |input: &str, dev| local_preview_url(&tauri::Url::parse(input).unwrap(), dev);
        assert!(allowed("http://tauri.localhost/", false));
        assert!(allowed("https://tauri.localhost/index.html", false));
        assert!(allowed("tauri://localhost/", false));
        assert!(allowed("http://127.0.0.1:1420/", true));
        assert!(!allowed("http://127.0.0.1:1420/", false));
        assert!(!allowed("http://127.0.0.1:9000/", true));
        assert!(!allowed("https://tauri.localhost.example.org/", true));
        assert!(!allowed("https://example.org/", true));
    }
}
