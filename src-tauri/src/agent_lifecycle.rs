use std::{ops::Deref, sync::{Arc, OnceLock}};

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

// Held identity/attempt associations only. These are intentionally not
// native plan approval, model admission, a marker/ticket, a tool result,
// physical terminal or permission to perform an effect. The unregistered
// future native owner must additionally authenticate the actual main
// document, selected source, fixed recipient and trusted one-use review.
// Do not reconstruct any of these identities from renderer-supplied IDs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum NativePairKind { TwoCounts, CountAndSlug }

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum NativePairSlot { A, B }
impl NativePairSlot {
    const fn index(self) -> usize { match self { Self::A => 0, Self::B => 1 } }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum NativePairTool { WordCount, Slugify }

struct NativePairMemberIdentity {
    parent: Arc<()>,
    plan: Arc<()>,
    slot: NativePairSlot,
    tool: NativePairTool,
    literal: String,
}
struct NativePairIdentity {
    parent: Arc<()>,
    stamp: Arc<()>,
    kind: NativePairKind,
    members: [Arc<NativePairMemberIdentity>; 2],
}

// All fields stay native/private; no Serde, public constructors or Debug
// exposing literals. A plan can yield references to its real stored members;
// a fresh reference never creates another member or another attempt.
pub(crate) struct NativePairPlan(Arc<NativePairIdentity>);
pub(crate) struct NativePairMember(Arc<NativePairMemberIdentity>);
impl NativePairPlan {
    pub(crate) fn kind(&self) -> NativePairKind { self.0.kind }
    pub(crate) fn member(&self, slot: NativePairSlot) -> NativePairMember {
        NativePairMember(Arc::clone(&self.0.members[slot.index()]))
    }
}
impl NativePairMember {
    pub(crate) fn slot(&self) -> NativePairSlot { self.0.slot }
    pub(crate) fn tool(&self) -> NativePairTool { self.0.tool }
    pub(crate) fn literal(&self) -> &str { &self.0.literal }
}

struct NativePairProposalIdentity {
    member: Arc<NativePairMemberIdentity>,
}
// The distinct type fixes this one purpose: an assigned member's first
// proposal preparation attempt. It cannot authorize an answer, review,
// registry execution, ED4 reservation or physical provider send. The
// receiver must not treat the mere existence of this association as any
// of those missing proofs. No retry/clear/reset or answer factory here.
pub(crate) struct NativePairProposalAttempt(Arc<NativePairProposalIdentity>);

struct ActiveNativePair {
    plan: Arc<NativePairIdentity>,
    proposal_attempts: [Option<Arc<NativePairProposalIdentity>>; 2],
    // Logical effect closure only. Until the real broker can associate the
    // precise physical ticket/cohort with each member, retiring either
    // member conservatively closes the entire pair. Retain the original
    // members/attempt records; never infer no-launch or terminal from this.
    retired_by: Option<Arc<NativePairMemberIdentity>>,
}

fn exact_pair_literal(text: &str) -> bool {
    // Same bounded UTF-8/forbidden-category fence as the existing H76
    // assigned first-proposal transport. &str already rejects surrogate/
    // malformed UTF-8. No normalization, trimming or rewriting of bytes.
    static FORBIDDEN: OnceLock<Option<regex::Regex>> = OnceLock::new();
    let forbidden = FORBIDDEN.get_or_init(|| regex::Regex::new(r"[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]").ok());
    text.len() <= 1024 && !text.trim().is_empty() &&
        forbidden.as_ref().is_some_and(|pattern| !pattern.is_match(text))
}

struct ActiveRun {
    scope: RunScope,
    identity: Arc<()>,
    assignment_attempted: bool,
    assigned_child: Option<Arc<ChildIdentity>>,
    assigned_pair: Option<ActiveNativePair>,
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
            assigned_pair: None,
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

    // Pure held identity/latch association. A future effect-capable caller
    // must separately authenticate the fixed pair at native review; the
    // actual trust/consent/document issuer remains absent here.
    // Only the exact accepted native root can contend for the very same
    // irreversible single-assignment latch. Never fake a second RunGate,
    // root or dummy assigned_child to represent two members. Burn on the
    // current root before validating EITHER literal, so a failure of B
    // cannot expose A or allow retry/switch to the single mode.
    pub(crate) fn claim_native_pair(
        &mut self, root: &NativeRootIdentity, kind: NativePairKind, first: &str, second: &str,
    ) -> Option<NativePairPlan> {
        let active = self.0.as_mut()?;
        if !Arc::ptr_eq(&active.identity, &root.0) || active.assignment_attempted { return None; }
        active.assignment_attempted = true;
        if first == second || !exact_pair_literal(first) || !exact_pair_literal(second) { return None; }
        let stamp = Arc::new(());
        let member = |slot, tool, literal: &str| Arc::new(NativePairMemberIdentity {
            parent: Arc::clone(&active.identity),
            plan: Arc::clone(&stamp),
            slot, tool, literal: literal.to_owned(),
        });
        let second_tool = match kind {
            NativePairKind::TwoCounts => NativePairTool::WordCount,
            NativePairKind::CountAndSlug => NativePairTool::Slugify,
        };
        let members = [
            member(NativePairSlot::A, NativePairTool::WordCount, first),
            member(NativePairSlot::B, second_tool, second),
        ];
        let plan = Arc::new(NativePairIdentity {
            parent: Arc::clone(&active.identity), stamp, kind, members,
        });
        // Both immutable slots were validated and constructed. One atomic
        // publication under the caller's actual run mutex; no partial member.
        active.assigned_pair = Some(ActiveNativePair {
            plan: Arc::clone(&plan), proposal_attempts: [None, None], retired_by: None,
        });
        Some(NativePairPlan(plan))
    }

    // Read-only identity association, even when the pair's logical effect
    // lane is closed. This says only that the original run still retains
    // the exact immutable plan/member, not that any effect is permissible.
    pub(crate) fn native_pair_member_bound(
        &self, root: &NativeRootIdentity, plan: &NativePairPlan, member: &NativePairMember,
    ) -> bool {
        self.0.as_ref().is_some_and(|active| {
            Arc::ptr_eq(&active.identity, &root.0) &&
                Arc::ptr_eq(&active.identity, &plan.0.parent) &&
                Arc::ptr_eq(&active.identity, &member.0.parent) &&
                Arc::ptr_eq(&plan.0.stamp, &member.0.plan) &&
                active.assigned_pair.as_ref().is_some_and(|pair| {
                    Arc::ptr_eq(&pair.plan, &plan.0) &&
                        Arc::ptr_eq(&pair.plan.members[member.0.slot.index()], &member.0)
                })
        })
    }

    // One separate predicate for a logically open member association;
    // still NOT native origin/consent, actual provider admission or a grant.
    pub(crate) fn native_pair_member_current(
        &self, root: &NativeRootIdentity, plan: &NativePairPlan, member: &NativePairMember,
    ) -> bool {
        self.native_pair_member_bound(root, plan, member) &&
            self.0.as_ref().and_then(|active| active.assigned_pair.as_ref())
                .is_some_and(|pair| pair.retired_by.is_none())
    }

    // Future native Stop/retirement owner only: the genuine user/native
    // origin of that decision remains a separate prerequisite. Close the
    // whole logical pair because this type cannot know whether either
    // member may own a physical/in-flight marker/ticket. Return value means
    // only the exact logical association changed for the first time. It is
    // NOT a Stop acknowledgement, result, cancellation, terminal, safe
    // pre-dispatch abandon or proof of clear. Do not finish/remove the root,
    // refund the mode/attempt, signal a process or release any global gate.
    pub(crate) fn retire_native_pair_member_association(
        &mut self, root: &NativeRootIdentity, plan: &NativePairPlan, member: &NativePairMember,
    ) -> bool {
        if !self.native_pair_member_bound(root, plan, member) { return false; }
        let Some(pair) = self.0.as_mut().and_then(|active| active.assigned_pair.as_mut()) else { return false; };
        if pair.retired_by.is_some() { return false; }
        pair.retired_by = Some(Arc::clone(&member.0));
        true
    }

    // One precisely bound proposal intent per actual member, consumed before
    // fallible request construction. This is not a scheduler or ED4 seat.
    // Its FUTURE native caller must select an eligible slot only after live
    // origin/consent and actual global gate checks under run -> broker locks;
    // don't burn while merely queued, and don't issue a request from this
    // type. No other purpose is representable by this operation.
    pub(crate) fn claim_native_pair_proposal_attempt(
        &mut self, root: &NativeRootIdentity, plan: &NativePairPlan, member: &NativePairMember,
    ) -> Option<NativePairProposalAttempt> {
        if !self.native_pair_member_current(root, plan, member) { return None; }
        let pair = self.0.as_mut()?.assigned_pair.as_mut()?;
        let attempt = &mut pair.proposal_attempts[member.0.slot.index()];
        if attempt.is_some() { return None; }
        let identity = Arc::new(NativePairProposalIdentity { member: Arc::clone(&member.0) });
        *attempt = Some(Arc::clone(&identity));
        Some(NativePairProposalAttempt(identity))
    }

    // Read-only retained association of the same proposal attempt, including
    // a logically retired pair while the original root remains stored. It
    // is not a ticket/terminal or permission to release one. Once this root
    // is removed the predicate refuses; the actual future broker MUST keep
    // its original physical ticket/cohort/durable marker custody separately
    // through Stop/reload/finish and genuine clear, rather than rely on
    // this predicate or reconstruct from a newer run/labels.
    pub(crate) fn native_pair_proposal_attempt_bound(
        &self, root: &NativeRootIdentity, plan: &NativePairPlan, member: &NativePairMember,
        attempt: &NativePairProposalAttempt,
    ) -> bool {
        self.native_pair_member_bound(root, plan, member) &&
            Arc::ptr_eq(&member.0, &attempt.0.member) &&
            self.0.as_ref().and_then(|active| active.assigned_pair.as_ref())
                .and_then(|pair| pair.proposal_attempts[member.0.slot.index()].as_ref())
                .is_some_and(|stored| Arc::ptr_eq(stored, &attempt.0))
    }

    // Logical current is distinct from immutable retained identity. A
    // retired pair's attempt can never fund a later proposal/effect even
    // though its exact association remains stored for inspection. Native
    // origin/consent and the actual singleton provider ticket still require
    // independent authentic evidence before any future effect.
    pub(crate) fn native_pair_proposal_attempt_current(
        &self, root: &NativeRootIdentity, plan: &NativePairPlan, member: &NativePairMember,
        attempt: &NativePairProposalAttempt,
    ) -> bool {
        self.native_pair_member_current(root, plan, member) &&
            self.native_pair_proposal_attempt_bound(root, plan, member, attempt)
    }

    pub fn finish(&mut self, id: &str) -> Option<RunScope> {
        self.lookup(id)?;
        self.0.take().map(|active| active.scope)
    }

    // Held exact native LOGICAL root removal. The future trusted native
    // owner must already own the original accepted NativeRootIdentity and
    // authenticate the real purpose-specific host retirement decision.
    // Caller serializes this with the original run lock; never reconstitute
    // the owner from public/session labels or a workspace witness. An old
    // native root cannot retire a same-label replacement run. Returning
    // RunScope is only logical lifecycle data, NOT user Stop proof, a
    // physical/provider terminal, signal, ED4 release or durable marker
    // clear. The actual broker must retain its original ticket/cohort and
    // unresolved marker custody independently after this removal. No
    // production caller or change to the existing label-based finish.
    pub(crate) fn finish_exact_native_root(&mut self, root: &NativeRootIdentity) -> Option<RunScope> {
        if !self.native_root_current(root) { return None; }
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
