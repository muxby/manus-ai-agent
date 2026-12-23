//! Standard Win32 dialog template. Only shipped, static UI text is encoded
//! here; discovered titles are inserted into the native list after creation.
pub(crate) const LIST_ID: u16 = 2001;
pub(crate) const SNAPSHOT_ID: u16 = 1; // IDOK
pub(crate) const CANCEL_ID: u16 = 2; // IDCANCEL
pub(crate) const MAX_CHOICES: usize = 20;
const CANCELLED: isize = 1;
const UNSELECTED: isize = 2;
const INVALID: isize = 3;
const FIRST_SELECTION: isize = 10;
pub(crate) const DIALOG_FAILED: isize = INVALID;
pub(crate) const DIALOG_CANCELLED: isize = CANCELLED;

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum PickerResult {
    Cancelled,
    NoSelection,
    Selected(usize),
    Failed,
}

pub(crate) fn snapshot_result(row: isize, expected_rows: usize) -> isize {
    if !(1..=MAX_CHOICES).contains(&expected_rows) {
        return INVALID;
    }
    if row == -1 {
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
        return PickerResult::Failed;
    }
    match result {
        CANCELLED => PickerResult::Cancelled,
        UNSELECTED => PickerResult::NoSelection,
        _ if (FIRST_SELECTION..FIRST_SELECTION + expected_rows as isize).contains(&result) => {
            PickerResult::Selected((result - FIRST_SELECTION) as usize)
        }
        _ => PickerResult::Failed,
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

    pub(crate) fn as_ptr(&self) -> *const u8 { self.bytes.as_ptr() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancel_empty_invalid_and_selected_results_are_disjoint() {
        assert_eq!(decode_result(DIALOG_CANCELLED, 2), PickerResult::Cancelled);
        assert_eq!(decode_result(snapshot_result(-1, 2), 2), PickerResult::NoSelection);
        assert_eq!(decode_result(snapshot_result(0, 2), 2), PickerResult::Selected(0));
        assert_eq!(decode_result(snapshot_result(1, 2), 2), PickerResult::Selected(1));
        assert_eq!(decode_result(snapshot_result(19, 20), 20), PickerResult::Selected(19));
        for row in [-2, 2, 20, isize::MAX] {
            assert_eq!(decode_result(snapshot_result(row, 2), 2), PickerResult::Failed);
        }
        for status in [0, -1, 3, 9, 12, isize::MAX] {
            assert_eq!(decode_result(status, 2), PickerResult::Failed);
        }
        assert_eq!(decode_result(snapshot_result(0, 21), 21), PickerResult::Failed);
        assert_eq!(decode_result(DIALOG_CANCELLED, 0), PickerResult::Failed);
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
