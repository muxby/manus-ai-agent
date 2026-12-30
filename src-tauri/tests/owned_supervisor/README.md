# Owned Linux subtree fixture (not provider authority)

This ordinary Linux fixture builds a single-purpose executable. It runs no shell or user program, accepts no PID, opens no application-data folder, and contacts no model or external service. One test connects only to the fixture's own IPv4 loopback server. It is not a desktop command, support workflow, or part of application startup. The reviewed H76 gate has no constructor accepting this observation.

Run on Linux with its locked dependencies:

```
cargo test --locked --manifest-path src-tauri/tests/owned_supervisor/Cargo.toml -- --test-threads=1
```

The dedicated, unprivileged, non-PID-1, one-thread executable checks default SIGCHLD status and the absence of children, becomes a subreaper, then starts exactly one fixed worker (itself in another fixture role). Its worker creates a real leaf process and either exits nonzero or is stopped by its owner. Four further polls must remain pending while the adopted leaf lives. The fixture explicitly permits that leaf to exit; only after reaping the exact root and all available adopted children until ECHILD does a single-use drained observation become available. Additional tests verify a pre-existing process stays untouched and prevents admission, and that a second thread or auto-reaping signal disposition prevents admission. A timeout, EOF or successful signal cannot settle the tree. This method does not kill a process group or try to clean up unknown processes.

A drained subprocess tree is not proof of model provenance, prompt/result association, exclusive ownership of a provider or a durable marker. It does not certify external/delegating services, privileged children, alternate PID namespaces, or other processes that submit work outside this owned tree. Actual provider integration must supply its own audited fixed launch and account/catalog/endpoint binding, non-delegation, IPC lifetime and durable marker checks. Unknown outcomes must stay blocked. No inference route or marker clear is enabled here.

The peer test requires Linux pidfd_open/pidfd_getfd access to one's own direct child; denial is not a successful verification. Before any TCP connection, the native code identifies the exact, non-SO_REUSEPORT loopback listener in that child and keeps the duplicated listener open. Before returning the connected stream it additionally checks the accepted TCP socket in the same child, including both peer addresses. A different localhost listener is rejected without accepting even a connection. The fixture's PING/PONG does not settle the running child. There are no HTTP or provider calls and no marker authority in this source.

Peer association is **not exclusive client admission**: another local process can still connect to a loopback server unless a separate authenticated/private transport or isolation boundary prevents it. A pinned channel cannot establish that nobody else generated work on the daemon. This fixture never turns that fact, even combined with a drained process tree, into admission or a durable gate-clear receipt.
