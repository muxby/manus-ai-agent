"""Explicit trusted-checkout QA only: fixed synthetic bytes/executables/predicates.
Never run a user command, file, executable path or alternate payload.
"""
import ctypes as C
import errno
import hashlib
import os
from pathlib import Path
import resource
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
BUILD = HERE.parents[1] / "target" / "owned-command-build" / "release"
OUTPUT = HERE.parents[1] / "target" / "owned-command-qa"
ENV = {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8"}
INPUT = "Held command QA: café\nOne 🔵 sample.\n".encode("utf-8")


def enforce(predicate, message):
    if not predicate:
        raise RuntimeError(message)


def fixed_owned_binary(path, static):
    enforce(path.is_file() and not path.is_symlink(), "Missing fixed built asset")
    meta = path.stat()
    enforce(meta.st_uid == os.geteuid() and not meta.st_mode & 0o022 and meta.st_size <= 16 * 1024 * 1024,
            "Unsafe fixed built asset")
    result = subprocess.run(["/usr/bin/readelf", "-l", "-d", str(path)], env=ENV,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True, timeout=5)
    if static:
        enforce(b"INTERP" not in result.stdout and b"(NEEDED)" not in result.stdout, "Static reviewed helper required")
    else:
        required = {b"libgcc_s.so.1", b"libc.so.6", b"ld-linux-x86-64.so.2"}
        actual = {line.split(b"[", 1)[1].split(b"]", 1)[0] for line in result.stdout.splitlines() if b"(NEEDED)" in line}
        enforce(actual == required and b"Requesting program interpreter: /lib64/ld-linux-x86-64.so.2" in result.stdout
                and b"RPATH" not in result.stdout and b"RUNPATH" not in result.stdout, "Unexpected probe ELF dependencies")


def seccomp_file(path):
    # Apply a narrowly defensive network/namespace/descriptor restriction after
    # bubblewrap creates private namespaces. This is trusted fixed-code QA,
    # not permission to execute arbitrary hostile code.
    lib = C.CDLL("libseccomp.so.2")
    lib.seccomp_init.argtypes = [C.c_uint32]
    lib.seccomp_init.restype = C.c_void_p
    lib.seccomp_syscall_resolve_name.argtypes = [C.c_char_p]
    lib.seccomp_syscall_resolve_name.restype = C.c_int
    lib.seccomp_rule_add.argtypes = [C.c_void_p, C.c_uint32, C.c_int, C.c_uint]
    lib.seccomp_rule_add.restype = C.c_int
    lib.seccomp_export_bpf.argtypes = [C.c_void_p, C.c_int]
    lib.seccomp_export_bpf.restype = C.c_int
    lib.seccomp_release.argtypes = [C.c_void_p]
    ctx = lib.seccomp_init(0x7FFF0000)
    enforce(bool(ctx), "Unable to establish reviewed seccomp filter")
    try:
        denied = b"""socket socketpair connect bind listen accept accept4 sendmsg recvmsg sendmmsg recvmmsg
            io_uring_setup io_uring_enter io_uring_register pidfd_getfd ptrace setns unshare bpf
            mount umount2 pivot_root chroot open_by_handle_at name_to_handle_at process_vm_readv process_vm_writev"""
        for name in denied.split():
            nr = lib.seccomp_syscall_resolve_name(name)
            enforce(nr >= 0 and lib.seccomp_rule_add(ctx, 0x00050000 | errno.EPERM, nr, 0) == 0,
                    "Unsupported reviewed seccomp restriction")
        with path.open("xb") as out:
            enforce(lib.seccomp_export_bpf(ctx, out.fileno()) == 0, "No seccomp policy")
    finally:
        lib.seccomp_release(ctx)


def limits():
    resource.setrlimit(resource.RLIMIT_NOFILE, (256, 256))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_CPU, (5, 5))
    resource.setrlimit(resource.RLIMIT_AS, (256 * 1024 ** 2, 256 * 1024 ** 2))


def stage_file(path, data, mode):
    with path.open("xb") as f:
        f.write(data)
    path.chmod(mode)


def main():
    enforce(sys.argv[1:] == ["--run-fixed-synthetic-qa"], "Explicit fixed fixture flag required")
    enforce(sys.platform == "linux" and os.uname().machine == "x86_64" and os.getuid() == os.geteuid() != 0,
            "Unprivileged fixed Linux fixture required")
    os.umask(0o077)
    helper, probe = BUILD / "held-count-bytes", BUILD.parent / "dynamic" / "release" / "held-command-probe"
    fixed_owned_binary(helper, static=True)
    fixed_owned_binary(probe, static=False)
    OUTPUT.mkdir(mode=0o700, exist_ok=True)
    enforce(OUTPUT.is_dir() and not OUTPUT.is_symlink() and OUTPUT.stat().st_uid == os.geteuid()
            and not OUTPUT.stat().st_mode & 0o077, "Unsafe fixed QA scratch")
    base = Path(tempfile.mkdtemp(prefix="run-", dir=OUTPUT))
    good, altered, oversized = base / "selected.txt", base / "altered.txt", base / "oversized.txt"
    stage_file(good, INPUT, 0o400)
    stage_file(altered, INPUT + b"changed", 0o400)
    stage_file(oversized, b"x" * 4097, 0o400)
    staged_helper = base / "count-bytes"
    with helper.open("rb") as f, staged_helper.open("xb") as out:
        shutil.copyfileobj(f, out)
    staged_helper.chmod(0o500)
    enforce(hashlib.sha256(helper.read_bytes()).digest() == hashlib.sha256(staged_helper.read_bytes()).digest(),
            "Helper staged digest changed")
    bad_helper = base / "altered-helper"
    # Benign, deliberately non-program asset for a pre-launch digest denial.
    stage_file(bad_helper, b"not the compiled helper\n", 0o500)
    empty = base / "empty-fixture-mount"
    empty.mkdir(mode=0o700)
    # The supervisor's minimal dynamic runtime matches the trusted cloud OS
    # bytes reviewed before launch. No broad library directory, inherited
    # preload, alternate loader or other host filesystem is mounted.
    pinned = [
        ("ld-linux-x86-64.so.2", "/lib64/ld-linux-x86-64.so.2",
         225672, "b2df024c2ba0a5885e975534a53531a4af5294a1427deb5518ceea2280e8fdd5"),
        ("libc.so.6", "/lib/x86_64-linux-gnu/libc.so.6",
         1995216, "c66a84daaeb6dc9e981282f22685037ba36914860f749c45dff6ab4273f4ffde"),
        ("libgcc_s.so.1", "/lib/x86_64-linux-gnu/libgcc_s.so.1",
         182856, "30c61ab012a4241bed033725a09b61f5fdd3bb7df95ee852d0b096520524c7af"),
    ]
    runtime = base / "runtime"
    runtime.mkdir(mode=0o700)
    bindings = []
    for name, mount, size, digest in pinned:
        source = Path("/usr/lib/x86_64-linux-gnu") / name
        enforce(source.is_file() and not source.is_symlink() and not source.stat().st_mode & 0o022
                and source.stat().st_size == size, "Unsupported fixed probe runtime")
        data = source.read_bytes()
        enforce(len(data) == size and hashlib.sha256(data).hexdigest() == digest, "Probe runtime digest mismatch")
        staged = runtime / name
        stage_file(staged, data, 0o500)
        enforce(hashlib.sha256(staged.read_bytes()).hexdigest() == digest, "Staged probe library mismatch")
        bindings += ["--ro-bind", str(staged), mount]
    policy = base / "deny-network.bpf"
    seccomp_file(policy)
    host_net_ns = os.readlink("/proc/self/ns/net")
    print("compiled fixed helper sha256:", hashlib.sha256(staged_helper.read_bytes()).hexdigest(), flush=True)
    print("exact finite synthetic input:", len(INPUT), "bytes", flush=True)

    def run_case(label, exe, src, extra=False, reason=None):
        with policy.open("rb") as p:
            command = [
                "/usr/bin/unshare", "--user", "--map-current-user", "--net", "--",
                "/usr/bin/bwrap", "--unshare-user", "--uid", "1000", "--gid", "1000",
                "--disable-userns", "--cap-drop", "ALL", "--unshare-pid", "--unshare-ipc", "--unshare-uts",
                "--die-with-parent", "--new-session", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
                "--chdir", "/tmp", "--ro-bind", str(exe), "/runtime/count-bytes",
                "--ro-bind", str(src), "/input/selected.txt", "--ro-bind", str(probe), "/probe",
                "--clearenv", "--setenv", "HOME", "/tmp", "--seccomp", str(p.fileno())
            ]
            command += bindings
            if extra:
                # Negative layout test adds only a benign *empty* fixture dir.
                command += ["--ro-bind", str(empty), "/unexpected"]
            command += ["--", "/probe", "--run-fixed-synthetic-count"]
            result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                    env=ENV, pass_fds=(p.fileno(),), preexec_fn=limits, timeout=20)
        enforce(len(result.stdout) <= 4096 and len(result.stderr) <= 4096, "Unbounded fixture report")
        (base / (label + ".log")).write_bytes(result.stdout + result.stderr)
        output = result.stdout.decode("utf-8", errors="strict")
        if reason is not None:
            joined = result.stderr.decode("utf-8", errors="strict")
            enforce(result.returncode != 0 and "LAUNCHED EXACT FIXED OWNED HELPER" not in output
                    and f"REFUSED BEFORE CHILD LAUNCH: {reason}" in joined,
                    f"{label}: not the required native pre-launch refusal; see private fixture log")
            print(f"{label}: native refusal before launching child", flush=True)
        else:
            enforce(result.returncode == 0 and f"actual bounded fixed command result: bytes={len(INPUT)}" in output
                    and "kernel ECHILD; root exit status: 0; additional adopted descendants reaped=0" in output
                    and "LAUNCHED EXACT FIXED OWNED HELPER" in output,
                    "Positive fixture not confirmed; no retry")
            ns = [l.rsplit(": ", 1)[1] for l in output.splitlines()
                  if l.startswith("verified exact isolated namespace and read-only")]
            enforce(len(ns) == 1 and ns[0].startswith("net:[") and ns[0] != host_net_ns,
                    "Distinct actual network-namespace witness absent")
            print(output.strip(), flush=True)

    # Require an actual probe-level refusal rather than calling a failed
    # namespace startup a passed negative. All cases use the same confinement.
    run_case("unexpected-private-mount", staged_helper, good, extra=True,
             reason="Unexpected private root mount layout")
    run_case("wrong-helper", bad_helper, good, reason="Fixed helper digest mismatch")
    run_case("changed-stage", staged_helper, altered, reason="Exact staged synthetic input mismatch")
    run_case("oversized-stage", staged_helper, oversized, reason="Missing bounded regular fixture asset")
    run_case("fixed-synthetic-byte-count", staged_helper, good)
    print("Five exact confined checks completed; no production receipt or durable marker.", flush=True)


if __name__ == "__main__":
    main()
