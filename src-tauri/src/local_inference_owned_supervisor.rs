//! HELD Linux child-subreaper primitive. Not part of app startup, IPC, the
//! inference gate or the provider. Its current callers are standalone
//! disposable single-threaded native fixtures. No public PID, shell, provider
//! endpoint, model or data path can be supplied. Never run in the desktop
//! process. A drained tree is NOT a VerifiedGenerationTerminal: an app must
//! separately authenticate the selected request, provider and non-delegation.
//! A signal, stream completion, root exit or elapsed time is not a drain.
//! Scope: trusted process tree in this supervisor's Linux PID namespace;
//! no ptracing, namespace-changing/detaching privileged workers, external
//! inference services, or independently elected nested persistent brokers.
use std::{
    fs, io, mem::MaybeUninit, process::{Child, ChildStdin, ChildStdout, ExitStatus}, ptr,
};

#[path = "local_inference_owned_loopback.rs"]
mod owned_loopback;

const MAX_REAPS_PER_POLL: usize = 64;

fn fail(reason: &'static str) -> io::Error { io::Error::other(reason) }

fn one_native_thread() -> io::Result<()> {
    let mut tasks = fs::read_dir("/proc/self/task")?;
    let _first = tasks.next().transpose()?.ok_or_else(|| fail("Thread inventory missing."))?;
    if tasks.next().transpose()?.is_some() {
        return Err(fail("A dedicated one-thread process is required."));
    }
    Ok(())
}

fn is_subreaper() -> io::Result<bool> {
    let mut flag: libc::c_int = 0;
    // SAFETY: PR_GET_CHILD_SUBREAPER writes one int to the supplied pointer.
    if unsafe { libc::prctl(libc::PR_GET_CHILD_SUBREAPER, &mut flag, 0, 0, 0) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(flag != 0)
}

fn ordinary_sigchld() -> io::Result<()> {
    let mut snapshot = MaybeUninit::<libc::sigaction>::uninit();
    // SAFETY: read-only query of this process's signal disposition.
    if unsafe { libc::sigaction(libc::SIGCHLD, ptr::null(), snapshot.as_mut_ptr()) } < 0 {
        return Err(io::Error::last_os_error());
    }
    let snapshot = unsafe { snapshot.assume_init() };
    if snapshot.sa_sigaction != libc::SIG_DFL || snapshot.sa_flags & libc::SA_NOCLDWAIT != 0 {
        return Err(fail("Child status disposition is not exclusively observable."));
    }
    Ok(())
}

fn no_prior_children() -> io::Result<()> {
    // P_ALL examines only children of this process. WNOWAIT ensures this
    // initial check cannot collect an unrelated pre-existing child's status.
    let mut info = MaybeUninit::<libc::siginfo_t>::zeroed();
    let r = unsafe { libc::waitid(libc::P_ALL, 0, info.as_mut_ptr(),
        libc::WEXITED | libc::WNOWAIT | libc::WNOHANG | libc::__WALL) };
    if r == -1 {
        let err = io::Error::last_os_error();
        if err.raw_os_error() == Some(libc::ECHILD) { return Ok(()); }
        return Err(err);
    }
    Err(fail("Dedicated supervisor already has children."))
}

pub(super) struct FreshSupervisor { pid: u32 }
pub(super) struct OwnedSubtree {
    supervisor_pid: u32,
    root: Child,
    root_exit: Option<ExitStatus>,
    reaped_children: usize,
    settled: bool,
}
pub(super) enum DrainObservation {
    RootRunning,
    DescendantsRemain,
    // Only a factual subprocess observation. No IPC serialization, proof
    // constructor for Gate, marker clearing method, or inference authority.
    Drained { root_exit: ExitStatus, reaped_children: usize },
}

impl FreshSupervisor {
    pub(super) fn prepare() -> io::Result<Self> {
        // PID 1 can receive unrelated orphans in its namespace and must
        // never use a dedicated per-generation drain. No elevated/set-ID
        // process is a valid fixture or a future provider supervisor.
        if std::process::id() <= 1 || unsafe { libc::geteuid() == 0 ||
            libc::getuid() != libc::geteuid() || libc::getgid() != libc::getegid() } {
            return Err(fail("An unprivileged non-init process is required."));
        }
        one_native_thread()?;
        ordinary_sigchld()?;
        if is_subreaper()? { return Err(fail("Supervisor already claimed.")); }
        no_prior_children()?;
        // SAFETY: scoped to the calling process; never signals another PID.
        if unsafe { libc::prctl(libc::PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) } != 0 {
            return Err(io::Error::last_os_error());
        }
        if !is_subreaper()? { return Err(fail("Subreaper not active.")); }
        Ok(Self { pid: std::process::id() })
    }

    // Atomic handoff from an initially childless one-thread supervisor to
    // one reviewable fixed launch. The enclosing standalone binary must
    // supply exactly one non-callback, no-argument spawn_fixed_owned_root
    // implementation. No command object, filename, PID or closure may be
    // supplied to this interface. The fixture targets each use a fixed
    // implementation; neither accepts a command or a user-selected executable.
    pub(super) fn start_fixed_root(self) -> io::Result<(OwnedSubtree, Option<ChildStdin>, Option<ChildStdout>)> {
        if self.pid != std::process::id() || !is_subreaper()? { return Err(fail("Replaced supervisor.")); }
        one_native_thread()?;
        ordinary_sigchld()?;
        no_prior_children()?;
        let mut root = super::spawn_fixed_owned_root()?;
        // Kernel confirmation that the actual returned child can be waited
        // for in this process. Noncollecting; a racy early exit still cannot
        // turn into a completion receipt here.
        let mut info = MaybeUninit::<libc::siginfo_t>::zeroed();
        let r = unsafe { libc::waitid(libc::P_PID, root.id(), info.as_mut_ptr(),
            libc::WEXITED | libc::WNOWAIT | libc::WNOHANG | libc::__WALL) };
        if r < 0 { return Err(io::Error::last_os_error()); }
        let input = root.stdin.take();
        let output = root.stdout.take();
        Ok((OwnedSubtree { supervisor_pid: self.pid, root, root_exit: None, reaped_children: 0, settled: false }, input, output))
    }
}

impl OwnedSubtree {
    // Best-effort stop of this exact still-owned direct child only. Never
    // accepts a PID and never sends a process-group/unrelated-user signal.
    // A returned Ok is explicitly NOT termination or permission for a retry.
    pub(super) fn request_stop_root(&mut self) -> io::Result<()> {
        if self.settled || self.supervisor_pid != std::process::id() || !is_subreaper()? {
            return Err(fail("Inactive supervisor."));
        }
        one_native_thread()?;
        ordinary_sigchld()?;
        if self.root_exit.is_none() { self.root_exit = self.root.try_wait()?; }
        if self.root_exit.is_none() {
            // Only this thread can reap this known child. If it exits between
            // try_wait and kill, it remains our unreaped child (no PID reuse).
            self.root.kill()?;
        }
        Ok(())
    }

    // Ask only the still-owned direct worker to shut down its own runners.
    // A real provider may need this step before an eventual exact drain.
    // A successful SIGTERM is not evidence it accepted, exited, or settled.
    pub(super) fn request_graceful_stop_root(&mut self) -> io::Result<()> {
        if self.settled || self.supervisor_pid != std::process::id() || !is_subreaper()? {
            return Err(fail("Inactive supervisor."));
        }
        one_native_thread()?;
        ordinary_sigchld()?;
        if self.root_exit.is_none() { self.root_exit = self.root.try_wait()?; }
        if self.root_exit.is_some() { return Err(fail("Owned root already exited; no graceful signal sent.")); }
        use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
        let raw = unsafe { libc::syscall(libc::SYS_pidfd_open, self.root.id(), 0) };
        if raw < 0 { return Err(io::Error::last_os_error()); }
        let handle = unsafe { OwnedFd::from_raw_fd(raw as libc::c_int) };
        let result = unsafe { libc::syscall(libc::SYS_pidfd_send_signal, handle.as_raw_fd(),
            libc::SIGTERM, std::ptr::null::<libc::siginfo_t>(), 0) };
        if result < 0 { return Err(io::Error::last_os_error()); }
        Ok(())
    }

    pub(super) fn poll(&mut self) -> io::Result<DrainObservation> {
        if self.settled || self.supervisor_pid != std::process::id() || !is_subreaper()? {
            return Err(fail("Invalid or already settled supervisor."));
        }
        one_native_thread()?;
        ordinary_sigchld()?;
        if self.root_exit.is_none() { self.root_exit = self.root.try_wait()?; }
        let Some(root_exit) = self.root_exit else { return Ok(DrainObservation::RootRunning); };
        for _ in 0..MAX_REAPS_PER_POLL {
            let mut status = 0;
            // SAFETY: wait only on children of this dedicated subreaper,
            // including reparented clones. No signal and no blocking wait.
            let r = unsafe { libc::waitpid(-1, &mut status, libc::WNOHANG | libc::__WALL) };
            if r == 0 { return Ok(DrainObservation::DescendantsRemain); }
            if r > 0 {
                if !(libc::WIFEXITED(status) || libc::WIFSIGNALED(status)) {
                    return Err(fail("Unexpected child state."));
                }
                self.reaped_children = self.reaped_children.checked_add(1).ok_or_else(|| fail("Child count overflow."))?;
                continue;
            }
            let err = io::Error::last_os_error();
            match err.raw_os_error() {
                Some(libc::ECHILD) => {
                    self.settled = true;
                    return Ok(DrainObservation::Drained { root_exit, reaped_children: self.reaped_children });
                }
                Some(libc::EINTR) => continue,
                _ => return Err(err),
            }
        }
        // A busy or interrupted sweep proves nothing. Do not promote timeout.
        Ok(DrainObservation::DescendantsRemain)
    }
}
