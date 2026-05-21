


use tauri::AppHandle;
use tauri_plugin_updater::UpdaterExt;
use std::time::Duration;

pub fn spawn_update_checker(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        // Initial delay so we don't start checking right away and block startup
        tokio::time::sleep(Duration::from_secs(5)).await;

        loop {
            if let Err(e) = check_update(app.clone()).await {
                eprintln!("Failed to check for updates: {}", e);
            }
            // Check again every 4 hours
            tokio::time::sleep(Duration::from_secs(4 * 60 * 60)).await;
        }
    });
}

async fn check_update(app: AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let updater = app.updater()?;

    if let Some(update) = updater.check().await? {
        // In our setup, we handle the update UI manually via the frontend.
        // We emit an event to the frontend that an update is available.
        // The payload normally contains version info and release notes.
        app.emit_all("update-available", update)?;
    }

    Ok(())
}

