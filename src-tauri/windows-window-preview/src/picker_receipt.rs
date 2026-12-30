//! Diagnostic-only passive receipt for the ordinary native picker.
//! Compiled only by the parent cfg(test) declaration. No OS calls, input,
//! selection construction, capture operation, title/catalog data, or logging.
//! Receipt fields are private; they can compare an independent owned witness,
//! never attest ownership or grant a capture by themselves.

use std::cell::Cell;

use super::picker_layout::{decode_result, snapshot_result, PickerResult, MAX_CHOICES};

#[derive(Clone, Copy)]
struct Initialized {
    owner: isize,
    dialog: isize,
    list: isize,
    rows: usize,
}

#[derive(Clone, Copy)]
struct Snapshot {
    initialized: Initialized,
    row: usize,
    outcome: isize,
}

#[derive(Clone, Copy)]
struct Observation {
    snapshot: Snapshot,
    button: isize,
}

// No Clone/Copy on the exported one-shot receipt. An internal copyable
// state value allows the passive thread-local callback to use Cell.
pub(super) struct PickerReceipt(Observation);

impl PickerReceipt {
    // Inputs must come from the independently verified, live owned-modal
    // witness. Equality proves only that the passive observations agree.
    pub(super) fn matches_witness(
        &self,
        owner: isize,
        dialog: isize,
        list: isize,
        button: isize,
        rows: usize,
        row: usize,
    ) -> bool {
        let observed = self.0.snapshot.initialized;
        observed.owner == owner
            && observed.dialog == dialog
            && observed.list == list
            && self.0.button == button
            && observed.rows == rows
            && self.0.snapshot.row == row
    }
}

#[derive(Clone, Copy)]
enum State {
    Dormant,
    Armed(isize),
    Opening { owner: isize, rows: usize },
    Initialized(Initialized),
    Snapshot(Snapshot),
    Notified(Observation),
    Ended(Observation),
    Complete(Observation),
    Refused,
    Spent,
}

impl State {
    fn refuse(self) -> Self {
        match self {
            Self::Dormant | Self::Spent | Self::Refused => self,
            _ => Self::Refused,
        }
    }

    fn arm(self, owner: isize) -> (Self, bool) {
        match self {
            Self::Dormant if owner != 0 => (Self::Armed(owner), true),
            Self::Dormant => (Self::Refused, false),
            _ => (self.refuse(), false),
        }
    }

    fn opening(self, owner: isize, rows: usize) -> Self {
        match self {
            Self::Armed(expected) if expected == owner && (1..=MAX_CHOICES).contains(&rows) => {
                Self::Opening { owner, rows }
            }
            _ => self.refuse(),
        }
    }

    fn initialized(self, dialog: isize, list: isize, rows: usize) -> Self {
        match self {
            Self::Opening { owner, rows: expected }
                if expected == rows && dialog != 0 && dialog != owner
                    && list != 0 && list != owner && list != dialog =>
            {
                Self::Initialized(Initialized { owner, dialog, list, rows })
            }
            _ => self.refuse(),
        }
    }

    fn snapshot(self, dialog: isize, list: isize, row: isize, rows: usize, outcome: isize) -> Self {
        match self {
            Self::Initialized(initialized)
                if initialized.dialog == dialog && initialized.list == list
                    && initialized.rows == rows && (0..rows as isize).contains(&row)
                    && snapshot_result(row, rows) == outcome
                    && matches!(decode_result(outcome, rows),
                        PickerResult::Selected(index) if index == row as usize) =>
            {
                Self::Snapshot(Snapshot { initialized, row: row as usize, outcome })
            }
            _ => self.refuse(),
        }
    }

    fn notification(self, dialog: isize, button: isize, outcome: isize) -> Self {
        match self {
            Self::Snapshot(snapshot)
                if snapshot.initialized.dialog == dialog && snapshot.outcome == outcome
                    && button != 0 && button != snapshot.initialized.owner
                    && button != dialog && button != snapshot.initialized.list =>
            {
                Self::Notified(Observation { snapshot, button })
            }
            _ => self.refuse(),
        }
    }

    fn ended(self, dialog: isize, outcome: isize, successful: bool) -> Self {
        match self {
            Self::Notified(receipt)
                if successful && receipt.snapshot.initialized.dialog == dialog
                    && receipt.snapshot.outcome == outcome =>
            {
                Self::Ended(receipt)
            }
            _ => self.refuse(),
        }
    }

    fn returned(self, owner: isize, raw: isize, decoded: &PickerResult) -> Self {
        match self {
            Self::Ended(receipt)
                if receipt.snapshot.initialized.owner == owner && receipt.snapshot.outcome == raw
                    && matches!(decoded, PickerResult::Selected(index) if *index == receipt.snapshot.row) =>
            {
                Self::Complete(receipt)
            }
            _ => self.refuse(),
        }
    }

    fn take(self) -> (Self, Option<PickerReceipt>) {
        match self {
            Self::Complete(receipt) => (Self::Spent, Some(PickerReceipt(receipt))),
            _ => (self.refuse(), None),
        }
    }
}

thread_local! {
    // Same UI thread as the original synchronous dialog. The callback
    // neither allocates nor blocks on a receiver; unavailable TLS cannot
    // provide a receipt. An arm is never reused on this thread.
    static STATE: Cell<State> = const { Cell::new(State::Dormant) };
}

fn update(f: impl FnOnce(State) -> State) {
    let _ = STATE.try_with(|cell| cell.set(f(cell.get())));
}

// Only a future explicit diagnostic test caller, after independently
// proving its owned foreground UI thread, may arm this observer.
pub(super) fn arm(owner: isize) -> bool {
    STATE.try_with(|cell| {
        let (state, armed) = cell.get().arm(owner);
        cell.set(state);
        armed
    }).unwrap_or(false)
}

pub(super) fn note_opening(owner: isize, rows: usize) {
    update(|state| state.opening(owner, rows));
}

// Called only after every actual row tag and the empty selection passed
// the unchanged initialization checks and the real UI state is ready.
pub(super) fn note_initialized(dialog: isize, list: isize, rows: usize) {
    update(|state| state.initialized(dialog, list, rows));
}

// Called only after the original snapshot read and row-tag check completed.
// The positive result is not itself the notification or dialog return.
pub(super) fn note_snapshot(dialog: isize, list: isize, row: isize, rows: usize, outcome: isize) {
    update(|state| state.snapshot(dialog, list, row, rows, outcome));
}

// Called only in the ordinary verified button-notification branch.
pub(super) fn note_notification(dialog: isize, button: isize, outcome: isize) {
    update(|state| state.notification(dialog, button, outcome));
}

pub(super) fn note_ended(dialog: isize, outcome: isize, successful: bool) {
    update(|state| state.ended(dialog, outcome, successful));
}

// Only after the actual synchronous DialogBox call returned and the
// original decoder produced its actual result.
pub(super) fn note_returned(owner: isize, raw: isize, decoded: &PickerResult) {
    update(|state| state.returned(owner, raw, decoded));
}

pub(super) fn take() -> Option<PickerReceipt> {
    STATE.try_with(|cell| {
        let (state, receipt) = cell.get().take();
        cell.set(state);
        receipt
    }).ok().flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    // All numeric values here are synthetic state-machine stimuli, not
    // HWNDs or evidence of actual picker invocation.
    fn initialized() -> State {
        let (armed, ok) = State::Dormant.arm(1);
        assert!(ok);
        armed.opening(1, 3).initialized(2, 3, 3)
    }

    fn snap() -> State {
        initialized().snapshot(2, 3, 1, 3, 11)
    }

    fn notified() -> State {
        snap().notification(2, 4, 11)
    }

    fn complete() -> State {
        notified().ended(2, 11, true).returned(1, 11, &PickerResult::Selected(1))
    }

    #[test]
    fn passive_receipt_requires_full_ordered_return_and_is_one_shot() {
        let (spent, receipt) = complete().take();
        let Some(receipt) = receipt else { panic!("complete synthetic receipt absent") };
        assert!(receipt.matches_witness(1, 2, 3, 4, 3, 1));
        assert!(!receipt.matches_witness(1, 2, 3, 4, 3, 0));
        assert!(!receipt.matches_witness(1, 2, 3, 5, 3, 1));
        assert!(spent.take().1.is_none());
        assert!(!spent.arm(1).1);
    }

    #[test]
    fn refuses_wrong_or_duplicate_open_initialization_and_snapshot() {
        let (armed, _) = State::Dormant.arm(1);
        assert!(armed.opening(9, 3).initialized(2, 3, 3).take().1.is_none());
        assert!(armed.opening(1, 3).opening(1, 3).take().1.is_none());
        assert!(armed.opening(1, 3).initialized(1, 3, 3).take().1.is_none());
        assert!(initialized().initialized(2, 3, 3).take().1.is_none());
        assert!(initialized().snapshot(2, 3, -1, 3, 2).take().1.is_none());
        assert!(initialized().snapshot(2, 9, 1, 3, 11).take().1.is_none());
        assert!(initialized().snapshot(2, 3, 1, 3, 12).take().1.is_none());
        assert!(snap().snapshot(2, 3, 1, 3, 11).take().1.is_none());
    }

    #[test]
    fn refuses_wrong_notification_failed_end_cancel_wrong_or_duplicate_return() {
        assert!(snap().notification(2, 3, 11).take().1.is_none());
        assert!(snap().notification(2, 4, 12).take().1.is_none());
        assert!(notified().notification(2, 4, 11).take().1.is_none());
        assert!(notified().ended(2, 11, false).take().1.is_none());
        assert!(notified().ended(2, 1, true).take().1.is_none());
        assert!(notified().ended(2, 11, true).returned(1, 11, &PickerResult::Cancelled).take().1.is_none());
        assert!(notified().ended(2, 11, true).returned(1, 12, &PickerResult::Selected(1)).take().1.is_none());
        assert!(notified().ended(2, 11, true).returned(1, 11, &PickerResult::Selected(0)).take().1.is_none());
        assert!(complete().returned(1, 11, &PickerResult::Selected(1)).take().1.is_none());
    }

    #[test]
    fn unarmed_or_premature_receipt_cannot_later_become_complete() {
        assert!(State::Dormant.opening(1, 3).take().1.is_none());
        let (armed, _) = State::Dormant.arm(1);
        let (refused, receipt) = armed.take();
        assert!(receipt.is_none());
        assert!(!refused.arm(1).1);
        assert!(refused.opening(1, 3).initialized(2, 3, 3).take().1.is_none());
        assert!(notified().take().1.is_none());
    }
}
