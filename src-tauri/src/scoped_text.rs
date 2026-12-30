//! A write-only capability for creating one new small UTF-8 .txt file.
//! No absolute paths, symlink traversal, or read/write/delete operations from an agent.
use cap_std::ambient_authority;
use crate::workspace_scope::consent_folder_path;
use cap_std::fs::Dir;
#[cfg(not(target_os = "linux"))]
use cap_std::fs::OpenOptions;
use same_file::Handle;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::{collections::BTreeSet, sync::{Arc, Mutex}};
#[cfg(all(unix, not(target_os = "linux")))]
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
    reservations: Arc<Mutex<BTreeSet<String>>>,
}

// Move-only, scoped to one selected native directory and the immutable
// proposal. No filesystem lookup/writes before the user's native consent.
pub struct NewTextReservation {
    key: String,
    reservations: Arc<Mutex<BTreeSet<String>>>,
    proposal: Proposal,
}

impl Drop for NewTextReservation {
    fn drop(&mut self) {
        if let Ok(mut names) = self.reservations.lock() {
            names.remove(&self.key);
        }
    }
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
        Ok(Self { handle, identity, display_path, reservations: Arc::default() })
    }

    pub fn display_path(&self) -> &Path { &self.display_path }

    fn check_selected(&self) -> io::Result<()> {
        // Always operate relative to the retained object, never through this
        // display path. Also reject an observed rename/replacement of it.
        if !Handle::from_path(&self.display_path).is_ok_and(|current| current == self.identity) {
            return Err(io::Error::new(io::ErrorKind::Interrupted, "Selected directory changed."));
        }
        Ok(())
    }

    pub fn reserve_new(&self, proposal: Proposal) -> io::Result<NewTextReservation> {
        // Case-fold only the already validated, simple ASCII basename. The
        // same selected folder cannot offer competing A.txt / a.txt intents
        // even on a case-insensitive volume mounted on Linux.
        let key = proposal.name().to_ascii_lowercase();
        let mut names = self.reservations.lock().map_err(|_| io::Error::other("Reservation unavailable."))?;
        if names.len() >= 32 || !names.insert(key.clone()) {
            return Err(io::Error::new(io::ErrorKind::WouldBlock, "File is reserved."));
        }
        Ok(NewTextReservation { key, reservations: Arc::clone(&self.reservations), proposal })
    }

    pub fn create_reserved(&self, approved: NewTextReservation) -> io::Result<usize> {
        if !Arc::ptr_eq(&self.reservations, &approved.reservations) {
            return Err(io::Error::new(io::ErrorKind::Interrupted, "Selection changed."));
        }
        let p = &approved.proposal;
        self.check_selected()?;
        #[cfg(target_os = "linux")]
        {
            let staged = self.stage(p)?;
            self.check_selected()?;
            // Success means the complete file is now visible. We do not claim
            // the new directory entry survives a subsequent machine power loss.
            self.publish(staged, p.name())?;
            Ok(p.text.len())
        }
        #[cfg(not(target_os = "linux"))]
        {
            // Existing single-user, native-confirmed create route on other
            // platforms. Do not admit it as an atomic staged teams writer.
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
    fn create_new(&self, proposal: &Proposal) -> io::Result<usize> {
        self.create_reserved(self.reserve_new(proposal.clone())?)
    }

    // No user-controlled staging name or cleanup race. Dropping an unlinked
    // inode on error/Stop cannot remove someone else's file. Filesystems
    // without this operation refuse safely; no named-temp fallback.
    #[cfg(target_os = "linux")]
    fn stage(&self, p: &Proposal) -> io::Result<std::fs::File> {
        use std::os::fd::{AsRawFd, FromRawFd};
        let dir = self.handle.as_raw_fd();
        // SAFETY: retained open directory, fixed nul-terminated dot, explicit
        // creation mode; a successful fd transfers exactly once to File.
        let fd = unsafe { libc::openat(dir, c".".as_ptr(),
            libc::O_TMPFILE | libc::O_RDWR | libc::O_CLOEXEC, 0o600 as libc::mode_t) };
        if fd < 0 { return Err(io::Error::last_os_error()); }
        let mut file = unsafe { std::fs::File::from_raw_fd(fd) };
        file.write_all(p.text().as_bytes())?;
        file.sync_all()?;
        Ok(file)
    }

    #[cfg(target_os = "linux")]
    fn publish(&self, staged: std::fs::File, name: &str) -> io::Result<()> {
        use std::{ffi::CString, os::fd::AsRawFd};
        let destination = CString::new(name)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "Invalid basename."))?;
        // Only the fixed /proc/self/fd prefix and our still-live descriptor
        // appear in the source. This form of linkat needs no elevated caps;
        // the destination uses the retained directory fd and linkat never
        // replaces an existing file, directory or symlink.
        let source = CString::new(format!("/proc/self/fd/{}", staged.as_raw_fd()))
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "Invalid descriptor."))?;
        // SAFETY: live C strings and directory and file descriptors for syscall.
        let result = unsafe { libc::linkat(libc::AT_FDCWD, source.as_ptr(),
            self.handle.as_raw_fd(), destination.as_ptr(), libc::AT_SYMLINK_FOLLOW) };
        if result != 0 { return Err(io::Error::last_os_error()); }
        Ok(())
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
    fn reservations_are_case_folded_and_bound_to_the_exact_selection() {
        let tmp = TempRoot::new();
        let a = OutputDirectory::open_selected(&tmp.0).unwrap();
        let b = OutputDirectory::open_selected(&tmp.0).unwrap();
        let first = a.reserve_new(note("Note.txt", "approved")).unwrap();
        assert_eq!(a.reserve_new(note("note.txt", "different")).err().unwrap().kind(), io::ErrorKind::WouldBlock);
        // Same actual path under a later selection is not the same grant.
        assert_eq!(b.create_reserved(first).unwrap_err().kind(), io::ErrorKind::Interrupted);
        assert_eq!(fs::read_dir(&tmp.0).unwrap().count(), 0);
        let replacement = a.reserve_new(note("note.txt", "correct")).unwrap();
        assert_eq!(a.create_reserved(replacement).unwrap(), 7);
        assert_eq!(fs::read_to_string(tmp.0.join("note.txt")).unwrap(), "correct");
    }

    // The same native scope/lease operations used on either side of the
    // OS confirmation dialog. This exercises actual RunGate and filesystem
    // state, not the window origin, focus, or a user clicking that dialog.
    #[test]
    fn real_two_phase_workspace_gate_cannot_publish_after_replay_revoke_or_external_create() {
        use crate::{agent_lifecycle::RunGate, workspace_scope::WorkspaceWriteScope};
        let tmp = TempRoot::new();
        let selected = OutputDirectory::open_selected(&tmp.0).unwrap();
        let live = Some(("chosen", "session", &selected));
        let mut runs = RunGate::default();
        runs.start("run".into(), "session".into()).unwrap();
        let root = runs.workspace_witness("run", "session").unwrap();
        let scope = WorkspaceWriteScope {
            root: &root, run_id: "run", session_id: "session", selection_id: "chosen", generation: 1,
        };
        let confirmed = scope.checked_capability(&runs, live, 1).unwrap()
            .reserve_new(note("final.txt", "approved")).unwrap();

        // The renderer reconnects and reuses all human-readable labels.
        runs.finish("run").unwrap();
        runs.start("run".into(), "session".into()).unwrap();
        assert!(scope.checked_capability(&runs, live, 1).is_err());
        drop(confirmed);
        assert_eq!(fs::read_dir(&tmp.0).unwrap().count(), 0);

        let fresh = runs.workspace_witness("run", "session").unwrap();
        let scope = WorkspaceWriteScope { root: &fresh, ..scope };
        let pending = scope.checked_capability(&runs, live, 1).unwrap()
            .reserve_new(note("final.txt", "approved again")).unwrap();
        assert!(scope.checked_capability::<OutputDirectory>(&runs, None, 1).is_err());
        assert!(scope.checked_capability(&runs, live, 2).is_err());
        fs::write(tmp.0.join("final.txt"), "external version").unwrap();
        assert_eq!(scope.checked_capability(&runs, live, 1).unwrap().create_reserved(pending)
            .unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read_to_string(tmp.0.join("final.txt")).unwrap(), "external version");

        let pending = scope.checked_capability(&runs, live, 1).unwrap()
            .reserve_new(note("fresh.txt", "fully approved")).unwrap();
        assert_eq!(scope.checked_capability(&runs, live, 1).unwrap().create_reserved(pending).unwrap(), 14);
        assert_eq!(fs::read_to_string(tmp.0.join("fresh.txt")).unwrap(), "fully approved");
    }

    #[test]
    fn denied_reservation_neither_reads_existence_nor_touches_file() {
        let tmp = TempRoot::new();
        fs::write(tmp.0.join("already.txt"), "unchanged").unwrap();
        let dir = OutputDirectory::open_selected(&tmp.0).unwrap();
        drop(dir.reserve_new(note("already.txt", "not authorized")).unwrap());
        drop(dir.reserve_new(note("missing.txt", "not authorized")).unwrap());
        assert_eq!(fs::read_to_string(tmp.0.join("already.txt")).unwrap(), "unchanged");
        assert_eq!(fs::read_dir(&tmp.0).unwrap().count(), 1);
        // The expected version is always 'must be absent' and is enforced
        // by the OS at publication, even for a successful earlier reservation.
        let r = dir.reserve_new(note("already.txt", "approved but conflicts")).unwrap();
        assert_eq!(dir.create_reserved(r).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read_to_string(tmp.0.join("already.txt")).unwrap(), "unchanged");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn complete_stage_is_invisible_and_abandonment_leaves_no_file() {
        use std::os::unix::fs::MetadataExt;
        let tmp = TempRoot::new();
        let dir = OutputDirectory::open_selected(&tmp.0).unwrap();
        let staged = dir.stage(&note("draft.txt", "all or nothing")).unwrap();
        assert_eq!(staged.metadata().unwrap().nlink(), 0);
        assert_eq!(staged.metadata().unwrap().mode() & 0o777, 0o600);
        assert_eq!(fs::read_dir(&tmp.0).unwrap().count(), 0);
        drop(staged);
        assert_eq!(fs::read_dir(&tmp.0).unwrap().count(), 0);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn competing_creation_after_stage_preserves_the_existing_version() {
        let tmp = TempRoot::new();
        let dir = OutputDirectory::open_selected(&tmp.0).unwrap();
        let staged = dir.stage(&note("draft.txt", "proposal")).unwrap();
        fs::write(tmp.0.join("draft.txt"), "other writer").unwrap();
        assert_eq!(dir.publish(staged, "draft.txt").unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read_to_string(tmp.0.join("draft.txt")).unwrap(), "other writer");
        assert_eq!(fs::read_dir(&tmp.0).unwrap().count(), 1);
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
