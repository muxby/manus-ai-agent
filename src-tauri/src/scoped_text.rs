//! A write-only capability for creating one new small UTF-8 .txt file.
//! No absolute paths, symlink traversal, or read/write/delete operations from an agent.
use cap_std::ambient_authority;
use crate::workspace_scope::consent_folder_path;
use cap_std::fs::{Dir, OpenOptions};
use same_file::Handle;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
#[cfg(unix)]
use cap_std::fs::OpenOptionsExt;

pub const MAX_TEXT_BYTES: usize = 4096;

pub fn native_message_text(text: String, gtk_printf_style: bool) -> String {
    // RFD 0.15's GTK3 backend passes the description to a printf-style GTK
    // entry point. Escape literal percent signs in untrusted target/text there
    // so it renders the exact prose; other native backends take literal text.
    if gtk_printf_style { text.replace('%', "%%") } else { text }
}

#[derive(Clone)]
pub struct Proposal {
    name: String,
    text: String,
}

impl Proposal {
    pub fn name(&self) -> &str { &self.name }
    pub fn text(&self) -> &str { &self.text }

    pub fn validate(name: String, text: String) -> Result<Self, &'static str> {
        let stem = name
            .strip_suffix(".txt")
            .filter(|stem| {
                !stem.is_empty() && stem.len() <= 60
                    && stem.as_bytes()[0].is_ascii_alphanumeric()
                    && stem.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
            })
            .ok_or("Use a simple .txt file name with up to 60 letters, numbers, hyphens, or underscores.")?;
        let upper = stem.to_ascii_uppercase();
        if matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN" | "CONOUT")
            || (upper.len() == 4 && (upper.starts_with("COM") || upper.starts_with("LPT"))
                && upper.as_bytes()[3].is_ascii_digit())
        {
            return Err("That file name is reserved by the operating system.");
        }
        if text.len() > MAX_TEXT_BYTES {
            return Err("New text files are limited to 4 KiB.");
        }
        if text.chars().any(|c| (c.is_control() && !matches!(c, '\r' | '\n' | '\t'))
            || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')) {
            return Err("The file contains unsupported control characters.");
        }
        Ok(Self { name, text })
    }
}

pub struct OutputDirectory {
    handle: Dir,
    identity: Handle,
    display_path: PathBuf,
}

impl OutputDirectory {
    // The only caller outside tests passes a path explicitly selected in the
    // OS chooser. Subsequent creation uses this exact open directory rather
    // than looking up an absolute path again.
    pub fn open_selected(path: &Path) -> io::Result<Self> {
        consent_folder_path(path).map_err(|reason| io::Error::new(io::ErrorKind::InvalidInput, reason))?;
        let display_path = path.canonicalize()?;
        consent_folder_path(&display_path).map_err(|reason| io::Error::new(io::ErrorKind::InvalidInput, reason))?;
        let handle = Dir::open_ambient_dir(&display_path, ambient_authority())?;
        let identity = Handle::from_file(handle.try_clone()?.into_std_file())?;
        Ok(Self { handle, identity, display_path })
    }

    pub fn display_path(&self) -> &Path { &self.display_path }

    pub fn create_new(&self, p: &Proposal) -> io::Result<usize> {
        // Reject a display path that now identifies another directory. The
        // create below still uses the retained native handle to close the race.
        if !Handle::from_path(&self.display_path).is_ok_and(|current| current == self.identity) {
            return Err(io::Error::new(io::ErrorKind::Interrupted, "Selected directory changed."));
        }
        let mut opts = OpenOptions::new();
        opts.create_new(true).write(true);
        #[cfg(unix)]
        opts.mode(0o600);
        let mut file = self.handle.open_with(&p.name, &opts)?;
        file.write_all(p.text.as_bytes())?;
        file.sync_all()?;
        Ok(p.text.len())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, io};
    use uuid::Uuid;

    struct TempRoot(PathBuf);
    impl TempRoot {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("manus-new-text-{}", Uuid::new_v4()));
            fs::create_dir(&dir).unwrap();
            Self(dir)
        }
    }
    impl Drop for TempRoot {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    fn note(name: &str, body: &str) -> Proposal {
        Proposal::validate(name.to_owned(), body.to_owned()).unwrap()
    }

    #[test]
    fn native_dialog_keeps_ordinary_percent_signs_literal() {
        let text = "Progress: 100%, output folder: drafts%2026";
        assert_eq!(native_message_text(text.into(), true), "Progress: 100%%, output folder: drafts%%2026");
        assert_eq!(native_message_text(text.into(), false), text);
    }

    #[test]
    fn preserves_exact_utf8_and_refuses_an_existing_name() {
        let tmp = TempRoot::new();
        let dir = OutputDirectory::open_selected(&tmp.0).unwrap();
        let text = "Café\nکراچی\n";
        assert_eq!(dir.create_new(&note("saved-note.txt", text)).unwrap(), text.len());
        assert!(dir.create_new(&note("saved-note.txt", "changed")).is_err());
        assert_eq!(fs::read_to_string(tmp.0.join("saved-note.txt")).unwrap(), text);
    }

    #[test]
    fn rejects_unsafe_or_non_text_names_and_oversized_utf8() {
        for name in ["../x.txt", "nested/file.txt", "nested\\file.txt", ".hidden.txt", "NUL.txt", "COM1.txt",
            "x.txt:stream", "x.exe", "a.b.txt", "/root.txt", "a.txt "] {
            assert!(Proposal::validate(name.into(), "safe".into()).is_err(), "{name}");
        }
        assert!(Proposal::validate("ok.txt".into(), "é".repeat(2049)).is_err());
        assert!(Proposal::validate("ok.txt".into(), "text\0".into()).is_err());
    }

    #[test]
    fn concurrent_exclusive_creates_never_clobber_the_winner() {
        let tmp = TempRoot::new();
        let dir = OutputDirectory::open_selected(&tmp.0).unwrap();
        let (first, second) = std::thread::scope(|scope| {
            let a = scope.spawn(|| dir.create_new(&note("race.txt", "first")));
            let b = scope.spawn(|| dir.create_new(&note("race.txt", "second")));
            (a.join().unwrap(), b.join().unwrap())
        });
        assert_ne!(first.is_ok(), second.is_ok());
        let expected = if first.is_ok() { "first" } else { "second" };
        assert_eq!(fs::read_to_string(tmp.0.join("race.txt")).unwrap(), expected);
    }

    #[cfg(unix)]
    #[test]
    fn an_ambiguous_selected_or_canonical_path_cannot_become_an_output_capability() {
        let tmp = TempRoot::new();
        let destination = tmp.0.join("drafts\u{202e}notes");
        let alias = tmp.0.join("ordinary-alias");
        fs::create_dir(&destination).unwrap();
        std::os::unix::fs::symlink(&destination, &alias).unwrap();
        for path in [&destination, &alias] {
            assert_eq!(OutputDirectory::open_selected(path).err().unwrap().kind(), io::ErrorKind::InvalidInput);
        }
        assert!(destination.read_dir().unwrap().next().is_none());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlink_target_and_uses_held_directory_after_path_replacement() {
        let tmp = TempRoot::new();
        let selected = tmp.0.join("selected");
        let alternative = tmp.0.join("alternative");
        let original = tmp.0.join("original");
        fs::create_dir(&selected).unwrap();
        fs::create_dir(&alternative).unwrap();
        let dir = OutputDirectory::open_selected(&selected).unwrap();
        let target = alternative.join("sentinel.txt");
        fs::write(&target, "unchanged").unwrap();
        std::os::unix::fs::symlink(&target, selected.join("link.txt")).unwrap();
        assert!(dir.create_new(&note("link.txt", "not allowed")).is_err());
        assert_eq!(fs::read_to_string(&target).unwrap(), "unchanged");
        fs::rename(&selected, &original).unwrap();
        std::os::unix::fs::symlink(&alternative, &selected).unwrap();
        assert_eq!(dir.create_new(&note("exact.txt", "bounded")).unwrap_err().kind(), io::ErrorKind::Interrupted);
        assert_eq!(fs::metadata(original.join("exact.txt")).unwrap_err().kind(), io::ErrorKind::NotFound);
        assert_eq!(fs::metadata(alternative.join("exact.txt")).unwrap_err().kind(), io::ErrorKind::NotFound);
    }
}
