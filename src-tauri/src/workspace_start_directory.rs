//! An optional user-entered native picker *starting location*, never a grant.
//! Only metadata validation is done here: no directory enumeration, content
//! reads, output handles, provider requests, or persistent state.
use std::{fs, path::{Path, PathBuf}};

pub const MAX_START_DIRECTORY_UTF16: usize = 1024;
const MAX_COMPONENTS: usize = 64;
const INVALID_START: &str = "Use an existing ordinary absolute folder, or leave Browse from folder empty.";

fn unambiguous_text(value: &str) -> bool {
    value.encode_utf16().take(MAX_START_DIRECTORY_UTF16 + 1).count() <= MAX_START_DIRECTORY_UTF16
        && value.trim() == value
        && !value.chars().any(|c| c.is_control() || matches!(c,
            '\u{061c}' | '\u{200e}' | '\u{200f}' |
            '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
}

/// Validate path syntax without querying the filesystem. Windows paths must
/// be ordinary drive-rooted addresses; UNC, device/extended, drive-relative
/// and alternate-data-stream paths cannot be used as starting locations.
fn split_ordinary_path(value: &str, windows: bool) -> Option<(String, Vec<&str>)> {
    if value.is_empty() || !unambiguous_text(value) { return None; }
    let (root, suffix) = if windows {
        let bytes = value.as_bytes();
        if bytes.len() < 3 || !bytes[0].is_ascii_alphabetic() || bytes[1] != b':' ||
            !matches!(bytes[2], b'\\' | b'/') { return None; }
        (format!("{}:\\", char::from(bytes[0])), &value[3..])
    } else {
        if !value.starts_with('/') || value.starts_with("//") { return None; }
        ("/".to_owned(), &value[1..])
    };
    let separator = |c| c == '/' || (windows && c == '\\');
    let suffix = suffix.trim_end_matches(separator);
    let components = if suffix.is_empty() { Vec::new() } else { suffix.split(separator).collect::<Vec<_>>() };
    if components.len() > MAX_COMPONENTS ||
        components.iter().any(|part| part.is_empty() || matches!(*part, "." | "..")) { return None; }
    if windows && components.iter().any(|part| {
        let stem = part.split('.').next().unwrap_or("").trim_end_matches(' ').to_ascii_uppercase();
        let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
            || (stem.starts_with("COM") || stem.starts_with("LPT")) &&
                stem[3..].chars().count() == 1 &&
                stem[3..].chars().next().is_some_and(|c| c.is_ascii_digit() || matches!(c, '¹' | '²' | '³'));
        reserved || part.ends_with([' ', '.']) || part.chars().any(|c| matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|'))
    }) { return None; }
    Some((root, components))
}

#[cfg(windows)]
fn ordinary_drive(root: &Path) -> bool {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" { fn GetDriveTypeW(root_path_name: *const u16) -> u32; }
    let wide: Vec<u16> = root.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    // DRIVE_REMOVABLE, DRIVE_FIXED or DRIVE_RAMDISK only. In particular a
    // mapped remote drive letter must not trigger filesystem probes.
    // SAFETY: checked drive root, NUL-terminated UTF-16, live for this call.
    matches!(unsafe { GetDriveTypeW(wide.as_ptr()) }, 2 | 3 | 6)
}

#[cfg(not(windows))]
fn ordinary_drive(_: &Path) -> bool { true }

fn ordinary_directory(path: &Path) -> bool {
    let Ok(metadata) = fs::symlink_metadata(path) else { return false; };
    if !metadata.is_dir() || metadata.file_type().is_symlink() { return false; }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Also refuse junctions/mount points and any other reparse tag, not
        // just the subset represented by FileType::is_symlink.
        if metadata.file_attributes() & 0x400 != 0 { return false; }
    }
    true
}

/// None means the previous unchanged default picker location. The caller must
/// check trusted local/focused WebView before invoking this helper, and show
/// the actual native chooser afterwards. A returned path only suggests a
/// browse location; it is never a file read/write capability or selected path.
pub fn browse_start_directory(value: Option<&str>) -> Result<Option<PathBuf>, &'static str> {
    let Some(value) = value.filter(|value| !value.is_empty()) else { return Ok(None); };
    let (root, components) = split_ordinary_path(value, cfg!(windows)).ok_or(INVALID_START)?;
    let mut path = PathBuf::from(root);
    if !ordinary_drive(&path) || !ordinary_directory(&path) { return Err(INVALID_START); }
    // Test every prefix without following a symlink/reparse point. This
    // metadata check is advisory to the picker, not a race-free grant. The
    // selected folder still goes through the existing OS selection and
    // retained-directory/consent barriers even if the filesystem changes.
    for part in components {
        path.push(part);
        if !ordinary_directory(&path) { return Err(INVALID_START); }
    }
    Ok(Some(path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct TempDir(PathBuf);
    impl TempDir {
        fn new() -> Self {
            static SERIAL: AtomicU64 = AtomicU64::new(0);
            let parent = std::env::temp_dir();
            #[cfg(not(windows))]
            let parent = parent.canonicalize().unwrap();
            let path = parent.join(format!("manus-browse-{}-{}-{}", std::process::id(),
                std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos(),
                SERIAL.fetch_add(1, Ordering::Relaxed)));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TempDir { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }

    #[test]
    fn empty_location_preserves_default_chooser() {
        assert_eq!(browse_start_directory(None), Ok(None));
        assert_eq!(browse_start_directory(Some("")), Ok(None));
    }

    #[test]
    fn syntax_rejects_windows_nonordinary_paths_before_metadata() {
        for path in [
            r"C:relative", r"\foo", r"\\server\share\folder", r"\\?\C:\folder", r"\\.\C:\folder",
            r"C:\folder\..\other", r"C:\folder\.\other", r"C:\folder\\other", r"C:\folder:stream",
            r"C:\NUL", r"C:\CON.txt", r"C:\PRN .txt", r"C:\COM1", r"C:\LPT¹.txt", r"C:\CONOUT$",
            r"C:\ordinary.", r"C:\ordinary ", r"C:\folder\wild*", "C:\\bad\npath", "C:\\data\u{202e}dir",
        ] { assert!(split_ordinary_path(path, true).is_none(), "{path:?}"); }
        assert_eq!(split_ordinary_path(r"C:\Projects\100% Café", true), Some(("C:\\".to_owned(), vec!["Projects", "100% Café"])));
        assert!(split_ordinary_path("E:/Projects/کراچی", true).is_some());
        assert!(split_ordinary_path("C:\\", true).is_some());
    }

    #[test]
    fn syntax_rejects_unix_relative_traversal_controls_and_excessive_inputs() {
        for path in [
            "relative", "//server/dir", "/tmp/../dir", "/tmp/./dir", "/tmp//dir",
            "/tmp/bad\0dir", "/tmp/bad\u{2066}dir", "/tmp/bad\npath", "/tmp/dir ",
        ] { assert!(split_ordinary_path(path, false).is_none(), "{path:?}"); }
        assert!(split_ordinary_path(&format!("/{}", "🌿".repeat(512)), false).is_none());
        assert!(split_ordinary_path(&format!("/{}", "a/".repeat(65)), false).is_none());
        assert!(split_ordinary_path("/tmp/100% Café/کراچی", false).is_some());
    }

    #[test]
    fn only_existing_ordinary_directory_metadata_is_accepted() {
        let dir = TempDir::new();
        let child = dir.0.join("100% Café");
        fs::create_dir(&child).unwrap();
        let regular = dir.0.join("regular.txt");
        fs::write(&regular, b"untouched").unwrap();
        assert_eq!(browse_start_directory(child.to_str()), Ok(Some(child)));
        assert_eq!(browse_start_directory(regular.to_str()), Err(INVALID_START));
        assert_eq!(browse_start_directory(dir.0.join("missing").to_str()), Err(INVALID_START));
        assert_eq!(fs::read(&regular).unwrap(), b"untouched");
    }

    #[cfg(unix)]
    #[test]
    fn symlink_leaf_and_parent_are_rejected() {
        let dir = TempDir::new();
        let real = dir.0.join("real");
        let child = real.join("child");
        fs::create_dir(&real).unwrap();
        fs::create_dir(&child).unwrap();
        let alias = dir.0.join("alias");
        std::os::unix::fs::symlink(&real, &alias).unwrap();
        assert_eq!(browse_start_directory(alias.to_str()), Err(INVALID_START));
        assert_eq!(browse_start_directory(alias.join("child").to_str()), Err(INVALID_START));
    }
}
