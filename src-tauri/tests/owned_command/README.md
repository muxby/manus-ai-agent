# Held fixed synthetic command QA (not an app feature)

This isolated Linux fixture is a feasibility test of **one actual subprocess**, not a registered tool, command language, terminal, file picker, native user-consent mechanism or durable execution broker. It has no user-selected paths, arbitrary argv, scripts, downloads, network destination, model, credentials or host commands. It never reads a user's workspace. All data is the compile-time known synthetic UTF-8 fixture (40 bytes). The single reviewed helper reads only a known read-only staged file, counts real bytes and emits one bounded decimal record. The result is not a model, JavaScript word count, tool grant, terminal permit, or audit receipt.

## Explicit trusted-checkout setup

This fixture has no automatic build hook, app registration, CI activation or downloader. It is only for x86_64 Linux with working unprivileged user/network/PID/mount namespaces, reviewed bubblewrap, libseccomp, a trusted local Rust linker/toolchain and locked cached dependencies. The operator builds exactly the fixed source into the usual private ignored QA target. Never supply a custom binary or digest. The helper is static; its digest is computed on the actual locally built reviewed source and embedded in the separately built supervisor. This is integrity relative to a trusted local build/account, not an independently signed release or protection from hostile same-account code.

From the repository root:

~~~sh
RUSTFLAGS="-C target-feature=+crt-static" cargo build --offline --locked --release \
  --manifest-path src-tauri/tests/owned_command/Cargo.toml \
  --target-dir src-tauri/target/owned-command-build --bin held-count-bytes
MANUS_FIXED_QA_HELPER_SHA256="$(sha256sum src-tauri/target/owned-command-build/release/held-count-bytes | cut -d' ' -f1)" \
  cargo build --offline --locked --release \
  --manifest-path src-tauri/tests/owned_command/Cargo.toml \
  --target-dir src-tauri/target/owned-command-build/dynamic --bin held-command-probe
python3 src-tauri/tests/owned_command/run_fixed.py --run-fixed-synthetic-qa
~~~

Use the normal local dynamic linker configuration for the second build. The runner accepts no other flags, paths, commands or endpoints. Verify the fixed ELF interpreter/dependency inventory; the helper is fully static, and only the probe requires the three exact read-only loader/library bytes staged from the trusted cloud OS. Their exact sizes and SHA-256 values are in run_fixed.py; unsupported versions refuse without execution, no path or library-directory fallback. The fixture verifies the library bytes before copying/binding, not independent distro signatures. No actual runtime binary, model, raw log or user data is in Git. All generated scratch stays under ignored src-tauri/target/.

## Exact execution and negatives

A fresh synthetic scratch per run is private. Static helper and exact input are read-only file mounts. The dynamic supervisor gets just the three pinned runtime files, not a host library tree, plus a private proc, dev and tmp. The fixed command list in the preparer creates a new down-loopback network namespace first, then separate mount/user/PID/IPC/UTS namespaces, drops capabilities, prevents new user namespaces, clears environment, and enforces reviewed seccomp network/namespace/FD transfer restrictions and bounded CPU/address-space/descriptors. It does not try to set up or use networking in the private namespace. The probe itself requires the exact root layout/read-only mounts, zero effective capabilities, no-new-privs, seccomp, closed inherited descriptors, only the loopback interface, and socket creation denied before launching any helper. The runner verifies the observed actual private network namespace differs from its own. The probe verifies the compile-time helper digest and exact staged synthetic bytes/size before using its native one-child supervisor.

Four independent real negative runs in the same confinement:
- An extra empty fixture mount breaks the exact root-layout predicate.
- A benign non-executable-content substitute fails exact helper digest.
- Altered synthetic bytes fail identity.
- 4097-byte input fails the bounded regular-file gate.

All must return explicit native refusal **before the child launches**; namespace/setup failure alone cannot pass a negative. The one positive then requires an actual spawned fixed child, exact bounded stdout from that child, root success and the supervisor's actual kernel ECHILD (whole owned cohort observed; zero additional adopted descendants in this fixed-helper trial). EOF is not completion. A timeout, unsupported platform, abnormal result or uncertain drain is failure, not authorization/retry. The existing supervisor has distinct real descendant-retention/cancel tests; this leaf-only fixture does not claim a newly tested orphan/cancellation topology.

## Evidence and limits

Initial attempt with fully static Rust supervisor at unchanged confinement failed at actual child spawn (EPERM). It did not launch the helper or claim a pass. The normal dynamic supervisor with specifically pinned/minimal read-only runtime succeeds under the same approved namespace/socket restrictions. No broad host directory mounts, socket-policy exceptions, sandbox override or ambient session was used. Four pre-launch denials + one positive passed. The independent strict actual stdout parser also passed its unit fixture; it parses the returned number, rejects malformed/extra records and compares only to the known synthetic expected bytes for this QA. A failed experiment remains distinct from the final exact source.

This proves only a bounded, reviewed **synthetic** command under these particular Linux restrictions and a known trusted child. It is not a general hostile-code sandbox (the fixed helper cannot choose arbitrary operations). It establishes no selected native file provenance or actual user approval, no durable execution marker/clear, no product audit ACK, no cross-platform support, and no installed-app route. In particular it runs on disposable unsupported overlay/tmpfs storage without any durable-operation permission. Do not turn it into an app command, reinterpret its output as an execution/approval receipt, reuse the output-folder write-only capability to read user data, add arbitrary host code or enable a general subprocess path.
