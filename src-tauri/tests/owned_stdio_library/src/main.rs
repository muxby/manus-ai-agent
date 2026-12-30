//! Held synthetic library worker supervisor. No product IPC/marker/receipt.
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
#[path = "../../../src/local_inference_owned_supervisor.rs"]
mod local_inference_owned_supervisor;
mod protocol;
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
mod native {
    use crate::{
        local_inference_owned_supervisor::{DrainObservation as D, FreshSupervisor, OwnedSubtree},
        protocol::{self, Parsed, Phase},
    };
    use sha2::{Digest, Sha256};
    use std::{
        fs::{self, File, OpenOptions},
        io::{self, Read, Write},
        os::{fd::AsRawFd, unix::fs::OpenOptionsExt},
        process::{Child, Command, Stdio},
        thread,
        time::{Duration, Instant},
    };

    const MODEL: &str = "/verified-model.gguf";
    const WORKER: &str = "/runtime/worker";
    fn fail(msg: &'static str) -> io::Error {
        io::Error::other(msg)
    }
    fn pin() -> io::Result<serde_json::Value> {
        serde_json::from_str(include_str!("../pinned-inputs.json")).map_err(io::Error::other)
    }
    fn check_regular(path: &str, size: u64, digest: &str) -> io::Result<()> {
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC)
            .open(path)?;
        let meta = file.metadata()?;
        if !meta.is_file() || meta.len() != size {
            return Err(fail("Pinned asset size/type mismatch"));
        }
        let mut read = file.take(size + 1);
        let mut h = Sha256::new();
        let mut buf = [0u8; 65536];
        let mut total = 0u64;
        loop {
            let n = read.read(&mut buf)?;
            if n == 0 {
                break;
            }
            total += n as u64;
            if total > size {
                return Err(fail("Pinned asset grew"));
            }
            h.update(&buf[..n]);
        }
        if total != size || format!("{:x}", h.finalize()) != digest {
            return Err(fail("Pinned asset digest mismatch"));
        }
        Ok(())
    }
    fn exact_hash(item: &serde_json::Value, path: &str) -> io::Result<()> {
        check_regular(
            path,
            item["size"]
                .as_u64()
                .ok_or_else(|| fail("Missing pinned size"))?,
            item["sha256"]
                .as_str()
                .ok_or_else(|| fail("Missing pinned digest"))?,
        )
    }
    fn names(path: &str) -> io::Result<Vec<String>> {
        let mut v = fs::read_dir(path)?
            .map(|r| {
                r.and_then(|e| {
                    e.file_name()
                        .into_string()
                        .map_err(|_| fail("Noncanonical filesystem leaf"))
                })
            })
            .collect::<Result<Vec<_>, _>>()?;
        v.sort();
        Ok(v)
    }
    fn ro(mounts: &str, path: &str) -> bool {
        mounts.lines().any(|line| {
            let cols: Vec<_> = line.split_whitespace().take(6).collect();
            cols.len() == 6 && cols[4] == path && cols[5].split(',').any(|v| v == "ro")
        })
    }
    fn confinement() -> io::Result<()> {
        if std::env::var("HOME").as_deref() != Ok("/tmp")
            || std::process::id() <= 1
            || names("/")?
                != [
                    "dev",
                    "lib",
                    "lib64",
                    "probe",
                    "proc",
                    "runtime",
                    "tmp",
                    "verified-model.gguf",
                ]
        {
            return Err(fail("Unexpected confined root or HOME"));
        }
        let status = fs::read_to_string("/proc/self/status")?;
        let field = |key: &str| {
            status.lines().find_map(|l| {
                l.split_once(':')
                    .filter(|(k, _)| *k == key)
                    .map(|(_, v)| v.trim())
            })
        };
        if field("CapEff").and_then(|v| u64::from_str_radix(v, 16).ok()) != Some(0)
            || field("NoNewPrivs") != Some("1")
            || field("Seccomp") != Some("2")
        {
            return Err(fail("Kernel confinement absent"));
        }
        let mounts = fs::read_to_string("/proc/self/mountinfo")?;
        if [
            "/probe",
            "/runtime",
            MODEL,
            "/lib64/ld-linux-x86-64.so.2",
            "/lib/x86_64-linux-gnu/libc.so.6",
            "/lib/x86_64-linux-gnu/libgcc_s.so.1",
            "/lib/x86_64-linux-gnu/libstdc++.so.6",
            "/lib/x86_64-linux-gnu/libm.so.6",
            "/lib/x86_64-linux-gnu/libgomp.so.1",
        ]
        .iter()
        .any(|p| !ro(&mounts, p))
        {
            return Err(fail("Exact reviewed read-only mounts absent"));
        }
        if names("/lib64")? != ["ld-linux-x86-64.so.2"]
            || names("/lib")? != ["x86_64-linux-gnu"]
            || names("/lib/x86_64-linux-gnu")?
                != [
                    "libc.so.6",
                    "libgcc_s.so.1",
                    "libgomp.so.1",
                    "libm.so.6",
                    "libstdc++.so.6",
                ]
        {
            return Err(fail("Unexpected runtime library inventory"));
        }
        let mut rl = libc::rlimit {
            rlim_cur: 0,
            rlim_max: 0,
        };
        if unsafe { libc::getrlimit(libc::RLIMIT_NOFILE, &mut rl) } != 0
            || rl.rlim_cur > 256
            || rl.rlim_max > 256
        {
            return Err(fail("Unbounded descriptor inventory"));
        }
        for fd in 3..rl.rlim_cur as i32 {
            if unsafe { libc::fcntl(fd, libc::F_GETFD) } >= 0
                || io::Error::last_os_error().raw_os_error() != Some(libc::EBADF)
            {
                return Err(fail("Unexpected inherited descriptor"));
            }
        }
        let interfaces = fs::read_to_string("/proc/net/dev")?;
        let mut n = interfaces
            .lines()
            .skip(2)
            .filter_map(|l| l.split_once(':').map(|(k, _)| k.trim()));
        if n.next() != Some("lo") || n.next().is_some() {
            return Err(fail("Unexpected network interface"));
        }
        let s = unsafe { libc::socket(libc::AF_INET, libc::SOCK_STREAM | libc::SOCK_CLOEXEC, 0) };
        if s >= 0 {
            unsafe {
                libc::close(s);
            };
            return Err(fail("Socket creation not denied"));
        }
        if io::Error::last_os_error().raw_os_error() != Some(libc::EPERM) {
            return Err(fail("Missing reviewed socket restriction"));
        }
        Ok(())
    }
    fn assets() -> io::Result<()> {
        let pin = pin()?;
        let vendor = pin["vendor_runtime"]
            .as_object()
            .ok_or_else(|| fail("Missing fixed vendor set"))?;
        let mut exact = vendor.keys().cloned().collect::<Vec<_>>();
        exact.push("worker".into());
        exact.sort();
        if names("/runtime")? != exact {
            return Err(fail("Unexpected vendor/worker leaves"));
        }
        for (leaf, item) in vendor {
            if !leaf.starts_with("lib") || leaf.contains('/') || leaf.contains("..") {
                return Err(fail("Invalid pinned leaf"));
            }
            let path = format!("/runtime/{leaf}");
            if let Some(target) = item["link"].as_str() {
                if !vendor.contains_key(target)
                    || target.contains('/')
                    || fs::read_link(&path)?.as_os_str() != target
                {
                    return Err(fail("Wrong exact pinned library link"));
                }
            } else {
                exact_hash(item, &path)?;
            }
        }
        let sys = pin["system_runtime"]
            .as_object()
            .ok_or_else(|| fail("Missing fixed system set"))?;
        for (leaf, item) in sys {
            if leaf.contains('/') || leaf.contains("..") {
                return Err(fail("Invalid system leaf"));
            }
            let path = if leaf == "ld-linux-x86-64.so.2" {
                format!("/lib64/{leaf}")
            } else {
                format!("/lib/x86_64-linux-gnu/{leaf}")
            };
            exact_hash(item, &path)?;
        }
        let expected = option_env!("MANUS_FIXED_NATIVE_LIBRARY_WORKER_SHA256")
            .filter(|s| {
                s.len() == 64
                    && s.bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            })
            .ok_or_else(|| fail("Missing compile-time worker digest"))?;
        let size = option_env!("MANUS_FIXED_NATIVE_LIBRARY_WORKER_SIZE")
            .and_then(|s| s.parse::<u64>().ok())
            .filter(|s| *s > 0 && *s <= 16 * 1024 * 1024)
            .ok_or_else(|| fail("Missing compile-time worker size"))?;
        check_regular(WORKER, size, expected)?;
        exact_hash(&pin["model"], MODEL)?;
        Ok(())
    }
    pub(super) fn spawn_fixed_owned_root() -> io::Result<Child> {
        Command::new(WORKER)
            .env_clear()
            .env("HOME", "/tmp")
            .env("OMP_NUM_THREADS", "2")
            .current_dir("/tmp")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
    }
    // Error after a successful exact spawn is never acceptance. Try
    // stopping only that retained child, independently observe any actual
    // drain, and report uncertainty if the observation itself is lost.
    fn fail_owned(owned: &mut OwnedSubtree, msg: &'static str) -> io::Result<()> {
        let _requested = owned.request_stop_root();
        let end = Instant::now() + Duration::from_secs(8);
        loop {
            match owned.poll() {
                Ok(D::Drained {
                    root_exit,
                    reaped_children,
                }) => {
                    eprintln!("Failed fixture cleanup: root {root_exit}, observed ECHILD, reaped {reaped_children}; no result");
                    break;
                }
                Err(_) => {
                    eprintln!("Owned cleanup unknown; enclosing private QA PID namespace retires, no terminal claim");
                    break;
                }
                _ if Instant::now() >= end => {
                    eprintln!("Owned cleanup deadline; enclosing private QA PID namespace retires, no terminal claim");
                    break;
                }
                _ => thread::sleep(Duration::from_millis(20)),
            }
        }
        Err(fail(msg))
    }

    pub(super) fn run() -> io::Result<()> {
        let mut args = std::env::args_os().skip(1);
        let phase = match args.next().as_deref().and_then(|s| s.to_str()) {
            Some("--fixed-liveness") => Phase::Liveness,
            Some("--fixed-proposal") => Phase::Proposal,
            _ => return Err(fail("Explicit fixed phase required")),
        };
        if args.next().is_some() {
            return Err(fail("No additional options"));
        }
        (|| {
            confinement()?;
            assets()
        })()
        .map_err(|e| {
            eprintln!("REFUSED BEFORE CHILD LAUNCH: {e}");
            e
        })?;
        let mut nonce = [0u8; 16];
        File::open("/dev/urandom")?.read_exact(&mut nonce)?;
        let frame = protocol::request(phase, nonce)?;
        let ns = fs::read_link("/proc/self/ns/net")?;
        println!(
            "verified isolated no-network namespace {}, exact private worker/model/runtime",
            ns.display()
        );
        let (mut owned, input, output) =
            FreshSupervisor::prepare()?
                .start_fixed_root()
                .map_err(|e| {
                    eprintln!("Owned spawn/custody unavailable: {e}; no terminal claim");
                    e
                })?;
        println!("LAUNCHED EXACT OWNED NATIVE LIBRARY WORKER");
        let (mut input, mut out) = match (input, output) {
            (Some(i), Some(o)) => (i, o),
            _ => return fail_owned(&mut owned, "Missing fixed owned pipes"),
        };
        // This one fixed frame is much smaller than the private pipe buffer.
        let mut bad = input.write_all(&frame).is_err();
        drop(input);
        let fd = out.as_raw_fd();
        let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
        if flags < 0 || unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } < 0 {
            return fail_owned(&mut owned, "Owned output unavailable; no safe retry");
        }
        let start = Instant::now();
        let mut wire = Vec::with_capacity(protocol::MAX_WIRE);
        let mut eof = false;
        let mut drained = None;
        let mut stopping = false;
        while start.elapsed() < Duration::from_secs(115) {
            if !eof {
                let mut buf = [0u8; 1024];
                match out.read(&mut buf) {
                    Ok(0) => eof = true,
                    Ok(n) if wire.len() + n <= protocol::MAX_WIRE => {
                        wire.extend_from_slice(&buf[..n])
                    }
                    Ok(_) => bad = true,
                    Err(e)
                        if matches!(
                            e.kind(),
                            io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                        ) => {}
                    Err(_) => bad = true,
                }
            }
            if drained.is_none() {
                match owned.poll() {
                    Err(_) => return fail_owned(&mut owned, "Owned observation failed; no result"),
                    Ok(D::Drained {
                        root_exit,
                        reaped_children,
                    }) => drained = Some((root_exit, reaped_children)),
                    Ok(D::RootRunning | D::DescendantsRemain) => {}
                }
            }
            if let Some((status, reaped)) = drained {
                if eof {
                    println!("owned library worker root {status}; kernel ECHILD; additional descendants reaped={reaped}");
                    if bad || stopping || !status.success() {
                        return Err(fail("Owned worker incomplete; no result"));
                    }
                    let (actual, count) = protocol::response(phase, nonce, &wire)?;
                    match actual {
                Parsed::Liveness=>println!("actual raw fixed digit 7; generated tokens={count}"),
                Parsed::ExactProposal=>println!("actual exact typed proposal for fixed Utility.wordCount literal; generated tokens={count}; no tool ran"),
                Parsed::Refusal=>{println!("actual valid model refusal; generated tokens={count}; no tool or next stage");std::process::exit(2);}
             }
                    return Ok(());
                }
            }
            if (bad || start.elapsed() > Duration::from_secs(100)) && !stopping && drained.is_none()
            {
                stopping = true;
                if owned.request_stop_root().is_err() {
                    return fail_owned(&mut owned, "Exact owned stop unavailable; no result");
                }
            }
            thread::sleep(Duration::from_millis(10));
        }
        if drained.is_none() {
            return fail_owned(
                &mut owned,
                "Unknown owned worker terminal/output; no retry or grant",
            );
        }
        Err(fail(
            "Worker cohort drained but exact output not confirmed; no result",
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
    eprintln!("Unprivileged x86_64 Linux required");
    std::process::exit(1);
}
