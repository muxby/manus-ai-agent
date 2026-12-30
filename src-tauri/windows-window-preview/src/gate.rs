// The process owns the gate. A WebView reload cannot clear an uncertain
// native capture shutdown or allow another capture through this backend.
use std::sync::atomic::{AtomicU8, Ordering};

const READY: u8 = 0;
const ACTIVE: u8 = 1;
const RESTART_REQUIRED: u8 = 2;

pub const RESTART_MESSAGE: &str =
    "Windows did not confirm capture stopped. Close and reopen Manus before taking another snapshot.";
const BUSY_MESSAGE: &str = "Dismiss the previous window picker before trying again.";

pub(crate) struct CaptureGate(AtomicU8);

impl CaptureGate {
    pub(crate) const fn new() -> Self {
        Self(AtomicU8::new(READY))
    }

    pub(crate) fn state(&self) -> &'static str {
        match self.0.load(Ordering::Acquire) {
            READY => "ready",
            ACTIVE => "active",
            _ => "restart-required",
        }
    }

    pub(crate) fn shutdown_unconfirmed(&self) {
        self.0.store(RESTART_REQUIRED, Ordering::Release);
    }

    pub(crate) fn reserve(&self) -> Result<Reservation<'_>, &'static str> {
        self.0
            .compare_exchange(READY, ACTIVE, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| Reservation(self))
            .map_err(|state| if state == ACTIVE { BUSY_MESSAGE } else { RESTART_MESSAGE })
    }
}

/// Kept across the native consent dialog and the one-frame capture.
pub struct Reservation<'a>(&'a CaptureGate);

impl Reservation<'_> {
    pub(crate) fn shutdown_unconfirmed(&self) {
        self.0.shutdown_unconfirmed();
    }
}

impl Drop for Reservation<'_> {
    fn drop(&mut self) {
        // Never reset a failed teardown back to an idle state.
        let gate = self.0;
        let _ = gate.0.compare_exchange(ACTIVE, READY, Ordering::Release, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concurrent_picker_is_rejected_and_cancelling_releases_it() {
        let gate = CaptureGate::new();
        let permit = gate.reserve().unwrap();
        assert_eq!(gate.state(), "active");
        assert_eq!(gate.reserve().err(), Some(BUSY_MESSAGE));
        drop(permit);
        assert_eq!(gate.state(), "ready");
        assert!(gate.reserve().is_ok());
    }

    #[test]
    fn failed_shutdown_survives_drop_and_all_later_requests() {
        let gate = CaptureGate::new();
        let permit = gate.reserve().unwrap();
        permit.shutdown_unconfirmed();
        drop(permit);
        for _ in 0..3 {
            assert_eq!(gate.state(), "restart-required");
            assert_eq!(gate.reserve().err(), Some(RESTART_MESSAGE));
        }
    }
}
