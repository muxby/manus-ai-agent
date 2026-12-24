//! Native selection + confirmation barrier. A caller-entered starting location is navigation only.
use crate::{
    AgentState,
    scoped_text::{native_message_text, OutputDirectory, Proposal},
    workspace_origin::trusted_origin,
    workspace_scope::{consent_folder_path, consent_path, WorkspaceWriteScope},
    workspace_start_directory::browse_start_directory,
};
use serde::Serialize;
use std::sync::{Arc, Mutex, atomic::{AtomicBool, AtomicU64, Ordering}};
use tauri::{Manager, State, WebviewWindow};
use uuid::Uuid;

#[derive(Default)]
struct Shared {
    selection: Mutex<Option<Selection>>,
    dialog_open: AtomicBool,
    generation: AtomicU64,
}

struct Selection {
    id: String,
    session_id: String,
    directory: OutputDirectory,
}

#[derive(Default, Clone)]
pub struct WorkspaceOutputState(Arc<Shared>);

struct Dialog(WorkspaceOutputState);
impl Drop for Dialog {
    fn drop(&mut self) { self.0.0.dialog_open.store(false, Ordering::SeqCst); }
}

impl WorkspaceOutputState {
    fn dialog(&self) -> Result<Dialog, String> {
        self.0.dialog_open.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map_err(|_| "A workspace file dialog is already open.".to_owned())?;
        Ok(Dialog(self.clone()))
    }

    fn with_live_selection<T>(
        &self,
        agent: &AgentState,
        scope: &WorkspaceWriteScope<'_>,
        operation: impl FnOnce(&OutputDirectory) -> Result<T, String>,
    ) -> Result<T, String> {
        // Hold both the original run and selection through the checked
        // operation. The dialog itself is deliberately outside these locks.
        let runs = agent.runs.lock().map_err(|_| "Agent run state is unavailable.")?;
        let selected = self.0.selection.lock().map_err(|_| "Output folder unavailable.")?;
        let selection = selected.as_ref();
        scope.check(&runs, selection.map(|value| (value.id.as_str(), value.session_id.as_str())),
            self.0.generation.load(Ordering::SeqCst))?;
        operation(&selection.ok_or("Output folder access was revoked.")?.directory)
    }

    pub fn reset_window(&self) {
        if let Ok(mut selection) = self.0.selection.lock() {
            self.0.generation.fetch_add(1, Ordering::SeqCst);
            *selection = None;
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderSelection { id: String, target: String }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTextReceipt { created: bool, bytes: usize }

fn check_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Output folders are available only in the main window.".into());
    }
    let url = window.url().map_err(|_| "The Manus page could not be verified.")?;
    // Tauri uses an internal HTTP(s) alias on Windows and Android. Accept only
    // the exact scheme configured for this static main window, not both.
    let virtual_scheme = if cfg!(any(windows, target_os = "android")) {
        let config = window.config().app.windows.iter().find(|config| config.label == "main")
            .ok_or("The Manus window could not be verified.")?;
        Some(if config.use_https_scheme { "https" } else { "http" })
    } else {
        None
    };
    if !trusted_origin(url.scheme(), url.host_str(), url.port(),
        !url.username().is_empty() || url.password().is_some(),
        virtual_scheme, cfg!(debug_assertions) && tauri::is_dev()) {
        return Err("Output folders are available only from the local Manus page.".into());
    }
    Ok(())
}

fn check_prompt_window(window: &WebviewWindow) -> Result<(), String> {
    check_main(window)?;
    if !window.is_focused().unwrap_or(false) {
        return Err("Bring the Manus window to the front before opening a workspace file dialog.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn workspace_pick_output(
    window: WebviewWindow, state: State<'_, WorkspaceOutputState>, session_id: String,
    start_directory: Option<String>,
) -> Result<Option<FolderSelection>, String> {
    check_main(&window)?;
    if session_id.is_empty() || session_id.len() > 128 { return Err("Invalid session.".into()); }
    let state = WorkspaceOutputState::clone(state.inner());
    let dialog = state.dialog()?;
    let generation = state.0.generation.load(Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<FolderSelection>, String> {
        let _dialog = dialog;
        check_prompt_window(&window)?;
        {
            let mut selection = state.0.selection.lock().map_err(|_| "Output folder unavailable.")?;
            if state.0.generation.load(Ordering::SeqCst) != generation {
                return Err("The workspace changed before the folder picker opened.".into());
            }
            *selection = None;
        }
        // User-entered location merely opens a native picker there. It
        // never becomes a selection or file capability, even on cancellation.
        check_prompt_window(&window)?;
        let start = browse_start_directory(start_directory.as_deref())?;
        check_prompt_window(&window)?;
        if state.0.generation.load(Ordering::SeqCst) != generation {
            return Err("The workspace changed before the folder picker opened.".into());
        }
        let picker = rfd::FileDialog::new()
            .set_title("Choose a folder for new Manus text files")
            .set_parent(&window);
        let picker = match start {
            Some(path) => picker.set_directory(path),
            None => picker,
        };
        let picked = picker.pick_folder();
        let Some(path) = picked else { return Ok(None); };
        check_main(&window)?;
        let directory = OutputDirectory::open_selected(&path)
            .map_err(|error| if error.kind() == std::io::ErrorKind::InvalidInput {
                "Choose a shorter output folder with a valid Unicode path and no control or directional formatting characters."
            } else {
                "Could not open that output folder."
            })?;
        let result = FolderSelection {
            id: Uuid::new_v4().to_string(),
            target: consent_folder_path(directory.display_path())?.to_owned(),
        };
        let mut selection = state.0.selection.lock().map_err(|_| "Output folder unavailable.")?;
        if state.0.generation.load(Ordering::SeqCst) != generation {
            return Err("The workspace changed while the folder picker was open.".into());
        }
        *selection = Some(Selection { id: result.id.clone(), session_id, directory });
        Ok(Some(result))
    }).await.map_err(|_| "The folder picker did not finish.".to_owned())?
}

#[tauri::command]
pub fn workspace_revoke_output(
    window: WebviewWindow, state: State<'_, WorkspaceOutputState>, session_id: String, id: String,
) -> Result<(), String> {
    check_main(&window)?;
    let mut selected = state.0.selection.lock().map_err(|_| "Output folder unavailable.")?;
    if selected.as_ref().is_some_and(|selection| selection.id == id && selection.session_id == session_id) {
        *selected = None;
    }
    Ok(())
}

#[tauri::command]
pub async fn workspace_create_new_text(
    window: WebviewWindow, state: State<'_, WorkspaceOutputState>, session_id: String,
    run_id: String, id: String, name: String, text: String,
) -> Result<NewTextReceipt, String> {
    check_main(&window)?;
    let p = Proposal::validate(name, text)?;
    let generation = state.0.generation.load(Ordering::SeqCst);
    {
        let agent = window.state::<AgentState>();
        let runs = agent.runs.lock().map_err(|_| "Agent run state is unavailable.")?;
        if !runs.matches_session(&run_id, &session_id) {
            return Err("There is no running agent task for this selection.".into());
        }
    }
    let state = WorkspaceOutputState::clone(state.inner());
    let dialog = state.dialog()?;
    tauri::async_runtime::spawn_blocking(move || -> Result<NewTextReceipt, String> {
        let _dialog = dialog;
        let scope = WorkspaceWriteScope { run_id: &run_id, session_id: &session_id, selection_id: &id, generation };
        let agent = window.state::<AgentState>();

        // Defense in depth: in addition to the composer's full preview and
        // one-time approval, no native command commits without a native Yes.
        let mut chars = p.text().chars();
        let excerpt: String = chars.by_ref().take(600).collect();
        let suffix = if chars.next().is_some() { "\n[More text shown in Manus]" } else { "" };
        check_prompt_window(&window)?;
        let description = state.with_live_selection(&agent, &scope, |directory| {
            let destination = directory.display_path().join(p.name());
            let destination = consent_path(&destination)?;
            Ok(format!(
                "Create the new file below? Existing files cannot be overwritten.\n\n{destination}\n\n{} UTF-8 bytes\n\n{excerpt}{suffix}",
                p.text().len()
            ))
        })?;
        let answer = rfd::MessageDialog::new()
            .set_title("Confirm new text file in Manus")
            .set_description(native_message_text(description, cfg!(any(
                target_os = "linux", target_os = "freebsd", target_os = "openbsd",
                target_os = "dragonfly", target_os = "netbsd"
            ))))
            .set_level(rfd::MessageLevel::Warning)
            .set_buttons(rfd::MessageButtons::YesNo)
            .set_parent(&window)
            .show();
        if answer != rfd::MessageDialogResult::Yes {
            return Ok(NewTextReceipt { created: false, bytes: 0 });
        }

        check_main(&window)?;
        // Even if the already-open dialog remained after Stop, its Yes cannot
        // authorize a replacement run or race a completed disconnect/reload.
        let bytes = state.with_live_selection(&agent, &scope, |directory| {
            directory.create_new(&p).map_err(|err| {
                if err.kind() == std::io::ErrorKind::AlreadyExists {
                    "A file already exists with that name. It was not overwritten.".into()
                } else if err.kind() == std::io::ErrorKind::Interrupted {
                    "The selected output folder moved or is no longer available. Choose it again.".into()
                } else {
                    "Could not create the file. No existing file was overwritten; a new file may be incomplete.".into()
                }
            })
        })?;
        Ok(NewTextReceipt { created: true, bytes })
    }).await.map_err(|_| "The file confirmation did not finish.".to_owned())?
}
