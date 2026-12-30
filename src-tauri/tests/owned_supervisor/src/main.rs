// A network-free, fixed-role Linux fixture, deliberately not a desktop
// command. All participants are copies of this executable with no user data.
#![cfg_attr(not(target_os = "linux"), allow(dead_code))]
#[cfg(target_os = "linux")]
#[path = "../../../src/local_inference_owned_supervisor.rs"]
mod local_inference_owned_supervisor;

#[cfg(target_os = "linux")]
fn spawn_fixed_owned_root() -> std::io::Result<std::process::Child> {
    use std::process::{Command, Stdio};
    Command::new(std::env::current_exe()?).arg("root").env_clear().stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()
}

#[cfg(target_os = "linux")]
mod fixture {
    use super::local_inference_owned_supervisor::{DrainObservation as D, FreshSupervisor};
    use std::{env, io::{self, Read, Write}, process::{self, Command, Stdio},
        thread, time::{Duration, Instant}};

    fn fixed_role(role: &'static str) -> io::Result<Command> {
        let mut cmd = Command::new(env::current_exe()?);
        cmd.env_clear().arg(role);
        Ok(cmd)
    }

    fn read(expected: u8) -> io::Result<()> {
        let mut b = [0]; io::stdin().read_exact(&mut b)?;
        if b[0] != expected { return Err(io::Error::other("Unexpected fixture input.")); }
        Ok(())
    }

    pub fn main() -> io::Result<()> {
        let role = env::args_os().nth(1);
        match role.as_deref().and_then(|v| v.to_str()) {
            Some("leaf") => read(b'L'),
            Some("root") => {
                let mut tag = [0]; io::stdin().read_exact(&mut tag)?;
                if tag != *b"R" && tag != *b"C" { return Err(io::Error::other("Invalid fixture role.")); }
                let _owned = fixed_role("leaf")?.stdout(Stdio::null()).spawn()?;
                if tag == *b"C" {
                    io::stdout().write_all(b"K")?;
                    io::stdout().flush()?;
                    // Only the dedicated supervisor may stop this exact
                    // root. Finite fail-safe for a crashed test harness.
                    thread::sleep(Duration::from_secs(8));
                    return Err(io::Error::other("Missing fixture cancellation."));
                }
                // Exit without waiting so the actual orphan is adopted.
                process::exit(9);
            }
            Some("auto-reap-reject") => {
                // Only the disposable fixture process's own disposition.
                if unsafe { libc::signal(libc::SIGCHLD, libc::SIG_IGN) } == libc::SIG_ERR {
                    return Err(io::Error::last_os_error());
                }
                if FreshSupervisor::prepare().is_ok() { return Err(io::Error::other("Accepted auto-reaping.")); }
                println!("auto-reaping rejected");
                Ok(())
            }
            Some("extra-thread-reject") => {
                let (ready_send, ready) = std::sync::mpsc::sync_channel(0);
                let (done, wait) = std::sync::mpsc::sync_channel(0);
                let helper = thread::spawn(move || { let _ = ready_send.send(()); let _ = wait.recv(); });
                ready.recv().map_err(io::Error::other)?;
                let denied = FreshSupervisor::prepare().is_err();
                done.send(()).map_err(io::Error::other)?;
                helper.join().map_err(|_| io::Error::other("Fixture thread failed."))?;
                if !denied { return Err(io::Error::other("Accepted shared process.")); }
                println!("shared process rejected");
                Ok(())
            }
            Some("census-reject") => {
                let mut blocker = fixed_role("leaf")?.stdin(Stdio::piped()).spawn()?;
                if FreshSupervisor::prepare().is_ok() { return Err(io::Error::other("Accepted existing child.")); }
                blocker.stdin.take().unwrap().write_all(b"L")?;
                if !blocker.wait()?.success() { return Err(io::Error::other("Child failed.")); }
                println!("preexisting child rejected, untouched");
                Ok(())
            }
            Some("verify") | Some("verify-stop") => {
                use std::os::unix::process::ExitStatusExt;
                let stop = role.as_deref().and_then(|v| v.to_str()) == Some("verify-stop");
                let fresh = FreshSupervisor::prepare()?;
                let (mut owned, input, output) = fresh.start_fixed_root()?;
                let mut release = input.ok_or_else(|| io::Error::other("Missing owned pipe."))?;
                if !matches!(owned.poll()?, D::RootRunning) { return Err(io::Error::other("Missing live root.")); }
                release.write_all(if stop { b"C" } else { b"R" })?;
                if stop {
                    let mut output = output.ok_or_else(|| io::Error::other("Missing fixture output."))?;
                    let mut ready = [0]; output.read_exact(&mut ready)?;
                    if ready != *b"K" { return Err(io::Error::other("Worker did not start.")); }
                    owned.request_stop_root()?;
                }
                let deadline = Instant::now() + Duration::from_secs(8);
                loop {
                    match owned.poll()? {
                        D::RootRunning => {}
                        D::DescendantsRemain => break,
                        D::Drained { .. } => return Err(io::Error::other("Premature drain.")),
                    }
                    if Instant::now() >= deadline { return Err(io::Error::other("Root status unknown.")); }
                    thread::sleep(Duration::from_millis(4));
                }
                // Even repeated polls after root exit cannot release the
                // surviving adopted leaf (no stream or timeout shortcuts).
                for _ in 0..4 {
                    if !matches!(owned.poll()?, D::DescendantsRemain) { return Err(io::Error::other("Lost live leaf.")); }
                }
                release.write_all(b"L")?;
                loop {
                    match owned.poll()? {
                        D::Drained { root_exit, reaped_children } => {
                            let status_matches = if stop { root_exit.signal() == Some(libc::SIGKILL) }
                                else { root_exit.code() == Some(9) };
                            if !status_matches || reaped_children != 1 || owned.poll().is_ok() {
                                return Err(io::Error::other("Wrong/replayed drainage observation."));
                            }
                            break;
                        }
                        D::DescendantsRemain => {}
                        D::RootRunning => return Err(io::Error::other("Root status regressed.")),
                    }
                    if Instant::now() >= deadline { return Err(io::Error::other("Leaf status unknown.")); }
                    thread::sleep(Duration::from_millis(4));
                }
                println!("{}; live adopted leaf held; exactly one adopted leaf reaped; replay rejected",
                    if stop { "owned root killed, no release" } else { "root exit 9" });
                Ok(())
            }
            _ => Err(io::Error::other("Specify a fixed fixture role.")),
        }
    }
}

#[cfg(target_os = "linux")]
fn main() -> std::io::Result<()> { fixture::main() }
#[cfg(not(target_os = "linux"))]
fn main() { eprintln!("Linux-only subprocess fixture."); std::process::exit(1); }
