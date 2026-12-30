//! HELD Linux bridge for a dedicated, already-owned, single-process TCP
//! server in the disposable supervisor fixture. Never registered with Tauri.
//! Accepts no PID, executable, host, filesystem path or HTTP input. It
//! inspects only socket descriptors of the fixed child in the current
//! OwnedSubtree. No process tables, model list, or user's services.
//! This is peer binding, NOT provider, generation or durable-marker proof.
use super::{fail, is_subreaper, one_native_thread, ordinary_sigchld, OwnedSubtree};
use std::{fs, io, net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpStream},
    os::fd::{AsRawFd, FromRawFd, OwnedFd}, thread, time::{Duration, Instant}};

const MAX_FDS: usize = 1024;
const LIMIT: Duration = Duration::from_secs(2);

fn option(fd: &OwnedFd, name: libc::c_int) -> io::Result<libc::c_int> {
    let mut value: libc::c_int = 0;
    let mut len = size_of::<libc::c_int>() as libc::socklen_t;
    let rc = unsafe { libc::getsockopt(fd.as_raw_fd(), libc::SOL_SOCKET, name,
        (&mut value as *mut libc::c_int).cast(), &mut len) };
    if rc < 0 { return Err(io::Error::last_os_error()); }
    if len != size_of::<libc::c_int>() as libc::socklen_t { return Err(fail("Invalid socket property.")); }
    Ok(value)
}
fn owned_fd(n: libc::c_long) -> io::Result<OwnedFd> {
    if n < 0 { return Err(io::Error::last_os_error()); }
    // A successful Linux fd syscall returns an int descriptor.
    Ok(unsafe { OwnedFd::from_raw_fd(n as libc::c_int) })
}

struct PinnedRoot { handle: OwnedFd, id: u32 }
impl PinnedRoot {
    fn new(owned: &mut OwnedSubtree) -> io::Result<Self> {
        if owned.settled || owned.supervisor_pid != std::process::id() || !is_subreaper()? {
            return Err(fail("Inactive supervisor."));
        }
        one_native_thread()?;
        ordinary_sigchld()?;
        if owned.root_exit.is_none() { owned.root_exit = owned.root.try_wait()?; }
        if owned.root_exit.is_some() { return Err(fail("Owned root has exited.")); }
        let id = owned.root.id();
        // Only the actual still-owned Child handle supplies this PID. With
        // no other waiter and normal SIGCHLD, it cannot be recycled before
        // this dedicated supervisor reaps it. Pidfd pins the selected task.
        let handle = owned_fd(unsafe { libc::syscall(libc::SYS_pidfd_open, id, 0) })?;
        Ok(Self { handle, id })
    }

    fn find_tcp(&self, server: SocketAddr, peer: Option<SocketAddr>) -> io::Result<Option<TcpStream>> {
        // Read only names of this exact child's fd dir. Never read an
        // unrelated process or descriptor payload. Candidate handles are
        // validated again after duplication to handle concurrent fd reuse.
        let entries = fs::read_dir(format!("/proc/{}/fd", self.id))?;
        let mut found = None;
        for (i, entry) in entries.enumerate() {
            if i >= MAX_FDS { return Err(fail("Owned descriptor inventory exceeds limit.")); }
            let entry = entry?;
            let Some(n) = entry.file_name().to_str().and_then(|s| s.parse::<i32>().ok()).filter(|n| *n >= 0) else {
                return Err(fail("Unexpected owned descriptor entry."));
            };
            let is_socket = match fs::read_link(entry.path()) {
                Ok(link) => link.as_os_str().as_encoded_bytes().starts_with(b"socket:["),
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                Err(e) => return Err(e),
            };
            if !is_socket { continue; }
            let fd = match owned_fd(unsafe { libc::syscall(libc::SYS_pidfd_getfd, self.handle.as_raw_fd(), n, 0) }) {
                Ok(fd) => fd,
                Err(e) if e.raw_os_error() == Some(libc::EBADF) => continue,
                Err(e) => return Err(e),
            };
            let family = match option(&fd, libc::SO_DOMAIN) {
                Ok(value) => value,
                Err(e) if e.raw_os_error() == Some(libc::ENOTSOCK) => continue,
                Err(e) => return Err(e),
            };
            if family != libc::AF_INET || option(&fd, libc::SO_TYPE)? != libc::SOCK_STREAM ||
                option(&fd, libc::SO_PROTOCOL)? != libc::IPPROTO_TCP ||
                option(&fd, libc::SO_ACCEPTCONN)? != i32::from(peer.is_none()) { continue; }
            let shared = option(&fd, libc::SO_REUSEPORT)? != 0;
            let socket = TcpStream::from(fd);
            if socket.local_addr()? != server { continue; }
            if shared { return Err(fail("Shared listener not eligible.")); }
            if let Some(client) = peer {
                match socket.peer_addr() {
                    Ok(remote) if remote == client => {}
                    Ok(_) => continue,
                    Err(e) if e.kind() == io::ErrorKind::NotConnected => continue,
                    Err(e) => return Err(e),
                }
            }
            if found.is_some() { return Err(fail("Multiple matching owned socket descriptors.")); }
            found = Some(socket);
        }
        Ok(found)
    }
}

impl OwnedSubtree {
    // Connect only if the dedicated child's own exact, non-reuseport IPv4
    // loopback listener is found first. Hold its duplicate throughout the
    // connect/accept check so a different listener cannot recycle this port.
    // No application bytes are sent while the peer is unverified. The
    // returned single TCP channel does not perform DNS, retries or redirects.
    pub(crate) fn connect_owned_loopback(&mut self, port: u16) -> io::Result<TcpStream> {
        if port < 1024 { return Err(fail("Only an unprivileged private port is eligible.")); }
        let deadline = Instant::now() + LIMIT;
        let root = PinnedRoot::new(self)?;
        let server = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port));
        let listener = root.find_tcp(server, None)?.ok_or_else(|| fail("No matching owned listener."))?;
        let budget = deadline.checked_duration_since(Instant::now()).ok_or_else(|| fail("Peer check expired."))?;
        if budget.is_zero() { return Err(fail("Peer check expired.")); }
        let client = TcpStream::connect_timeout(&server, budget)?;
        let local = client.local_addr()?;
        if local.ip() != Ipv4Addr::LOCALHOST || client.peer_addr()? != server { return Err(fail("Unexpected peer.")); }
        loop {
            if Instant::now() >= deadline { return Err(fail("Owned peer confirmation expired.")); }
            if let Some(accepted) = root.find_tcp(server, Some(local))? {
                if self.root_exit.is_none() { self.root_exit = self.root.try_wait()?; }
                if self.root_exit.is_some() || Instant::now() >= deadline { return Err(fail("Peer changed.")); }
                drop(accepted);
                drop(listener);
                return Ok(client);
            }
            thread::sleep(Duration::from_millis(5));
        }
    }
}
