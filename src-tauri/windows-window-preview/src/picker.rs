//! Native, owned selection UI only. This module never captures a window and
//! never receives an HWND for the selected window; the caller owns the catalog.
use std::cell::RefCell;
use windows::Win32::{
    Foundation::{HWND, LPARAM, WPARAM},
    UI::WindowsAndMessaging::{DialogBoxIndirectParamW, EndDialog, GetDlgItem, SendMessageW,
        LB_ADDSTRING, LB_GETCOUNT, LB_GETCURSEL, LB_GETITEMDATA, LB_SETCURSEL, LB_SETITEMDATA,
        WM_CLOSE, WM_COMMAND, WM_INITDIALOG},
};

use super::picker_layout::{decode_result, snapshot_result, DialogTemplate, PickerResult,
    CANCEL_ID, DIALOG_CANCELLED, DIALOG_FAILED, LIST_ID, MAX_CHOICES, SNAPSHOT_ID};

struct UiState {
    labels: Option<Vec<Vec<u16>>>,
    row_count: usize,
    ready: bool,
}

thread_local! {
    // Only on the caller's UI thread for the duration of the synchronous
    // modal. The native callback never dereferences a message-supplied pointer.
    static STATE: RefCell<Option<UiState>> = const { RefCell::new(None) };
}

pub(crate) fn choose_index(owner: HWND, labels: &[String]) -> PickerResult {
    if !(1..=MAX_CHOICES).contains(&labels.len()) { return PickerResult::Failed; }
    let pending = UiState {
        labels: Some(labels.iter().map(|s| s.encode_utf16().chain([0]).collect()).collect()),
        row_count: labels.len(),
        ready: false,
    };
    if !STATE.with(|state| {
        let mut state = state.borrow_mut();
        if state.is_some() { return false; }
        *state = Some(pending);
        true
    }) { return PickerResult::Failed; }
    let template = DialogTemplate::new();
    // SAFETY: standard DWORD-aligned template remains live until the modal
    // exits; only the exact caller-verified foreground Manus HWND owns it.
    let result = unsafe {
        DialogBoxIndirectParamW(None, template.as_ptr().cast(), Some(owner), Some(dialog_proc), LPARAM(0))
    };
    let _ = STATE.with(|state| state.borrow_mut().take());
    decode_result(result, labels.len())
}

fn list_message(list: HWND, message: u32, w: usize, l: isize) -> isize {
    // SAFETY: all calls are on the same UI thread, to the fixed native list
    // in this dialog. Only LB_ADDSTRING has a (live, read-only) string pointer.
    unsafe { SendMessageW(list, message, Some(WPARAM(w)), Some(LPARAM(l))).0 }
}

fn initialize(dialog: HWND) -> Option<()> {
    let labels = STATE.with(|state| state.borrow_mut().as_mut()?.labels.take())?;
    let list = unsafe { GetDlgItem(Some(dialog), i32::from(LIST_ID)).ok()? };
    for (row, label) in labels.iter().enumerate() {
        if list_message(list, LB_ADDSTRING, 0, label.as_ptr() as isize) != row as isize
            || list_message(list, LB_SETITEMDATA, row, (row + 1) as isize) != 0
        { return None; }
    }
    list_message(list, LB_SETCURSEL, usize::MAX, 0);
    if list_message(list, LB_GETCURSEL, 0, 0) != -1 { return None; }
    STATE.with(|state| state.borrow_mut().as_mut().map(|s| s.ready = true))
}

fn snapshot(dialog: HWND) -> isize {
    let Some(count) = STATE.with(|state| state.borrow().as_ref().filter(|s| s.ready).map(|s| s.row_count))
        else { return DIALOG_FAILED; };
    let Ok(list) = (unsafe { GetDlgItem(Some(dialog), i32::from(LIST_ID)) }) else { return DIALOG_FAILED; };
    let row = list_message(list, LB_GETCURSEL, 0, 0);
    if list_message(list, LB_GETCOUNT, 0, 0) != count as isize
        || (row >= 0 && list_message(list, LB_GETITEMDATA, row as usize, 0) != row.saturating_add(1))
    { return DIALOG_FAILED; }
    snapshot_result(row, count)
}

unsafe extern "system" fn dialog_proc(dialog: HWND, message: u32, w: WPARAM, l: LPARAM) -> isize {
    let outcome = match message {
        WM_INITDIALOG => {
            if initialize(dialog).is_some() { return 1; }
            DIALOG_FAILED
        }
        WM_CLOSE => DIALOG_CANCELLED,
        WM_COMMAND => {
            let id = (w.0 & 0xffff) as u16;
            match id {
                CANCEL_ID => DIALOG_CANCELLED,
                // Only the ordinary button notification confirms. Merely
                // focusing, selecting or double-clicking a list row cannot.
                SNAPSHOT_ID if (w.0 >> 16) == 0 && l.0 != 0
                    && unsafe { GetDlgItem(Some(dialog), i32::from(SNAPSHOT_ID)).is_ok_and(|button| button.0 as isize == l.0) }
                    => snapshot(dialog),
                _ => return 0,
            }
        }
        _ => return 0,
    };
    // SAFETY: called only for a window created by our synchronous modal.
    let _ = unsafe { EndDialog(dialog, outcome) };
    1
}
