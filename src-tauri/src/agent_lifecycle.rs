use std::{ops::Deref, sync::Arc};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RunScope {
    pub id: String,
    pub session_id: String,
}

// Private native acceptance identity minted only when the real RunGate
// accepts a root. Neither visible IDs nor a renderer lifetime can mint it.
// It grants no local inference, OS action or model permission by itself.
pub(crate) struct NativeRootIdentity(Arc<()>);

// A workspace prompt must not outlive its exact native root even if a later
// task reuses both visible labels. This separate, non-serializable witness
// cannot be converted to NativeRootIdentity or a model/child dispatch permit.
pub(crate) struct WorkspaceRunWitness(Arc<()>);
struct ChildIdentity {
    parent: Arc<()>,
    child_id: String,
}
pub(crate) struct NativeAssignedChild(Arc<ChildIdentity>);

struct ActiveRun {
    scope: RunScope,
    identity: Arc<()>,
    assignment_attempted: bool,
    assigned_child: Option<Arc<ChildIdentity>>,
}

// Returned exclusively by a successful actual start, before the native
// caller releases its run lock. Deref preserves existing scope reads;
// exact ownership cannot be recaptured later from a renderer's visible IDs.
pub struct AcceptedRun<'a>(&'a ActiveRun);
impl Deref for AcceptedRun<'_> {
    type Target = RunScope;
    fn deref(&self) -> &RunScope { &self.0.scope }
}
impl AcceptedRun<'_> {
    pub(crate) fn native_root_identity(&self) -> NativeRootIdentity {
        NativeRootIdentity(Arc::clone(&self.0.identity))
    }
}

#[derive(Default)]
pub struct RunGate(Option<ActiveRun>);

impl RunGate {
    pub fn start(&mut self, id: String, session_id: String) -> Result<AcceptedRun<'_>, &'static str> {
        if self.running(None) {
            return Err("Agent is already running");
        }
        if id.is_empty() || id.len() > 128 || session_id.is_empty() {
            return Err("Invalid agent run identity");
        }
        let accepted = self.0.insert(ActiveRun {
            scope: RunScope { id, session_id },
            identity: Arc::new(()),
            assignment_attempted: false,
            assigned_child: None,
        });
        Ok(AcceptedRun(accepted))
    }

    pub fn lookup(&self, id: &str) -> Option<&RunScope> {
        self.0.as_ref().filter(|active| active.scope.id == id).map(|active| &active.scope)
    }

    pub fn matches_session(&self, id: &str, session_id: &str) -> bool {
        self.lookup(id).is_some_and(|run| run.session_id == session_id)
    }

    pub(crate) fn workspace_witness(&self, id: &str, session: &str) -> Option<WorkspaceRunWitness> {
        self.0.as_ref().filter(|r| r.scope.id == id && r.scope.session_id == session)
            .map(|r| WorkspaceRunWitness(Arc::clone(&r.identity)))
    }

    pub(crate) fn workspace_witness_current(&self, witness: &WorkspaceRunWitness) -> bool {
        self.0.as_ref().is_some_and(|r| Arc::ptr_eq(&r.identity, &witness.0))
    }

    pub fn running(&self, id: Option<&str>) -> bool {
        id.map_or_else(|| self.0.is_some(), |id| self.lookup(id).is_some())
    }

    pub(crate) fn native_root_current(&self, root: &NativeRootIdentity) -> bool {
        self.0.as_ref().is_some_and(|active| Arc::ptr_eq(&active.identity, &root.0))
    }

    // The first narrowly selected helper owns one child attempt per exact
    // accepted native root. Burn the attempt before validating the child
    // name so a refusal cannot be retried as a different assignment. The
    // opaque child receipt remains native; it is NOT an ED4 owner or
    // dispatch permit. Ordinary root starts/finishes are unchanged.
    pub(crate) fn claim_native_assigned_child(
        &mut self, root: &NativeRootIdentity, child_id: &str,
    ) -> Option<NativeAssignedChild> {
        let active = self.0.as_mut()?;
        if !Arc::ptr_eq(&active.identity, &root.0) || active.assignment_attempted { return None; }
        active.assignment_attempted = true;
        if child_id.is_empty() || child_id.len() > 128 ||
            !child_id.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.' | b':')) {
            return None;
        }
        let child = Arc::new(ChildIdentity { parent: Arc::clone(&active.identity), child_id: child_id.to_owned() });
        active.assigned_child = Some(Arc::clone(&child));
        Some(NativeAssignedChild(child))
    }

    pub(crate) fn native_assigned_child_current(&self, child: &NativeAssignedChild, child_id: &str) -> bool {
        self.0.as_ref().is_some_and(|active| {
            Arc::ptr_eq(&active.identity, &child.0.parent) &&
                active.assigned_child.as_ref().is_some_and(|current| Arc::ptr_eq(current, &child.0)) &&
                child.0.child_id == child_id
        })
    }

    pub fn finish(&mut self, id: &str) -> Option<RunScope> {
        self.lookup(id)?;
        self.0.take().map(|active| active.scope)
    }

    // Called synchronously by the main WebView's native document-start hook,
    // never by a task response or a renderer-supplied identifier. Dropping
    // a root/child identity retires authority, not a possibly active local
    // generation. The actual native broker must retain its durable marker.
    pub fn reset_for_document_load(&mut self) -> Option<RunScope> {
        self.0.take().map(|active| active.scope)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concurrent_start_and_stale_finish_cannot_change_active_scope() {
        let mut gate = RunGate::default();
        gate.start("one".into(), "first".into()).unwrap();
        assert!(gate.start("two".into(), "second".into()).is_err());
        assert!(gate.finish("two").is_none());
        assert_eq!(gate.lookup("one").unwrap().session_id, "first");
        gate.finish("one").unwrap();
        gate.start("two".into(), "second".into()).unwrap();
        assert!(gate.finish("one").is_none());
        assert!(!gate.running(Some("one")));
        assert!(gate.running(Some("two")));
        assert!(gate.matches_session("two", "second"));
        assert!(!gate.matches_session("two", "first"));
        assert!(!gate.matches_session("one", "second"));
        assert_eq!(gate.finish("two").unwrap().session_id, "second");
        assert!(!gate.running(None));
    }

    #[test]
    fn document_reload_releases_the_old_run_and_ignores_its_late_callbacks() {
        let mut gate = RunGate::default();
        assert!(gate.reset_for_document_load().is_none());
        gate.start("old-document-run".into(), "same-session".into()).unwrap();
        let interrupted = gate.reset_for_document_load().unwrap();
        assert_eq!(interrupted.id, "old-document-run");
        assert!(!gate.running(None));

        gate.start("new-document-run".into(), "same-session".into()).unwrap();
        assert!(!gate.matches_session(&interrupted.id, "same-session"));
        assert!(gate.finish(&interrupted.id).is_none());
        assert!(gate.matches_session("new-document-run", "same-session"));
    }

    #[test]
    fn accepted_native_child_is_one_exact_attempt_per_root_even_with_fresh_capture() {
        let mut gate = RunGate::default();
        let accepted = gate.start("same-root".into(), "session".into()).unwrap();
        assert_eq!(accepted.session_id, "session");
        let root = accepted.native_root_identity();
        let duplicate_root = accepted.native_root_identity();
        let child = gate.claim_native_assigned_child(&root, "child:1").unwrap();
        assert!(gate.native_root_current(&root));
        assert!(gate.native_assigned_child_current(&child, "child:1"));
        assert!(!gate.native_assigned_child_current(&child, "child:2"));
        assert!(gate.claim_native_assigned_child(&duplicate_root, "child:1").is_none());
        assert!(gate.claim_native_assigned_child(&root, "child:2").is_none());
        gate.finish("same-root").unwrap();
        assert!(!gate.native_root_current(&root));
        assert!(!gate.native_assigned_child_current(&child, "child:1"));
        let fresh_root = gate.start("same-root".into(), "session".into()).unwrap().native_root_identity();
        assert!(gate.claim_native_assigned_child(&root, "child:1").is_none());
        let fresh_child = gate.claim_native_assigned_child(&fresh_root, "child:1").unwrap();
        assert!(gate.native_assigned_child_current(&fresh_child, "child:1"));
        assert!(!gate.native_assigned_child_current(&child, "child:1"));
        gate.reset_for_document_load().unwrap();
        assert!(!gate.native_root_current(&fresh_root));
        assert!(!gate.native_assigned_child_current(&fresh_child, "child:1"));
    }

    #[test]
    fn refused_native_child_name_consumes_the_current_root_attempt_only() {
        let mut gate = RunGate::default();
        let old = gate.start("one".into(), "session".into()).unwrap().native_root_identity();
        gate.reset_for_document_load().unwrap();
        let current = gate.start("two".into(), "session".into()).unwrap().native_root_identity();
        assert!(gate.claim_native_assigned_child(&old, "child:1").is_none());
        assert!(gate.native_root_current(&current));
        assert!(gate.claim_native_assigned_child(&current, "../child").is_none());
        assert!(gate.claim_native_assigned_child(&current, "child:1").is_none());
        assert!(gate.matches_session("two", "session"));
    }

    #[test]
    fn repeated_stop_is_a_no_op() {
        let mut gate = RunGate::default();
        gate.start("one".into(), "first".into()).unwrap();
        assert!(gate.finish("one").is_some());
        assert!(gate.finish("one").is_none());
    }
}
