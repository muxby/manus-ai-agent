//! Stage C standalone private diagnostic prerequisite. No runtime UIA calls.
//! A signature mismatch is a compile error, not a reason to widen the check.
#![cfg(all(windows, test))]

use windows::core::{BOOL, Result as WinResult};
use windows::Win32::{
    Foundation::RECT,
    UI::Accessibility::{
        IUIAutomationElement as Element, IUIAutomationElementArray as Elements,
        IUIAutomationInvokePattern as Invoke, IUIAutomationSelectionItemPattern as Item,
        IUIAutomationSelectionPattern as Selection, UIA_PATTERN_ID,
    },
};

// Unnamed compile-time witnesses only: no API is invoked, exported or offered as
// a tool/callback. In particular, a build cannot select a row or invoke a button.
const _: unsafe fn(&Element, UIA_PATTERN_ID) -> WinResult<Item> =
    Element::GetCurrentPatternAs::<Item>;
const _: unsafe fn(&Element, UIA_PATTERN_ID) -> WinResult<Selection> =
    Element::GetCurrentPatternAs::<Selection>;
const _: unsafe fn(&Element, UIA_PATTERN_ID) -> WinResult<Invoke> =
    Element::GetCurrentPatternAs::<Invoke>;
const _: unsafe fn(&Item) -> WinResult<()> = Item::Select;
const _: unsafe fn(&Item) -> WinResult<BOOL> = Item::CurrentIsSelected;
const _: unsafe fn(&Item) -> WinResult<Element> = Item::CurrentSelectionContainer;
const _: unsafe fn(&Invoke) -> WinResult<()> = Invoke::Invoke;
const _: unsafe fn(&Selection) -> WinResult<Elements> = Selection::GetCurrentSelection;
const _: unsafe fn(&Elements) -> WinResult<i32> = Elements::Length;
const _: unsafe fn(&Elements, i32) -> WinResult<Element> = Elements::GetElement;
const _: unsafe fn(&Element) -> WinResult<RECT> = Element::CurrentBoundingRectangle;
const _: unsafe fn(&Element) -> WinResult<BOOL> = Element::CurrentIsOffscreen;
const _: unsafe fn(&Element) -> WinResult<BOOL> = Element::CurrentIsEnabled;

// Screen-space, signed, half-open rectangles from a single real PMv2 sample.
// Geometry is a refusal check, NOT proof of identity, visibility or consent.
// No offsets, hit points, scaling, screen coordinates or rectangles are emitted.
type R = [i32; 4];

fn bounded(r: R) -> bool {
    let w = i64::from(r[2]) - i64::from(r[0]);
    let h = i64::from(r[3]) - i64::from(r[1]);
    (1..=8192).contains(&w) && (1..=8192).contains(&h)
}
fn contains(outer: R, inner: R) -> bool {
    bounded(outer) && bounded(inner) && outer[0] <= inner[0] && outer[1] <= inner[1]
        && inner[2] <= outer[2] && inner[3] <= outer[3]
}
fn disjoint(a: R, b: R) -> bool {
    a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1]
}

// Only for the fixed unscrolled demo under a supported, independently checked
// PMv2 desktop. All inputs must come from the already verified selected dialog,
// exact list/client, exact row and exact snapshot button at the same stage.
// Capture again after Select and before Invoke; any movement refuses.
// This function cannot call controls, obtain a handle or arm a capture lease.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) struct FixedPickerBoxes {
    pub(super) monitor: R,
    pub(super) dialog_client: R,
    pub(super) list_client: R,
    pub(super) list_outer: R,
    pub(super) list_uia: R,
    pub(super) row_uia: R,
    pub(super) button_outer: R,
    pub(super) button_uia: R,
}
impl FixedPickerBoxes {
    pub(super) fn locally_consistent(self) -> bool {
        contains(self.monitor, self.dialog_client)
            && contains(self.dialog_client, self.list_outer)
            && contains(self.dialog_client, self.button_outer)
            && contains(self.list_outer, self.list_client)
            && self.list_uia == self.list_outer
            && self.button_uia == self.button_outer
            && contains(self.list_client, self.row_uia)
            && disjoint(self.list_outer, self.button_outer)
    }
    pub(super) fn unchanged_from(self, first: Self) -> bool {
        self == first && first.locally_consistent()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> FixedPickerBoxes {
        FixedPickerBoxes {
            monitor:[-1600,0,0,900], dialog_client:[-1200,20,-640,440],
            list_outer:[-1180,160,-660,320], list_uia:[-1180,160,-660,320],
            list_client:[-1178,162,-678,318], row_uia:[-1178,162,-678,186],
            button_outer:[-848,342,-734,370], button_uia:[-848,342,-734,370],
        }
    }
    #[test] fn negative_desktop_origin_and_edge_aligned_row_pass() {
        assert!(sample().unchanged_from(sample()));
    }
    #[test] fn clipped_row_and_scrollbar_strip_refuse() {
        for row in [[-1178,161,-678,186],[-1178,162,-677,186],[-670,162,-660,186]] {
            assert!(!FixedPickerBoxes{row_uia:row,..sample()}.locally_consistent());
        }
    }
    #[test] fn empty_reversed_overflow_and_unsupported_large_bounds_refuse() {
        for r in [[1,0,1,1],[0,1,1,0],[i32::MIN,0,i32::MAX,1],[0,0,8193,10]] {
            assert!(!bounded(r));
        }
    }
    #[test] fn native_uia_disagreement_refuses_without_snapping_or_tolerance() {
        assert!(!FixedPickerBoxes{button_uia:[-847,342,-734,370],..sample()}.locally_consistent());
        assert!(!FixedPickerBoxes{list_uia:[-1180,160,-660,319],..sample()}.locally_consistent());
    }
    #[test] fn overlapping_controls_and_partial_monitor_refuse() {
        let inside=[-840,190,-740,216];
        assert!(!FixedPickerBoxes{button_outer:inside,button_uia:inside,..sample()}.locally_consistent());
        assert!(!FixedPickerBoxes{monitor:[-1000,0,0,900],..sample()}.locally_consistent());
    }
    #[test] fn a_valid_but_changed_row_still_refuses() {
        let moved=FixedPickerBoxes{row_uia:[-1178,186,-678,210],..sample()};
        assert!(moved.locally_consistent());
        assert!(!moved.unchanged_from(sample()));
    }
}
