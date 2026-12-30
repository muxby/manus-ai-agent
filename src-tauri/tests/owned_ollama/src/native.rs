use crate::local_inference_owned_supervisor::{
    DrainObservation as D, FreshSupervisor, OwnedSubtree,
};
use std::{
    fs,
    io::{self, Read, Write},
    net::{Ipv4Addr, TcpListener},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::OnceLock,
    thread,
    time::{Duration, Instant},
};

static PORT: OnceLock<u16> = OnceLock::new();
static RUN: OnceLock<PathBuf> = OnceLock::new();
static RUNTIME: OnceLock<PathBuf> = OnceLock::new();
fn fail(m: &'static str) -> io::Error {
    io::Error::other(m)
}
// One fixed, separately checksum-verified QA-only staging tree. Do not
// accept a local service/path/model from the command line or inherited env.
pub(super) fn spawn_fixed_owned_root() -> io::Result<Child> {
    use std::os::unix::fs::OpenOptionsExt;
    let f = RUN.get().ok_or_else(|| fail("Missing validated staging"))?;
    let runtime = RUNTIME
        .get()
        .ok_or_else(|| fail("Missing validated runtime"))?;
    let port = PORT.get().ok_or_else(|| fail("No owned fixture port"))?;
    let log = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(f.join("daemon.log"))?;
    Command::new(runtime.join("bin/ollama"))
        .arg("serve")
        .current_dir(f)
        .env_clear()
        .env("HOME", f.join("home"))
        .env("OLLAMA_MODELS", f.join("models"))
        .env("XDG_DATA_HOME", f.join("data"))
        .env("XDG_STATE_HOME", f.join("state"))
        .env("XDG_CACHE_HOME", f.join("cache"))
        .env("XDG_CONFIG_HOME", f.join("config"))
        .env("TMPDIR", f.join("tmp"))
        .env("PATH", "/usr/bin:/bin")
        .env("OLLAMA_HOST", format!("127.0.0.1:{port}"))
        .env("OLLAMA_NO_CLOUD", "1")
        .env("OLLAMA_KEEP_ALIVE", "0")
        .env("OLLAMA_NUM_PARALLEL", "1")
        .env("OLLAMA_MAX_LOADED_MODELS", "1")
        .env("OLLAMA_CONTEXT_LENGTH", "512")
        .env("CUDA_VISIBLE_DEVICES", "-1")
        .env("ROCR_VISIBLE_DEVICES", "-1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::from(log))
        .spawn()
}
fn generation(owned: &mut OwnedSubtree) -> io::Result<()> {
    let port = *PORT.get().unwrap();
    let until = Instant::now() + Duration::from_secs(15);
    let mut stream = loop {
        match owned.connect_owned_loopback(port) {
            Ok(value) => break value,
            Err(e) if e.to_string() == "No matching owned listener." && Instant::now() < until => {
                thread::sleep(Duration::from_millis(70))
            }
            Err(e) => return Err(e),
        }
    };
    println!("owned listening fd and exact accepted loopback pair verified before first HTTP byte");
    let body=br#"{"model":"qwen2.5:1.5b","stream":false,"keep_alive":0,"options":{"temperature":0,"seed":42,"num_ctx":512,"num_predict":8,"num_thread":2},"messages":[{"role":"system","content":"Return only the requested exact single digit."},{"role":"user","content":"Return the single digit 7."}]}"#;
    let header=format!("POST /api/chat HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n",body.len());
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    stream.write_all(header.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()?;
    let until = Instant::now() + Duration::from_secs(100);
    let mut wire = Vec::new();
    let mut buf = [0u8; 1024];
    loop {
        let remaining = until
            .checked_duration_since(Instant::now())
            .filter(|d| !d.is_zero())
            .ok_or_else(|| fail("Response deadline"))?;
        stream.set_read_timeout(Some(remaining))?;
        let n = stream.read(&mut buf)?;
        if n == 0 {
            break;
        }
        if wire.len() + n > 16 * 1024 {
            return Err(fail("Response too large"));
        }
        wire.extend_from_slice(&buf[..n]);
    }
    let split = wire
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or_else(|| fail("Missing response"))?;
    let header = std::str::from_utf8(&wire[..split]).map_err(|_| fail("Bad header"))?;
    if header.lines().next() != Some("HTTP/1.1 200 OK") {
        return Err(fail("Provider did not return 200"));
    }
    let data = &wire[split + 4..];
    let mut lengths = header
        .lines()
        .filter_map(|l| l.split_once(':'))
        .filter(|(k, _)| k.eq_ignore_ascii_case("content-length"));
    let length = lengths
        .next()
        .and_then(|(_, v)| v.trim().parse::<usize>().ok());
    if length != Some(data.len())
        || lengths.next().is_some()
        || header
            .lines()
            .any(|l| l.to_ascii_lowercase().starts_with("transfer-encoding:"))
    {
        return Err(fail("Expected one bounded non-chunked response"));
    }
    let v: serde_json::Value = serde_json::from_slice(data)?;
    if v["done"] != true
        || v["model"] != "qwen2.5:1.5b"
        || v["message"]["role"] != "assistant"
        || v["message"]["content"].as_str() != Some("7")
        || v["eval_count"].as_u64().unwrap_or(0) == 0
    {
        return Err(fail("Actual result was not the fixed exact model/answer"));
    }
    println!(
        "actual fixed qwen2.5:1.5b returned exact digit 7; emitted tokens={}",
        v["eval_count"]
    );
    if !matches!(owned.poll()?, D::RootRunning) {
        return Err(fail("Fixture root unexpectedly exited"));
    }
    println!("complete HTTP response did not settle owned daemon");
    Ok(())
}
pub(super) fn run() -> io::Result<()> {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new("--run-fixed-private-qwen"))
        || args.next().is_some()
    {
        return Err(fail("Explicit --run-fixed-private-qwen required; no path, prompt, host or other option accepted"));
    }
    let (runtime, run) = crate::provenance::verified_fresh_stage()?;
    RUNTIME
        .set(runtime)
        .map_err(|_| fail("Runtime already bound"))?;
    RUN.set(run).map_err(|_| fail("Run already bound"))?;
    let reserved = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    PORT.set(reserved.local_addr()?.port())
        .map_err(|_| fail("Port already selected"))?;
    let fresh = FreshSupervisor::prepare()?;
    drop(reserved);
    let (mut owned, _, _) = fresh.start_fixed_root()?;
    let result = generation(&mut owned);
    let graceful = owned.request_graceful_stop_root();
    let start = Instant::now();
    let mut forced = false;
    loop {
        match owned.poll()? {
            D::RootRunning
                if (graceful.is_err() || start.elapsed() > Duration::from_secs(20)) && !forced =>
            {
                // Fixed owned root only. A signal/EOF never authorizes release.
                owned.request_stop_root()?;
                forced = true;
            }
            D::RootRunning | D::DescendantsRemain => {}
            D::Drained {
                root_exit,
                reaped_children,
            } => {
                println!("kernel ECHILD after owned root status={root_exit}, additionally reaped owned descendants={reaped_children}; no marker or production grant minted");
                // Cohort drainage remains a real observation after a forced or
                // unsuccessful exit, but it is not a passing graceful-shutdown
                // experiment. Preserve a preceding generation error as well.
                result?;
                if graceful.is_err() || forced || !root_exit.success() {
                    return Err(fail("Owned cohort drained without a verified graceful clean exit"));
                }
                return Ok(());
            }
        }
        if start.elapsed() > Duration::from_secs(65) {
            return Err(fail(
                "Owned generation terminal unknown: do not enable or retry",
            ));
        }
        thread::sleep(Duration::from_millis(50));
    }
}
