//! Held Linux synthetic fixture. No commands, paths or native receipts
//! accepted from a renderer. Independently records owned descendant drain.
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
#[path = "../../../../src/local_inference_owned_supervisor.rs"]
mod local_inference_owned_supervisor;
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
mod native {
    use crate::local_inference_owned_supervisor::{DrainObservation as D, FreshSupervisor};
    use manus_held_command_qa::{HELPER_ARG, HELPER_PATH, INPUT, INPUT_PATH, MAX_INPUT_BYTES};
    use sha2::{Digest, Sha256};
    use std::{
        fs::{self, File, OpenOptions},
        io::{self, Read},
        os::{fd::AsRawFd, unix::fs::OpenOptionsExt},
        process::{Child, Command, Stdio},
        thread,
        time::{Duration, Instant},
    };
    const MAX_HELPER_BYTES: u64 = 16 * 1024 * 1024;
    const MAX_OUTPUT_BYTES: usize = 128;
    fn fail(message: &'static str) -> io::Error {
        io::Error::other(message)
    }
    fn regular(path: &str, max: u64) -> io::Result<File> {
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK)
            .open(path)?;
        let meta = file.metadata()?;
        if !meta.is_file() || meta.len() > max {
            return Err(fail("Missing bounded regular fixture asset"));
        }
        Ok(file)
    }
    fn mounted_read_only(mounts: &str, path: &str) -> bool {
        mounts.lines().any(|line| {
            let cols: Vec<_> = line.split_whitespace().take(6).collect();
            cols.len() == 6 && cols[4] == path && cols[5].split(',').any(|v| v == "ro")
        })
    }
    fn confinement() -> io::Result<()> {
        if std::env::var("HOME").as_deref() != Ok("/tmp") || std::process::id() <= 1 {
            return Err(fail("Isolation prerequisites absent"));
        }
        let mut names = fs::read_dir("/")?
            .map(|v| v.map(|e| e.file_name()))
            .collect::<Result<Vec<_>, _>>()?;
        names.sort();
        let expected = [
            "dev", "input", "lib", "lib64", "probe", "proc", "runtime", "tmp",
        ]
        .map(std::ffi::OsString::from);
        if names != expected {
            return Err(fail("Unexpected private root mount layout"));
        }
        let state = fs::read_to_string("/proc/self/status")?;
        let field = |key: &str| {
            state.lines().find_map(|l| {
                l.split_once(':')
                    .filter(|(k, _)| *k == key)
                    .map(|(_, v)| v.trim())
            })
        };
        if field("CapEff").and_then(|v| u64::from_str_radix(v, 16).ok()) != Some(0)
            || field("NoNewPrivs") != Some("1")
            || field("Seccomp") != Some("2")
        {
            return Err(fail("Kernel privilege/confinement predicates absent"));
        }
        let mounts = fs::read_to_string("/proc/self/mountinfo")?;
        if [
            HELPER_PATH,
            INPUT_PATH,
            "/probe",
            "/lib64/ld-linux-x86-64.so.2",
            "/lib/x86_64-linux-gnu/libc.so.6",
            "/lib/x86_64-linux-gnu/libgcc_s.so.1",
        ]
        .iter()
        .any(|p| !mounted_read_only(&mounts, p))
        {
            return Err(fail("Required exact read-only asset mounts absent"));
        }
        let mut rl = libc::rlimit {
            rlim_cur: 0,
            rlim_max: 0,
        };
        if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut rl) } != 0
            || rl.rlim_cur > 256
            || rl.rlim_max > 256
        {
            return Err(fail("Unbounded inherited descriptor table"));
        }
        for fd in 3..rl.rlim_cur as i32 {
            if unsafe { libc::fcntl(fd, libc::F_GETFD) } >= 0
                || io::Error::last_os_error().raw_os_error() != Some(libc::EBADF)
            {
                return Err(fail("Unexpected inherited descriptor"));
            }
        }
        let interface = fs::read_to_string("/proc/net/dev")?;
        let mut names = interface
            .lines()
            .skip(2)
            .filter_map(|s| s.split_once(':').map(|(n, _)| n.trim()));
        if names.next() != Some("lo") || names.next().is_some() {
            return Err(fail("Network namespace not isolated"));
        }
        // Harmless negative check, no network request or host target.
        let fd = unsafe { libc::socket(libc::AF_INET, libc::SOCK_STREAM | libc::SOCK_CLOEXEC, 0) };
        if fd >= 0 {
            unsafe {
                libc::close(fd);
            }
            return Err(fail("Socket creation not denied"));
        }
        if io::Error::last_os_error().raw_os_error() != Some(libc::EPERM) {
            return Err(fail("Missing reviewed socket policy"));
        }
        Ok(())
    }
    fn assets() -> io::Result<()> {
        let expected = option_env!("MANUS_FIXED_QA_HELPER_SHA256")
            .filter(|s| {
                s.len() == 64
                    && s.bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            })
            .ok_or_else(|| fail("No compile-time helper digest"))?;
        let mut reader = regular(HELPER_PATH, MAX_HELPER_BYTES)?.take(MAX_HELPER_BYTES + 1);
        let mut digest = Sha256::new();
        let mut chunk = [0u8; 8192];
        let mut total = 0u64;
        loop {
            let n = reader.read(&mut chunk)?;
            if n == 0 {
                break;
            }
            total += n as u64;
            if total > MAX_HELPER_BYTES {
                return Err(fail("Helper exceeded verified bound"));
            }
            digest.update(&chunk[..n]);
        }
        if format!("{:x}", digest.finalize()) != expected {
            return Err(fail("Fixed helper digest mismatch"));
        }
        let mut bytes = Vec::with_capacity(MAX_INPUT_BYTES);
        regular(INPUT_PATH, MAX_INPUT_BYTES as u64)?
            .take((MAX_INPUT_BYTES + 1) as u64)
            .read_to_end(&mut bytes)?;
        if bytes.len() > MAX_INPUT_BYTES || std::str::from_utf8(&bytes).is_err() || bytes != INPUT {
            return Err(fail("Exact staged synthetic input mismatch"));
        }
        Ok(())
    }
    fn exact_count_record(bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > MAX_OUTPUT_BYTES {
            return Err(fail("Oversize count record"));
        }
        let digits = bytes
            .strip_prefix(b"bytes:")
            .and_then(|v| v.strip_suffix(b"\n"))
            .ok_or_else(|| fail("Invalid count record"))?;
        if digits.is_empty()
            || digits.len() > 4
            || !digits.iter().all(u8::is_ascii_digit)
            || digits.len() > 1 && digits[0] == b'0'
        {
            return Err(fail("Noncanonical count record"));
        }
        let value: usize = std::str::from_utf8(digits)
            .map_err(|_| fail("Invalid count encoding"))?
            .parse()
            .map_err(|_| fail("Invalid count"))?;
        if value > MAX_INPUT_BYTES {
            return Err(fail("Count exceeded fixed input bound"));
        }
        Ok(value)
    }
    #[cfg(test)]
    mod record_tests {
        use super::*;
        #[test]
        fn parse_only_one_actual_bounded_canonical_count() {
            assert_eq!(exact_count_record(b"bytes:40\n").unwrap(), 40);
            assert_eq!(exact_count_record(b"bytes:107\n").unwrap(), 107);
            for bad in [
                b"bytes:40".as_slice(),
                b"extra\nbytes:40\n",
                b"bytes:040\n",
                b"bytes:40\nbytes:40\n",
                b"bytes:4097\n",
                b"bytes:-1\n",
                b"bytes:3.0\n",
            ] {
                assert!(exact_count_record(bad).is_err());
            }
        }
    }
    pub(super) fn spawn_fixed_owned_root() -> io::Result<Child> {
        Command::new(HELPER_PATH)
            .arg(HELPER_ARG)
            .env_clear()
            .env("HOME", "/tmp")
            .current_dir("/tmp")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
    }
    pub(super) fn run() -> io::Result<()> {
        let mut args = std::env::args_os().skip(1);
        if args.next().as_deref() != Some(std::ffi::OsStr::new("--run-fixed-synthetic-count"))
            || args.next().is_some()
        {
            return Err(fail("Explicit fixed probe required"));
        }
        (|| {
            confinement()?;
            assets()
        })()
        .map_err(|e| {
            eprintln!("REFUSED BEFORE CHILD LAUNCH: {e}");
            e
        })?;
        let ns = fs::read_link("/proc/self/ns/net")?;
        println!(
            "verified exact isolated namespace and read-only helper/staged input: {}",
            ns.display()
        );
        let fresh = FreshSupervisor::prepare()
            .map_err(|e| io::Error::other(format!("prepare exact fresh supervisor: {e}")))?;
        let (mut owned, _, out) = fresh
            .start_fixed_root()
            .map_err(|e| io::Error::other(format!("start exact fixed helper: {e}")))?;
        println!("LAUNCHED EXACT FIXED OWNED HELPER");
        let mut out = out.ok_or_else(|| fail("Missing owned output pipe"))?;
        let fd = out.as_raw_fd();
        let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
        if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
            return Err(io::Error::last_os_error());
        }
        let mut bytes = Vec::new();
        let mut bad = false;
        let mut eof = false;
        let mut settled = None;
        let mut stopping = false;
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(8) {
            if !eof {
                let mut buf = [0; MAX_OUTPUT_BYTES];
                match out.read(&mut buf) {
                    Ok(0) => eof = true,
                    Ok(n) => {
                        if bytes.len() + n > MAX_OUTPUT_BYTES {
                            bad = true;
                        } else {
                            bytes.extend_from_slice(&buf[..n]);
                        }
                    }
                    Err(e)
                        if matches!(
                            e.kind(),
                            io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                        ) => {}
                    Err(_) => bad = true,
                }
            }
            if settled.is_none() {
                match owned.poll()? {
                    D::Drained {
                        root_exit,
                        reaped_children,
                    } => settled = Some((root_exit, reaped_children)),
                    D::RootRunning | D::DescendantsRemain => {}
                }
            }
            if let Some((status, reaped)) = settled {
                if eof {
                    println!("kernel ECHILD; root {status}; additional adopted descendants reaped={reaped}");
                    if bad || stopping || !status.success() || reaped != 0 {
                        return Err(fail("Fixed fixture incomplete"));
                    }
                    let actual = exact_count_record(&bytes)?;
                    if actual != INPUT.len() {
                        return Err(fail(
                            "Actual command count did not match known synthetic bytes",
                        ));
                    }
                    println!("actual bounded fixed command result: bytes={actual}");
                    return Ok(());
                }
            }
            if (bad || start.elapsed() > Duration::from_secs(4)) && !stopping && settled.is_none() {
                stopping = true;
                owned.request_stop_root()?;
            }
            thread::sleep(Duration::from_millis(10));
        }
        Err(fail(
            "Owned subtree/output not confirmed; no result or retry",
        ))
    }
}
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
fn spawn_fixed_owned_root() -> std::io::Result<std::process::Child> {
    native::spawn_fixed_owned_root()
}
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
fn main() -> std::io::Result<()> {
    native::run()
}
#[cfg(not(all(target_os = "linux", target_arch = "x86_64")))]
fn main() {
    eprintln!("Fixed synthetic fixture requires supported x86_64 Linux");
    std::process::exit(1);
}
