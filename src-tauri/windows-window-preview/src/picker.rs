//! Native, owned selection UI only. This module never captures a window and
//! never receives an HWND for the selected window; the caller owns the catalog.
use std::cell::RefCell;
use windows::Win32::{
    Foundation::{HWND, LPARAM, WPARAM},
    UI::WindowsAndMessaging::{DialogBoxIndirectParamW, EndDialog, GetDlgItem, SendMessageW,
        LB_ADDSTRING, LB_GETCOUNT, LB_GETCURSEL, LB_GETITEMDATA, LB_SETCURSEL, LB_SETITEMDATA,
        WM_CLOSE, WM_COMMAND, WM_INITDIALOG},
};

use super::picker_layout::{decode_result, list_error, snapshot_result, verified_row_tag,
    DialogTemplate, PickerFailure, PickerResult, CANCEL_ID, DIALOG_APPEND_FAILED, DIALOG_CANCELLED,
    DIALOG_DEFAULT_FAILED, DIALOG_FAILED, DIALOG_LIST_FAILED, DIALOG_STATE_FAILED, DIALOG_TAG_FAILED,
    LIST_ID, MAX_CHOICES, SNAPSHOT_ID};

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
    if !(1..=MAX_CHOICES).contains(&labels.len()) { return PickerResult::Failed(PickerFailure::State); }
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
    }) { return PickerResult::Failed(PickerFailure::State); }
    let template = DialogTemplate::new();
    #[cfg(test)]
    super::picker_receipt::note_opening(owner.0 as isize, labels.len());
    // SAFETY: standard DWORD-aligned template remains live until the modal
    // exits; only the exact caller-verified foreground Manus HWND owns it.
    #[cfg(test)]
    if super::owned_onset_deadline::current(super::owned_onset_deadline::Effect::Picker).is_err() {
        let _ = STATE.with(|state| state.borrow_mut().take());
        return PickerResult::Failed(PickerFailure::State);
    }
    let result = unsafe {
        DialogBoxIndirectParamW(None, template.as_ptr().cast(), Some(owner), Some(dialog_proc), LPARAM(0))
    };
    let _ = STATE.with(|state| state.borrow_mut().take());
    let decoded = decode_result(result, labels.len());
    #[cfg(test)]
    super::picker_receipt::note_returned(owner.0 as isize, result, &decoded);
    decoded
}

fn list_message(list: HWND, message: u32, w: usize, l: isize) -> isize {
    // SAFETY: all calls are on the same UI thread, to the fixed native list
    // in this dialog. Only LB_ADDSTRING has a (live, read-only) string pointer.
    unsafe { SendMessageW(list, message, Some(WPARAM(w)), Some(LPARAM(l))).0 }
}

fn initialize(dialog: HWND) -> Result<(), isize> {
    let labels = STATE.with(|state| state.borrow_mut().as_mut()?.labels.take())
        .ok_or(DIALOG_STATE_FAILED)?;
    let list = unsafe { GetDlgItem(Some(dialog), i32::from(LIST_ID)) }
        .map_err(|_| DIALOG_LIST_FAILED)?;
    for (row, label) in labels.iter().enumerate() {
        if list_message(list, LB_ADDSTRING, 0, label.as_ptr() as isize) != row as isize {
            return Err(DIALOG_APPEND_FAILED);
        }
        let write = list_message(list, LB_SETITEMDATA, row, (row + 1) as isize);
        let observed = list_message(list, LB_GETITEMDATA, row, 0);
        if !verified_row_tag(write, observed, row + 1) { return Err(DIALOG_TAG_FAILED); }
    }
    if list_message(list, LB_GETCOUNT, 0, 0) != labels.len() as isize {
        return Err(DIALOG_APPEND_FAILED);
    }
    list_message(list, LB_SETCURSEL, usize::MAX, 0);
    if !list_error(list_message(list, LB_GETCURSEL, 0, 0)) { return Err(DIALOG_DEFAULT_FAILED); }
    let ready = STATE.with(|state| state.borrow_mut().as_mut().map(|s| s.ready = true))
        .ok_or(DIALOG_STATE_FAILED);
    #[cfg(test)]
    if ready.is_ok() {
        super::picker_receipt::note_initialized(dialog.0 as isize, list.0 as isize, labels.len());
    }
    ready
}

fn snapshot(dialog: HWND) -> isize {
    let Some(count) = STATE.with(|state| state.borrow().as_ref().filter(|s| s.ready).map(|s| s.row_count))
        else { return DIALOG_FAILED; };
    let Ok(list) = (unsafe { GetDlgItem(Some(dialog), i32::from(LIST_ID)) }) else { return DIALOG_FAILED; };
    let row = list_message(list, LB_GETCURSEL, 0, 0);
    if list_message(list, LB_GETCOUNT, 0, 0) != count as isize { return DIALOG_FAILED; }
    if !list_error(row) {
        if !(0..count as isize).contains(&row)
            || list_message(list, LB_GETITEMDATA, row as usize, 0) != row + 1
        { return DIALOG_FAILED; }
    }
    let outcome = snapshot_result(row, count);
    #[cfg(test)]
    super::picker_receipt::note_snapshot(dialog.0 as isize, list.0 as isize, row, count, outcome);
    outcome
}

unsafe extern "system" fn dialog_proc(dialog: HWND, message: u32, w: WPARAM, l: LPARAM) -> isize {
    let outcome = match message {
        WM_INITDIALOG => match initialize(dialog) {
            Ok(()) => return 1,
            Err(reason) => reason,
        },
        WM_CLOSE => DIALOG_CANCELLED,
        WM_COMMAND => {
            let id = (w.0 & 0xffff) as u16;
            match id {
                CANCEL_ID => DIALOG_CANCELLED,
                // Only the ordinary button notification confirms. Merely
                // focusing, selecting or double-clicking a list row cannot.
                SNAPSHOT_ID if (w.0 >> 16) == 0 && l.0 != 0
                    && unsafe { GetDlgItem(Some(dialog), i32::from(SNAPSHOT_ID)).is_ok_and(|button| button.0 as isize == l.0) }
                    => {
                        let outcome = snapshot(dialog);
                        #[cfg(test)]
                        super::picker_receipt::note_notification(dialog.0 as isize, l.0, outcome);
                        outcome
                    },
                _ => return 0,
            }
        }
        _ => return 0,
    };
    // SAFETY: called only for a window created by our synchronous modal.
    let ended = unsafe { EndDialog(dialog, outcome) };
    #[cfg(test)]
    super::picker_receipt::note_ended(dialog.0 as isize, outcome, ended.is_ok());
    let _ = ended;
    1
}
