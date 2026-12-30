//! HELD Linux-only native broker storage. Actual fixed native filesystem
//! and flock/fsync implementation; no main registration, IPC, provider
//! request, process control or generation-terminal proof. The only product
//! entry derives and verifies the existing conventional app-data directory
//! from the OS account and trusted Tauri app (no user/model path). Tests
//! are explicit opt-in, on a separate disposable owned filesystem fixture.
//!
//! Threat boundary: protected same-account app namespace, cooperating
//! Manus instances, trusted OS/root; hostile code with the same UID can
//! rename/unlink its own objects or ignore advisory locks. Linux has no
//! inode-conditional unlink, so do not certify against that threat. Detect
//! observed replacement and fail closed; never permit arbitrary filenames.
use super::{
    EvidenceKind, ExactGateClearClaim, ExactGateWriteClaim, NamespaceIdentity, StoreError,
    StoreObservation, StoreOperation, StoreProtocol, VerifiedLockedStartup, VerifiedNamespaceFault,
    VerifiedStoreEvidence,
};
use crate::local_inference_gate_state::{
    DocumentToken, GateError, GenerationTicket, InferenceGate, MarkerClearPermit, MarkerWritePermit,
    OwnerToken, Phase, Recipient,
};
use crate::local_inference_marker_format::{
    assess_startup, matches_expected_marker, MarkerRecord, StartupAssessment, StartupObservation,
    LOCK_BASENAME, MARKER_BASENAME, MARKER_LEN,
};
use std::{
    ffi::{CStr, CString, OsString},
    fs::File,
    io::{self, Write},
    mem::MaybeUninit,
    os::{
        fd::{AsRawFd, FromRawFd, IntoRawFd, RawFd},
        unix::{ffi::{OsStrExt, OsStringExt}, fs::{FileExt, MetadataExt}},
    },
    path::{Path, PathBuf},
    ptr::NonNull,
    sync::Arc,
};
use tauri::Manager;

const APP_IDENTIFIER: &str = "com.manus.app";
const BROKER_DIRECTORY: &str = "local-inference-v1";
const FILE_MODE: libc::mode_t = 0o600;
const DIR_MODE: libc::mode_t = 0o700;
const DIR_FLAGS: libc::c_int = libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC;
const MAX_PATH_BYTES: usize = 4096;
const MAX_COMPONENTS: usize = 128;
const MAX_SCAN_ENTRIES: usize = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum LinuxStoreError {
    UnsupportedAccount,
    UnsafePath,
    UnsafeObject,
    UnsupportedFilesystem,
    LockBusy,
    IoUncertain,
    StartupBlocked,
    Sealed,
    MissingMarker,
    IdentityMismatch,
    InvalidMarker,
    Gate(GateError),
    Store(StoreError),
}
impl From<GateError> for LinuxStoreError {
    fn from(error: GateError) -> Self { Self::Gate(error) }
}
impl From<StoreError> for LinuxStoreError {
    fn from(error: StoreError) -> Self { Self::Store(error) }
}
fn io_unknown(_: io::Error) -> LinuxStoreError { LinuxStoreError::IoUncertain }
fn fixed(value: &str) -> CString {
    CString::new(value).expect("fixed app-owned leaf has no embedded NUL")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct FileKey { device: u64, inode: u64 }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct ObjectStat {
    key: FileKey,
    uid: u32,
    mode: u32,
    links: u64,
    size: u64,
}
impl ObjectStat {
    fn is_directory(self) -> bool { self.mode & libc::S_IFMT as u32 == libc::S_IFDIR as u32 }
    fn is_regular(self) -> bool { self.mode & libc::S_IFMT as u32 == libc::S_IFREG as u32 }
    fn same_object(self, other: Self) -> bool {
        self.key == other.key && self.uid == other.uid && self.mode == other.mode
    }
    fn directory(self, uid: u32, must_own: bool) -> Result<(), LinuxStoreError> {
        if !self.is_directory() || self.key.inode == 0 || self.links == 0 ||
            (self.uid != uid && (must_own || self.uid != 0)) || self.mode & 0o022 != 0 {
            return Err(LinuxStoreError::UnsafePath);
        }
        Ok(())
    }
    fn regular(self, uid: u32, device: u64, expected_links: u64) -> Result<(), LinuxStoreError> {
        if !self.is_regular() || self.key.inode == 0 || self.uid != uid || self.key.device != device ||
            self.mode & 0o7777 != FILE_MODE as u32 || self.links != expected_links {
            return Err(LinuxStoreError::UnsafeObject);
        }
        Ok(())
    }
}

fn fd_stat(file: &File) -> Result<ObjectStat, LinuxStoreError> {
    let m = file.metadata().map_err(io_unknown)?;
    Ok(ObjectStat { key: FileKey { device:m.dev(), inode:m.ino() },
        uid:m.uid(), mode:m.mode(), links:m.nlink(), size:m.size() })
}
// Never follows a leaf symlink. Only ENOENT is evidence of absent name;
// access failure, interrupted query or every other errno is uncertainty.
fn entry_stat(parent: &File, name: &CStr) -> Result<Option<ObjectStat>, LinuxStoreError> {
    let mut out = MaybeUninit::<libc::stat>::uninit();
    // SAFETY: live retained directory FD, NUL-terminated relative name,
    // writable stat storage. Successful fstatat initializes the buffer.
    let rc = unsafe { libc::fstatat(parent.as_raw_fd(), name.as_ptr(), out.as_mut_ptr(), libc::AT_SYMLINK_NOFOLLOW) };
    if rc != 0 {
        if io::Error::last_os_error().raw_os_error() == Some(libc::ENOENT) { return Ok(None); }
        return Err(LinuxStoreError::IoUncertain);
    }
    let stat = unsafe { out.assume_init() };
    Ok(Some(ObjectStat { key:FileKey{device:stat.st_dev as u64,inode:stat.st_ino as u64},
        uid:stat.st_uid as u32,mode:stat.st_mode as u32,links:stat.st_nlink as u64,
        size:u64::try_from(stat.st_size).map_err(|_| LinuxStoreError::UnsafeObject)? }))
}

// Internal OS wrappers. Product callers cannot supply a path here. Every
// call site below uses account-derived checked directory components, or
// the exact hardcoded namespace, lock, marker, and "." read-only scan.
fn open_at(parent: RawFd, name: &CStr, flags: libc::c_int, mode: libc::mode_t) -> io::Result<File> {
    // SAFETY: name is NUL terminated, parent is an owned valid FD (or
    // AT_FDCWD for fixed root "/"). The new FD is owned exactly once.
    let fd = unsafe { libc::openat(parent, name.as_ptr(), flags, mode) };
    if fd < 0 { return Err(io::Error::last_os_error()); }
    Ok(unsafe { File::from_raw_fd(fd) })
}
fn mkdir_fixed(parent: &File, name: &CStr) -> Result<(), LinuxStoreError> {
    // SAFETY: pinned directory FD, fixed single leaf, explicit mode.
    let rc = unsafe { libc::mkdirat(parent.as_raw_fd(), name.as_ptr(), DIR_MODE) };
    if rc == 0 || io::Error::last_os_error().raw_os_error() == Some(libc::EEXIST) { Ok(()) }
    else { Err(LinuxStoreError::IoUncertain) }
}
fn sync(file: &File) -> Result<(), LinuxStoreError> { file.sync_all().map_err(io_unknown) }
fn supported_fs_magic(kind: u64) -> bool { matches!(kind, 0x0000_ef53 | 0x5846_5342 | 0x9123_683e) }
fn fs_supported(file: &File) -> Result<(), LinuxStoreError> {
    let mut out = MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: live FD and writable statfs output; successful call fills it.
    if unsafe { libc::fstatfs(file.as_raw_fd(), out.as_mut_ptr()) } != 0 {
        return Err(LinuxStoreError::IoUncertain);
    }
    let kind = unsafe { out.assume_init() }.f_type as u64 & 0xffff_ffff;
    // Conservative first lane: ext family, XFS and Btrfs local FS magic.
    // Reject overlay/tmpfs/NFS/FUSE/CIFS etc. Magic + successful fsync
    // cannot certify underlying hardware, OS, mount or physical crash.
    if !supported_fs_magic(kind) {
        return Err(LinuxStoreError::UnsupportedFilesystem);
    }
    Ok(())
}

fn account_uid() -> Result<u32, LinuxStoreError> {
    // SAFETY: process identity queries have no argument or side effect.
    let uid = unsafe { libc::getuid() } as u32;
    let effective = unsafe { libc::geteuid() } as u32;
    if uid == 0 || uid != effective { return Err(LinuxStoreError::UnsupportedAccount); }
    Ok(uid)
}
fn account_home(uid: u32) -> Result<PathBuf, LinuxStoreError> {
    // Resolve the OS's account home, not HOME/XDG/renderer-supplied text.
    // A bounded NSS failure/oversized response refuses this first lane.
    let mut passwd = MaybeUninit::<libc::passwd>::uninit();
    let mut storage = vec![0u8; 16 * 1024];
    let mut result = std::ptr::null_mut::<libc::passwd>();
    // SAFETY: all output storage valid for the bounded call; read only
    // within the returned buffer and only on a success with exact result.
    let rc = unsafe { libc::getpwuid_r(uid as libc::uid_t, passwd.as_mut_ptr(),
        storage.as_mut_ptr().cast(), storage.len(), &mut result) };
    if rc != 0 || result != passwd.as_mut_ptr() { return Err(LinuxStoreError::UnsupportedAccount); }
    let passwd = unsafe { passwd.assume_init() };
    if passwd.pw_uid as u32 != uid || passwd.pw_dir.is_null() { return Err(LinuxStoreError::UnsupportedAccount); }
    let offset = (passwd.pw_dir as usize).checked_sub(storage.as_ptr() as usize)
        .filter(|value| *value < storage.len()).ok_or(LinuxStoreError::UnsupportedAccount)?;
    let suffix = &storage[offset..];
    let end = suffix.iter().position(|byte| *byte == 0).ok_or(LinuxStoreError::UnsupportedAccount)?;
    if end == 0 { return Err(LinuxStoreError::UnsupportedAccount); }
    Ok(PathBuf::from(OsString::from_vec(suffix[..end].to_vec())))
}

// Exact absolute list, no normalization, ".", "..", symlink following or
// empty path components. The product source obtains this path only from
// OS account home followed by three fixed native app directory names.
fn components(path: &Path) -> Result<Vec<CString>, LinuxStoreError> {
    let raw = path.as_os_str().as_bytes();
    if raw.len() > MAX_PATH_BYTES || !raw.starts_with(b"/") || raw.len() < 2 { return Err(LinuxStoreError::UnsafePath); }
    let mut names = Vec::new();
    for component in raw[1..].split(|byte| *byte == b'/') {
        if component.is_empty() || component == b"." || component == b".." || component.len() > 255 ||
            names.len() == MAX_COMPONENTS {
            return Err(LinuxStoreError::UnsafePath);
        }
        names.push(CString::new(component).map_err(|_| LinuxStoreError::UnsafePath)?);
    }
    Ok(names)
}
struct PinnedDirectory {
    file: File,
    stat: ObjectStat,
    via: Option<CString>,
}
struct PinnedChain {
    uid: u32,
    // Root "/" through exact existing native app data dir, held throughout.
    directories: Vec<PinnedDirectory>,
}
impl PinnedChain {
    fn open(path: &Path, uid: u32, own_from: usize) -> Result<Self, LinuxStoreError> {
        let names = components(path)?;
        if own_from >= names.len() { return Err(LinuxStoreError::UnsafePath); }
        let root = open_at(libc::AT_FDCWD, &fixed("/"), DIR_FLAGS, 0).map_err(io_unknown)?;
        let stat = fd_stat(&root)?;
        stat.directory(uid, false)?;
        if stat.uid != 0 { return Err(LinuxStoreError::UnsafePath); }
        let mut chain = Self { uid, directories:vec![PinnedDirectory{file:root,stat,via:None}] };
        for (index, name) in names.into_iter().enumerate() {
            let parent = &chain.last().file;
            let before = entry_stat(parent, &name)?.ok_or(LinuxStoreError::UnsafePath)?;
            before.directory(uid, index >= own_from)?;
            let file = open_at(parent.as_raw_fd(), &name, DIR_FLAGS, 0).map_err(io_unknown)?;
            let stat = fd_stat(&file)?;
            stat.directory(uid, index >= own_from)?;
            if !before.same_object(stat) || !entry_stat(parent, &name)?.is_some_and(|after| after.same_object(stat)) {
                return Err(LinuxStoreError::IdentityMismatch);
            }
            chain.directories.push(PinnedDirectory{file,stat,via:Some(name)});
        }
        chain.check()?;
        Ok(chain)
    }

    fn last(&self) -> &PinnedDirectory { self.directories.last().expect("root exists") }

    // Persist actual retained directory ancestry entries as well as the
    // final broker directory. A newly created app-data ancestor must not
    // vanish after marker fsync; fail if any required directory sync fails.
    fn sync_ancestry(&self) -> Result<(),LinuxStoreError> {
        self.check()?;
        for pinned in &self.directories { sync(&pinned.file)?; }
        self.check()
    }

    fn check(&self) -> Result<(), LinuxStoreError> {
        for (index, pinned) in self.directories.iter().enumerate() {
            let now = fd_stat(&pinned.file)?;
            now.directory(self.uid, false)?;
            if !pinned.stat.same_object(now) { return Err(LinuxStoreError::IdentityMismatch); }
            if index > 0 {
                let name = pinned.via.as_ref().ok_or(LinuxStoreError::UnsafePath)?;
                let parent = &self.directories[index - 1].file;
                if !entry_stat(parent, name)?.is_some_and(|entry| entry.same_object(now) && entry.is_directory() && entry.links > 0) {
                    return Err(LinuxStoreError::IdentityMismatch);
                }
            }
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Inventory { Absent, Pending }
// Linux readdir records are variable-length even though libc::dirent's
// d_name field has a fixed declared array type. Bound by the actual
// returned d_reclen, never form an array/slice reference spanning it.
fn dirent_name_capacity(record_len: usize) -> Result<usize,LinuxStoreError> {
    let offset = std::mem::offset_of!(libc::dirent,d_name);
    record_len.checked_sub(offset).filter(|available| *available > 0)
        .map(|available| available.min(256)).ok_or(LinuxStoreError::IoUncertain)
}
// SAFETY: start points into a live C dirent record (or exact initialized
// synthetic test buffer). The actual Linux C record guarantees a NUL-
// terminated name within its d_reclen. Read ONLY one byte at a time and
// stop at its first NUL; never read padding after it or form a reference
// to the whole declared d_name array. Missing NUL/invalid length refuses.
unsafe fn copy_bounded_dirent_name(start: *const u8, available: usize) -> Result<Vec<u8>,LinuxStoreError> {
    if start.is_null() || available == 0 || available > 256 { return Err(LinuxStoreError::IoUncertain); }
    let mut name = Vec::new();
    for index in 0..available {
        let byte = unsafe { std::ptr::read(start.add(index)) };
        if byte == 0 {
            if name.is_empty() { return Err(LinuxStoreError::UnsafeObject); }
            return Ok(name);
        }
        if name.len() == 255 { return Err(LinuxStoreError::UnsafeObject); }
        name.push(byte);
    }
    Err(LinuxStoreError::IoUncertain)
}
struct DirectoryStream(Option<NonNull<libc::DIR>>);
impl DirectoryStream {
    fn open(directory: &File, identity: ObjectStat) -> Result<Self, LinuxStoreError> {
        // Independent open-file-description/offset, pinned "." only.
        let scan = open_at(directory.as_raw_fd(), &fixed("."), DIR_FLAGS, 0).map_err(io_unknown)?;
        if !identity.same_object(fd_stat(&scan)?) { return Err(LinuxStoreError::IdentityMismatch); }
        let fd = scan.into_raw_fd();
        // SAFETY: fdopendir takes ownership on success, otherwise caller
        // closes the still-owned FD. The stream never escapes this wrapper.
        let ptr = unsafe { libc::fdopendir(fd) };
        let Some(ptr) = NonNull::new(ptr) else {
            unsafe { libc::close(fd); }
            return Err(LinuxStoreError::IoUncertain);
        };
        Ok(Self(Some(ptr)))
    }
    fn next_name(&mut self) -> Result<Option<Vec<u8>>, LinuxStoreError> {
        let stream = self.0.ok_or(LinuxStoreError::IoUncertain)?;
        // SAFETY: exclusive current DIR*, Linux thread-local errno set
        // before readdir to distinguish actual EOF from read failure. Copy
        // no more than bounded d_name before another library call.
        let ptr = unsafe {
            *libc::__errno_location() = 0;
            libc::readdir(stream.as_ptr())
        };
        if ptr.is_null() {
            return if unsafe { *libc::__errno_location() } == 0 { Ok(None) }
                else { Err(LinuxStoreError::IoUncertain) };
        }
        // SAFETY: libc returned a live directory record. The header's
        // d_reclen bounds bytes available after d_name's actual offset.
        // Compute raw address only; no full array or padding reference.
        let length = unsafe { std::ptr::read(std::ptr::addr_of!((*ptr).d_reclen)) } as usize;
        let available = dirent_name_capacity(length)?;
        let offset = std::mem::offset_of!(libc::dirent,d_name);
        let start = unsafe { ptr.cast::<u8>().add(offset) };
        let name = unsafe { copy_bounded_dirent_name(start,available) }?;
        Ok(Some(name))
    }
    fn close(mut self) -> Result<(), LinuxStoreError> {
        let stream = self.0.take().ok_or(LinuxStoreError::IoUncertain)?;
        if unsafe { libc::closedir(stream.as_ptr()) } != 0 { return Err(LinuxStoreError::IoUncertain); }
        Ok(())
    }
}
impl Drop for DirectoryStream {
    fn drop(&mut self) {
        if let Some(stream) = self.0.take() { unsafe { libc::closedir(stream.as_ptr()); } }
    }
}
fn scan_inventory(directory: &File, identity: ObjectStat) -> Result<Inventory, LinuxStoreError> {
    let mut stream = DirectoryStream::open(directory, identity)?;
    let (mut dot, mut parent, mut lock, mut marker) = (false, false, false, false);
    let mut count = 0;
    while let Some(name) = stream.next_name()? {
        count += 1;
        if count > MAX_SCAN_ENTRIES { return Err(LinuxStoreError::StartupBlocked); }
        let seen = if name.as_slice() == b"." { &mut dot } else if name.as_slice() == b".." { &mut parent }
            else if name.as_slice() == LOCK_BASENAME.as_bytes() { &mut lock }
            else if name.as_slice() == MARKER_BASENAME.as_bytes() { &mut marker }
            else { return Err(LinuxStoreError::StartupBlocked); };
        if *seen { return Err(LinuxStoreError::StartupBlocked); }
        *seen = true;
    }
    stream.close()?;
    if !dot || !parent || !lock { return Err(LinuxStoreError::StartupBlocked); }
    Ok(if marker { Inventory::Pending } else { Inventory::Absent })
}

struct LockedNamespace {
    chain: PinnedChain,
    directory: File,
    directory_stat: ObjectStat,
    // Lifetime advisory exclusive flock. Never exported/duplicated/unlocked.
    lock: File,
    lock_stat: ObjectStat,
    identity: Arc<NamespaceIdentity>,
}
impl LockedNamespace {
    fn open(chain: PinnedChain) -> Result<Self, LinuxStoreError> {
        chain.check()?;
        let app_dir = &chain.last().file;
        let name = fixed(BROKER_DIRECTORY);
        // Block unsupported FS before creating even the fixed directory.
        fs_supported(app_dir)?;
        chain.sync_ancestry()?;
        mkdir_fixed(app_dir, &name)?;
        let dir_before = entry_stat(app_dir, &name)?.ok_or(LinuxStoreError::UnsafePath)?;
        dir_before.directory(chain.uid, true)?;
        if dir_before.mode & 0o7777 != DIR_MODE as u32 ||
            dir_before.key.device != chain.last().stat.key.device {
            return Err(LinuxStoreError::UnsafePath);
        }
        let directory = open_at(app_dir.as_raw_fd(), &name, DIR_FLAGS, 0).map_err(io_unknown)?;
        let directory_stat = fd_stat(&directory)?;
        if !dir_before.same_object(directory_stat) { return Err(LinuxStoreError::IdentityMismatch); }
        fs_supported(&directory)?;
        // Persist exact dedicated directory entry before trusting its lock.
        sync(app_dir)?;
        sync(&directory)?;
        chain.check()?;
        if !entry_stat(app_dir, &name)?.is_some_and(|entry| entry.same_object(directory_stat)) {
            return Err(LinuxStoreError::IdentityMismatch);
        }
        let lock_name = fixed(LOCK_BASENAME);
        let lock = open_or_create_lock(&directory, directory_stat, chain.uid, &lock_name)?;
        let lock_stat = fd_stat(&lock)?;
        // SAFETY: verified regular fixed lock file, live private FD, no
        // blocking wait or unlock/reacquire path. O_CLOEXEC set at open.
        if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return if io::Error::last_os_error().raw_os_error() == Some(libc::EWOULDBLOCK) {
                Err(LinuxStoreError::LockBusy)
            } else { Err(LinuxStoreError::IoUncertain) };
        }
        let ns = Self { chain, directory, directory_stat, lock, lock_stat,
            identity:Arc::new(NamespaceIdentity{directory:Arc::new(()),lock:Arc::new(())}) };
        ns.check()?;
        sync(&ns.lock)?;
        sync(&ns.directory)?;
        ns.check()?;
        Ok(ns)
    }

    fn check(&self) -> Result<(), LinuxStoreError> {
        self.chain.check()?;
        let now = fd_stat(&self.directory)?;
        now.directory(self.chain.uid, true)?;
        if !now.same_object(self.directory_stat) || now.mode & 0o7777 != DIR_MODE as u32 ||
            !entry_stat(&self.chain.last().file, &fixed(BROKER_DIRECTORY))?.is_some_and(|entry| entry.same_object(now) && entry.is_directory() && entry.links > 0) {
            return Err(LinuxStoreError::IdentityMismatch);
        }
        let lock = fd_stat(&self.lock)?;
        lock.regular(self.chain.uid, self.directory_stat.key.device, 1)?;
        if lock.size != 0 || !lock.same_object(self.lock_stat) ||
            !entry_stat(&self.directory, &fixed(LOCK_BASENAME))?.is_some_and(|entry| entry == lock) {
            return Err(LinuxStoreError::IdentityMismatch);
        }
        Ok(())
    }

    fn inventory(&self) -> Result<Inventory, LinuxStoreError> {
        self.check()?;
        let result = scan_inventory(&self.directory, self.directory_stat)?;
        self.check()?;
        let entry = entry_stat(&self.directory, &fixed(MARKER_BASENAME))?;
        if entry.is_some() != (result == Inventory::Pending) { return Err(LinuxStoreError::IdentityMismatch); }
        Ok(result)
    }
    fn require_inventory(&self, expected: Inventory) -> Result<(), LinuxStoreError> {
        if self.inventory()? != expected { return Err(LinuxStoreError::IdentityMismatch); }
        Ok(())
    }

    fn startup_assessment(&self) -> Result<StartupAssessment, LinuxStoreError> {
        let result = match self.inventory()? {
            Inventory::Absent => {
                // Durable observed absence while holding the *same* lock,
                // never delete/repair an existing marker on startup.
                sync(&self.directory)?;
                self.require_inventory(Inventory::Absent)?;
                assess_startup(StartupObservation::ClaimedAbsent{leaf:MARKER_BASENAME})
            }
            Inventory::Pending => {
                let file = self.reopen_marker()?;
                let stat = fd_stat(&file)?;
                let bytes = self.read_marker_exact(&file, stat)?;
                self.require_inventory(Inventory::Pending)?;
                self.check_marker_path(&file, stat, MARKER_LEN as u64)?;
                assess_startup(StartupObservation::ClaimedRegularBytes{leaf:MARKER_BASENAME,bytes:&bytes})
            }
        };
        if matches!(&result, StartupAssessment::Blocked(_)) { return Err(LinuxStoreError::StartupBlocked); }
        Ok(result)
    }

    fn check_marker_path(&self, file: &File, identity: ObjectStat, size: u64) -> Result<ObjectStat, LinuxStoreError> {
        self.check()?;
        let current = fd_stat(file)?;
        current.regular(self.chain.uid, self.directory_stat.key.device, 1)?;
        if !identity.same_object(current) || current.size != size ||
            !entry_stat(&self.directory, &fixed(MARKER_BASENAME))?.is_some_and(|entry| entry == current) {
            return Err(LinuxStoreError::IdentityMismatch);
        }
        Ok(current)
    }

    fn create_pending(&self) -> Result<(File,ObjectStat), LinuxStoreError> {
        self.require_inventory(Inventory::Absent)?;
        let file = open_at(self.directory.as_raw_fd(), &fixed(MARKER_BASENAME),
            libc::O_RDWR | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK |
            libc::O_CREAT | libc::O_EXCL, FILE_MODE).map_err(io_unknown)?;
        let stat = fd_stat(&file)?;
        self.check_marker_path(&file, stat, 0)?;
        self.require_inventory(Inventory::Pending)?;
        Ok((file, stat))
    }

    fn reopen_marker(&self) -> Result<File, LinuxStoreError> {
        self.require_inventory(Inventory::Pending)?;
        open_existing_regular(&self.directory, self.directory_stat, self.chain.uid, &fixed(MARKER_BASENAME), libc::O_RDONLY, Some(MARKER_LEN as u64))
    }

    fn read_marker_exact(&self, file: &File, identity: ObjectStat) -> Result<[u8;MARKER_LEN], LinuxStoreError> {
        self.check_marker_path(file, identity, MARKER_LEN as u64)?;
        let mut bytes = [0u8;MARKER_LEN];
        file.read_exact_at(&mut bytes, 0).map_err(io_unknown)?;
        let mut extra = [0u8;1];
        if file.read_at(&mut extra, MARKER_LEN as u64).map_err(io_unknown)? != 0 {
            return Err(LinuxStoreError::InvalidMarker);
        }
        self.check_marker_path(file, identity, MARKER_LEN as u64)?;
        Ok(bytes)
    }

    fn check_unlinked(&self, original: &File, reopened: &File, identity: ObjectStat, record: &MarkerRecord) -> Result<(), LinuxStoreError> {
        self.require_inventory(Inventory::Absent)?;
        for file in [original,reopened] {
            let stat = fd_stat(file)?;
            stat.regular(self.chain.uid, self.directory_stat.key.device, 0)?;
            if !identity.same_object(stat) || stat.size != MARKER_LEN as u64 {
                return Err(LinuxStoreError::IdentityMismatch);
            }
            // The same still-open inode was actually unlinked (zero links)
            // and contains the exact original bytes, even after unlink.
            let mut bytes = [0u8;MARKER_LEN];
            file.read_exact_at(&mut bytes,0).map_err(io_unknown)?;
            let mut extra = [0u8;1];
            if file.read_at(&mut extra,MARKER_LEN as u64).map_err(io_unknown)? != 0 || !matches_expected_marker(&bytes,record) || fd_stat(file)? != stat {
                return Err(LinuxStoreError::IdentityMismatch);
            }
        }
        self.require_inventory(Inventory::Absent)?;
        Ok(())
    }

    fn unlink_exact(&self, original: &File, reopened: &File, identity: ObjectStat, record: &MarkerRecord) -> Result<(), LinuxStoreError> {
        let original_bytes = self.read_marker_exact(original, identity)?;
        let reopened_bytes = self.read_marker_exact(reopened, identity)?;
        if !matches_expected_marker(&original_bytes, record) || original_bytes != reopened_bytes {
            return Err(LinuxStoreError::IdentityMismatch);
        }
        self.require_inventory(Inventory::Pending)?;
        self.check_marker_path(reopened, identity, MARKER_LEN as u64)?;
        // SAFETY: pinned owner-only namespace, exclusive retained lock,
        // two live original-inode descriptors, exact final no-follow stat,
        // and fixed marker leaf only. Same-UID malicious rename cannot be
        // atomically prevented; post-check refuses any observed mismatch.
        if unsafe { libc::unlinkat(self.directory.as_raw_fd(), fixed(MARKER_BASENAME).as_ptr(), 0) } != 0 {
            return Err(LinuxStoreError::IoUncertain);
        }
        self.check_unlinked(original, reopened, identity, record)
    }
}

// Check the existing leaf before using it, then O_NOFOLLOW + O_NONBLOCK
// open and recheck the exact inode, owner, mode, device and link count.
// Avoid opening unrelated object types; same-owner adversarial rename is
// outside this protected namespace threat boundary.
fn open_existing_regular(dir: &File, identity: ObjectStat, uid: u32, name: &CStr,
    access: libc::c_int, size: Option<u64>) -> Result<File, LinuxStoreError> {
    let before = entry_stat(dir, name)?.ok_or(LinuxStoreError::MissingMarker)?;
    before.regular(uid, identity.key.device, 1)?;
    if size.is_some_and(|size| before.size != size) { return Err(LinuxStoreError::UnsafeObject); }
    let file = open_at(dir.as_raw_fd(), name, access | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK, 0)
        .map_err(io_unknown)?;
    let current = fd_stat(&file)?;
    current.regular(uid, identity.key.device, 1)?;
    if before != current || !entry_stat(dir, name)?.is_some_and(|entry| entry == current) {
        return Err(LinuxStoreError::IdentityMismatch);
    }
    Ok(file)
}
fn open_or_create_lock(dir: &File, identity: ObjectStat, uid: u32, name: &CStr) -> Result<File, LinuxStoreError> {
    if entry_stat(dir, name)?.is_some() {
        return open_existing_regular(dir, identity, uid, name, libc::O_RDWR, Some(0));
    }
    let file = match open_at(dir.as_raw_fd(), name, libc::O_RDWR | libc::O_CLOEXEC |
        libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CREAT | libc::O_EXCL, FILE_MODE) {
        Ok(file) => file,
        Err(error) if error.raw_os_error() == Some(libc::EEXIST) =>
            return open_existing_regular(dir, identity, uid, name, libc::O_RDWR, Some(0)),
        Err(error) => return Err(io_unknown(error)),
    };
    let stat = fd_stat(&file)?;
    stat.regular(uid, identity.key.device, 1)?;
    if stat.size != 0 || !entry_stat(dir, name)?.is_some_and(|entry| entry == stat) {
        return Err(LinuxStoreError::IdentityMismatch);
    }
    Ok(file)
}

// Opaque receipts consumed only by the native gate bridges. Fields cannot
// be constructed outside this module; no test/public bool, mark-success,
// raw permit, generic path or response can fabricate these. The namespace
// stamp belongs to the actual retained namespace/lock instance.
pub(crate) struct LinuxStartupReceipt { namespace: Arc<()>, unresolved_ports: Vec<u16> }
impl LinuxStartupReceipt {
    pub(crate) fn into_parts(self) -> (Arc<()>, Vec<u16>) { (self.namespace, self.unresolved_ports) }
}
pub(crate) struct LinuxMarkerPersisted { namespace: Arc<()>, permit: MarkerWritePermit }
impl LinuxMarkerPersisted {
    pub(crate) fn into_parts(self) -> (Arc<()>, MarkerWritePermit) { (self.namespace, self.permit) }
}
pub(crate) struct LinuxMarkerCleared { namespace: Arc<()>, permit: MarkerClearPermit }
impl LinuxMarkerCleared {
    pub(crate) fn into_parts(self) -> (Arc<()>, MarkerClearPermit) { (self.namespace, self.permit) }
}
pub(crate) struct LinuxNamespaceFault(Arc<()>);
impl LinuxNamespaceFault {
    pub(crate) fn into_identity(self) -> Arc<()> { self.0 }
}

struct RetainedMarker {
    generation: Arc<()>,
    record: MarkerRecord,
    original: File,
    identity: ObjectStat,
    file_tag: Arc<()>,
}
struct LinuxStore {
    namespace: LockedNamespace,
    protocol: StoreProtocol,
    marker: Option<RetainedMarker>,
    sealed: bool,
}

fn accept_fact(
    protocol: &mut StoreProtocol, namespace: &Arc<NamespaceIdentity>,
    operation: &StoreOperation, kind: EvidenceKind, expected: StoreObservation,
) -> Result<(),LinuxStoreError> {
    let proof = VerifiedStoreEvidence { namespace:Arc::clone(namespace),
        operation:Arc::clone(&operation.0), kind };
    if protocol.accept(proof)? != expected { return Err(LinuxStoreError::IdentityMismatch); }
    Ok(())
}

impl LinuxStore {
    // Both pure states are booted from ONE actual locked startup inventory.
    // Unresolved marker seals both permanently; malformed inventory returns
    // no broker. The caller cannot retain the receipt or detach the gate
    // from its actual owned native namespace.
    fn bootstrap(namespace: LockedNamespace) -> Result<(Self, InferenceGate, DocumentToken),LinuxStoreError> {
        let assessment = namespace.startup_assessment()?;
        let unresolved_ports = match &assessment {
            StartupAssessment::NoMarkerObserved => vec![],
            StartupAssessment::Unresolved(record) => vec![record.port()],
            StartupAssessment::Blocked(_) => return Err(LinuxStoreError::StartupBlocked),
        };
        let sealed = !unresolved_ports.is_empty();
        let protocol = StoreProtocol::from_startup(VerifiedLockedStartup {
            namespace:Arc::clone(&namespace.identity), assessment,
        });
        let (gate, doc) = InferenceGate::from_linux_startup(LinuxStartupReceipt {
            namespace:Arc::clone(&namespace.identity.lock), unresolved_ports,
        })?;
        namespace.check()?;
        if !sealed { namespace.require_inventory(Inventory::Absent)?; }
        else { namespace.require_inventory(Inventory::Pending)?; }
        Ok((Self{namespace,protocol,marker:None,sealed},gate,doc))
    }

    fn check(&self) -> Result<(),LinuxStoreError> {
        if self.sealed { return Err(LinuxStoreError::Sealed); }
        self.namespace.check()?;
        match &self.marker {
            Some(marker) => {
                self.namespace.require_inventory(Inventory::Pending)?;
                let bytes = self.namespace.read_marker_exact(&marker.original,marker.identity)?;
                if !matches_expected_marker(&bytes,&marker.record) { return Err(LinuxStoreError::IdentityMismatch); }
            }
            None => self.namespace.require_inventory(Inventory::Absent)?,
        }
        Ok(())
    }
    fn seal(&mut self) -> LinuxNamespaceFault {
        self.sealed = true;
        // This is derived from the actual retained namespace whose operation
        // failed/was ambiguous. No return-to-Ready path and no marker removal.
        let _ = self.protocol.namespace_fault(VerifiedNamespaceFault(Arc::clone(&self.namespace.identity)));
        LinuxNamespaceFault(Arc::clone(&self.namespace.identity.lock))
    }

    fn persist(&mut self, gate: &InferenceGate, permit: MarkerWritePermit) -> Result<LinuxMarkerPersisted,LinuxStoreError> {
        self.check()?;
        if self.marker.is_some() || !gate.linux_write_permit_current(&permit,&self.namespace.identity.lock) {
            return Err(LinuxStoreError::IdentityMismatch);
        }
        let (generation, port) = permit.linux_store_binding(&self.namespace.identity.lock).ok_or(LinuxStoreError::IdentityMismatch)?;
        // Fresh OS randomness through existing pinned uuid v4 implementation;
        // record encodes no prompt/model/URL/user identifiers or credential.
        let nonce = *uuid::Uuid::new_v4().as_bytes();
        let record = MarkerRecord::new(port, nonce).map_err(|_| LinuxStoreError::InvalidMarker)?;
        let expected = record.encode();
        let ns = &self.namespace;
        let protocol = &mut self.protocol;
        let identity = &ns.identity;
        let operation = protocol.begin_write(ExactGateWriteClaim {
            namespace:Arc::clone(identity), generation:Arc::clone(&generation), expected:record.clone(),
        })?;
        let (mut original, file_stat) = ns.create_pending()?;
        let file_tag = Arc::new(());
        accept_fact(protocol, identity, &operation, EvidenceKind::CreatedExclusive{file:Arc::clone(&file_tag)}, StoreObservation::Progress)?;

        // Exact new empty original inode, never truncate or overwrite.
        ns.check_marker_path(&original,file_stat,0)?;
        original.write_all(&expected).map_err(io_unknown)?;
        let bytes = ns.read_marker_exact(&original,file_stat)?;
        if bytes != expected { return Err(LinuxStoreError::IdentityMismatch); }
        accept_fact(protocol,identity,&operation,EvidenceKind::WrittenExact{file:Arc::clone(&file_tag),bytes},StoreObservation::Progress)?;

        ns.check_marker_path(&original,file_stat,MARKER_LEN as u64)?;
        sync(&original)?;
        ns.check_marker_path(&original,file_stat,MARKER_LEN as u64)?;
        accept_fact(protocol,identity,&operation,EvidenceKind::FileSynced{file:Arc::clone(&file_tag)},StoreObservation::Progress)?;

        ns.require_inventory(Inventory::Pending)?;
        sync(&ns.directory)?;
        ns.require_inventory(Inventory::Pending)?;
        ns.check_marker_path(&original,file_stat,MARKER_LEN as u64)?;
        accept_fact(protocol,identity,&operation,EvidenceKind::ParentSyncedAfterWrite{file:Arc::clone(&file_tag)},StoreObservation::Progress)?;

        // Durable final same ORIGINAL FD readback, exact leaf, regular
        // inode, owner/mode, link count, length, bytes and lock/dir retained.
        let bytes = ns.read_marker_exact(&original,file_stat)?;
        if bytes != expected { return Err(LinuxStoreError::IdentityMismatch); }
        ns.require_inventory(Inventory::Pending)?;
        ns.check_marker_path(&original,file_stat,MARKER_LEN as u64)?;
        accept_fact(protocol,identity,&operation,EvidenceKind::FinalWriteReadback{file:Arc::clone(&file_tag),bytes},StoreObservation::WriteSequenceObserved)?;
        self.marker = Some(RetainedMarker{generation,record,original,identity:file_stat,file_tag});
        Ok(LinuxMarkerPersisted{namespace:Arc::clone(&identity.lock),permit})
    }

    fn clear(&mut self, gate: &InferenceGate, permit: MarkerClearPermit) -> Result<LinuxMarkerCleared,LinuxStoreError> {
        self.check()?;
        if !gate.linux_clear_permit_current(&permit,&self.namespace.identity.lock) {
            return Err(LinuxStoreError::IdentityMismatch);
        }
        let (generation, port) = permit.linux_store_binding(&self.namespace.identity.lock).ok_or(LinuxStoreError::IdentityMismatch)?;
        let marker = self.marker.as_ref().ok_or(LinuxStoreError::MissingMarker)?;
        if !Arc::ptr_eq(&generation,&marker.generation) || port != marker.record.port() {
            return Err(LinuxStoreError::IdentityMismatch);
        }
        let ns = &self.namespace;
        let protocol = &mut self.protocol;
        let identity = &ns.identity;
        let operation = protocol.begin_clear(ExactGateClearClaim {
            namespace:Arc::clone(identity), generation, expected:marker.record.clone(),
        })?;
        let reopened = ns.reopen_marker()?;
        let bytes = ns.read_marker_exact(&reopened,marker.identity)?;
        let original_bytes = ns.read_marker_exact(&marker.original,marker.identity)?;
        if bytes != original_bytes || !matches_expected_marker(&bytes,&marker.record) {
            return Err(LinuxStoreError::IdentityMismatch);
        }
        accept_fact(protocol,identity,&operation,EvidenceKind::ReopenedOriginalForClear{file:Arc::clone(&marker.file_tag),bytes},StoreObservation::Progress)?;

        ns.unlink_exact(&marker.original,&reopened,marker.identity,&marker.record)?;
        accept_fact(protocol,identity,&operation,EvidenceKind::UnlinkedExact{file:Arc::clone(&marker.file_tag)},StoreObservation::Progress)?;

        sync(&ns.directory)?;
        ns.check_unlinked(&marker.original,&reopened,marker.identity,&marker.record)?;
        accept_fact(protocol,identity,&operation,EvidenceKind::ParentSyncedAfterClear{file:Arc::clone(&marker.file_tag)},StoreObservation::Progress)?;

        ns.check_unlinked(&marker.original,&reopened,marker.identity,&marker.record)?;
        accept_fact(protocol,identity,&operation,EvidenceKind::FinalExactAbsence,StoreObservation::ClearSequenceObserved)?;
        // Keep original file handles alive through durable absence proof.
        // Any error after actual unlink but before parent sync/absence has
        // NO clear receipt, seals the live gate and never permits another
        // generation. The unlink itself was legal only after gate's true
        // terminal/known-never-issued state; it may be visible or restored
        // after a crash. Only a fresh exact locked startup assessment can
        // establish absence; a surviving/malformed marker blocks forever.
        self.marker = None;
        Ok(LinuxMarkerCleared{namespace:Arc::clone(&identity.lock),permit})
    }
}

// Own the real lock/store/gate together. No public getter of gate, lock,
// directory, marker, raw permits, store evidence or dispatch capability.
// Actual selected proposal transport will need a later separately reviewed
// adapter in this ownership boundary; no current production owner exists.
struct LinuxBroker {
    store: LinuxStore,
    gate: InferenceGate,
    document: DocumentToken,
}
impl LinuxBroker {
    // Only future trusted native application startup may call this.
    // Refuse custom XDG homes, symlink ancestors, root/elevated accounts,
    // wrong app identifier, missing existing app-data directory and
    // unsupported filesystems. Never create arbitrary parent directories.
    fn for_app(app: &tauri::AppHandle) -> Result<Self,LinuxStoreError> {
        if app.config().identifier != APP_IDENTIFIER { return Err(LinuxStoreError::UnsafePath); }
        let uid = account_uid()?;
        let home = account_home(uid)?;
        let home_components = components(&home)?;
        let expected = home.join(".local").join("share").join(APP_IDENTIFIER);
        let reported = app.path().app_data_dir().map_err(|_| LinuxStoreError::UnsafePath)?;
        if reported.as_os_str().as_bytes() != expected.as_os_str().as_bytes() {
            return Err(LinuxStoreError::UnsafePath);
        }
        let chain = PinnedChain::open(&expected,uid,home_components.len()-1)?;
        Self::from_pinned_app_dir(chain)
    }
    fn from_pinned_app_dir(chain: PinnedChain) -> Result<Self,LinuxStoreError> {
        let (store,gate,document) = LinuxStore::bootstrap(LockedNamespace::open(chain)?)?;
        Ok(Self{store,gate,document})
    }
    // Only actual namespace/operation fault seals globally. A stale caller
    // ticket rejected by gate must NOT fault another exact operation.
    fn fault(&mut self, ticket: Option<&GenerationTicket>) {
        if let Some(ticket) = ticket { let _ = self.gate.record_unknown(ticket); }
        let fault = self.store.seal();
        // Receipt came from our same locked namespace; any impossible
        // mismatch still leaves this owning store itself sealed forever.
        let _ = self.gate.seal_linux_namespace(fault);
    }
    fn check_store(&mut self) -> Result<(),LinuxStoreError> {
        let checked = self.store.check();
        if let Err(error) = checked {
            if error != LinuxStoreError::Sealed { self.fault(None); }
            return Err(error);
        }
        Ok(())
    }
    // Caller must retain exact request gate ticket and actual native
    // owner; no actual transport begin_dispatch call is present here.
    fn persist_marker(&mut self, ticket: &GenerationTicket) -> Result<(),LinuxStoreError> {
        self.check_store()?;
        let permit = self.gate.begin_marker_write(ticket)?;
        match self.store.persist(&self.gate,permit) {
            Ok(receipt) => {
                if let Err(error) = self.store.check() { self.fault(Some(ticket));return Err(error); }
                if let Err(error) = self.gate.record_linux_marker_persisted(receipt) {
                    self.fault(Some(ticket));return Err(error.into());
                }
                Ok(())
            }
            Err(error) => { self.fault(Some(ticket));Err(error) }
        }
    }
    // Additional actual native marker preflight for the future dispatch
    // boundary: existing gate owner & Armed ticket, exact retained record,
    // same native namespace and current on-disk bytes. Observation is
    // inert; the future adapter must repeat it under its actual run/broker
    // lock and consume its real dispatch permit/request before any wait.
    fn marker_ready_for(&mut self,owner:&OwnerToken,ticket:&GenerationTicket,recipient:&Recipient)->Result<(),LinuxStoreError>{
        self.check_store()?;
        if !self.gate.owned_ticket_phase(owner,ticket,recipient,Phase::Armed) {
            return Err(LinuxStoreError::Gate(GateError::StaleTicket));
        }
        let exact = ticket.linux_store_binding(&self.store.namespace.identity.lock).is_some_and(|(generation,port)| {
            self.store.marker.as_ref().is_some_and(|marker| Arc::ptr_eq(&generation,&marker.generation)&&port==marker.record.port())
        });
        if !exact { self.fault(Some(ticket));return Err(LinuxStoreError::IdentityMismatch); }
        Ok(())
    }
    // ED4 begin_marker_clear itself is the authority: actual verified
    // terminal/never-issued or retirement before any possible dispatch.
    // There is no terminal receipt factory or public "clear pending" IPC.
    fn clear_marker(&mut self, ticket: &GenerationTicket) -> Result<(),LinuxStoreError> {
        self.check_store()?;
        let permit = self.gate.begin_marker_clear(ticket)?;
        match self.store.clear(&self.gate,permit) {
            Ok(receipt) => {
                if let Err(error) = self.store.check() { self.fault(Some(ticket));return Err(error); }
                if let Err(error) = self.gate.record_linux_marker_cleared(receipt) {
                    self.fault(Some(ticket));return Err(error.into());
                }
                Ok(())
            }
            Err(error) => { self.fault(Some(ticket));Err(error) }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_inference_gate_state::{Availability, OwnerKind};
    use std::{cell::Cell, fs, io::Read, os::unix::fs::{symlink, DirBuilderExt, OpenOptionsExt},
        process::{Child, ChildStdout, ExitStatus, Stdio}, thread, time::{Duration, Instant}};

    const TEST_ROOT_ENV: &str = "MANUS_LINUX_STORE_FIXTURE_ROOT";
    const A: &str = "http://127.0.0.1:11434";
    const B: &str = "http://127.0.0.1:33000";
    const OPT_IN: &str = "requires explicit authorized disposable mode-0700 supported Linux filesystem fixture root";

    // No product code can use test paths. The actual filesystem tests are
    // ignored by default and require an explicitly approved EXISTING
    // private supported filesystem root (not /tmp/overlay/root account).
    // They create a fresh random owned fixture leaf under its pinned FD,
    // never touch user app-data, and clean only that generated fixture.
    struct Fixture { path:PathBuf, uid:u32, original:PinnedChain, cleanup_allowed:Cell<bool> }
    impl Fixture {
        fn new() -> Self {
            let uid = account_uid().expect("unprivileged Linux account required");
            let root = PathBuf::from(std::env::var_os(TEST_ROOT_ENV).expect(OPT_IN));
            let names = components(&root).unwrap();
            let parent = PinnedChain::open(&root,uid,names.len()-1).unwrap();
            assert_eq!(parent.last().stat.mode & 0o7777, DIR_MODE as u32);
            fs_supported(&parent.last().file).unwrap();
            parent.check().unwrap();
            let name = format!("manus-local-store-test-{}",uuid::Uuid::new_v4());
            let c = fixed(&name);
            // SAFETY: actual pre-pinned opt-in root and fresh test-only name.
            assert_eq!(unsafe{libc::mkdirat(parent.last().file.as_raw_fd(),c.as_ptr(),DIR_MODE)},0);
            let created=entry_stat(&parent.last().file,&c).unwrap().unwrap();
            created.directory(uid,true).unwrap();
            assert_eq!(created.mode&0o7777,DIR_MODE as u32);
            assert_eq!(created.key.device,parent.last().stat.key.device);
            sync(&parent.last().file).unwrap();
            parent.check().unwrap();
            let path = root.join(name);
            let names = components(&path).unwrap();
            let original = PinnedChain::open(&path,uid,names.len()-2).unwrap();
            assert_eq!(original.last().stat.mode & 0o7777, DIR_MODE as u32);
            assert!(created.same_object(original.last().stat));
            assert!(parent.last().stat.same_object(original.directories[original.directories.len()-2].stat));
            Self{path,uid,original,cleanup_allowed:Cell::new(true)}
        }
        fn open(&self) -> Result<LinuxBroker,LinuxStoreError> {
            self.original.check()?;
            let names = components(&self.path)?;
            let chain = PinnedChain::open(&self.path,self.uid,names.len()-2)?;
            if !chain.last().stat.same_object(self.original.last().stat) ||
                !chain.directories[chain.directories.len()-2].stat.same_object(self.original.directories[self.original.directories.len()-2].stat) {
                return Err(LinuxStoreError::IdentityMismatch);
            }
            LinuxBroker::from_pinned_app_dir(chain)
        }
        fn broker_dir(&self)->PathBuf{self.path.join(BROKER_DIRECTORY)}
        fn marker(&self)->PathBuf{self.broker_dir().join(MARKER_BASENAME)}
        fn lock(&self)->PathBuf{self.broker_dir().join(LOCK_BASENAME)}
        fn prepared_dir(&self) {
            fs::DirBuilder::new().mode(DIR_MODE as u32).create(self.broker_dir()).unwrap();
        }
    }
    impl Drop for Fixture{
        fn drop(&mut self){
            // Test-only remove generated private fixture, never the provided
            // parent root or an actual Manus app directory; no symlink-follow.
            // Unknown child exit/output leaves the generated fixture and
            // any pending marker intact. Never remove a possibly-live lock.
            if self.cleanup_allowed.get() && self.original.check().is_ok() {
                let _ = fs::remove_dir_all(&self.path);
            }
        }
    }
    fn fixture_file(path:&Path,bytes:&[u8]){
        let mut file=fs::OpenOptions::new().write(true).create_new(true).mode(FILE_MODE as u32).open(path).unwrap();
        file.write_all(bytes).unwrap();
        file.sync_all().unwrap();
    }
    fn first(broker:&mut LinuxBroker,endpoint:&str)->(OwnerToken,GenerationTicket){
        let owner=broker.gate.register_owner(&broker.document,OwnerKind::AgentRoot).unwrap();
        let ticket=broker.gate.reserve(&owner,Recipient::parse(endpoint).unwrap()).unwrap();
        (owner,ticket)
    }
    fn availability(broker:&LinuxBroker,endpoint:&str)->Availability{
        broker.gate.availability(&Recipient::parse(endpoint).unwrap())
    }

    #[test]
    fn strict_absolute_path_components_refuse_normalization_or_unbounded_names(){
        for path in ["","/","relative","/home/./a","/home/../a","/home//a","//home/a","/home/a/"] {
            assert!(components(Path::new(path)).is_err());
        }
        assert!(components(Path::new(&format!("/{}", "a".repeat(256)))).is_err());
        let deep=format!("/{}", vec!["a";MAX_COMPONENTS+1].join("/"));
        assert!(components(Path::new(&deep)).is_err());
        let path=components(Path::new("/home/manus/.local/share/com.manus.app")).unwrap();
        assert_eq!(path.iter().map(|name|name.to_bytes()).collect::<Vec<_>>(),
            vec![&b"home"[..],&b"manus"[..],&b".local"[..],&b"share"[..],&b"com.manus.app"[..]]);
    }

    #[test]
    fn only_conservative_local_filesystem_magics_and_exact_owner_file_modes_are_supported(){
        for kind in [0x0000_ef53,0x5846_5342,0x9123_683e] { assert!(supported_fs_magic(kind)); }
        // Overlay, tmpfs, NFS, CIFS, FUSE and unknown.
        for kind in [0x794c_7630,0x0102_1994,0x6969,0xff53_4d42,0x6573_5546,0] { assert!(!supported_fs_magic(kind)); }
        let stat=ObjectStat{key:FileKey{device:1,inode:2},uid:1000,mode:libc::S_IFREG as u32|0o600,links:1,size:0};
        assert_eq!(stat.regular(1000,1,1),Ok(()));
        for bad in [ObjectStat{mode:libc::S_IFLNK as u32|0o600,..stat},ObjectStat{uid:1001,..stat},
            ObjectStat{mode:libc::S_IFREG as u32|0o640,..stat},ObjectStat{links:2,..stat},
            ObjectStat{key:FileKey{device:2,inode:2},..stat}] {
            assert_eq!(bad.regular(1000,1,1),Err(LinuxStoreError::UnsafeObject));
        }
        let dir=ObjectStat{mode:libc::S_IFDIR as u32|0o700,..stat};
        assert_eq!(dir.directory(1000,true),Ok(()));
        assert_eq!(ObjectStat{mode:libc::S_IFDIR as u32|0o777,..dir}.directory(1000,true),Err(LinuxStoreError::UnsafePath));
    }

    #[test]
    fn variable_dirent_record_bounds_and_first_nul_are_exact(){
        let offset=std::mem::offset_of!(libc::dirent,d_name);
        assert_eq!(dirent_name_capacity(offset),Err(LinuxStoreError::IoUncertain));
        assert!(dirent_name_capacity(offset-1).is_err());
        assert_eq!(dirent_name_capacity(offset+2),Ok(2));
        assert_eq!(dirent_name_capacity(offset+300),Ok(256));
        // Fully initialized isolated buffers, not fabricated native DIR
        // pointers. A short allocation must never be read as an array.
        let short=[b'a',0];
        assert_eq!(unsafe{copy_bounded_dirent_name(short.as_ptr(),short.len())},Ok(vec![b'a']));
        let padded=[b'a',0,0xff,0xff];
        assert_eq!(unsafe{copy_bounded_dirent_name(padded.as_ptr(),padded.len())},Ok(vec![b'a']));
        let no_nul=[b'a',b'b'];
        assert!(unsafe{copy_bounded_dirent_name(no_nul.as_ptr(),no_nul.len())}.is_err());
        let empty=[0u8];
        assert!(unsafe{copy_bounded_dirent_name(empty.as_ptr(),empty.len())}.is_err());
        let over=[b'x';256];
        assert!(unsafe{copy_bounded_dirent_name(over.as_ptr(),over.len())}.is_err());
        let mut max=[b'x';256];max[255]=0;
        assert_eq!(unsafe{copy_bounded_dirent_name(max.as_ptr(),max.len())}.unwrap().len(),255);
    }

    #[test]
    fn synthetic_gate_permits_are_not_actual_linux_namespace_proofs(){
        // Existing cfg(test) gate fixture has no real Linux namespace.
        let (mut gate,doc)=crate::local_inference_gate_state::composition_fixture::startup(StartupAssessment::NoMarkerObserved).unwrap();
        let owner=gate.register_owner(&doc,OwnerKind::AgentRoot).unwrap();
        let ticket=gate.reserve(&owner,Recipient::parse(A).unwrap()).unwrap();
        let permit=gate.begin_marker_write(&ticket).unwrap();
        let imaginary_namespace=Arc::new(());
        assert!(permit.linux_store_binding(&imaginary_namespace).is_none());
        assert!(ticket.linux_store_binding(&imaginary_namespace).is_none());
        assert!(!gate.linux_write_permit_current(&permit,&imaginary_namespace));
    }

    #[test]
    #[ignore="requires explicit authorized disposable Linux filesystem fixture"]
    fn actual_flock_excludes_second_independently_opened_broker_until_first_drops(){
        let fixture=Fixture::new();
        let first=fixture.open().unwrap();
        assert_eq!(availability(&first,A),Availability::Available);
        assert!(matches!(fixture.open(),Err(LinuxStoreError::LockBusy)));
        assert_eq!(fs::metadata(fixture.lock()).unwrap().len(),0);
        assert!(!fixture.marker().exists());
        drop(first);
        let second=fixture.open().unwrap();
        assert_eq!(availability(&second,A),Availability::Available);
        assert!(!fixture.marker().exists());
    }

    // Explicit child-probe test is reachable ONLY by the opt-in parent
    // fixture's same test binary with a fresh generated child fixture path.
    // No product or provider process, shell, arbitrary executable, or real
    // user app directory. When running fixture tests use --skip child_probe;
    // its parent tests invoke this exact target with --ignored --exact.
    const CHILD_PATH: &str = "MANUS_LINUX_STORE_CHILD_PROBE_PATH";
    const CHILD_KIND: &str = "MANUS_LINUX_STORE_CHILD_PROBE_KIND";
    const CHILD_CHALLENGE: &str = "MANUS_LINUX_STORE_CHILD_PROBE_CHALLENGE";
    const CHILD_DEVICE: &str = "MANUS_LINUX_STORE_CHILD_PROBE_DEVICE";
    const CHILD_INODE: &str = "MANUS_LINUX_STORE_CHILD_PROBE_INODE";
    const PARENT_DEVICE: &str = "MANUS_LINUX_STORE_CHILD_PARENT_DEVICE";
    const PARENT_INODE: &str = "MANUS_LINUX_STORE_CHILD_PARENT_INODE";
    const CHILD_TEST: &str = "local_inference_store_protocol::linux_native::tests::child_probe";
    const CHILD_LIMIT: Duration = Duration::from_secs(30);
    const CHILD_CLEANUP_LIMIT: Duration = Duration::from_secs(5);
    const CHILD_OUTPUT_LIMIT: usize = 16 * 1024;

    fn nonblocking_stdout(pipe:&ChildStdout)->Result<(),&'static str>{
        // SAFETY: this exact owned test child's stdout pipe FD only.
        let fd=pipe.as_raw_fd();
        let flags=unsafe{libc::fcntl(fd,libc::F_GETFL)};
        if flags<0||unsafe{libc::fcntl(fd,libc::F_SETFL,flags|libc::O_NONBLOCK)}<0{
            return Err("cannot make exact fixture child stdout nonblocking");
        }
        Ok(())
    }
    fn await_exact_child(child:&mut Child,pipe:&mut ChildStdout,deadline:Instant)->Result<(ExitStatus,Vec<u8>),&'static str>{
        nonblocking_stdout(pipe)?;
        let mut output=Vec::new();
        let mut eof=false;
        let mut status=None;
        let mut buffer=[0u8;4096];
        loop{
            if !eof{
                loop{
                    if Instant::now()>=deadline{return Err("fixture child deadline exceeded");}
                    match pipe.read(&mut buffer){
                        Ok(0)=>{eof=true;break;}
                        Ok(count)=>{
                            if output.len()+count>CHILD_OUTPUT_LIMIT{return Err("fixture child output exceeds bounded limit");}
                            output.extend_from_slice(&buffer[..count]);
                        }
                        Err(error) if error.kind()==io::ErrorKind::WouldBlock=>break,
                        Err(error) if error.kind()==io::ErrorKind::Interrupted=>continue,
                        Err(_)=>return Err("fixture child stdout unknown"),
                    }
                }
            }
            if status.is_none(){status=child.try_wait().map_err(|_|"fixture child wait unknown")?;}
            if Instant::now()>=deadline{return Err("fixture child deadline exceeded");}
            if eof{if let Some(status)=status.take(){return Ok((status,output));}}
            thread::sleep(Duration::from_millis(10));
        }
    }
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum ChildCleanupDecision { AlreadyExited, SignalOwned, Unknown }
    fn cleanup_decision(observed:io::Result<Option<ExitStatus>>)->ChildCleanupDecision{
        match observed{
            Ok(Some(_))=>ChildCleanupDecision::AlreadyExited,
            Ok(None)=>ChildCleanupDecision::SignalOwned,
            Err(_)=>ChildCleanupDecision::Unknown,
        }
    }
    fn stop_exact_child_bounded(child:&mut Child)->bool{
        // If wait itself is unknown (including ECHILD), the original
        // live/unreaped child is not established. No signal on that path;
        // the caller retains the fixture. Only Ok(None) permits one kill.
        match cleanup_decision(child.try_wait()){
            ChildCleanupDecision::AlreadyExited=>return true,
            ChildCleanupDecision::Unknown=>return false,
            ChildCleanupDecision::SignalOwned=>{}
        }
        // Only std's exact original fixture Child handle; no process name,
        // PID lookup, group signal or provider process. Kill acknowledgement
        // alone is not termination. Do not block forever on wait/cleanup.
        let deadline=Instant::now()+CHILD_CLEANUP_LIMIT;
        let _=child.kill();
        loop{
            if Instant::now()>=deadline{return false;}
            let observed=cleanup_decision(child.try_wait());
            if Instant::now()>=deadline{return false;}
            match observed{
                ChildCleanupDecision::AlreadyExited=>return true,
                ChildCleanupDecision::Unknown=>return false,
                ChildCleanupDecision::SignalOwned=>{}
            }
            thread::sleep(Duration::from_millis(10));
        }
    }

    #[test]
    fn exact_child_cleanup_unknown_wait_never_authorizes_a_signal(){
        use std::os::unix::process::ExitStatusExt;
        // Pure decision regression: no subprocess, signal or PID.
        assert_eq!(cleanup_decision(Ok(Some(ExitStatus::from_raw(0)))),ChildCleanupDecision::AlreadyExited);
        assert_eq!(cleanup_decision(Ok(Some(ExitStatus::from_raw(1<<8)))),ChildCleanupDecision::AlreadyExited);
        assert_eq!(cleanup_decision(Ok(None)),ChildCleanupDecision::SignalOwned);
        for errno in [libc::ECHILD,libc::EINTR,libc::EIO]{
            assert_eq!(cleanup_decision(Err(io::Error::from_raw_os_error(errno))),ChildCleanupDecision::Unknown);
        }
    }
    fn expected_key(device:&str,inode:&str)->FileKey{
        let device=std::env::var(device).unwrap().parse::<u64>().unwrap();
        let inode=std::env::var(inode).unwrap().parse::<u64>().unwrap();
        assert_ne!(inode,0);FileKey{device,inode}
    }

    fn invoke_child(fixture:&Fixture,kind:&str){
        fixture.original.check().unwrap();
        let parent=fixture.original.directories[fixture.original.directories.len()-2].stat;
        let created=fixture.original.last().stat;
        assert_eq!(parent.uid,fixture.uid);assert_eq!(parent.mode&0o7777,DIR_MODE as u32);
        assert_eq!(created.uid,fixture.uid);assert_eq!(created.mode&0o7777,DIR_MODE as u32);
        assert_eq!(created.key.device,parent.key.device);
        assert!(matches!(kind,"busy"|"ready"|"persist-exit"));
        let challenge=uuid::Uuid::new_v4().to_string();
        let binary=std::env::current_exe().unwrap();
        // The parent supplies exact retained OS identity of its newly
        // created dedicated fixture and its verified mode-0700 parent,
        // plus a fresh challenge returned only by the observed child test.
        // Unknown exit/output leaves this fixture untouched on Drop.
        fixture.cleanup_allowed.set(false);
        let deadline=Instant::now()+CHILD_LIMIT;
        let mut child=std::process::Command::new(binary)
            .args(["--ignored","--exact",CHILD_TEST,"--nocapture","--test-threads=1"])
            .env(CHILD_PATH,&fixture.path).env(CHILD_KIND,kind)
            .env(CHILD_CHALLENGE,&challenge)
            .env(CHILD_DEVICE,created.key.device.to_string()).env(CHILD_INODE,created.key.inode.to_string())
            .env(PARENT_DEVICE,parent.key.device.to_string()).env(PARENT_INODE,parent.key.inode.to_string())
            .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn().expect("exact fixture child failed to spawn; fixture retained");
        let observed=match child.stdout.take(){
            Some(mut pipe)=>await_exact_child(&mut child,&mut pipe,deadline),
            None=>Err("missing exact fixture child stdout"),
        };
        let (status,bytes)=match observed{
            Ok(result)=>result,
            Err(error)=>{
                let confirmed=stop_exact_child_bounded(&mut child);
                panic!("{error}; exact child exit observed after cleanup={confirmed}; fixture retained");
            }
        };
        assert!(status.success(),"exact fixture child failed; fixture retained");
        let stdout=String::from_utf8(bytes).expect("invalid fixture child stdout; fixture retained");
        let expected=format!("MANUS_STORE_CHILD_RESULT={challenge}:{kind}");
        assert_eq!(stdout.lines().filter(|line|*line==expected.as_str()).count(),1,
            "a zero-test, stale or wrong child result is not evidence; fixture retained");
        fixture.cleanup_allowed.set(true);
    }
    #[test]
    #[ignore="only launched by exact authorized parent fixture probe"]
    fn child_probe(){
        let uid=account_uid().unwrap();
        let root=PathBuf::from(std::env::var_os(TEST_ROOT_ENV).expect(OPT_IN));
        let path=PathBuf::from(std::env::var_os(CHILD_PATH).expect("only exact fixture probe"));
        let kind=std::env::var(CHILD_KIND).expect("only exact fixture probe");
        let challenge=std::env::var(CHILD_CHALLENGE).expect("only exact fixture probe");
        assert_eq!(uuid::Uuid::parse_str(&challenge).unwrap().to_string(),challenge);
        assert_eq!(path.parent().unwrap().as_os_str().as_bytes(),root.as_os_str().as_bytes());
        let leaf=path.file_name().unwrap().to_str().unwrap().strip_prefix("manus-local-store-test-").unwrap();
        assert_eq!(uuid::Uuid::parse_str(leaf).unwrap().to_string(),leaf);
        let root_names=components(&root).unwrap();
        let parent=PinnedChain::open(&root,uid,root_names.len()-1).unwrap();
        assert_eq!(parent.last().stat.uid,uid);
        assert_eq!(parent.last().stat.mode&0o7777,DIR_MODE as u32);
        assert_eq!(parent.last().stat.key,expected_key(PARENT_DEVICE,PARENT_INODE));
        let names=components(&path).unwrap();
        let chain=PinnedChain::open(&path,uid,names.len()-2).unwrap();
        assert!(parent.last().stat.same_object(chain.directories[chain.directories.len()-2].stat));
        assert_eq!(chain.last().stat.uid,uid);
        assert_eq!(chain.last().stat.mode&0o7777,DIR_MODE as u32);
        assert_eq!(chain.last().stat.key,expected_key(CHILD_DEVICE,CHILD_INODE));
        assert_eq!(chain.last().stat.key.device,parent.last().stat.key.device);
        parent.check().unwrap();
        chain.check().unwrap();
        match kind.as_str(){
            "busy"=>assert!(matches!(LinuxBroker::from_pinned_app_dir(chain),Err(LinuxStoreError::LockBusy))),
            "ready"=>{
                let broker=LinuxBroker::from_pinned_app_dir(chain).unwrap();
                assert_eq!(availability(&broker,A),Availability::Available);
            }
            "persist-exit"=>{
                let mut broker=LinuxBroker::from_pinned_app_dir(chain).unwrap();
                let (_,ticket)=first(&mut broker,A);
                broker.persist_marker(&ticket).unwrap();
                assert_eq!(broker.store.namespace.inventory().unwrap(),Inventory::Pending);
                println!("\nMANUS_STORE_CHILD_RESULT={challenge}:{kind}");
                std::io::stdout().flush().unwrap();
                // Abrupt TEST-ONLY process exit without Rust destructors;
                // OS releases actual flock. No POST or provider generation.
                // This is not a physical power-loss test.
                std::process::exit(0);
            }
            _=>panic!("not an approved fixture operation"),
        }
        println!("\nMANUS_STORE_CHILD_RESULT={challenge}:{kind}");
    }

    #[test]
    #[ignore="requires explicit authorized disposable Linux filesystem fixture"]
    fn actual_cross_process_flock_and_abrupt_owned_fixture_exit_preserve_pending_marker(){
        let fixture=Fixture::new();
        let broker=fixture.open().unwrap();
        invoke_child(&fixture,"busy");
        assert!(!fixture.marker().exists());
        drop(broker);
        invoke_child(&fixture,"ready");
        invoke_child(&fixture,"persist-exit");
        let pending=fs::read(fixture.marker()).unwrap();
        assert_eq!(pending.len(),MARKER_LEN);
        let recovered=fixture.open().unwrap();
        assert_eq!(availability(&recovered,A),Availability::Quarantined);
        assert_eq!(availability(&recovered,B),Availability::Sealed);
        assert_eq!(fs::read(fixture.marker()).unwrap(),pending);
    }

    #[test]
    #[ignore="requires explicit authorized disposable Linux filesystem fixture"]
    fn actual_exclusive_marker_write_and_clear_before_any_possible_dispatch(){
        let fixture=Fixture::new();
        let mut broker=fixture.open().unwrap();
        let (owner,ticket)=first(&mut broker,A);
        assert_eq!(availability(&broker,B),Availability::Busy);
        assert!(!fixture.marker().exists());
        broker.persist_marker(&ticket).unwrap();
        let retained=broker.store.marker.as_ref().unwrap();
        let persisted=fs::read(fixture.marker()).unwrap();
        assert_eq!(persisted.as_slice(),retained.record.encode().as_slice());
        assert_eq!(persisted.len(),MARKER_LEN);
        assert_eq!(fs::metadata(fixture.marker()).unwrap().nlink(),1);
        assert_eq!(broker.store.namespace.inventory().unwrap(),Inventory::Pending);
        broker.marker_ready_for(&owner,&ticket,&Recipient::parse(A).unwrap()).unwrap();
        assert_eq!(availability(&broker,B),Availability::Busy);
        // No terminal or never-issued receipt faked. Armed while owner
        // current is NOT permission to clear, no unlink performed.
        assert_eq!(broker.clear_marker(&ticket),Err(LinuxStoreError::Gate(GateError::WrongPhase)));
        assert_eq!(fs::read(fixture.marker()).unwrap(),persisted);
        // Actual gate knows it had NEVER issued the dispatch permit.
        assert!(broker.gate.retire_owner(&owner));
        broker.clear_marker(&ticket).unwrap();
        assert!(broker.store.marker.is_none());
        assert!(!fixture.marker().exists());
        assert_eq!(availability(&broker,B),Availability::Available);
        assert_eq!(broker.store.namespace.inventory().unwrap(),Inventory::Absent);
        drop(broker);
        let again=fixture.open().unwrap();
        assert_eq!(availability(&again,A),Availability::Available);
    }

    #[test]
    #[ignore="requires explicit authorized disposable Linux filesystem fixture"]
    fn durable_pending_marker_survives_owner_drop_and_globally_seals_startup(){
        let fixture=Fixture::new();
        let mut original=fixture.open().unwrap();
        let (_,ticket)=first(&mut original,A);
        original.persist_marker(&ticket).unwrap();
        let bytes=fs::read(fixture.marker()).unwrap();
        drop(original); // lifetime end, not a simulated physical crash.
        let mut recovered=fixture.open().unwrap();
        assert_eq!(availability(&recovered,A),Availability::Quarantined);
        assert_eq!(availability(&recovered,B),Availability::Sealed);
        assert!(recovered.store.sealed);
        let owner=recovered.gate.register_owner(&recovered.document,OwnerKind::AgentRoot).unwrap();
        assert!(matches!(recovered.gate.reserve(&owner,Recipient::parse(B).unwrap()),Err(GateError::Sealed)));
        assert_eq!(fs::read(fixture.marker()).unwrap(),bytes);
        assert!(recovered.store.marker.is_none());
    }

    #[test]
    #[ignore="requires explicit authorized disposable Linux filesystem fixture"]
    fn partial_pending_marker_and_unexpected_inventory_refuse_without_cleanup(){
        let fixture=Fixture::new();
        fixture.prepared_dir();
        fixture_file(&fixture.marker(),b"partial synthetic marker");
        assert!(fixture.open().is_err());
        assert_eq!(fs::read(fixture.marker()).unwrap().as_slice(),b"partial synthetic marker");
        let extra=Fixture::new();
        extra.prepared_dir();
        let unexpected=extra.broker_dir().join("unexpected.txt");
        fixture_file(&unexpected,b"unrelated fixture");
        assert!(matches!(extra.open(),Err(LinuxStoreError::StartupBlocked)));
        assert_eq!(fs::read(unexpected).unwrap().as_slice(),b"unrelated fixture");
    }

    #[test]
    #[ignore="requires explicit authorized disposable Linux filesystem fixture"]
    fn refuses_fixed_directory_and_lock_symlinks_and_hardlink_without_touching_targets(){
        let directory=Fixture::new();
        let outside=directory.path.join("other-directory");
        fs::DirBuilder::new().mode(DIR_MODE as u32).create(&outside).unwrap();
        symlink(&outside,directory.broker_dir()).unwrap();
        assert!(directory.open().is_err());
        assert_eq!(fs::read_dir(&outside).unwrap().count(),0);

        let links=Fixture::new();
        links.prepared_dir();
        let sentinel=links.path.join("lock-target");
        fixture_file(&sentinel,b"");
        symlink(&sentinel,links.lock()).unwrap();
        assert!(links.open().is_err());
        assert_eq!(fs::metadata(&sentinel).unwrap().len(),0);
        fs::remove_file(links.lock()).unwrap();
        fs::hard_link(&sentinel,links.lock()).unwrap();
        assert!(links.open().is_err());
        assert_eq!(fs::metadata(&sentinel).unwrap().nlink(),2);
    }

    #[test]
    #[ignore="requires explicit authorized disposable Linux filesystem fixture"]
    fn refused_marker_symlink_or_hardlink_is_never_followed_or_replaced(){
        let fixture=Fixture::new();
        fixture.prepared_dir();
        let sentinel=fixture.path.join("marker-target");
        let record=MarkerRecord::new(11434,*uuid::Uuid::new_v4().as_bytes()).unwrap();
        let bytes=record.encode();
        fixture_file(&sentinel,&bytes);
        symlink(&sentinel,fixture.marker()).unwrap();
        assert!(fixture.open().is_err());
        assert_eq!(fs::read(&sentinel).unwrap().as_slice(),bytes.as_slice());
        fs::remove_file(fixture.marker()).unwrap();
        fs::hard_link(&sentinel,fixture.marker()).unwrap();
        assert!(fixture.open().is_err());
        assert_eq!(fs::read(&sentinel).unwrap().as_slice(),bytes.as_slice());
        assert_eq!(fs::metadata(&sentinel).unwrap().nlink(),2);
    }

    #[test]
    #[ignore="requires explicit authorized disposable Linux filesystem fixture"]
    fn observed_marker_inode_replacement_seals_actual_broker_and_never_unlinks_replacement(){
        let fixture=Fixture::new();
        let mut broker=fixture.open().unwrap();
        let (owner,ticket)=first(&mut broker,A);
        broker.persist_marker(&ticket).unwrap();
        let bytes=fs::read(fixture.marker()).unwrap();
        let original=fixture.path.join("previous-marker");
        // Deliberate same-UID synchronous test substitution, NOT proof of
        // security against a malicious same-UID rename race.
        fs::rename(fixture.marker(),&original).unwrap();
        fixture_file(&fixture.marker(),&bytes);
        let replacement=fs::metadata(fixture.marker()).unwrap().ino();
        assert_ne!(replacement,fs::metadata(&original).unwrap().ino());
        assert!(broker.marker_ready_for(&owner,&ticket,&Recipient::parse(A).unwrap()).is_err());
        assert!(broker.store.sealed);
        assert_eq!(availability(&broker,B),Availability::Sealed);
        assert!(broker.clear_marker(&ticket).is_err());
        assert_eq!(fs::metadata(fixture.marker()).unwrap().ino(),replacement);
        assert_eq!(fs::read(&original).unwrap(),bytes);
        assert_eq!(fs::read(fixture.marker()).unwrap(),bytes);
    }

    #[test]
    #[ignore="requires explicit authorized disposable Linux filesystem fixture"]
    fn observed_lock_replacement_and_marker_hardlink_seal_without_claiming_hostile_race_safety(){
        let fixture=Fixture::new();
        let mut broker=fixture.open().unwrap();
        let (owner,ticket)=first(&mut broker,A);
        broker.persist_marker(&ticket).unwrap();
        let backup=fixture.path.join("old-lock");
        fs::rename(fixture.lock(),&backup).unwrap();
        fixture_file(&fixture.lock(),b"");
        assert!(broker.marker_ready_for(&owner,&ticket,&Recipient::parse(A).unwrap()).is_err());
        assert_eq!(availability(&broker,B),Availability::Sealed);
        assert!(fixture.marker().is_file());

        let alias=Fixture::new();
        let mut broker=alias.open().unwrap();
        let (owner,ticket)=first(&mut broker,A);
        broker.persist_marker(&ticket).unwrap();
        let link=alias.path.join("marker-alias");
        fs::hard_link(alias.marker(),&link).unwrap();
        assert!(broker.marker_ready_for(&owner,&ticket,&Recipient::parse(A).unwrap()).is_err());
        assert_eq!(availability(&broker,B),Availability::Sealed);
        assert!(alias.marker().is_file());
        assert!(link.is_file());
    }

    #[test]
    #[ignore="requires explicit authorized disposable Linux filesystem fixture"]
    fn foreign_native_namespace_permit_cannot_write_another_locked_store(){
        let a=Fixture::new();
        let b=Fixture::new();
        let mut first_broker=a.open().unwrap();
        let mut second_broker=b.open().unwrap();
        let (_,ticket)=first(&mut first_broker,A);
        let permit=first_broker.gate.begin_marker_write(&ticket).unwrap();
        assert!(permit.linux_store_binding(&second_broker.store.namespace.identity.lock).is_none());
        assert!(matches!(second_broker.store.persist(&first_broker.gate,permit),Err(LinuxStoreError::IdentityMismatch)));
        assert!(!a.marker().exists());assert!(!b.marker().exists());
        first_broker.fault(Some(&ticket));
        assert_eq!(availability(&first_broker,B),Availability::Sealed);
        assert_eq!(availability(&second_broker,B),Availability::Available);
    }

    #[test]
    #[ignore="requires explicit authorized disposable Linux filesystem fixture"]
    fn stale_ticket_does_not_clear_or_fault_new_exact_durable_marker(){
        let fixture=Fixture::new();
        let mut broker=fixture.open().unwrap();
        let (owner,old)=first(&mut broker,A);
        broker.persist_marker(&old).unwrap();
        assert!(broker.gate.retire_owner(&owner));broker.clear_marker(&old).unwrap();
        let (new_owner,new)=first(&mut broker,B);
        broker.persist_marker(&new).unwrap();
        let bytes=fs::read(fixture.marker()).unwrap();
        assert_eq!(broker.clear_marker(&old),Err(LinuxStoreError::Gate(GateError::StaleTicket)));
        assert_eq!(fs::read(fixture.marker()).unwrap(),bytes);
        broker.marker_ready_for(&new_owner,&new,&Recipient::parse(B).unwrap()).unwrap();
        assert!(!broker.store.sealed);
    }

    #[test]
    #[ignore="requires explicit authorized disposable Linux filesystem fixture"]
    fn pinned_chain_refuses_real_symlink_ancestry_even_to_same_owner(){
        let fixture=Fixture::new();
        let actual=fixture.path.join("actual");
        fs::DirBuilder::new().mode(DIR_MODE as u32).create(&actual).unwrap();
        let alias=fixture.path.join("alias");
        symlink(&actual,&alias).unwrap();
        let names=components(&alias).unwrap();
        assert!(PinnedChain::open(&alias,fixture.uid,names.len()-1).is_err());
    }
}
