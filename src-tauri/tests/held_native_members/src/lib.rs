//! Standalone held QA of actual native identity/latch source.
//! These are synthetic run associations, never installed app acceptance,
//! native modal consent, ED4 admission, provider or registry authority.
#![forbid(unsafe_code)]

#[cfg(test)]
#[path = "../../../src/agent_lifecycle.rs"]
mod agent_lifecycle;

#[cfg(test)]
#[path = "../../../src/workspace_origin.rs"]
mod workspace_origin;

#[cfg(test)]
mod tests {
    use super::agent_lifecycle::{NativePairKind, NativePairSlot, NativePairTool, NativeRootIdentity, RunGate};
    use std::{sync::{Arc, Barrier, Mutex}, thread};

    const A: &str = "red fox";
    const B: &str = "blue heron";
    fn start(gate: &mut RunGate) -> NativeRootIdentity {
        gate.start("same-root".into(), "same-session".into()).unwrap().native_root_identity()
    }

    #[test]
    fn accepted_pair_has_two_immutable_members_in_one_real_run_and_no_single_mode() {
        for (kind, second_tool) in [(NativePairKind::TwoCounts, NativePairTool::WordCount),
            (NativePairKind::CountAndSlug, NativePairTool::Slugify)] {
            let mut gate = RunGate::default();
            let root = start(&mut gate);
            let first = String::from(A);
            let second = String::from(B);
            let plan = gate.claim_native_pair(&root, kind, &first, &second).unwrap();
            drop(first); drop(second);
            let a = plan.member(NativePairSlot::A);
            let b = plan.member(NativePairSlot::B);
            assert_eq!(plan.kind(), kind);
            assert_eq!((a.slot(), a.tool(), a.literal()), (NativePairSlot::A, NativePairTool::WordCount, A));
            assert_eq!((b.slot(), b.tool(), b.literal()), (NativePairSlot::B, second_tool, B));
            assert!(gate.native_root_current(&root));
            assert!(gate.native_pair_member_current(&root, &plan, &a));
            assert!(gate.native_pair_member_current(&root, &plan, &b));
            assert!(gate.claim_native_assigned_child(&root, "child:1").is_none());
            assert!(gate.claim_native_pair(&root, kind, A, B).is_none());
            assert!(gate.claim_native_pair(&root, NativePairKind::TwoCounts, "third", "fourth").is_none());
        }
    }

    #[test]
    fn existing_single_guard_wins_even_when_single_input_is_refused() {
        for child_id in ["child:1", "../invalid"] {
            let mut gate = RunGate::default();
            let root = start(&mut gate);
            let single = gate.claim_native_assigned_child(&root, child_id);
            assert_eq!(single.is_some(), child_id == "child:1");
            if let Some(single) = single {
                assert!(gate.native_assigned_child_current(&single, child_id));
            }
            assert!(gate.claim_native_pair(&root, NativePairKind::TwoCounts, A, B).is_none());
            assert!(gate.claim_native_pair(&root, NativePairKind::CountAndSlug, A, B).is_none());
            assert!(gate.claim_native_assigned_child(&root, "child:2").is_none());
        }
    }

    #[test]
    fn refused_pair_validates_both_original_literals_and_burns_only_that_run() {
        let over = "é".repeat(513); // exactly 1026 UTF-8 bytes
        for (first, second) in [("", B), (A, ""), (A, A), (A, "\u{00a0}"),
            (A, "\u{0085}"), ("a\r", B), (A, "b\u{feff}"), (A, "b\u{2028}"),
            (A, "b\u{202e}"), (A, over.as_str()), (over.as_str(), B)] {
            let mut gate = RunGate::default();
            let root = start(&mut gate);
            assert!(gate.claim_native_pair(&root, NativePairKind::CountAndSlug, first, second).is_none());
            assert!(gate.claim_native_pair(&root, NativePairKind::TwoCounts, A, B).is_none());
            assert!(gate.claim_native_assigned_child(&root, "child:1").is_none());
            assert!(gate.native_root_current(&root));
            gate.reset_for_document_load().unwrap();
            let fresh = start(&mut gate);
            assert!(gate.claim_native_pair(&root, NativePairKind::TwoCounts, A, B).is_none());
            assert!(gate.claim_native_pair(&fresh, NativePairKind::TwoCounts, A, B).is_some());
        }
    }

    #[test]
    fn valid_utf8_preserves_exact_whitespace_normalization_and_byte_boundary() {
        let mut gate = RunGate::default();
        let root = start(&mut gate);
        let first = "é".repeat(512);
        let second = " e\u{301}\u{00a0}x ";
        let p = gate.claim_native_pair(&root, NativePairKind::CountAndSlug, &first, second).unwrap();
        assert_eq!(p.member(NativePairSlot::A).literal().as_bytes(), first.as_bytes());
        assert_eq!(p.member(NativePairSlot::B).literal().as_bytes(), second.as_bytes());
        assert_eq!(p.member(NativePairSlot::A).literal().len(), 1024);
    }

    #[test]
    fn one_proposal_association_per_exact_member_even_with_fresh_handle() {
        let mut gate = RunGate::default();
        let root = start(&mut gate);
        let p = gate.claim_native_pair(&root, NativePairKind::CountAndSlug, A, B).unwrap();
        let (a, b) = (p.member(NativePairSlot::A), p.member(NativePairSlot::B));
        let a_attempt = gate.claim_native_pair_proposal_attempt(&root, &p, &a).unwrap();
        let duplicate_a = p.member(NativePairSlot::A);
        assert!(gate.native_pair_proposal_attempt_current(&root, &p, &duplicate_a, &a_attempt));
        assert!(gate.claim_native_pair_proposal_attempt(&root, &p, &duplicate_a).is_none());
        assert!(!gate.native_pair_proposal_attempt_current(&root, &p, &b, &a_attempt));
        let b_attempt = gate.claim_native_pair_proposal_attempt(&root, &p, &b).unwrap();
        assert!(gate.native_pair_proposal_attempt_current(&root, &p, &b, &b_attempt));
        assert!(!gate.native_pair_proposal_attempt_current(&root, &p, &a, &b_attempt));
        // Dropping the handle after a failed hypothetical later preparation
        // does not restore the irreversible attempt. No real ED4 reservation.
        drop(a_attempt); drop(b_attempt);
        assert!(gate.claim_native_pair_proposal_attempt(&root, &p, &a).is_none());
        assert!(gate.claim_native_pair_proposal_attempt(&root, &p, &b).is_none());
    }

    #[test]
    fn finish_and_reload_retire_exact_plan_member_and_attempt_despite_label_reuse() {
        for document_reload in [false, true] {
            let mut gate = RunGate::default();
            let old_root = start(&mut gate);
            let old = gate.claim_native_pair(&old_root, NativePairKind::CountAndSlug, A, B).unwrap();
            let old_a = old.member(NativePairSlot::A);
            let old_attempt = gate.claim_native_pair_proposal_attempt(&old_root, &old, &old_a).unwrap();
            if document_reload { gate.reset_for_document_load().unwrap(); }
            else { gate.finish("same-root").unwrap(); }
            let root = start(&mut gate); // identical visible labels
            assert!(gate.claim_native_pair(&old_root, NativePairKind::CountAndSlug, A, B).is_none());
            let p = gate.claim_native_pair(&root, NativePairKind::CountAndSlug, A, B).unwrap();
            let a = p.member(NativePairSlot::A);
            assert!(!gate.native_pair_member_current(&old_root, &old, &old_a));
            assert!(!gate.native_pair_member_current(&root, &old, &old_a));
            assert!(!gate.native_pair_member_current(&root, &p, &old_a));
            assert!(!gate.native_pair_member_current(&root, &old, &a));
            assert!(!gate.native_pair_proposal_attempt_current(&root, &p, &a, &old_attempt));
            assert!(gate.claim_native_pair_proposal_attempt(&root, &p, &old_a).is_none());
            assert!(gate.claim_native_pair_proposal_attempt(&old_root, &p, &a).is_none());
            let current = gate.claim_native_pair_proposal_attempt(&root, &p, &a).unwrap();
            assert!(gate.native_pair_proposal_attempt_current(&root, &p, &a, &current));
        }
    }

    #[test]
    fn independent_run_gates_with_same_labels_cannot_cross_authority() {
        let mut left = RunGate::default();
        let mut right = RunGate::default();
        let left_root = start(&mut left);
        let right_root = start(&mut right);
        let p = left.claim_native_pair(&left_root, NativePairKind::TwoCounts, A, B).unwrap();
        let a = p.member(NativePairSlot::A);
        assert!(right.claim_native_pair(&left_root, NativePairKind::TwoCounts, A, B).is_none());
        assert!(!right.native_pair_member_current(&right_root, &p, &a));
        assert!(right.claim_native_pair_proposal_attempt(&right_root, &p, &a).is_none());
        assert!(right.claim_native_assigned_child(&right_root, "child:1").is_some());
        assert!(left.claim_native_pair_proposal_attempt(&left_root, &p, &a).is_some());
    }

    #[test]
    fn actual_run_mutex_serializes_single_and_pair_claim_race_for_one_latch() {
        for _ in 0..32 {
            let mut gate = RunGate::default();
            let accepted = gate.start("race".into(), "session".into()).unwrap();
            let (root1, root2) = (accepted.native_root_identity(), accepted.native_root_identity());
            let gate = Arc::new(Mutex::new(gate));
            let barrier = Arc::new(Barrier::new(3));
            let single = { let gate = Arc::clone(&gate); let barrier = Arc::clone(&barrier);
                thread::spawn(move || { barrier.wait(); gate.lock().unwrap().claim_native_assigned_child(&root1, "child:1").is_some() }) };
            let pair = { let gate = Arc::clone(&gate); let barrier = Arc::clone(&barrier);
                thread::spawn(move || { barrier.wait(); gate.lock().unwrap().claim_native_pair(&root2, NativePairKind::CountAndSlug, A, B).is_some() }) };
            barrier.wait();
            assert_ne!(single.join().unwrap(), pair.join().unwrap());
            assert!(gate.lock().unwrap().running(Some("race")));
        }
    }

    #[test]
    fn actual_run_mutex_serializes_competing_fixed_pair_modes() {
        for _ in 0..32 {
            let mut gate = RunGate::default();
            let accepted = gate.start("race".into(), "session".into()).unwrap();
            let (root1, root2) = (accepted.native_root_identity(), accepted.native_root_identity());
            let gate = Arc::new(Mutex::new(gate));
            let barrier = Arc::new(Barrier::new(3));
            let spawn = |root, kind| { let gate = Arc::clone(&gate); let barrier = Arc::clone(&barrier);
                thread::spawn(move || { barrier.wait(); gate.lock().unwrap().claim_native_pair(&root, kind, A, B).is_some() }) };
            let left = spawn(root1, NativePairKind::TwoCounts);
            let right = spawn(root2, NativePairKind::CountAndSlug);
            barrier.wait();
            assert_ne!(left.join().unwrap(), right.join().unwrap());
        }
    }

    #[test]
    fn actual_run_mutex_serializes_duplicate_member_proposal_attempts() {
        for _ in 0..32 {
            let mut gate = RunGate::default();
            let root = start(&mut gate);
            let plan = Arc::new(gate.claim_native_pair(&root, NativePairKind::TwoCounts, A, B).unwrap());
            let root = Arc::new(root);
            let gate = Arc::new(Mutex::new(gate));
            let barrier = Arc::new(Barrier::new(3));
            let spawn = || { let (gate, root, plan, barrier) = (Arc::clone(&gate), Arc::clone(&root), Arc::clone(&plan), Arc::clone(&barrier));
                thread::spawn(move || { let member = plan.member(NativePairSlot::A); barrier.wait();
                    gate.lock().unwrap().claim_native_pair_proposal_attempt(&root, &plan, &member).is_some() }) };
            let one = spawn(); let two = spawn(); barrier.wait();
            assert_ne!(one.join().unwrap(), two.join().unwrap());
            let member_b = plan.member(NativePairSlot::B);
            assert!(gate.lock().unwrap().claim_native_pair_proposal_attempt(&root, &plan, &member_b).is_some());
        }
    }

    #[test]
    fn retiring_unstarted_member_closes_whole_pair_but_retains_identity_and_root() {
        let mut gate = RunGate::default();
        let root = start(&mut gate);
        let p = gate.claim_native_pair(&root, NativePairKind::CountAndSlug, A, B).unwrap();
        let (a, b) = (p.member(NativePairSlot::A), p.member(NativePairSlot::B));
        assert!(gate.retire_native_pair_member_association(&root, &p, &a));
        // No trustworthy physical-ticket observation exists here, so even
        // an apparently unstarted sibling cannot gain a new effect.
        for member in [&a, &b] {
            assert!(gate.native_pair_member_bound(&root, &p, member));
            assert!(!gate.native_pair_member_current(&root, &p, member));
            assert!(gate.claim_native_pair_proposal_attempt(&root, &p, member).is_none());
            assert!(!gate.retire_native_pair_member_association(&root, &p, member));
        }
        assert!(gate.native_root_current(&root));
        assert!(gate.running(Some("same-root")));
        assert!(gate.start("other".into(), "other-session".into()).is_err());
        assert!(gate.claim_native_assigned_child(&root, "child:1").is_none());
        assert!(gate.claim_native_pair(&root, NativePairKind::TwoCounts, A, B).is_none());
    }

    #[test]
    fn retiring_other_member_preserves_exact_attempt_only_as_read_only_identity() {
        let mut gate = RunGate::default();
        let root = start(&mut gate);
        let p = gate.claim_native_pair(&root, NativePairKind::TwoCounts, A, B).unwrap();
        let (a, b) = (p.member(NativePairSlot::A), p.member(NativePairSlot::B));
        let a_attempt = gate.claim_native_pair_proposal_attempt(&root, &p, &a).unwrap();
        assert!(gate.native_pair_proposal_attempt_bound(&root, &p, &a, &a_attempt));
        assert!(gate.native_pair_proposal_attempt_current(&root, &p, &a, &a_attempt));
        // B has no attempt, but this code cannot prove which physical
        // generation (if any) exists or has settled. Close both logically.
        assert!(gate.retire_native_pair_member_association(&root, &p, &b));
        assert!(gate.native_pair_proposal_attempt_bound(&root, &p, &a, &a_attempt));
        assert!(!gate.native_pair_proposal_attempt_current(&root, &p, &a, &a_attempt));
        assert!(!gate.native_pair_proposal_attempt_bound(&root, &p, &b, &a_attempt));
        assert!(!gate.native_pair_proposal_attempt_current(&root, &p, &b, &a_attempt));
        assert!(gate.claim_native_pair_proposal_attempt(&root, &p, &a).is_none());
        assert!(gate.claim_native_pair_proposal_attempt(&root, &p, &b).is_none());
        assert!(gate.finish("same-root").is_some());
        // Losing the RunGate record is NOT physical settlement. A future
        // broker must retain exact original ticket custody independently.
        assert!(!gate.native_pair_proposal_attempt_bound(&root, &p, &a, &a_attempt));
        assert!(!gate.native_pair_member_bound(&root, &p, &a));
    }

    #[test]
    fn stale_member_retirement_and_attempt_cannot_touch_identically_labelled_replacement() {
        let mut gate = RunGate::default();
        let old_root = start(&mut gate);
        let old = gate.claim_native_pair(&old_root, NativePairKind::CountAndSlug, A, B).unwrap();
        let old_a = old.member(NativePairSlot::A);
        let old_attempt = gate.claim_native_pair_proposal_attempt(&old_root, &old, &old_a).unwrap();
        gate.reset_for_document_load().unwrap();
        let root = start(&mut gate);
        let p = gate.claim_native_pair(&root, NativePairKind::CountAndSlug, A, B).unwrap();
        let a = p.member(NativePairSlot::A);
        let b = p.member(NativePairSlot::B);
        assert!(!gate.retire_native_pair_member_association(&old_root, &old, &old_a));
        assert!(!gate.retire_native_pair_member_association(&root, &p, &old_a));
        assert!(!gate.retire_native_pair_member_association(&root, &old, &a));
        assert!(!gate.native_pair_proposal_attempt_bound(&root, &p, &a, &old_attempt));
        assert!(gate.native_pair_member_current(&root, &p, &a));
        assert!(gate.native_pair_member_current(&root, &p, &b));
        assert!(gate.claim_native_pair_proposal_attempt(&root, &p, &a).is_some());
        assert!(gate.retire_native_pair_member_association(&root, &p, &a));
        assert!(!gate.native_pair_member_current(&root, &p, &b));
    }

    #[test]
    fn actual_mutex_race_proposal_then_retire_or_retire_then_refuse_never_reopens() {
        for _ in 0..32 {
            let mut gate = RunGate::default();
            let root = Arc::new(start(&mut gate));
            let p = Arc::new(gate.claim_native_pair(&root, NativePairKind::CountAndSlug, A, B).unwrap());
            let gate = Arc::new(Mutex::new(gate));
            let barrier = Arc::new(Barrier::new(3));
            let propose = { let (gate, root, p, barrier) = (Arc::clone(&gate), Arc::clone(&root), Arc::clone(&p), Arc::clone(&barrier));
                thread::spawn(move || { let a = p.member(NativePairSlot::A); barrier.wait();
                    gate.lock().unwrap().claim_native_pair_proposal_attempt(&root, &p, &a) }) };
            let retire = { let (gate, root, p, barrier) = (Arc::clone(&gate), Arc::clone(&root), Arc::clone(&p), Arc::clone(&barrier));
                thread::spawn(move || { let b = p.member(NativePairSlot::B); barrier.wait();
                    gate.lock().unwrap().retire_native_pair_member_association(&root, &p, &b) }) };
            barrier.wait();
            let attempt = propose.join().unwrap();
            assert!(retire.join().unwrap());
            let (a, b) = (p.member(NativePairSlot::A), p.member(NativePairSlot::B));
            let mut g = gate.lock().unwrap();
            assert!(g.native_pair_member_bound(&root, &p, &a));
            assert!(g.native_pair_member_bound(&root, &p, &b));
            assert!(!g.native_pair_member_current(&root, &p, &a));
            assert!(!g.native_pair_member_current(&root, &p, &b));
            if let Some(attempt) = attempt {
                assert!(g.native_pair_proposal_attempt_bound(&root, &p, &a, &attempt));
                assert!(!g.native_pair_proposal_attempt_current(&root, &p, &a, &attempt));
            }
            assert!(g.claim_native_pair_proposal_attempt(&root, &p, &a).is_none());
            assert!(g.claim_native_pair_proposal_attempt(&root, &p, &b).is_none());
            assert!(g.native_root_current(&root));
        }
    }

    #[test]
    fn actual_mutex_race_competing_retirements_only_first_closes_logical_pair() {
        for _ in 0..32 {
            let mut gate = RunGate::default();
            let root = Arc::new(start(&mut gate));
            let p = Arc::new(gate.claim_native_pair(&root, NativePairKind::TwoCounts, A, B).unwrap());
            let gate = Arc::new(Mutex::new(gate));
            let barrier = Arc::new(Barrier::new(3));
            let spawn = |slot| { let (gate, root, p, barrier) = (Arc::clone(&gate), Arc::clone(&root), Arc::clone(&p), Arc::clone(&barrier));
                thread::spawn(move || { let member = p.member(slot); barrier.wait();
                    gate.lock().unwrap().retire_native_pair_member_association(&root, &p, &member) }) };
            let a = spawn(NativePairSlot::A); let b = spawn(NativePairSlot::B); barrier.wait();
            assert_ne!(a.join().unwrap(), b.join().unwrap());
            let g = gate.lock().unwrap();
            assert!(!g.native_pair_member_current(&root, &p, &p.member(NativePairSlot::A)));
            assert!(!g.native_pair_member_current(&root, &p, &p.member(NativePairSlot::B)));
            assert!(g.native_root_current(&root));
        }
    }

    #[test]
    fn actual_mutex_race_retirement_and_document_reset_never_affects_new_root() {
        for _ in 0..32 {
            let mut gate = RunGate::default();
            let old_root = Arc::new(start(&mut gate));
            let p = Arc::new(gate.claim_native_pair(&old_root, NativePairKind::CountAndSlug, A, B).unwrap());
            let old_a = p.member(NativePairSlot::A);
            let old_attempt = gate.claim_native_pair_proposal_attempt(&old_root, &p, &old_a).unwrap();
            let gate = Arc::new(Mutex::new(gate));
            let barrier = Arc::new(Barrier::new(3));
            let retire = { let (gate, root, p, barrier) = (Arc::clone(&gate), Arc::clone(&old_root), Arc::clone(&p), Arc::clone(&barrier));
                thread::spawn(move || { let member = p.member(NativePairSlot::A); barrier.wait();
                    gate.lock().unwrap().retire_native_pair_member_association(&root, &p, &member) }) };
            let reset = { let (gate, barrier) = (Arc::clone(&gate), Arc::clone(&barrier));
                thread::spawn(move || { barrier.wait(); gate.lock().unwrap().reset_for_document_load().is_some() }) };
            barrier.wait();
            let _logical_retirement_won_before_reset = retire.join().unwrap();
            assert!(reset.join().unwrap());
            let mut g = gate.lock().unwrap();
            let root = start(&mut g);
            let new_plan = g.claim_native_pair(&root, NativePairKind::CountAndSlug, A, B).unwrap();
            let new_a = new_plan.member(NativePairSlot::A);
            assert!(!g.native_pair_proposal_attempt_bound(&old_root, &p, &old_a, &old_attempt));
            assert!(!g.native_pair_proposal_attempt_bound(&root, &new_plan, &new_a, &old_attempt));
            assert!(!g.retire_native_pair_member_association(&old_root, &p, &old_a));
            assert!(g.native_pair_member_current(&root, &new_plan, &new_a));
            assert!(g.claim_native_pair_proposal_attempt(&root, &new_plan, &new_a).is_some());
        }
    }

    #[test]
    fn exact_native_finish_refuses_duplicate_old_and_foreign_root_with_same_visible_labels() {
        let mut gate = RunGate::default();
        let accepted = gate.start("same-root".into(), "same-session".into()).unwrap();
        let old = accepted.native_root_identity();
        let duplicate = accepted.native_root_identity();
        let mut other_gate = RunGate::default();
        let other = start(&mut other_gate);
        assert!(other_gate.finish_exact_native_root(&old).is_none());
        assert!(other_gate.native_root_current(&other));
        let logical = gate.finish_exact_native_root(&old).unwrap();
        assert_eq!((logical.id.as_str(), logical.session_id.as_str()), ("same-root", "same-session"));
        assert!(gate.finish_exact_native_root(&duplicate).is_none());
        let current = start(&mut gate);
        // Both visible labels reused. Only exact current native pointer can
        // remove this root. Returned labels are not a proof of any effect.
        assert!(gate.finish_exact_native_root(&old).is_none());
        assert!(gate.finish_exact_native_root(&duplicate).is_none());
        assert!(gate.finish_exact_native_root(&other).is_none());
        assert!(gate.native_root_current(&current));
        assert!(gate.finish_exact_native_root(&current).is_some());
        assert!(gate.finish_exact_native_root(&current).is_none());
        assert!(other_gate.native_root_current(&other));
    }

    #[test]
    fn exact_native_finish_invalidates_single_child_and_pair_identity_not_physical_custody() {
        let mut gate = RunGate::default();
        let single_root = start(&mut gate);
        let child = gate.claim_native_assigned_child(&single_root, "child:1").unwrap();
        assert!(gate.native_assigned_child_current(&child, "child:1"));
        assert!(gate.finish_exact_native_root(&single_root).is_some());
        assert!(!gate.native_assigned_child_current(&child, "child:1"));
        let root = start(&mut gate);
        let plan = gate.claim_native_pair(&root, NativePairKind::CountAndSlug, A, B).unwrap();
        let (a,b) = (plan.member(NativePairSlot::A), plan.member(NativePairSlot::B));
        let attempt = gate.claim_native_pair_proposal_attempt(&root, &plan, &a).unwrap();
        assert!(gate.native_pair_proposal_attempt_bound(&root, &plan, &a, &attempt));
        assert!(gate.native_pair_proposal_attempt_current(&root, &plan, &a, &attempt));
        assert!(gate.retire_native_pair_member_association(&root, &plan, &b));
        assert!(gate.native_pair_member_bound(&root, &plan, &b));
        assert!(gate.native_pair_proposal_attempt_bound(&root, &plan, &a, &attempt));
        assert!(!gate.native_pair_proposal_attempt_current(&root, &plan, &a, &attempt));
        assert!(gate.finish_exact_native_root(&single_root).is_none());
        assert!(gate.native_root_current(&root));
        assert!(gate.finish_exact_native_root(&root).is_some());
        assert!(!gate.native_pair_member_bound(&root, &plan, &a));
        assert!(!gate.native_pair_member_current(&root, &plan, &b));
        assert!(!gate.native_pair_proposal_attempt_bound(&root, &plan, &a, &attempt));
        assert!(!gate.native_pair_proposal_attempt_current(&root, &plan, &a, &attempt));
        assert!(gate.claim_native_pair_proposal_attempt(&root, &plan, &b).is_none());
        let replacement = start(&mut gate);
        assert!(gate.finish_exact_native_root(&root).is_none());
        assert!(gate.native_root_current(&replacement));
        // No ED4/provider/marker record exists in the fixture. Losing this
        // logical association says NOTHING about actual physical custody;
        // a future real broker retains original tickets independently.
    }

    #[test]
    fn actual_mutex_race_duplicate_exact_native_finish_only_first_removes_original() {
        for _ in 0..32 {
            let mut gate = RunGate::default();
            let accepted = gate.start("same-root".into(), "same-session".into()).unwrap();
            let (a,b) = (accepted.native_root_identity(), accepted.native_root_identity());
            let gate = Arc::new(Mutex::new(gate));
            let barrier = Arc::new(Barrier::new(3));
            let spawn = |root| { let (gate, barrier) = (Arc::clone(&gate), Arc::clone(&barrier));
                thread::spawn(move || { barrier.wait();
                    let won = gate.lock().unwrap().finish_exact_native_root(&root).is_some();
                    (root, won) }) };
            let a = spawn(a); let b = spawn(b); barrier.wait();
            let (a, first) = a.join().unwrap(); let (b, second) = b.join().unwrap();
            assert_ne!(first, second);
            let mut g = gate.lock().unwrap();
            assert!(!g.running(None));
            let replacement = start(&mut g);
            assert!(g.finish_exact_native_root(&a).is_none());
            assert!(g.finish_exact_native_root(&b).is_none());
            assert!(g.native_root_current(&replacement));
        }
    }

    #[test]
    fn actual_mutex_race_exact_finish_and_document_reset_do_not_remove_replacement() {
        for _ in 0..32 {
            let mut gate = RunGate::default();
            let root = start(&mut gate);
            let gate = Arc::new(Mutex::new(gate));
            let barrier = Arc::new(Barrier::new(3));
            let finish = { let (gate, barrier) = (Arc::clone(&gate), Arc::clone(&barrier));
                thread::spawn(move || { barrier.wait();
                    let won = gate.lock().unwrap().finish_exact_native_root(&root).is_some();
                    (root, won) }) };
            let reset = { let (gate, barrier) = (Arc::clone(&gate), Arc::clone(&barrier));
                thread::spawn(move || { barrier.wait(); gate.lock().unwrap().reset_for_document_load().is_some() }) };
            barrier.wait();
            let (old, exact_won) = finish.join().unwrap();
            assert_ne!(exact_won, reset.join().unwrap());
            let mut g = gate.lock().unwrap();
            let replacement = start(&mut g);
            assert!(g.finish_exact_native_root(&old).is_none());
            assert!(g.native_root_current(&replacement));
        }
    }

    #[test]
    fn actual_mutex_race_stale_exact_finish_and_new_same_label_start_never_retires_new() {
        for _ in 0..32 {
            let mut gate = RunGate::default();
            let root = start(&mut gate);
            assert!(gate.finish_exact_native_root(&root).is_some());
            let gate = Arc::new(Mutex::new(gate));
            let barrier = Arc::new(Barrier::new(3));
            let stale = { let (gate, barrier) = (Arc::clone(&gate), Arc::clone(&barrier));
                thread::spawn(move || { barrier.wait(); gate.lock().unwrap().finish_exact_native_root(&root).is_some() }) };
            let restart = { let (gate, barrier) = (Arc::clone(&gate), Arc::clone(&barrier));
                thread::spawn(move || { barrier.wait(); start(&mut gate.lock().unwrap()) }) };
            barrier.wait();
            assert!(!stale.join().unwrap());
            let replacement = restart.join().unwrap();
            let g = gate.lock().unwrap();
            assert!(g.native_root_current(&replacement));
            assert!(g.running(Some("same-root")));
        }
    }
}
