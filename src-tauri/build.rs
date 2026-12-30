// Keep the declared application permissions identical to the registered native
// commands and the single local WebView capability. The build fails closed if
// the permission manifest cannot be generated or validated.
const APP_COMMANDS: &[&str] = &[
    "capture_native_window_preview",
    "native_window_preview_state",
    "review_native_window_control",
    "retire_native_window_control",
    "get_system_memory",
    "get_app_version",
    "open_external_url",
    "workspace_pick_output",
    "workspace_revoke_output",
    "workspace_create_new_text",
    "agent_start",
    "agent_abort",
    "is_agent_running",
    "emit_agent_event",
    "vault_set",
    "vault_has",
    "vault_get",
    "vault_delete",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(APP_COMMANDS)),
    )
    .expect("Tauri application permission manifest unavailable");
}
