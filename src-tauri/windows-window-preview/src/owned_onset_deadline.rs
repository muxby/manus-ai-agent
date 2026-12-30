//! Diagnostic-only absolute onset fence. Not a product or general action API.
//! The owned test caller scopes one existing immutable deadline; worker
//! conversion/frame hooks receive only its copied Instant. A final clock
//! sample is a cooperative fence, not an atomic scheduling guarantee.
//! The earlier independent host job watchdog remains mandatory.
use std::{
    cell::Cell,
    marker::PhantomData,
    rc::Rc,
    time::Instant,
};

const REFUSED: &str = "Owned diagnostic deadline or scope refused.";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Effect { Picker, Capture }

#[derive(Clone, Copy)]
struct Armed { effect: Effect, at: Instant }

thread_local! {
    static ARMED: Cell<Option<Armed>> = const { Cell::new(None) };
}

// The exact caller thread owns the guard. Other threads do not inherit
// its scope; the selected capture envelope explicitly carries only at.
pub(crate) struct OnsetLease { _local: PhantomData<Rc<()>> }
impl Drop for OnsetLease {
    fn drop(&mut self) { ARMED.with(|slot| slot.set(None)); }
}

pub(crate) fn arm(effect: Effect, at: Instant) -> Result<OnsetLease, &'static str> {
    check_at(Some(at))?;
    ARMED.with(|slot| {
        if slot.get().is_some() { return Err(REFUSED); }
        check_at(Some(at))?;
        slot.set(Some(Armed { effect, at }));
        Ok(OnsetLease { _local: PhantomData })
    })
}

pub(crate) fn check_at(at: Option<Instant>) -> Result<(), &'static str> {
    if at.is_some_and(|at| Instant::now() >= at) { Err(REFUSED) }
    else { Ok(()) }
}

pub(crate) fn current(effect: Effect) -> Result<Option<Instant>, &'static str> {
    let at = ARMED.with(|slot| match slot.get() {
        None => Ok(None), // Existing unarmed ordinary cfg(test) paths only.
        Some(armed) if armed.effect == effect => Ok(Some(armed.at)),
        Some(_) => Err(REFUSED),
    })?;
    check_at(at)?;
    Ok(at)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{thread, time::Duration};

    #[test]
    fn exact_local_lease_blocks_cross_effect_and_nested_or_expired_arm() {
        let now = Instant::now();
        assert!(arm(Effect::Picker, now).is_err());
        assert_eq!(current(Effect::Picker).unwrap(), None);
        let at = now + Duration::from_secs(30);
        let lease = arm(Effect::Picker, at).unwrap();
        assert_eq!(current(Effect::Picker).unwrap(), Some(at));
        assert!(current(Effect::Capture).is_err());
        assert!(arm(Effect::Picker, at).is_err());
        assert_eq!(thread::spawn(move || current(Effect::Picker).unwrap()).join().unwrap(), None);
        drop(lease);
        assert_eq!(current(Effect::Capture).unwrap(), None);
    }

    #[test]
    fn captured_instant_remains_exact_and_refuses_at_or_after_deadline() {
        let now = Instant::now();
        assert!(check_at(Some(now)).is_err());
        assert!(check_at(None).is_ok());
        let at = now + Duration::from_secs(30);
        let lease = arm(Effect::Capture, at).unwrap();
        let captured = current(Effect::Capture).unwrap();
        assert_eq!(captured, Some(at));
        assert!(thread::spawn(move || check_at(captured).is_ok()).join().unwrap());
        drop(lease);
        assert!(check_at(Some(now)).is_err());
    }
}
