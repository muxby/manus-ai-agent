# Fixed, opt-in Linux Ollama/Qwen QA fixture

**Not an app feature.** This verifies one known test response over a genuine connection to a separately owned local child. It does not register IPC, start a desktop app, acquire a durable broker marker, submit tools/agents, query a user's existing daemon or certify exclusive client admission. No model, installer, downloads, credential or raw log is included.

Prerequisites: unprivileged x86_64 Linux, private trusted checkout (no hostile same-account code), working child subreaper, procfs, pidfd_open/getfd/send_signal permissions for one's own child, Python 3.11+, `/usr/bin/zstd`, and locked offline Rust dependencies. If any required mechanism fails, do not bypass it.

### Offline inputs (fixed layout)
An operator separately stages the original official Ollama v0.40.26 Linux AMD64 archive and exact Qwen2.5 1.5b manifest/blobs into an owner-controlled `src-tauri/target/owned-ollama-qa/input/` directory:
- `ollama-linux-amd64.tar.zst`: 1,757,318,934 bytes, SHA-256 `af4d3fd9162092b20626fcf1c28903d45fffe4b32a58a10343121467122a802d` (official Ollama GitHub release).
- `models/manifests/registry.ollama.ai/library/qwen2.5/1.5b`: 857 bytes, SHA-256 `65ec06548149b04c096a120e4a6da9d4017ea809c91734ea5631e89f96ddc57b`.
- `models/blobs/sha256-<digest>`: each of the five exact files declared by that manifest (config plus four layers). The model layer is 986,048,512 bytes, SHA-256 `183715c435899236895da3869489cc30ac241476b4971a20285b1a462818a5b4`. No other models, home folders or Ollama state are inputs.

The preparer takes **no paths, URL or executable arguments**. It verifies the whole archive before extracting only the 47 allowlisted CPU runtime leaves. It never trusts arbitrary archive paths, follows unreviewed symlinks, or overwrites an existing prepared directory. It verifies the fixed manifest before deriving/checking the exact blob names. Runtime verifies the complete executable/library inventory and copies only verified model bytes into a fresh per-run private model directory; this needs roughly one additional GB per run. Keep all prepared bytes and logs outside Git (under the ignored `src-tauri/target/`).

### Explicit normal local commands (never automatic)

```sh
python3 src-tauri/tests/owned_ollama/prepare.py --stage-fixed-qa-assets
cargo run --release --locked --offline --manifest-path src-tauri/tests/owned_ollama/Cargo.toml -- --run-fixed-private-qwen
cargo test --locked --offline --manifest-path src-tauri/tests/owned_supervisor/Cargo.toml -- --test-threads=1
```

Run only in an exclusive resource slot. No shell or user-supplied command, host, port, prompt or model argument is accepted. Each run chooses an OS-assigned port; the verified child listener must own it before connect, and the exact non-reconnecting channel must match an accepted socket in that child before any HTTP. The fixed request is sent once. The UI/model cannot mint a proof or choose a different recipient here. A clean environment/private HOME are not an OS-level filesystem or network sandbox. The verified runtime is reopened by path within the trusted same-account test namespace; this does not defend against a hostile same-UID actor. The fresh child has no inherited credential or provider environment; it uses only the dedicated runtime and per-run model/HOME, CPU, and no-cloud setting.

**Pass criteria (inference liveness, not independent arithmetic or audited task success):** exact `qwen2.5:1.5b` responds with exactly the string `7` without trimming, positive model token count, no user workspace path or app tool supplied; the still-running root must *not* be settled by HTTP completion. Graceful shutdown targets only that actual child via its pidfd. Only after the dedicated subreaper observes root status and actual ECHILD may the fixture report the owned cohort drained. A forced stop, failed graceful signal or unsuccessful root status is still a failed experiment even if the cohort later drains. The test-only owner does not signal arbitrary processes, clear a marker or release inference authority. A timeout/unsupported platform is not a pass or safe retry.

The separate subprocess tests cover a foreign listener receiving no connection, a numerically reused port not inheriting ownership, and both SIGTERM and forced root exit leaving an adopted live child pending. They also refuse shared/auto-reaping processes and pre-existing children. A verified TCP channel proves the child held those sockets at inspection, **not** that other local clients could not connect. Real production proof additionally needs private/authenticated ingress, exact app ownership and receipt association, no external inference delegation, all entrypoints coordinated, and actual durable store verification.
