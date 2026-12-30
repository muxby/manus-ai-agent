#![cfg(target_os = "linux")]
use std::process::Command;
fn run(role: &str) -> String {
    let output = Command::new(env!("CARGO_BIN_EXE_manus-owned-subtree-fixture"))
        .env_clear().arg(role).output().unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    String::from_utf8(output.stdout).unwrap()
}
#[test]
fn live_orphan_blocks_drain_until_its_real_exit_and_reap() {
    assert!(run("verify").contains("exactly one adopted leaf reaped; replay rejected"));
}
#[test]
fn existing_child_cannot_be_claimed_or_reaped_by_new_supervisor() {
    assert!(run("census-reject").contains("preexisting child rejected, untouched"));
}
#[test]
fn cancelling_owned_root_cannot_release_surviving_child() {
    assert!(run("verify-stop").contains("owned root killed, no release; live adopted leaf held"));
}
#[test]
fn auto_reaping_disposition_disallows_admission() {
    assert!(run("auto-reap-reject").contains("auto-reaping rejected"));
}
#[test]
fn existing_additional_thread_disallows_admission() {
    assert!(run("extra-thread-reject").contains("shared process rejected"));
}
#[test]
fn matching_owned_accepted_tcp_peer_required_before_any_fixture_exchange() {
    assert!(run("verify-owned-peer").contains("unrelated listener never contacted; accepted peer pinned"));
}
#[test]
fn graceful_stop_of_exact_root_still_waits_for_the_adopted_leaf() {
    assert!(run("verify-graceful").contains("owned root killed, no release; live adopted leaf held"));
}
#[test]
fn same_port_after_owner_exit_does_not_inherit_peer_trust() {
    assert!(run("verify-rebound-port").contains("same numeric port after owner exit rejected"));
}
