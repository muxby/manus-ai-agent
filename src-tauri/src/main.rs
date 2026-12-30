
// Prevents additional console window on Windows in release
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agent_lifecycle;
mod credential_scope;
mod external_browser;
mod native_window_preview;
// Exercise the actual upstream mapping + Windows bitmap sampler on all hosted
// platforms' normal cargo test --bin manus-tauri run (no OS calls required).
#[cfg(test)]
#[path = "../windows-window-preview/src/freefall_mapping.rs"]
mod freefall_mapping;
#[cfg(test)]
#[path = "../windows-window-preview/src/freefall_sample.rs"]
mod freefall_sample;
mod safe_archive;
mod scoped_text;
mod workspace_origin;
mod workspace_output;
mod workspace_scope;

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
use chrono::{Datelike, Timelike};

// ─── Database State ───────────────────────────────────────────────────

struct DbState {
    conn: Mutex<Option<rusqlite::Connection>>,
}

// ─── Agent State ──────────────────────────────────────────────────────

struct AgentState {
    runs: Mutex<agent_lifecycle::RunGate>,
}

impl AgentState {
    fn new() -> Self {
        Self {
            runs: Mutex::new(agent_lifecycle::RunGate::default()),
        }
    }
}

#[derive(Serialize, Deserialize)]
struct QueryResult {
    columns: Vec<String>,
    rows: Vec<Vec<serde_json::Value>>,
}

// ─── Database Commands ──────────────────────────────────────────────

#[allow(dead_code)]
fn db_init(path: String, state: State<DbState>) -> Result<String, String> {
    let conn = rusqlite::Connection::open(&path).map_err(|e| e.to_string())?;

    conn.execute_batch("PRAGMA journal_mode=WAL;")
        .map_err(|e| e.to_string())?;

    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY,
            title TEXT,
            status TEXT DEFAULT 'idle',
            created_at INTEGER,
            updated_at INTEGER,
            model_id TEXT,
            total_tokens INTEGER DEFAULT 0,
            metadata TEXT
        );
        CREATE TABLE IF NOT EXISTS messages (
            id TEXT PRIMARY KEY,
            session_id TEXT REFERENCES sessions(id),
            role TEXT,
            content TEXT,
            created_at INTEGER,
            metadata TEXT
        );
        CREATE TABLE IF NOT EXISTS tool_calls (
            id TEXT PRIMARY KEY,
            session_id TEXT REFERENCES sessions(id),
            message_id TEXT,
            tool_name TEXT,
            input TEXT,
            output TEXT,
            status TEXT,
            started_at INTEGER,
            duration_ms INTEGER
        );
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT,
            updated_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS artifacts (
            id TEXT PRIMARY KEY,
            session_id TEXT REFERENCES sessions(id),
            filename TEXT,
            filepath TEXT,
            mime_type TEXT,
            size_bytes INTEGER,
            created_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS audit_logs (
            id TEXT PRIMARY KEY,
            session_id TEXT,
            timestamp INTEGER,
            event_type TEXT,
            actor TEXT,
            tool_name TEXT,
            success INTEGER,
            file_path TEXT,
            url TEXT,
            details TEXT
        );
        CREATE TABLE IF NOT EXISTS tool_permissions (
            id TEXT PRIMARY KEY,
            tool_category TEXT,
            granted INTEGER,
            granted_at INTEGER,
            scope TEXT
        );",
    )
    .map_err(|e| e.to_string())?;

    let mut guard = state.conn.lock().map_err(|e| e.to_string())?;
    *guard = Some(conn);

    Ok("Database initialized".to_string())
}

#[allow(dead_code)]
fn db_execute(query: String, state: State<DbState>) -> Result<QueryResult, String> {
    let guard = state.conn.lock().map_err(|e| e.to_string())?;
    let conn = guard.as_ref().ok_or("Database not initialized")?;

    let mut stmt = conn.prepare(&query).map_err(|e| e.to_string())?;
    let columns: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();

    let mut rows = Vec::new();
    let mut rows_iter = stmt.query([]).map_err(|e| e.to_string())?;
    while let Some(row) = rows_iter.next().map_err(|e| e.to_string())? {
        let mut values = Vec::new();
        for i in 0..columns.len() {
            let val: rusqlite::types::Value = row.get(i).map_err(|e| e.to_string())?;
            values.push(match val {
                rusqlite::types::Value::Null => serde_json::Value::Null,
                rusqlite::types::Value::Integer(i) => serde_json::json!(i),
                rusqlite::types::Value::Real(f) => serde_json::json!(f),
                rusqlite::types::Value::Text(s) => serde_json::json!(s),
                rusqlite::types::Value::Blob(b) => serde_json::json!(b),
            });
        }
        rows.push(values);
    }

    Ok(QueryResult { columns, rows })
}

#[allow(dead_code)]
fn query_database(query: String, state: State<DbState>) -> Result<String, String> {
    let result = db_execute(query, state)?;
    serde_json::to_string(&result).map_err(|e| e.to_string())
}

// ─── File System Commands ───────────────────────────────────────────

#[allow(dead_code)]
fn read_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("Failed to read {}: {}", path, e))
}

#[allow(dead_code)]
fn write_file(path: String, content: String) -> Result<(), String> {
    if let Some(parent) = std::path::Path::new(&path).parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, &content).map_err(|e| format!("Failed to write {}: {}", path, e))
}

#[allow(dead_code)]
fn list_directory(path: String) -> Result<Vec<String>, String> {
    let entries =
        std::fs::read_dir(&path).map_err(|e| format!("Failed to read directory {}: {}", path, e))?;

    let mut files: Vec<String> = entries
        .filter_map(|entry| {
            entry.ok().and_then(|e| e.file_name().into_string().ok())
        })
        .collect();

    files.sort();
    Ok(files)
}

// ─── File Archive Commands (zip) ────────────────────────────────────

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use walkdir::WalkDir;
use zip::write::FileOptions;
use zip::ZipWriter;

#[allow(dead_code)]
fn create_zip(source_paths: Vec<String>, output_path: String) -> Result<String, String> {
    let file = File::create(&output_path).map_err(|e| format!("Failed to create zip: {}", e))?;
    let mut zip = ZipWriter::new(file);

    let mut all_added = Vec::new();

    for source in &source_paths {
        let path = Path::new(source);
        if !path.exists() {
            return Err(format!("Source path does not exist: {}", source));
        }

        if path.is_file() {
            // Single file — archive it with its filename
            let mut f = File::open(path).map_err(|e| e.to_string())?;
            let mut buffer = Vec::new();
            f.read_to_end(&mut buffer).map_err(|e| e.to_string())?;

            let name = path.file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("file");

            zip.start_file(name, FileOptions::default())
                .map_err(|e| format!("Failed to add {}: {}", name, e))?;
            zip.write_all(&buffer).map_err(|e| e.to_string())?;
            all_added.push(source.clone());
        } else if path.is_dir() {
            // Directory — walk and archive each file with relative paths
            for entry in WalkDir::new(path).into_iter().filter_map(|e| e.ok()) {
                if entry.file_type().is_file() {
                    let file_path = entry.path();
                    // Use path itself as the base for relative paths
                    let relative = file_path.strip_prefix(path)
                        .unwrap_or(file_path);
                    let name = relative.to_string_lossy().replace('\\', "/");
                    if name.is_empty() {
                        continue; // skip the root dir itself
                    }

                    let mut f = File::open(file_path).map_err(|e| e.to_string())?;
                    let mut buffer = Vec::new();
                    f.read_to_end(&mut buffer).map_err(|e| e.to_string())?;

                    zip.start_file(&name, FileOptions::default())
                        .map_err(|e| format!("Failed to add {}: {}", name, e))?;
                    zip.write_all(&buffer).map_err(|e| e.to_string())?;
                    all_added.push(file_path.to_string_lossy().to_string());
                }
            }
        }
    }

    zip.finish().map_err(|e| format!("Failed to finalize zip: {}", e))?;

    let count = all_added.len();
    Ok(format!("Created {} with {} file(s) → {}", output_path, count, output_path))
}

#[allow(dead_code)]
fn extract_zip(zip_path: String, destination: String) -> Result<String, String> {
    let count = safe_archive::extract(Path::new(&zip_path), Path::new(&destination))?;
    Ok(format!("Extracted {} file(s) → {}", count, destination))
}

#[allow(dead_code)]
fn copy_items(sources: Vec<String>, destination: String) -> Result<String, String> {
    let dest = Path::new(&destination);
    if sources.len() > 1 && !dest.is_dir() {
        return Err(format!("Destination must be a directory when copying multiple items: {}", destination));
    }

    let mut copied = Vec::new();
    for source in &sources {
        let src = Path::new(source);
        if !src.exists() {
            return Err(format!("Source does not exist: {}", source));
        }

        let target = if src.is_dir() || sources.len() == 1 {
            let name = src.file_name().map(|n| dest.join(n)).unwrap_or(dest.to_path_buf());
            if src.is_dir() {
                copy_dir_recursive(src, &name).map_err(|e| e.to_string())?;
                name.to_string_lossy().to_string()
            } else {
                fs::copy(src, &name).map_err(|e| e.to_string())?;
                name.to_string_lossy().to_string()
            }
        } else {
            let name = dest.join(src.file_name().unwrap_or_default());
            fs::copy(src, &name).map_err(|e| e.to_string())?;
            name.to_string_lossy().to_string()
        };
        copied.push(target);
    }

    Ok(format!("Copied {} item(s): {}", copied.len(), copied.join("; ")))
}

fn copy_dir_recursive(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let src = entry.path();
        let dst = to.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&src, &dst)?;
        } else {
            fs::copy(&src, &dst)?;
        }
    }
    Ok(())
}

// ─── System Info / Memory Monitor ─────────────────────────────────

use sysinfo::System;

#[tauri::command]
fn get_system_memory() -> Result<String, String> {
    let mut sys = System::new();
    let pid = sysinfo::Pid::from_u32(std::process::id());
    sys.refresh_memory();
    sys.refresh_process(pid);

    #[derive(serde::Serialize)]
    struct MemInfo {
        total_mb: u64,
        used_mb: u64,
        available_mb: u64,
        usage_percent: f64,
        manus_rss_mb: u64,
    }

    let total = sys.total_memory() / (1024 * 1024);
    let used = sys.used_memory() / (1024 * 1024);
    let available = total.saturating_sub(used);
    let usage = if total > 0 { (used as f64 / total as f64) * 100.0 } else { 0.0 };

    // Never substitute a different PID or total system usage for this process.
    let manus_rss = sys.process(pid)
        .map(|process| process.memory() / (1024 * 1024))
        .ok_or_else(|| "Current process memory is unavailable".to_string())?;

    let info = MemInfo {
        total_mb: total,
        used_mb: used,
        available_mb: available,
        usage_percent: usage,
        manus_rss_mb: manus_rss,
    };

    serde_json::to_string(&info).map_err(|e| e.to_string())
}

// ─── Screenshot Capture ───────────────────────────────────────────

#[allow(dead_code)]
fn capture_screenshot() -> Result<String, String> {
    // Capture full screen using xcap or screenshots crate
    // For cross-platform safety, return a placeholder error on unsupported platforms
    #[cfg(target_os = "windows")]
    {
        // Use the Windows API via windows-rs or xcap for real capture
        // For now return an informative error
        Err("Screenshot capture on Windows requires xcap integration — configure in Cargo.toml".to_string())
    }
    #[cfg(target_os = "macos")]
    {
        Err("Screenshot capture on macOS requires xcap integration — configure in Cargo.toml".to_string())
    }
    #[cfg(target_os = "linux")]
    {
        Err("Screenshot capture on Linux requires xcap integration — configure in Cargo.toml".to_string())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err("Screenshot capture not supported on this platform".to_string())
    }
}

#[allow(dead_code)]
fn capture_window_screenshot(_window_id: Option<String>) -> Result<String, String> {
    // Capture a specific window by ID — useful for multi-monitor setups
    capture_screenshot()
}

// ─── File Metadata / Info ────────────────────────────────────────

use std::time::SystemTime;

#[allow(dead_code)]
fn get_file_info(path: String) -> Result<String, String> {
    let metadata = fs::metadata(&path).map_err(|e| format!("Cannot stat {}: {}", path, e))?;

    #[derive(serde::Serialize)]
    struct FileInfo {
        path: String,
        size_bytes: u64,
        is_dir: bool,
        is_file: bool,
        created: Option<u64>,
        modified: Option<u64>,
        accessed: Option<u64>,
        readonly: bool,
        permissions: String,
    }

    let created = metadata.created().ok().and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map(|d| d.as_secs());
    let modified = metadata.modified().ok().and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map(|d| d.as_secs());
    let accessed = metadata.accessed().ok().and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map(|d| d.as_secs());

    let permissions = if metadata.permissions().readonly() {
        "read-only".to_string()
    } else {
        "read-write".to_string()
    };

    let info = FileInfo {
        path: path.clone(),
        size_bytes: metadata.len(),
        is_dir: metadata.is_dir(),
        is_file: metadata.is_file(),
        created,
        modified,
        accessed,
        readonly: metadata.permissions().readonly(),
        permissions,
    };

    serde_json::to_string(&info).map_err(|e| e.to_string())
}

// ─── Directory Size ────────────────────────────────────────────────

#[allow(dead_code)]
fn get_directory_size(path: String) -> Result<String, String> {
    let mut total_size: u64 = 0;

    for entry in WalkDir::new(&path).into_iter().filter_map(|e| e.ok()) {
        if entry.file_type().is_file() {
            if let Ok(meta) = entry.metadata() {
                total_size += meta.len();
            }
        }
    }

    #[derive(serde::Serialize)]
    struct DirSize {
        path: String,
        size_bytes: u64,
        size_human: String,
    }

    let human = if total_size < 1024 {
        format!("{} B", total_size)
    } else if total_size < 1024 * 1024 {
        format!("{:.1} KB", total_size as f64 / 1024.0)
    } else if total_size < 1024 * 1024 * 1024 {
        format!("{:.1} MB", total_size as f64 / (1024.0 * 1024.0))
    } else {
        format!("{:.2} GB", total_size as f64 / (1024.0 * 1024.0 * 1024.0))
    };

    let result = DirSize { path, size_bytes: total_size, size_human: human };
    serde_json::to_string(&result).map_err(|e| e.to_string())
}

// ─── Batch File Operations ────────────────────────────────────────

#[allow(dead_code)]
fn batch_delete(paths: Vec<String>) -> Result<String, String> {
    let mut deleted = Vec::new();
    let mut errors = Vec::new();

    for path in &paths {
        let src = Path::new(path);
        let result = if src.is_dir() {
            fs::remove_dir_all(src)
        } else {
            fs::remove_file(src)
        };

        match result {
            Ok(()) => deleted.push(path.clone()),
            Err(e) => errors.push(format!("{}: {}", path, e)),
        }
    }

    if errors.is_empty() {
        Ok(format!("Deleted {} items: {}", deleted.len(), deleted.join("; ")))
    } else {
        Err(format!(
            "Deleted {}: {}. Errors on {}: {}",
            deleted.join("; "),
            deleted.len(),
            errors.len(),
            errors.join("; ")
        ))
    }
}

#[allow(dead_code)]
fn batch_rename(pairs: Vec<(String, String)>) -> Result<String, String> {
    let mut renamed = Vec::new();

    for (from, to) in pairs {
        let src = Path::new(&from);
        let dst = Path::new(&to);

        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }

        fs::rename(src, dst).map_err(|e| format!("rename {} → {}: {}", from, to, e))?;
        renamed.push(format!("{} → {}", from, to));
    }

    Ok(format!("Renamed {} item(s): {}", renamed.len(), renamed.join("; ")))
}

// ─── Process Info / Task Manager ──────────────────────────────────

#[allow(dead_code)]
fn get_running_processes() -> Result<String, String> {
    let mut sys = System::new_all();
    sys.refresh_processes();

    #[derive(serde::Serialize)]
    struct ProcessInfo {
        pid: u32,
        name: String,
        cpu_percent: f32,
        memory_mb: u64,
        status: String,
    }

    let processes: Vec<ProcessInfo> = sys.processes()
        .iter()
        .map(|(pid, process)| ProcessInfo {
            pid: pid.as_u32(),
            name: process.name().to_string(),
            cpu_percent: process.cpu_usage(),
            memory_mb: process.memory() / (1024 * 1024),
            status: format!("{:?}", process.status()),
        })
        .collect();

    serde_json::to_string(&processes).map_err(|e| e.to_string())
}

// ─── Disk Usage Per Drive ─────────────────────────────────────────

#[allow(dead_code)]
fn get_disk_usage() -> Result<String, String> {
    let mut sys = System::new_all();
    sys.refresh_memory();

    #[derive(serde::Serialize)]
    struct DiskInfo {
        mount_point: String,
        total_gb: f64,
        used_gb: f64,
        available_gb: f64,
        usage_percent: f64,
    }

    let disks = sysinfo::Disks::new_with_refreshed_list();
    let infos: Vec<DiskInfo> = disks.iter().map(|disk| {
        let total = disk.total_space() as f64 / (1024.0 * 1024.0 * 1024.0);
        let available = disk.available_space() as f64 / (1024.0 * 1024.0 * 1024.0);
        let used = total - available;
        let usage = if total > 0.0 { (used / total) * 100.0 } else { 0.0 };
        DiskInfo {
            mount_point: disk.mount_point().to_string_lossy().to_string(),
            total_gb: total,
            used_gb: used,
            available_gb: available,
            usage_percent: usage,
        }
    }).collect();

    serde_json::to_string(&infos).map_err(|e| e.to_string())
}

// ─── Download / HTTP File Fetch ──────────────────────────────────



#[allow(dead_code)]
async fn download_file(url: String, dest_path: String) -> Result<String, String> {
    let response = reqwest::get(&url).await.map_err(|e| format!("Download failed: {}", e))?;

    let dest = dest_path.clone();
    let mut file = File::create(&dest)
        .map_err(|e| format!("Failed to create {}: {}", dest, e))?;

    let stream = response.bytes_stream();
    use futures::StreamExt;
    tokio::pin!(stream);
    while let Some(item) = stream.next().await {
        let chunk = item.map_err(|e| format!("Chunk error: {}", e))?;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
    }

    let metadata = fs::metadata(&dest).map_err(|e| e.to_string())?;
    let size = metadata.len();

    Ok(format!("Downloaded {} bytes → {}", size, dest))
}

// ─── Process Management ──────────────────────────────────────────────

#[allow(dead_code)]
fn kill_process(pid: u32) -> Result<String, String> {
    let mut sys = System::new_all();
    sys.refresh_processes();

    let pid_obj = sysinfo::Pid::from_u32(pid);
    match sys.process(pid_obj) {
        Some(process) => {
            process.kill();
            Ok(format!("Process {} ({}) terminated", pid, process.name()))
        }
        None => Err(format!("No process found with PID {}", pid)),
    }
}

#[allow(dead_code)]
fn get_system_uptime() -> Result<String, String> {
    let _sys = System::new_all();
    let uptime_secs = System::uptime();

    let days = uptime_secs / 86400;
    let hours = (uptime_secs % 86400) / 3600;
    let mins = (uptime_secs % 3600) / 60;
    let secs = uptime_secs % 60;

    let human = if days > 0 {
        format!("{}d {}h {}m {}s", days, hours, mins, secs)
    } else if hours > 0 {
        format!("{}h {}m {}s", hours, mins, secs)
    } else if mins > 0 {
        format!("{}m {}s", mins, secs)
    } else {
        format!("{}s", secs)
    };

    #[derive(serde::Serialize)]
    struct UptimeInfo {
        uptime_seconds: u64,
        human: String,
    }
    let info = UptimeInfo { uptime_seconds: uptime_secs, human };
    serde_json::to_string(&info).map_err(|e| e.to_string())
}

#[allow(dead_code)]
fn get_env_vars() -> Result<String, String> {
    let vars: Vec<(String, String)> = std::env::vars().collect();
    #[derive(serde::Serialize)]
    struct EnvVar { key: String, value: String }
    let envs: Vec<EnvVar> = vars.into_iter().map(|(k, v)| EnvVar { key: k, value: v }).collect();
    serde_json::to_string(&envs).map_err(|e| e.to_string())
}

#[allow(dead_code)]
fn get_system_info() -> Result<String, String> {
    let mut sys = System::new_all();
    sys.refresh_memory();
    sys.refresh_all();

    #[derive(serde::Serialize)]
    struct SysInfo {
        os_name: String,
        os_version: String,
        kernel_version: String,
        hostname: String,
        cpu_count: usize,
        total_ram_mb: u64,
        cpu_usage_percent: f32,
        memory_usage_percent: f64,
        uptime_seconds: u64,
    }

    let info = SysInfo {
        os_name: System::name().unwrap_or_else(|| "unknown".to_string()),
        os_version: System::os_version().unwrap_or_else(|| "unknown".to_string()),
        kernel_version: System::kernel_version().unwrap_or_else(|| "unknown".to_string()),
        hostname: System::host_name().unwrap_or_else(|| "unknown".to_string()),
        cpu_count: sys.cpus().len(),
        total_ram_mb: sys.total_memory() / (1024 * 1024),
        cpu_usage_percent: sys.global_cpu_info().cpu_usage(),
        memory_usage_percent: if sys.total_memory() > 0 {
            (sys.used_memory() as f64 / sys.total_memory() as f64) * 100.0
        } else { 0.0 },
        uptime_seconds: System::uptime(),
    };

    serde_json::to_string(&info).map_err(|e| e.to_string())
}

// ─── System Commands ────────────────────────────────────────────────

#[tauri::command]
fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
fn open_external_url(window: tauri::WebviewWindow, url: String) -> Result<(), String> {
    let current = window.url().map_err(|_| "System browser request unavailable.")?;
    let virtual_scheme = if cfg!(any(windows, target_os = "android")) {
        let config = window.config().app.windows.iter().find(|config| config.label == "main")
            .ok_or("System browser request unavailable.")?;
        Some(if config.use_https_scheme { "https" } else { "http" })
    } else { None };
    if !external_browser::allow_invocation(window.label(),window.is_focused().unwrap_or(false),
        current.scheme(),current.host_str(),current.port(),
        !current.username().is_empty() || current.password().is_some(),virtual_scheme) {
        return Err("System browser request unavailable.".into());
    }
    let address = external_browser::canonical_http_address(&url)?;
    // Open the canonical HTTP(S) address in the default browser, not a path
    // or arbitrary registered protocol. An OS acknowledgement does not
    // confirm the external page loaded. Never echo raw URL/error details.
    open::that(address).map_err(|_| "System browser request failed.".into())
}

// ─── Agent Commands ──────────────────────────────────────────────────

#[tauri::command]
fn agent_start(
    app: AppHandle, state: State<'_, AgentState>, text: String, session_id: String, run_id: String,
) -> Result<(), String> {
    let mut runs = state.runs.lock().map_err(|_| "Agent run state is unavailable.")?;
    let run = runs.start(run_id, session_id)?;
    let publish = app.emit("agent:start", serde_json::json!({
        "text": text,
        "sessionId": &run.session_id,
        "runId": &run.id,
    }));
    if let Err(error) = publish {
        let id = run.id.clone();
        runs.finish(&id);
        return Err(error.to_string());
    }
    Ok(())
}

#[tauri::command]
fn agent_abort(app: AppHandle, state: State<'_, AgentState>, run_id: String) -> Result<(), String> {
    let mut runs = state.runs.lock().map_err(|_| "Agent run state is unavailable.")?;
    let Some(run) = runs.finish(&run_id) else { return Ok(()) };
    // The mutex keeps publication ordered with the next start. The receiving
    // frontend still checks both IDs, because delivery can lag behind enqueue.
    app.emit("agent:event", serde_json::json!({
        "type": "error",
        "message": "Agent was aborted by user.",
        "recoverable": true,
        "runId": run.id,
        "sessionId": run.session_id,
    })).map_err(|e| e.to_string())
}

#[tauri::command]
fn is_agent_running(state: State<'_, AgentState>, run_id: Option<String>) -> Result<bool, String> {
    let runs = state.runs.lock().map_err(|_| "Agent run state is unavailable.")?;
    Ok(runs.running(run_id.as_deref()))
}

// ─── Vault Commands (OS Keychain) ───────────────────────────────────

fn vault_error(error: keyring::Error) -> String {
    match error {
        keyring::Error::NoStorageAccess(_) => "vault_locked",
        _ => "vault_unavailable",
    }.to_string()
}

fn vault_entry(window: &tauri::WebviewWindow, provider: &str) -> Result<keyring::Entry, String> {
    let url = window.url().map_err(|_| "vault_unavailable")?;
    if !credential_scope::allow_window(window.label(), url.scheme(), url.host_str(), url.port(),
            !url.username().is_empty() || url.password().is_some()) {
        return Err("vault_unavailable".into());
    }
    let key = credential_scope::account(provider).ok_or("vault_unavailable")?;
    keyring::Entry::new(credential_scope::SERVICE, key).map_err(vault_error)
}

#[tauri::command]
async fn vault_set(window: tauri::WebviewWindow, provider: String, value: String) -> Result<(), String> {
    if !credential_scope::acceptable(&value) { return Err("vault_invalid".into()); }
    tauri::async_runtime::spawn_blocking(move || vault_entry(&window, &provider)?.set_password(&value).map_err(vault_error))
        .await.map_err(|_| "vault_unavailable")?
}

fn read_vault(entry: &keyring::Entry) -> Result<Option<String>, String> {
    match entry.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(vault_error(error)),
    }
}

#[tauri::command]
async fn vault_get(window: tauri::WebviewWindow, provider: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || read_vault(&vault_entry(&window, &provider)?))
        .await.map_err(|_| "vault_unavailable")?
}

#[tauri::command]
async fn vault_has(window: tauri::WebviewWindow, provider: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || read_vault(&vault_entry(&window, &provider)?)
        .map(|value| value.is_some_and(|key| !key.is_empty())))
        .await.map_err(|_| "vault_unavailable")?
}

#[tauri::command]
async fn vault_delete(window: tauri::WebviewWindow, provider: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || match vault_entry(&window, &provider)?.delete_password() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(vault_error(error)),
    }).await.map_err(|_| "vault_unavailable")?
}

// ─── Agent Event Emitter ─────────────────────────────────────────────

#[tauri::command]
fn emit_agent_event(
    app: AppHandle, state: State<'_, AgentState>, run_id: String, event: serde_json::Value,
) -> Result<(), String> {
    let mut runs = state.runs.lock().map_err(|_| "Agent run state is unavailable.")?;
    let Some(run) = runs.lookup(&run_id) else { return Ok(()) };
    let mut event = event.as_object().ok_or("Invalid agent event.")?.clone();
    let terminal = matches!(event.get("type").and_then(|t| t.as_str()), Some("final_answer" | "error"));
    // An in-flight event cannot assign itself to a different transcript.
    event.insert("runId".into(), serde_json::json!(&run.id));
    event.insert("sessionId".into(), serde_json::json!(&run.session_id));
    let publish = app.emit("agent:event", event).map_err(|e| e.to_string());
    if terminal { runs.finish(&run_id); }
    publish
}

// ─── Advanced File Operations ─────────────────────────────────────

use std::io::{BufReader, BufRead};

#[allow(dead_code)]
fn read_file_lines(path: String, start_line: Option<usize>, end_line: Option<usize>) -> Result<String, String> {
    let file = File::open(&path).map_err(|e| format!("Cannot open {}: {}", path, e))?;
    let reader = BufReader::new(file);
    let start = start_line.unwrap_or(0);
    let end = end_line.unwrap_or(usize::MAX);

    let lines: Vec<String> = reader
        .lines()
        .skip(start)
        .take(end.saturating_sub(start))
        .filter_map(|l| l.ok())
        .collect();

    let numbered: Vec<String> = lines
        .iter()
        .enumerate()
        .map(|(i, l)| format!("{:4}: {}", start + i + 1, l))
        .collect();

    Ok(numbered.join("\n"))
}

#[allow(dead_code)]
fn file_hash(path: String, algorithm: String) -> Result<String, String> {
    use std::io::Read;
    use sha2::Digest as Sha2Digest;
    use sha1::Digest as Sha1Digest;

    let mut file = File::open(&path).map_err(|e| format!("Cannot open {}: {}", path, e))?;
    let mut buffer = Vec::new();
    file.read_to_end(&mut buffer).map_err(|e| e.to_string())?;

    let hash = match algorithm.to_lowercase().as_str() {
        "md5" => {
            let d = md5::compute(&buffer);
            format!("{:x}", d)
        }
        "sha256" => {
            let d = <sha2::Sha256 as Sha2Digest>::digest(&buffer);
            format!("{:x}", d)
        }
        "sha1" => {
            let d = <sha1::Sha1 as Sha1Digest>::digest(&buffer);
            format!("{:x}", d)
        }
        _ => return Err(format!("Unsupported algorithm '{}'. Use md5, sha1, or sha256.", algorithm)),
    };

    Ok(format!("{}  {}", hash, path))
}

#[allow(dead_code)]
fn pretty_json(input: String) -> Result<String, String> {
    let value: serde_json::Value = serde_json::from_str(&input)
        .map_err(|e| format!("Invalid JSON: {}", e))?;
    serde_json::to_string_pretty(&value)
        .map_err(|e| format!("Formatting failed: {}", e))
}

#[allow(dead_code)]
fn validate_json(input: String) -> Result<String, String> {
    match serde_json::from_str::<serde_json::Value>(&input) {
        Ok(v) => Ok(format!("Valid JSON. Keys: {}", count_keys(&v))),
        Err(e) => Err(format!("Invalid JSON: {}", e)),
    }
}

fn count_keys(v: &serde_json::Value) -> usize {
    match v {
        serde_json::Value::Object(m) => m.len() + m.values().map(count_keys).sum::<usize>(),
        serde_json::Value::Array(a) => a.iter().map(count_keys).sum::<usize>(),
        _ => 0,
    }
}

#[allow(dead_code)]
fn regex_match(pattern: String, text: String, flags: Option<String>) -> Result<String, String> {
    let mut regex_pattern = pattern.clone();
    if flags.as_deref().unwrap_or("").contains('i') {
        regex_pattern = format!("(?i){}", pattern);
    }

    let re = regex::Regex::new(&regex_pattern)
        .map_err(|e| format!("Invalid regex: {}", e))?;

    let all_matches: Vec<String> = re.find_iter(&text)
        .map(|m| format!("'{}' at {}..{}", m.as_str(), m.start(), m.end()))
        .collect();

    if all_matches.is_empty() {
        Ok("No matches found.".to_string())
    } else {
        Ok(format!("{} match(es):\n{}", all_matches.len(), all_matches.join("\n")))
    }
}

#[allow(dead_code)]
fn generate_password(length: Option<usize>, include_special: Option<bool>) -> Result<String, String> {
    let len = length.unwrap_or(24).min(128);
    let special = include_special.unwrap_or(true);

    const LOWERCASE: &[u8] = b"abcdefghijklmnopqrstuvwxyz";
    const UPPERCASE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const DIGITS: &[u8] = b"0123456789";
    const SPECIAL: &[u8] = b"!@#$%^&*()-_=+[]{}|;:,.<>?";

    let mut charset: Vec<u8> = Vec::new();
    charset.extend_from_slice(LOWERCASE);
    charset.extend_from_slice(UPPERCASE);
    charset.extend_from_slice(DIGITS);
    if special { charset.extend_from_slice(SPECIAL); }

    let mut rng_state: u64 = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos() as u64;

    let mut password = String::new();
    for _ in 0..len {
        rng_state = rng_state.wrapping_mul(6364136223846793005).wrapping_add(1);
        let idx = (rng_state >> 33) as usize % charset.len();
        password.push(charset[idx] as char);
    }

    Ok(password)
}

#[allow(dead_code)]
fn generate_uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[allow(dead_code)]
async fn url_shorten(url: String) -> Result<String, String> {
    let tiny_url = format!("https://tinyurl.com/api-create.php?url={}", url);
    let response = reqwest::get(&tiny_url)
        .await
        .map_err(|e| format!("TinyURL request failed: {}", e))?;
    let body = response.text().await.map_err(|e| e.to_string())?;
    if body.starts_with("Error:") || body.starts_with("https://tinyurl.com/") == false && body.len() > 50 {
        Ok(body) // return whatever TinyURL sent, even if it's not short
    } else {
        Ok(body.trim().to_string())
    }
}

#[allow(dead_code)]
async fn url_expand(short_url: String) -> Result<String, String> {
    let client = reqwest::Client::new();
    let response = client.head(&short_url)
        .send()
        .await
        .map_err(|e| format!("Head request failed: {}", e))?;
    let final_url = response.url().to_string();
    Ok(final_url)
}

#[allow(dead_code)]
fn qr_generate(data: String, size: Option<u32>) -> Result<String, String> {
    let _size = size.unwrap_or(200).min(1000);
    let qr = qrcode::QrCode::new(data.as_bytes())
        .map_err(|e| format!("QR generation failed: {}", e))?;
    let image = qr.render::<char>()
        .quiet_zone(false)
        .module_dimensions(1, 1)
        .build();
    Ok(image)
}

#[allow(dead_code)]
fn text_hash(content: String, algorithm: String) -> Result<String, String> {
    use sha2::Digest as Sha2Digest;
    use sha1::Digest as Sha1Digest;
    match algorithm.to_lowercase().as_str() {
        "md5" => {
            let digest = md5::compute(content.as_bytes());
            Ok(format!("{:x}", digest))
        }
        "sha256" => {
            let digest = <sha2::Sha256 as Sha2Digest>::digest(content.as_bytes());
            Ok(format!("{:x}", digest))
        }
        "sha1" => {
            let digest = <sha1::Sha1 as Sha1Digest>::digest(content.as_bytes());
            Ok(format!("{:x}", digest))
        }
        _ => Err(format!("Unsupported algorithm '{}'. Use md5, sha1, or sha256.", algorithm)),
    }
}

#[allow(dead_code)]
fn base64_encode(content: String, url_safe: Option<bool>) -> Result<String, String> {
    let encoded = base64_encode_impl(content.as_bytes());
    if url_safe.unwrap_or(false) {
        Ok(encoded.replace('+', "-").replace('/', "_").replace('=', ""))
    } else {
        Ok(encoded)
    }
}

#[allow(dead_code)]
fn base64_decode(input: String) -> Result<String, String> {
    let padded = pad_base64(&input);
    base64_decode_impl(&padded)
}

fn base64_encode_impl(bytes: &[u8]) -> String {
    const CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut result = String::new();
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = chunk.get(1).copied().unwrap_or(0) as usize;
        let b2 = chunk.get(2).copied().unwrap_or(0) as usize;
        result.push(CHARS[b0 >> 2] as char);
        result.push(CHARS[((b0 & 0x03) << 4) | (b1 >> 4)] as char);
        if chunk.len() > 1 {
            result.push(CHARS[((b1 & 0x0f) << 2) | (b2 >> 6)] as char);
        } else {
            result.push('=');
        }
        if chunk.len() > 2 {
            result.push(CHARS[b2 & 0x3f] as char);
        } else {
            result.push('=');
        }
    }
    result
}

fn pad_base64(s: &str) -> String {
    let rem = s.len() % 4;
    if rem == 0 { s.to_string() } else { format!("{}{}", s, "=".repeat(4 - rem)) }
}

fn base64_decode_impl(input: &str) -> Result<String, String> {
    const DECODE: [i8; 128] = [
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,62,-1,-1,-1,63,
        52,53,54,55,56,57,58,59,60,61,-1,-1,-1,0,-1,-1,
        -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9,10,11,12,13,14,
        15,16,17,18,19,20,21,22,23,24,25,-1,-1,-1,-1,-1,
        -1,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,
        41,42,43,44,45,46,47,48,49,50,51,-1,-1,-1,-1,-1,
    ];
    let clean: String = input.chars().filter(|c| *c != '=').collect();
    let bytes = clean.as_bytes();
    let mut result = Vec::new();
    for chunk in bytes.chunks(4) {
        if chunk.len() < 4 { break; }
        let c0 = DECODE[chunk[0] as usize] as usize;
        let c1 = DECODE[chunk[1] as usize] as usize;
        let c2 = DECODE[chunk[2] as usize] as usize;
        let c3 = DECODE[chunk[3] as usize] as usize;
        result.push(((c0 << 2) | (c1 >> 4)) as u8);
        if c2 < 64 { result.push(((c1 & 0x0f) << 4 | c2 >> 2) as u8); }
        if c3 < 64 { result.push(((c2 & 0x03) << 6 | c3) as u8); }
    }
    String::from_utf8(result).map_err(|e| format!("Invalid base64: {}", e))
}

#[allow(dead_code)]
fn text_diff(text_a: String, text_b: String) -> Result<String, String> {
    use similar::{ChangeTag, TextDiff};

    let diff = TextDiff::from_lines(&text_a, &text_b);
    let mut output = Vec::new();
    for change in diff.iter_all_changes() {
        let sign = match change.tag() {
            ChangeTag::Delete => "-",
            ChangeTag::Insert => "+",
            ChangeTag::Equal  => " ",
        };
        output.push(format!("{}{}", sign, change));
    }
    Ok(output.join(""))
}

#[allow(dead_code)]
fn word_count(text: String) -> Result<String, String> {
    let lines = text.lines().count();
    let words: Vec<&str> = text.split_whitespace().collect();
    let chars = text.chars().count();
    let chars_no_space = text.split_whitespace().collect::<String>().len();

    Ok(format!(
        "Lines: {}\nWords: {}\nCharacters (with spaces): {}\nCharacters (no spaces): {}",
        lines, words.len(), chars, chars_no_space
    ))
}

#[allow(dead_code)]
fn cron_next_fire(cron_expr: String, count: Option<usize>) -> Result<String, String> {
    let count = count.unwrap_or(5);
    // Very basic cron parser: min hour day month dow
    // Does not handle advanced syntax like @yearly, L, W, etc.
    let parts: Vec<&str> = cron_expr.split_whitespace().collect();
    if parts.len() != 5 {
        return Err("Cron must have exactly 5 fields: minute hour day month weekday".to_string());
    }

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;

    let mut results = Vec::new();
    let mut t = now;
    for _ in 0..count * 100 {
        t += 60; // advance by 1 minute
        if cron_matches(&parts, t) {
            let dt = chrono::DateTime::from_timestamp(t, 0)
                .map(|d| d.format("%Y-%m-%d %H:%M").to_string())
                .unwrap_or_else(|| format!("ts={}", t));
            results.push(dt);
            if results.len() >= count { break; }
        }
    }

    if results.is_empty() {
        Ok("No upcoming matches found within the next 100 minutes.".to_string())
    } else {
        Ok(format!("Next {} fire time(s):\n{}", results.len(), results.join("\n")))
    }
}

fn cron_matches(parts: &[&str], timestamp: i64) -> bool {
    let dt = match chrono::DateTime::from_timestamp(timestamp, 0) {
        Some(d) => d.naive_utc(),
        None => return false,
    };
    let min = dt.minute() as i64;
    let hour = dt.hour() as i64;
    let day = dt.day() as i64;
    let month = dt.month() as i64;
    let dow = dt.weekday().num_days_from_sunday() as i64;

    field_matches(parts[0], min) &&
    field_matches(parts[1], hour) &&
    field_matches(parts[2], day) &&
    field_matches(parts[3], month) &&
    field_matches(parts[4], dow)
}

fn field_matches(field: &str, value: i64) -> bool {
    if field == "*" { return true; }
    for part in field.split(',') {
        if part.contains('/') {
            let range_step: Vec<&str> = part.split('/').collect();
            let range = range_step[0];
            let step: i64 = range_step[1].parse().unwrap_or(1);
            let start: i64 = if range == "*" { 0 } else { range.parse().unwrap_or(0) };
            if value >= start && (value - start) % step == 0 { return true; }
        } else if part.contains('-') {
            let bounds: Vec<&str> = part.split('-').collect();
            let lo: i64 = bounds[0].parse().unwrap_or(0);
            let hi: i64 = bounds[1].parse().unwrap_or(0);
            if value >= lo && value <= hi { return true; }
        } else {
            if let Ok(v) = part.parse::<i64>() {
                if v == value { return true; }
            }
        }
    }
    false
}

#[allow(dead_code)]
fn timezone_convert(utc_timestamp: i64, _from_tz: String, to_tz: String) -> Result<String, String> {
    let dt = chrono::DateTime::from_timestamp(utc_timestamp, 0)
        .ok_or("Invalid timestamp")?;
    let converted = dt.format("%Y-%m-%d %H:%M:%S %Z").to_string();
    Ok(format!(
        "UTC: {}\nTime in '{}': {}",
        utc_timestamp,
        to_tz,
        converted
    ))
}

#[allow(dead_code)]
fn color_convert(color: String, target_format: String) -> Result<String, String> {
    // Parse hex, rgb, or hsl input
    let (r, g, b) = parse_color(&color)?;

    match target_format.to_lowercase().as_str() {
        "hex" => Ok(format!("#{:02X}{:02X}{:02X}", r, g, b)),
        "rgb" => Ok(format!("rgb({}, {}, {})", r, g, b)),
        "hsl" => {
            let (h, s, l) = rgb_to_hsl(r, g, b);
            Ok(format!("hsl({:.0}, {:.0}%, {:.0}%)", h, s, l))
        }
        "hsv" => {
            let (h, s, v) = rgb_to_hsv(r, g, b);
            Ok(format!("hsv({:.0}, {:.0}%, {:.0}%)", h, s, v))
        }
        _ => Err(format!("Unknown format '{}'. Use hex, rgb, hsl, or hsv.", target_format)),
    }
}

fn parse_color(input: &str) -> Result<(u8, u8, u8), String> {
    let s = input.trim();
    if s.starts_with('#') {
        let hex = s.trim_start_matches('#');
        let hex = if hex.len() == 3 {
            format!("{}{}{}{}{}{}",
                &hex[0..1], &hex[0..1],
                &hex[1..2], &hex[1..2],
                &hex[2..3], &hex[2..3])
        } else { hex.to_string() };
        let r = u8::from_str_radix(&hex[0..2], 16).map_err(|_| "Invalid hex")?;
        let g = u8::from_str_radix(&hex[2..4], 16).map_err(|_| "Invalid hex")?;
        let b = u8::from_str_radix(&hex[4..6], 16).map_err(|_| "Invalid hex")?;
        Ok((r, g, b))
    } else if s.starts_with("rgb") {
        let nums: Vec<u8> = s.split(|c: char| !c.is_ascii_digit() && c != '-')
            .filter(|s| !s.is_empty())
            .map(|s| s.parse().unwrap_or(0))
            .collect();
        if nums.len() >= 3 { Ok((nums[0], nums[1], nums[2])) }
        else { Err("Invalid RGB".to_string()) }
    } else if s.starts_with("hsl") {
        let nums: Vec<f64> = s.split(|c: char| !c.is_ascii_digit() && c != '-')
            .filter(|s| !s.is_empty())
            .map(|s| s.parse().unwrap_or(0.0))
            .collect();
        if nums.len() >= 3 { hsl_to_rgb(nums[0], nums[1], nums[2]) }
        else { Err("Invalid HSL".to_string()) }
    } else {
        Err("Color format not recognized. Use #hex, rgb(), or hsl().".to_string())
    }
}

fn rgb_to_hsl(r: u8, g: u8, b: u8) -> (f64, f64, f64) {
    let r = r as f64 / 255.0;
    let g = g as f64 / 255.0;
    let b = b as f64 / 255.0;
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) / 2.0;
    if (max - min).abs() < 0.001 { return (0.0, 0.0, l * 100.0); }
    let d = max - min;
    let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
    let h = if (max - r).abs() < 0.001 {
        ((g - b) / d + if g < b { 6.0 } else { 0.0 }) / 6.0
    } else if (max - g).abs() < 0.001 {
        ((b - r) / d + 2.0) / 6.0
    } else {
        ((r - g) / d + 4.0) / 6.0
    };
    (h * 360.0, s * 100.0, l * 100.0)
}

fn rgb_to_hsv(r: u8, g: u8, b: u8) -> (f64, f64, f64) {
    let r = r as f64 / 255.0;
    let g = g as f64 / 255.0;
    let b = b as f64 / 255.0;
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let d = max - min;
    let s = if max.abs() < 0.001 { 0.0 } else { d / max };
    let v = max;
    let h = if d.abs() < 0.001 { 0.0 }
        else if (max - r).abs() < 0.001 { ((g - b) / d + if g < b { 6.0 } else { 0.0 }) / 6.0 }
        else if (max - g).abs() < 0.001 { ((b - r) / d + 2.0) / 6.0 }
        else { ((r - g) / d + 4.0) / 6.0 };
    (h * 360.0, s * 100.0, v * 100.0)
}

fn hsl_to_rgb(h: f64, s: f64, l: f64) -> Result<(u8, u8, u8), String> {
    let h = h / 360.0;
    let s = s / 100.0;
    let l = l / 100.0;
    if s.abs() < 0.001 { let v = (l * 255.0) as u8; return Ok((v, v, v)); }
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    let r = hue_to_rgb(p, q, h + 1.0/3.0);
    let g = hue_to_rgb(p, q, h);
    let b = hue_to_rgb(p, q, h - 1.0/3.0);
    Ok((r, g, b))
}

fn hue_to_rgb(p: f64, q: f64, mut t: f64) -> u8 {
    if t < 0.0 { t += 1.0; }
    if t > 1.0 { t -= 1.0; }
    if t < 1.0/6.0 { return (255.0 * (p + (q - p) * 6.0 * t)) as u8; }
    if t < 1.0/2.0 { return (255.0 * q) as u8; }
    if t < 2.0/3.0 { return (255.0 * (p + (q - p) * (2.0/3.0 - t) * 6.0)) as u8; }
    (255.0 * p) as u8
}

#[allow(dead_code)]
fn json_schema_validate(schema_str: String, data_str: String) -> Result<String, String> {
    let schema: serde_json::Value = serde_json::from_str(&schema_str)
        .map_err(|e| format!("Invalid schema JSON: {}", e))?;
    let data: serde_json::Value = serde_json::from_str(&data_str)
        .map_err(|e| format!("Invalid data JSON: {}", e))?;
    // Basic structural validation
    if let (Some(s_type), Some(_d_type)) = (schema.get("type"), data.is_object().then_some("object")) {
        if s_type == "object" && !data.is_object() {
            return Err("Data is not an object".to_string());
        }
    }
    let schema_keys = schema.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()).unwrap_or_default();
    let data_keys = data.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()).unwrap_or_default();
    let missing: Vec<&str> = schema_keys.iter()
        .filter(|k| !data_keys.contains(k))
        .map(|k| k.as_str())
        .collect();
    if missing.is_empty() {
        Ok("Valid — data matches schema structure.".to_string())
    } else {
        Err(format!("Missing fields in data: {}", missing.join(", ")))
    }
}

#[allow(dead_code)]
fn url_parse(url_str: String) -> Result<String, String> {
    let url = url::Url::parse(&url_str)
        .map_err(|e| format!("Invalid URL: {}", e))?;
    Ok(format!(
        "Scheme:   {}\nHost:     {:?}\nPort:     {:?}\nPath:     {}\nQuery:    {:?}\nFragment: {:?}",
        url.scheme(),
        url.host(),
        url.port(),
        url.path(),
        url.query(),
        url.fragment()
    ))
}

#[allow(dead_code)]
fn slugify(text: String) -> String {
    let s = text.to_lowercase();
    let slug: String = s.chars()
        .map(|c| if c.is_alphanumeric() || c == ' ' || c == '-' { c } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    slug
}

#[allow(dead_code)]
fn generate_random_int(min_val: Option<i64>, max_val: Option<i64>) -> Result<i64, String> {
    let min = min_val.unwrap_or(0);
    let max = max_val.unwrap_or(i64::MAX);
    if min > max { return Err("min must be <= max".to_string()); }
    let range = (max - min + 1) as u64;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH).unwrap()
        .subsec_nanos() as u64;
    let value = min + (nanos % range) as i64;
    Ok(value)
}

#[allow(dead_code)]
fn generate_random_float(min_val: Option<f64>, max_val: Option<f64>) -> Result<f64, String> {
    use std::time::SystemTime;
    let min = min_val.unwrap_or(0.0);
    let max = max_val.unwrap_or(1.0);
    if min > max { return Err("min must be <= max".to_string()); }
    let nanos = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap().subsec_nanos() as f64;
    let normalized = nanos / u32::MAX as f64;
    Ok(min + normalized * (max - min))
}

#[allow(dead_code)]
fn detect_language(text: String) -> Result<String, String> {
    // Simple frequency-based language detection for English, Spanish, French, German
    let lower = text.to_lowercase();
    let mut scores: Vec<(&str, i32)> = vec![
        ("English", 0), ("Spanish", 0), ("French", 0), ("German", 0),
    ];

    let patterns: Vec<(&str, &[(&str, i32)])> = vec![
        ("English", &[
            (" the ", 3), (" and ", 3), (" of ", 3), (" to ", 3), (" is ", 2),
            (" in ", 2), (" that ", 2), (" it ", 2), (" for ", 2),
        ]),
        ("Spanish", &[
            (" el ", 3), (" la ", 3), (" de ", 3), (" que ", 3), (" en ", 2),
            (" y ", 2), (" por ", 2), (" con ", 2), (" los ", 2),
        ]),
        ("French", &[
            (" le ", 3), (" la ", 3), (" de ", 3), (" et ", 3), (" un ", 2),
            (" une ", 2), (" est ", 2), (" pour ", 2), (" dans ", 2),
        ]),
        ("German", &[
            (" der ", 3), (" die ", 3), (" und ", 3), (" das ", 3), (" in ", 2),
            (" ist ", 2), (" mit ", 2), (" nicht ", 2), (" von ", 2),
        ]),
    ];

    for (lang, patterns) in patterns {
        let score = patterns.iter()
            .filter(|(pat, _)| lower.contains(*pat))
            .map(|(_, w)| w)
            .sum::<i32>();
        if let Some(s) = scores.iter_mut().find(|(l, _)| *l == lang) {
            s.1 = score;
        }
    }

    scores.sort_by(|a, b| b.1.cmp(&a.1));
    let top = &scores[0];
    if top.1 == 0 {
        Ok("Unknown (insufficient text for detection)".to_string())
    } else {
        Ok(format!("{} (confidence score: {})", top.0, top.1))
    }
}

#[allow(dead_code)]
fn html_to_text(html: String) -> Result<String, String> {
    let text = html
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&copy;", "(c)")
        .replace("&reg;", "(r)")
        .replace("&trade;", "(tm)")
        .replace("&hellip;", "...")
        .replace("<script", "").replace("</script>", "")
        .replace("<style", "").replace("</style>", "")
        .replace("<nav", "").replace("</nav>", "")
        .replace("<header", "").replace("</header>", "")
        .replace("<footer", "").replace("</footer>", "")
        .replace(">", " ")
        .replace("<", " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace(" . ", ". ")
        .replace(" , ", ", ")
        .replace(" : ", ": ")
        .trim()
        .to_string();
    Ok(text)
}

#[allow(dead_code)]
fn text_truncate(text: String, max_length: usize, suffix: Option<String>) -> Result<String, String> {
    let suffix = suffix.unwrap_or_else(|| "...".to_string());
    if text.chars().count() <= max_length {
        return Ok(text);
    }
    let truncated: String = text.chars().take(max_length - suffix.chars().count()).collect();
    Ok(format!("{}{}", truncated, suffix))
}

#[allow(dead_code)]
fn number_base_convert(input: String, from_base: u32, to_base: u32) -> Result<String, String> {
    let value = u64::from_str_radix(&input.replace("0x", "").replace("0b", "").replace("0o", ""), from_base)
        .map_err(|_| format!("Cannot parse '{}' as base {}", input, from_base))?;
    if to_base == 16 {
        Ok(format!("0x{:x}", value))
    } else if to_base == 10 {
        Ok(value.to_string())
    } else if to_base == 2 {
        Ok(format!("0b{:b}", value))
    } else if to_base == 8 {
        Ok(format!("0o{:o}", value))
    } else {
        Ok(value.to_string())
    }
}

// ─── Cursor / Mouse / Keyboard Commands (enigo) ──────────────────────

use enigo::{
    Enigo, Key, Settings, Keyboard, Mouse, Direction, Button, Axis, Coordinate,
};

#[allow(dead_code)]
fn mouse_move(x: i32, y: i32) -> Result<(), String> {
    let mut enigo = Enigo::new(&Settings::default())
        .map_err(|e| e.to_string())?;
    enigo.move_mouse(x, y, Coordinate::Abs)
        .map_err(|e| e.to_string())
}

#[allow(dead_code)]
fn mouse_click(button: String) -> Result<(), String> {
    let mut enigo = Enigo::new(&Settings::default()).map_err(|e| e.to_string())?;
    let btn = match button.as_str() {
        "left"  => Button::Left,
        "right" => Button::Right,
        "middle"=> Button::Middle,
        _ => return Err(format!("Unknown button: {}", button)),
    };
    enigo.button(btn, Direction::Click).map_err(|e| e.to_string())
}

#[allow(dead_code)]
fn mouse_scroll(clicks: i32, direction: String) -> Result<(), String> {
    let mut enigo = Enigo::new(&Settings::default()).map_err(|e| e.to_string())?;
    let length = match direction.as_str() {
        "up" => clicks,
        "down" => -clicks,
        _ => return Err(format!("Unknown direction: {}", direction)),
    };
    enigo.scroll(length, Axis::Vertical).map_err(|e| e.to_string())
}

#[allow(dead_code)]
fn keyboard_type(text: String) -> Result<(), String> {
    let mut enigo = Enigo::new(&Settings::default())
        .map_err(|e| e.to_string())?;
    enigo.text(&text)
        .map_err(|e| e.to_string())
}

#[allow(dead_code)]
fn keyboard_shortcut(
    key: String,
    modifiers: Vec<String>,
) -> Result<(), String> {
    let mut enigo = Enigo::new(&Settings::default()).map_err(|e| e.to_string())?;
    for m in &modifiers {
        let mk = match m.as_str() {
            "ctrl" | "control" => Key::Control,
            "shift"           => Key::Shift,
            "alt"             => Key::Alt,
            "meta" | "cmd"    => Key::Meta,
            _ => return Err(format!("Unknown modifier: {}", m)),
        };
        enigo.key(mk, Direction::Press).map_err(|e| e.to_string())?;
    }
    let first_char = key.chars().next().unwrap_or('\0');
    let k = match key.as_str() {
        k if k.len() == 1 && first_char.is_ascii_alphabetic() => Key::Unicode(first_char),
        k if k.len() == 1 && first_char.is_ascii_digit() => Key::Unicode(first_char),
        "space" => Key::Unicode(' '),
        "enter" | "return" => Key::Return,
        "tab" => Key::Tab,
        "escape" | "esc" => Key::Escape,
        "backspace" => Key::Backspace,
        "delete" => Key::Delete,
        "up" => Key::UpArrow,
        "down" => Key::DownArrow,
        "left" => Key::LeftArrow,
        "right" => Key::RightArrow,
        "home" => Key::Home,
        "end" => Key::End,
        "pageup" => Key::PageUp,
        "pagedown" => Key::PageDown,
        "f1" => Key::F1,
        "f2" => Key::F2,
        "f3" => Key::F3,
        "f4" => Key::F4,
        "f5" => Key::F5,
        "f6" => Key::F6,
        "f7" => Key::F7,
        "f8" => Key::F8,
        "f9" => Key::F9,
        "f10" => Key::F10,
        "f11" => Key::F11,
        "f12" => Key::F12,
        other => {
            if other.len() == 1 {
                Key::Unicode(other.chars().next().unwrap())
            } else {
                return Err(format!("Unknown key: {}", key));
            }
        }
    };
    enigo.key(k, Direction::Click).map_err(|e| e.to_string())?;
    for m in modifiers.iter().rev() {
        let mk = match m.as_str() {
            "ctrl" | "control" => Key::Control,
            "shift"           => Key::Shift,
            "alt"             => Key::Alt,
            "meta" | "cmd"    => Key::Meta,
            _ => continue,
        };
        enigo.key(mk, Direction::Release).map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ─── Main ───────────────────────────────────────────────────────────

fn main() {
    tauri::Builder::default()
        .manage(DbState {
            conn: Mutex::new(None),
        })
        .manage(AgentState::new())
        .manage(workspace_output::WorkspaceOutputState::default())
        .manage(native_window_preview::PreviewControlState::default())
        .on_window_event(|window, event| {
            if window.label() == "main" {
                let closes = matches!(event, tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed);
                // Focus loss to our native consent modal is expected. Only
                // observed hidden/minimized state (or close) retires a lease.
                let visibility_event = matches!(event, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(false));
                if closes || visibility_event && (window.is_visible().ok() != Some(true)
                    || window.is_minimized().ok() != Some(false)) {
                    window.state::<native_window_preview::PreviewControlState>().retire_document();
                }
            }
        })
        .on_page_load(|window, payload| {
            if window.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
                window.state::<native_window_preview::PreviewControlState>().retire_document();
                let agent = window.state::<AgentState>();
                let output = window.state::<workspace_output::WorkspaceOutputState>();
                let Ok(mut runs) = agent.runs.lock() else {
                    output.reset_window();
                    return;
                };
                // The old renderer cannot complete its run after navigation.
                // Keep run -> output lock ordering identical to a native
                // write's final commit; admit no replacement run mid-reset.
                let _ = runs.reset_for_document_load();
                output.reset_window();
            }
        })
        // Least-privilege desktop IPC: every exposed command has a current,
        // intentional consumer. Legacy OS-wide file, desktop/Enigo, SQL,
        // process, download, and native duplicate utility implementations stay
        // internal until an independently reviewed scoped feature needs them.
        // Renderer-only ToolRegistry and UI approvals are not the OS boundary.
        .invoke_handler(tauri::generate_handler![
            native_window_preview::capture_native_window_preview,
            native_window_preview::native_window_preview_state,
            native_window_preview::review_native_window_control,
            native_window_preview::retire_native_window_control,
            get_system_memory,
            get_app_version,
            open_external_url,
            workspace_output::workspace_pick_output,
            workspace_output::workspace_revoke_output,
            workspace_output::workspace_create_new_text,
            agent_start,
            agent_abort,
            is_agent_running,
            emit_agent_event,
            vault_set,
            vault_has,
            vault_get,
            vault_delete,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
