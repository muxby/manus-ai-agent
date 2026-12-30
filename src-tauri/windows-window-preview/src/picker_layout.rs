//! Standard Win32 dialog template. Only shipped, static UI text is encoded
//! here; discovered titles are inserted into the native list after creation.
pub(crate) const LIST_ID: u16 = 2001;
pub(crate) const SNAPSHOT_ID: u16 = 1; // IDOK
pub(crate) const CANCEL_ID: u16 = 2; // IDCANCEL
pub(crate) const MAX_CHOICES: usize = 20;

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum CatalogFailure {
    InvalidLabel,
    AmbiguousLabel,
    TooMany,
}

impl CatalogFailure {
    pub(crate) fn notice(self) -> &'static str {
        match self {
            Self::InvalidLabel => "An eligible window title could not be displayed safely. Close or rename that window and try again.",
            Self::AmbiguousLabel => "Windows found indistinguishable window labels. Close or rename one and try again.",
            Self::TooMany => "Too many eligible application windows are open. Close some and try again.",
        }
    }
}

// Use the actual displayed text, not raw titles or HWNDs, when detecting
// ambiguity. Invisible/bidi formatting is removed, whitespace normalized,
// and the original display bound retained. Never choose between duplicates.
fn consent_label(raw: &str, bounds: [i32; 4]) -> Option<String> {
    let clean: String = raw.chars().filter(|c| {
        !c.is_control()
            && !matches!(c, '\u{00ad}' | '\u{034f}' | '\u{061c}' | '\u{180e}'
                | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
    }).collect();
    let normalized = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    let title: String = normalized.chars().take(105).collect();
    let title = title.trim_end();
    if title.is_empty() {
        return None;
    }
    let [x, y, right, bottom] = bounds;
    let width = right.checked_sub(x).filter(|n| *n > 0)?;
    let height = bottom.checked_sub(y).filter(|n| *n > 0)?;
    Some(format!("{}  ({} × {}, position {}, {})", title, width, height, x, y))
}

/// Validate the whole bounded catalogue before opening a native picker.
/// Refuse overflow as well as equal labels: truncating the *list* would
/// conceal a possible duplicate outside the visible options.
pub(crate) fn verified_catalog_labels<'a>(
    candidates: impl IntoIterator<Item = (&'a str, [i32; 4])>,
) -> Result<Vec<String>, CatalogFailure> {
    let mut labels = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for (title, bounds) in candidates {
        if labels.len() == MAX_CHOICES {
            return Err(CatalogFailure::TooMany);
        }
        let label = consent_label(title, bounds).ok_or(CatalogFailure::InvalidLabel)?;
        if !seen.insert(label.clone()) {
            return Err(CatalogFailure::AmbiguousLabel);
        }
        labels.push(label);
    }
    Ok(labels)
}

const CANCELLED: isize = 1;
const UNSELECTED: isize = 2;
const INVALID: isize = 3;
const FIRST_SELECTION: isize = 10;
pub(crate) const DIALOG_FAILED: isize = INVALID;
pub(crate) const DIALOG_CANCELLED: isize = CANCELLED;
pub(crate) const DIALOG_STATE_FAILED: isize = 4;
pub(crate) const DIALOG_LIST_FAILED: isize = 5;
pub(crate) const DIALOG_APPEND_FAILED: isize = 6;
pub(crate) const DIALOG_TAG_FAILED: isize = 7;
pub(crate) const DIALOG_DEFAULT_FAILED: isize = 8;

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum PickerFailure {
    Create,
    Owner,
    State,
    List,
    Append,
    ItemTag,
    DefaultSelection,
    InconsistentChoice,
}

impl PickerFailure {
    // Fixed strings only: no selected or enumerated window metadata, HWND,
    // or OS payload escapes the native picker when an initialization fails.
    pub(crate) fn notice(self) -> &'static str {
        match self {
            Self::Create => "Windows could not create the native window picker dialog.",
            Self::Owner => "Windows rejected the native picker owner window.",
            Self::State => "The native window picker initialization state was unavailable.",
            Self::List => "Windows could not create the native window picker list.",
            Self::Append => "Windows could not initialize the native picker list rows.",
            Self::ItemTag => "Windows could not verify the native picker list row mapping.",
            Self::DefaultSelection => "Windows could not verify the native picker started without a selection.",
            Self::InconsistentChoice => "The native picker selection was inconsistent. Nothing was captured.",
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum PickerResult {
    Cancelled,
    NoSelection,
    Selected(usize),
    Failed(PickerFailure),
}

// LB_ERR is a signed 32-bit sentinel. Also fail closed if a Win64 control
// path returns its zero-extended representation.
pub(crate) fn list_error(value: isize) -> bool {
    value == -1 || value == u32::MAX as isize
}

pub(crate) fn verified_row_tag(write: isize, readback: isize, expected: usize) -> bool {
    // Win32 documents only LB_ERR for a failed LB_SETITEMDATA. In particular,
    // Windows can return TRUE (1), not zero, on success. Trust the exact tag
    // observed through LB_GETITEMDATA, never a guessed success value.
    write >= 0 && !list_error(write) && (1..=MAX_CHOICES).contains(&expected)
        && readback == expected as isize
}

pub(crate) fn snapshot_result(row: isize, expected_rows: usize) -> isize {
    if !(1..=MAX_CHOICES).contains(&expected_rows) {
        return INVALID;
    }
    if list_error(row) {
        return UNSELECTED;
    }
    if (0..expected_rows as isize).contains(&row) {
        FIRST_SELECTION + row
    } else {
        INVALID
    }
}

pub(crate) fn decode_result(result: isize, expected_rows: usize) -> PickerResult {
    if !(1..=MAX_CHOICES).contains(&expected_rows) {
        return PickerResult::Failed(PickerFailure::State);
    }
    match result {
        CANCELLED => PickerResult::Cancelled,
        UNSELECTED => PickerResult::NoSelection,
        _ if (FIRST_SELECTION..FIRST_SELECTION + expected_rows as isize).contains(&result) => {
            PickerResult::Selected((result - FIRST_SELECTION) as usize)
        }
        -1 => PickerResult::Failed(PickerFailure::Create),
        0 => PickerResult::Failed(PickerFailure::Owner),
        DIALOG_STATE_FAILED => PickerResult::Failed(PickerFailure::State),
        DIALOG_LIST_FAILED => PickerResult::Failed(PickerFailure::List),
        DIALOG_APPEND_FAILED => PickerResult::Failed(PickerFailure::Append),
        DIALOG_TAG_FAILED => PickerResult::Failed(PickerFailure::ItemTag),
        DIALOG_DEFAULT_FAILED => PickerResult::Failed(PickerFailure::DefaultSelection),
        _ => PickerResult::Failed(PickerFailure::InconsistentChoice),
    }
}

// DLGTEMPLATE and each DLGITEMTEMPLATE must start on a DWORD boundary.
// The logical length is not read by Win32: it infers each entry's length
// from the fixed strings and cdit. `repr(C)` keeps bytes at offset zero.
#[repr(C, align(4))]
pub(crate) struct DialogTemplate {
    bytes: [u8; 1024],
    used: usize,
}

const WS_CHILD: u32 = 0x4000_0000;
const WS_VISIBLE: u32 = 0x1000_0000;
const WS_TABSTOP: u32 = 0x0001_0000;
const WS_VSCROLL: u32 = 0x0020_0000;
const WS_BORDER: u32 = 0x0080_0000;
const BS_DEFPUSHBUTTON: u32 = 0x0001;
const LBS_NOTIFY: u32 = 0x0001;
const LBS_NOINTEGRALHEIGHT: u32 = 0x0100;
const BUTTON: u16 = 0x0080;
const STATIC: u16 = 0x0082;
const LISTBOX: u16 = 0x0083;

impl DialogTemplate {
    fn push(&mut self, bytes: &[u8]) {
        let next = self.used + bytes.len();
        self.bytes[self.used..next].copy_from_slice(bytes);
        self.used = next;
    }

    fn word(&mut self, value: u16) { self.push(&value.to_le_bytes()); }
    fn dword(&mut self, value: u32) { self.push(&value.to_le_bytes()); }

    fn text(&mut self, value: &str) {
        for c in value.encode_utf16() { self.word(c); }
        self.word(0);
    }

    fn control(&mut self, class: u16, id: u16, rect: [u16; 4], style: u32, title: &str) {
        if self.used % 4 != 0 { self.word(0); }
        self.dword(style | WS_CHILD | WS_VISIBLE);
        self.dword(0); // extended style
        for v in rect { self.word(v); }
        self.word(id);
        self.word(0xffff);
        self.word(class);
        self.text(title);
        self.word(0); // no creation data
    }

    pub(crate) fn new() -> Self {
        let mut t = Self { bytes: [0; 1024], used: 0 };
        t.dword(0x8000_0000 | 0x00c0_0000 | 0x0008_0000 | 0x0800 | 0x0080 | 0x0040);
        // WS_POPUP | WS_CAPTION | WS_SYSMENU | DS_CENTER | DS_MODALFRAME | DS_SETFONT.
        t.dword(0);
        t.word(6); // controls
        for v in [0, 0, 348, 180] { t.word(v); }
        t.word(0); // no menu
        t.word(0); // system dialog class
        t.text("Manus · Windows window preview");
        t.word(9);
        t.text("Segoe UI");
        // Cancel first in tab order and the default button. Focus alone
        // never establishes a capture selection or triggers a snapshot.
        t.control(BUTTON, CANCEL_ID, [288, 153, 48, 16], WS_TABSTOP | BS_DEFPUSHBUTTON, "Cancel");
        t.control(STATIC, 0xffff, [11, 9, 326, 12], 0, "Choose one window for a local snapshot");
        t.control(STATIC, 0xffff, [11, 25, 326, 23], 0,
            "Select an application window, then choose Take one snapshot. Nothing is saved, sent to the agent or clicked.");
        t.control(STATIC, 0xffff, [11, 53, 326, 10], 0, "Application &windows");
        t.control(LISTBOX, LIST_ID, [11, 66, 326, 78],
            WS_TABSTOP | WS_BORDER | WS_VSCROLL | LBS_NOTIFY | LBS_NOINTEGRALHEIGHT, "");
        t.control(BUTTON, SNAPSHOT_ID, [205, 153, 77, 16], WS_TABSTOP, "Take one snapshot");
        t
    }

    pub(crate) fn control_review() -> Self {
        let mut t = Self { bytes: [0; 1024], used: 0 };
        t.dword(0x8000_0000 | 0x00c0_0000 | 0x0008_0000 | 0x0800 | 0x0080 | 0x0040);
        t.dword(0);
        t.word(6);
        for v in [0, 0, 348, 194] { t.word(v); }
        t.word(0); t.word(0);
        t.text("Manus · Review one control");
        t.word(9); t.text("Segoe UI");
        t.control(BUTTON, CANCEL_ID, [288, 167, 48, 16], WS_TABSTOP | BS_DEFPUSHBUTTON, "Cancel");
        t.control(STATIC, 0xffff, [11, 9, 326, 12], 0, "Choose one button in the selected window");
        t.control(STATIC, 0xffff, [11, 25, 326, 33], 0,
            "Invoke once may change that app. Only this control, no mouse or keyboard fallback. Review expires after 30 seconds.");
        t.control(STATIC, 0xffff, [11, 60, 326, 10], 0, "Eligible &buttons (window and control)");
        t.control(LISTBOX, LIST_ID, [11, 73, 326, 85],
            WS_TABSTOP | WS_BORDER | WS_VSCROLL | 0x0010_0000 | LBS_NOTIFY | LBS_NOINTEGRALHEIGHT, "");
        t.control(BUTTON, SNAPSHOT_ID, [205, 167, 77, 16], WS_TABSTOP, "Invoke once");
        t
    }

    pub(crate) fn as_ptr(&self) -> *const u8 { self.bytes.as_ptr() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_rejects_exact_sanitized_whitespace_and_truncated_collisions() {
        let bounds = [5, 10, 115, 90];
        for (first, second) in [
            ("Target", "Target"),
            ("Target", "Target\u{200b}\u{202e}"),
            ("Target", "  Target  "),
            ("Project Name", "Project\u{00a0}Name"),
        ] {
            assert_eq!(
                verified_catalog_labels([(first, bounds), (second, bounds)]),
                Err(CatalogFailure::AmbiguousLabel)
            );
        }
        let prefix = "A".repeat(105);
        let a = format!("{prefix} one");
        let b = format!("{prefix} two");
        assert_eq!(
            verified_catalog_labels([(a.as_str(), bounds), (b.as_str(), bounds)]),
            Err(CatalogFailure::AmbiguousLabel)
        );
    }

    #[test]
    fn catalog_displays_distinct_labels_in_original_row_order() {
        let labels = verified_catalog_labels([
            (" Target  ", [-20, 15, 80, 65]),
            ("Target", [90, 15, 190, 65]),
            ("Other", [-20, 15, 80, 65]),
        ]).unwrap();
        assert_eq!(labels.iter().map(String::as_str).collect::<Vec<_>>(), vec![
            "Target  (100 × 50, position -20, 15)",
            "Target  (100 × 50, position 90, 15)",
            "Other  (100 × 50, position -20, 15)",
        ]);
    }

    #[test]
    fn catalog_rejects_invisible_title_bad_geometry_and_more_than_max_choices() {
        let bounds = [0, 0, 60, 60];
        for title in ["", " \u{200b}\u{2060} ", "\r\n\u{feff}"] {
            assert_eq!(verified_catalog_labels([(title, bounds)]), Err(CatalogFailure::InvalidLabel));
        }
        for bad in [[0, 0, 0, 1], [5, 4, 4, 6], [i32::MIN, 0, i32::MAX, 1]] {
            assert_eq!(verified_catalog_labels([("Target", bad)]), Err(CatalogFailure::InvalidLabel));
        }
        let choices = || (0..=MAX_CHOICES).map(|n| ("Target", [n as i32, 0, n as i32 + 60, 60]));
        assert_eq!(verified_catalog_labels(choices().take(MAX_CHOICES)).unwrap().len(), MAX_CHOICES);
        assert_eq!(verified_catalog_labels(choices()), Err(CatalogFailure::TooMany));
    }

    #[test]
    fn cancel_empty_invalid_and_selected_results_are_disjoint() {
        assert_eq!(decode_result(DIALOG_CANCELLED, 2), PickerResult::Cancelled);
        assert_eq!(decode_result(snapshot_result(-1, 2), 2), PickerResult::NoSelection);
        assert_eq!(decode_result(snapshot_result(0, 2), 2), PickerResult::Selected(0));
        assert_eq!(decode_result(snapshot_result(1, 2), 2), PickerResult::Selected(1));
        assert_eq!(decode_result(snapshot_result(19, 20), 20), PickerResult::Selected(19));
        assert_eq!(decode_result(snapshot_result(u32::MAX as isize, 2), 2), PickerResult::NoSelection);
        for row in [-2, 2, 20, isize::MAX] {
            assert_eq!(decode_result(snapshot_result(row, 2), 2), PickerResult::Failed(PickerFailure::InconsistentChoice));
        }
        for status in [3, 9, 12, isize::MAX] {
            assert_eq!(decode_result(status, 2), PickerResult::Failed(PickerFailure::InconsistentChoice));
        }
        assert_eq!(decode_result(snapshot_result(0, 21), 21), PickerResult::Failed(PickerFailure::State));
        assert_eq!(decode_result(DIALOG_CANCELLED, 0), PickerResult::Failed(PickerFailure::State));
    }

    #[test]
    fn actual_nonzero_setitemdata_success_requires_exact_readback() {
        for row_tag in 1..=MAX_CHOICES {
            for success in [0, 1] {
                assert!(verified_row_tag(success, row_tag as isize, row_tag));
                assert!(!verified_row_tag(success, row_tag as isize + 1, row_tag));
            }
            for error in [-1, -2, u32::MAX as isize] {
                assert!(!verified_row_tag(error, row_tag as isize, row_tag));
            }
        }
        assert!(!verified_row_tag(1, -1, 1));
        assert!(!verified_row_tag(1, 0, 0));
        assert!(!verified_row_tag(1, 21, 21));
    }

    #[test]
    fn native_initialization_errors_have_distinct_sanitized_notices_and_never_select() {
        let cases = [(-1, PickerFailure::Create), (0, PickerFailure::Owner),
            (DIALOG_STATE_FAILED, PickerFailure::State), (DIALOG_LIST_FAILED, PickerFailure::List),
            (DIALOG_APPEND_FAILED, PickerFailure::Append), (DIALOG_TAG_FAILED, PickerFailure::ItemTag),
            (DIALOG_DEFAULT_FAILED, PickerFailure::DefaultSelection), (DIALOG_FAILED, PickerFailure::InconsistentChoice)];
        let mut messages = std::collections::HashSet::new();
        for (code, failure) in cases {
            let PickerResult::Failed(actual) = decode_result(code, MAX_CHOICES) else { panic!("failure did not fail closed") };
            assert_eq!(actual, failure);
            assert!(messages.insert(actual.notice()));
        }
    }

    #[test]
    fn template_is_aligned_standard_single_selection_and_cancel_is_default() {
        let t = DialogTemplate::new();
        assert_eq!((t.as_ptr() as usize) % 4, 0);
        let word = |i| u16::from_le_bytes(t.bytes[i..i + 2].try_into().unwrap());
        let dword = |i| u32::from_le_bytes(t.bytes[i..i + 4].try_into().unwrap());
        let skip_text = |mut i| { while word(i) != 0 { i += 2; } i + 2 };
        assert_eq!(word(8), 6);
        assert_eq!((word(18), word(20)), (0, 0));
        let mut p = skip_text(skip_text(22) + 2);
        let expected = [(CANCEL_ID, BUTTON), (0xffff, STATIC), (0xffff, STATIC), (0xffff, STATIC),
            (LIST_ID, LISTBOX), (SNAPSHOT_ID, BUTTON)];
        for (id, class) in expected {
            p = (p + 3) & !3;
            assert_eq!((word(p + 16), word(p + 18), word(p + 20)), (id, 0xffff, class));
            if id == LIST_ID {
                assert_eq!(dword(p) & 0x083a, 0); // no multiple/ext selection, sort or owner drawing
                assert_ne!(dword(p) & WS_TABSTOP, 0);
            }
            if class == BUTTON {
                assert_eq!(dword(p) & 0xf, if id == CANCEL_ID { BS_DEFPUSHBUTTON } else { 0 });
            }
            p = skip_text(p + 22);
            assert_eq!(word(p), 0);
            p += 2;
        }
        assert_eq!(p, t.used);
    }
}
