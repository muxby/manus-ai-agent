//! Small policy helpers shared by the pre-confirmation and commit gates.
use crate::agent_lifecycle::{RunGate, WorkspaceRunWitness};
use std::path::Path;

// The renderer counts UTF-16 code units. Reserve one separator and the
// longest permitted ASCII basename (60 characters plus ".txt").
pub const MAX_OUTPUT_FOLDER_UTF16: usize = 4096 - 65;

pub fn consent_folder_path(path: &Path) -> Result<&str, &'static str> {
    let text = consent_path(path)?;
    if text.encode_utf16().take(MAX_OUTPUT_FOLDER_UTF16 + 1).count() > MAX_OUTPUT_FOLDER_UTF16 {
        return Err("Choose a shorter output folder path.");
    }
    Ok(text)
}

pub struct WorkspaceWriteScope<'a> {
    pub(crate) root: &'a WorkspaceRunWitness,
    pub run_id: &'a str,
    pub session_id: &'a str,
    pub selection_id: &'a str,
    pub generation: u64,
}

impl WorkspaceWriteScope<'_> {
    // Called with both native run and selection locks held, immediately
    // before preparing consent and again before publishing. This generic
    // borrow neither stores the folder nor mints a new access grant.
    pub(crate) fn checked_capability<'a, T>(
        &self,
        runs: &RunGate,
        selected: Option<(&str, &str, &'a T)>,
        generation: u64,
    ) -> Result<&'a T, &'static str> {
        self.check(runs, selected.map(|(id, session, _)| (id, session)), generation)?;
        selected.map(|(_, _, capability)| capability).ok_or("Output folder access was revoked.")
    }

    pub fn check(
        &self,
        runs: &RunGate,
        selection: Option<(&str, &str)>,
        current_generation: u64,
    ) -> Result<(), &'static str> {
        if !runs.workspace_witness_current(self.root) || !runs.matches_session(self.run_id, self.session_id) {
            return Err("The task was cancelled before the file was created.");
        }
        if self.generation != current_generation || selection != Some((self.selection_id, self.session_id)) {
            return Err("Output folder access was revoked.");
        }
        Ok(())
    }
}

pub fn consent_path(path: &Path) -> Result<&str, &'static str> {
    let text = path.to_str().ok_or("Choose an output folder with a valid Unicode path.")?;
    if text.chars().any(|c| {
        c.is_control() || matches!(
            c,
            // Unicode bidi controls and line/paragraph separators must not
            // reorder or split the path shown in either consent prompt.
            '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}'
        )
    }) {
        return Err("Choose an output folder without control or directional formatting characters.");
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_late_dialog_or_commit_cannot_use_a_cancelled_or_replaced_run() {
        let mut runs = RunGate::default();
        runs.start("original".into(), "session".into()).unwrap();
        let root = runs.workspace_witness("original", "session").unwrap();
        let scope = WorkspaceWriteScope {
            root: &root, run_id: "original", session_id: "session", selection_id: "chosen", generation: 2,
        };
        let selection = Some(("chosen", "session"));
        assert!(scope.check(&runs, selection, 2).is_ok());
        runs.finish("original").unwrap();
        assert!(scope.check(&runs, selection, 2).is_err());
        runs.start("replacement".into(), "session".into()).unwrap();
        assert!(scope.check(&runs, selection, 2).is_err());
    }

    #[test]
    fn an_unrelated_run_session_output_selection_or_document_generation_cannot_pass() {
        let mut runs = RunGate::default();
        runs.start("current".into(), "session".into()).unwrap();
        let root = runs.workspace_witness("current", "session").unwrap();
        let scope = WorkspaceWriteScope {
            root: &root, run_id: "current", session_id: "session", selection_id: "chosen", generation: 2,
        };
        assert!(scope.check(&runs, Some(("chosen", "session")), 2).is_ok());
        assert!(scope.check(&runs, Some(("other", "session")), 2).is_err());
        assert!(scope.check(&runs, Some(("chosen", "different-session")), 2).is_err());
        assert!(scope.check(&runs, Some(("chosen", "session")), 3).is_err());
        assert!(scope.check(&runs, None, 2).is_err());
        let other_session = WorkspaceWriteScope { session_id: "different-session", ..scope };
        assert!(other_session.check(&runs, Some(("chosen", "different-session")), 2).is_err());
    }

    #[test]
    fn reusing_run_and_session_labels_cannot_consume_an_older_workspace_approval() {
        let mut runs = RunGate::default();
        runs.start("r".into(), "s".into()).unwrap();
        assert!(runs.workspace_witness("r", "other").is_none());
        let witness = runs.workspace_witness("r", "s").unwrap();
        let approved = WorkspaceWriteScope {
            root: &witness, run_id: "r", session_id: "s", selection_id: "picked", generation: 4,
        };
        let selection = Some(("picked", "s"));
        assert!(approved.check(&runs, selection, 4).is_ok());
        runs.finish("r").unwrap();
        runs.start("r".into(), "s".into()).unwrap();
        assert!(runs.matches_session("r", "s"));
        assert!(approved.check(&runs, selection, 4).is_err());
        let replacement = runs.workspace_witness("r", "s").unwrap();
        assert!(WorkspaceWriteScope { root: &replacement, ..approved }
            .check(&runs, selection, 4).is_ok());
    }

    #[test]
    fn display_preserves_ordinary_unicode_and_literal_percent() {
        let text = "Café/کراچی/100% finished";
        assert_eq!(consent_path(Path::new(text)), Ok(text));
    }

    #[test]
    fn folder_limit_counts_utf16_and_reserves_room_for_the_longest_file_name() {
        for at_limit in [
            "a".repeat(MAX_OUTPUT_FOLDER_UTF16),
            format!("{}a", "🌿".repeat(MAX_OUTPUT_FOLDER_UTF16 / 2)),
        ] {
            assert_eq!(at_limit.encode_utf16().count(), MAX_OUTPUT_FOLDER_UTF16);
            assert!(consent_folder_path(Path::new(&at_limit)).is_ok());
            assert!(consent_folder_path(Path::new(&format!("{at_limit}a"))).is_err());
        }
        assert!(consent_folder_path(Path::new("drafts\u{202e}notes")).is_err());
    }

    #[test]
    fn a_display_path_rejects_control_direction_and_line_formatting() {
        for c in ['\u{1}', '\n', '\t', '\u{0085}', '\u{061c}', '\u{200e}', '\u{200f}',
                  '\u{2028}', '\u{2029}', '\u{202e}', '\u{2066}', '\u{2069}'] {
            let name = format!("drafts{c}notes");
            assert!(consent_path(Path::new(&name)).is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_non_unicode_path_is_not_displayed_with_a_replacement_character() {
        use std::{ffi::OsStr, os::unix::ffi::OsStrExt};
        assert!(consent_path(Path::new(OsStr::from_bytes(b"invalid-\xff"))).is_err());
        assert_eq!(consent_path(Path::new("real-�")), Ok("real-�"));
    }

    #[cfg(windows)]
    #[test]
    fn a_non_unicode_path_is_not_displayed_with_a_replacement_character() {
        use std::{ffi::OsString, os::windows::ffi::OsStringExt};
        let ill_formed = OsString::from_wide(&[0xd800]);
        assert!(consent_path(Path::new(&ill_formed)).is_err());
        assert_eq!(consent_path(Path::new("real-�")), Ok("real-�"));
    }
}
