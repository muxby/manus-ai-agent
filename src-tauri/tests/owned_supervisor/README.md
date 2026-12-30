# Owned Linux subtree fixture (not provider authority)

This ordinary, network-free test builds a single-purpose executable. It runs no shell or user program, accepts no PID, opens no application-data folder, and contacts no model or service. It is not a desktop command, support workflow, or part of application startup. The reviewed H76 gate has no constructor accepting this observation.

Run on Linux with its locked dependencies:

```
cargo test --locked --manifest-path src-tauri/tests/owned_supervisor/Cargo.toml -- --test-threads=1
```

The dedicated, unprivileged, non-PID-1, one-thread executable checks default SIGCHLD status and the absence of children, becomes a subreaper, then starts exactly one fixed worker (itself in another fixture role). Its worker creates a real leaf process and either exits nonzero or is stopped by its owner. Four further polls must remain pending while the adopted leaf lives. The fixture explicitly permits that leaf to exit; only after reaping the exact root and all available adopted children until ECHILD does a single-use drained observation become available. Additional tests verify a pre-existing process stays untouched and prevents admission, and that a second thread or auto-reaping signal disposition prevents admission. A timeout, EOF or successful signal cannot settle the tree. This method does not kill a process group or try to clean up unknown processes.

A drained subprocess tree is not proof of model provenance, prompt/result association, exclusive ownership of a provider or a durable marker. It does not certify external/delegating services, privileged children, alternate PID namespaces, or other processes that submit work outside this owned tree. Actual provider integration must supply its own audited fixed launch and account/catalog/endpoint binding, non-delegation, IPC lifetime and durable marker checks. Unknown outcomes must stay blocked. No inference route or marker clear is enabled here.
