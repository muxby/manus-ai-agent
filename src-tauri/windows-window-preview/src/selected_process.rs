// Adapted from Freefall clients/windows/src/win/probe.rs, lines 22–67
// at 9c899c04a16f013cac4e5ec325580dcf4c4253e4, blob
// b801213f8a676f80885998c7b0790bc5a18164df. MIT License,
// Copyright (c) 2026 Freefall contributors; public/licenses/freefall-mit.txt.
// No process enumeration, image path lookup, foreground change or OS input.
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use windows::Win32::{
    Foundation::{CloseHandle, FILETIME, HANDLE, WAIT_TIMEOUT},
    System::Threading::{
        GetProcessId, GetProcessTimes, OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_SYNCHRONIZE,
    },
};

struct Process(HANDLE);
impl Drop for Process {
    fn drop(&mut self) {
        // The one owned handle came from OpenProcess.
        let _ = unsafe { CloseHandle(self.0) };
    }
}

fn open(pid: u32) -> Option<Process> {
    if pid == 0 {
        return None;
    }
    // Query the already identified process and test its liveness without
    // acquiring memory-read, write, terminate or other process access.
    unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, false, pid) }
        .ok()
        .map(Process)
}

fn creation_time_of_handle(handle: HANDLE) -> Option<u64> {
    // A process object can outlive the process while someone holds its
    // handle. GetProcessTimes alone accepts such an exited object.
    if unsafe { WaitForSingleObject(handle, 0) } != WAIT_TIMEOUT {
        return None;
    }
    let mut birth = FILETIME::default();
    let mut exit = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();
    unsafe { GetProcessTimes(handle, &mut birth, &mut exit, &mut kernel, &mut user).ok()? };
    let t = (u64::from(birth.dwHighDateTime) << 32) | u64::from(birth.dwLowDateTime);
    // Manus addition: recheck after the timestamp query as well. No wait
    // result other than WAIT_TIMEOUT (still running) is accepted. This is
    // not a lifetime guarantee after return or a grant to send OS input.
    if t == 0 || unsafe { WaitForSingleObject(handle, 0) } != WAIT_TIMEOUT {
        return None;
    }
    Some(t)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct WindowProcessOwner {
    process_id: u32,
    thread_id: u32,
}

impl WindowProcessOwner {
    pub(crate) fn new(process_id: u32, thread_id: u32) -> Option<Self> {
        (process_id != 0 && thread_id != 0).then_some(Self { process_id, thread_id })
    }

    pub(crate) fn process_id(self) -> u32 {
        self.process_id
    }

    pub(crate) fn thread_id(self) -> u32 {
        self.thread_id
    }
}

// One observed metadata receipt has a bracketed owner and live birth. The
// birth callback is bound to the same held process object by the caller
// below. No later equal-looking observation repairs an observed mismatch.
fn observe_bound<T>(
    expected: WindowProcessOwner,
    mut birth: impl FnMut() -> Option<u64>,
    mut owner: impl FnMut() -> Option<WindowProcessOwner>,
    metadata: impl FnOnce(u64) -> Option<T>,
) -> Option<T> {
    // Construction rejects zero identifiers; also fail closed for
    // malformed internal/test input before querying anything.
    if WindowProcessOwner::new(expected.process_id, expected.thread_id) != Some(expected) {
        return None;
    }
    let initial = birth()?;
    if initial == 0 || owner() != Some(expected) {
        return None;
    }
    let result = metadata(initial)?;
    if owner() != Some(expected) || birth() != Some(initial) || owner() != Some(expected) {
        return None;
    }
    Some(result)
}

// The exact already identified PID's query/synchronize-only handle stays
// alive throughout this one synchronous identity observation. It is not a
// selection lease across picker/capture threads, and cannot prove that a
// window is immutable or that an unobserved replacement never occurred.
pub(crate) fn with_live_process_birth<T>(
    expected: WindowProcessOwner,
    owner: impl FnMut() -> Option<WindowProcessOwner>,
    metadata: impl FnOnce(u64) -> Option<T>,
) -> Option<T> {
    WindowProcessOwner::new(expected.process_id, expected.thread_id)?;
    let process = open(expected.process_id)?;
    observe_bound(
        expected,
        || creation_time_of_handle(process.0),
        owner,
        metadata,
    )
}

// One selected process object, held from the picker result through a
// completed capture and (only for the separate opt-in) the control review.
// OwnedHandle is the standard owning Windows handle type; no raw HANDLE
// Send/Sync implementation or lifetime extension is manufactured here.
pub(crate) struct RetainedProcess {
    handle: OwnedHandle,
    owner: WindowProcessOwner,
    birth: u64,
}

impl RetainedProcess {
    pub(crate) fn bind(
        expected: WindowProcessOwner,
        birth: u64,
        mut owner: impl FnMut() -> Option<WindowProcessOwner>,
    ) -> Option<Self> {
        // Compare the chosen HWND's scalar owner before opening the already
        // selected PID. Never open a newly discovered owner on a stale HWND.
        if birth == 0 || owner() != Some(expected) { return None; }
        let raw = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, false,
            expected.process_id()) }.ok()?;
        if raw.0.is_null() || raw.0 as isize == -1 { return None; }
        // SAFETY: successful OpenProcess transfers exactly one owned handle.
        let handle = unsafe { OwnedHandle::from_raw_handle(raw.0) };
        let retained = Self { handle, owner: expected, birth };
        if retained.current_birth() != Some(birth) || owner() != Some(expected)
            || retained.current_birth() != Some(birth) || owner() != Some(expected) { return None; }
        Some(retained)
    }

    fn current_birth(&self) -> Option<u64> {
        let raw = HANDLE(self.handle.as_raw_handle());
        if unsafe { GetProcessId(raw) } != self.owner.process_id() { return None; }
        creation_time_of_handle(raw)
    }

    pub(crate) fn observe<T>(
        &self,
        expected: WindowProcessOwner,
        owner: impl FnMut() -> Option<WindowProcessOwner>,
        metadata: impl FnOnce(u64) -> Option<T>,
    ) -> Option<T> {
        if expected != self.owner { return None; }
        observe_bound(expected, || self.current_birth().filter(|t| *t == self.birth), owner, metadata)
    }
}

#[cfg(test)]
fn creation_time(pid: u32) -> Option<u64> {
    let p = open(pid)?;
    creation_time_of_handle(p.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::Foundation::WAIT_OBJECT_0;
    use std::{
        cell::RefCell,
        ffi::OsStr,
        os::windows::{io::AsRawHandle, process::CommandExt},
        process::{Child, Command, Stdio},
        thread,
        time::{Duration, Instant},
    };
    const CHILD_FLAG: &str = "MANUS_SELECTED_PROCESS_TEST_CHILD";
    const CHILD_MARKER: &str = "liveness-fixture-only";
    const EXIT_MARKER: i32 = 73;
    // Child-only synthetic fixture, no shell, no window, no I/O or external
    // command. A correct filter must run this test rather than zero tests.
    #[test]
    fn owned_child_exit_marker() {
        if std::env::var_os(CHILD_FLAG).as_deref() == Some(OsStr::new(CHILD_MARKER)) {
            std::process::exit(EXIT_MARKER);
        }
    }

    // Deterministic sequence only: no HWND, process, capture or input.
    fn observe_fixture(
        expected: WindowProcessOwner,
        births: [Option<u64>; 2],
        owners: [Option<WindowProcessOwner>; 3],
        metadata: Option<u32>,
    ) -> (Option<(u64, u32)>, Vec<&'static str>) {
        let trace = RefCell::new(Vec::new());
        let mut births = births.into_iter();
        let mut owners = owners.into_iter();
        let result = observe_bound(
            expected,
            || { trace.borrow_mut().push("birth"); births.next().flatten() },
            || { trace.borrow_mut().push("owner"); owners.next().flatten() },
            |birth| { trace.borrow_mut().push("metadata"); metadata.map(|value| (birth, value)) },
        );
        (result, trace.into_inner())
    }

    #[test]
    fn owner_pair_refuses_zero_process_or_thread() {
        assert_eq!(WindowProcessOwner::new(0, 1), None);
        assert_eq!(WindowProcessOwner::new(1, 0), None);
        assert_eq!(WindowProcessOwner::new(0, 0), None);
        let owner = WindowProcessOwner::new(1, 2).unwrap();
        assert_eq!((owner.process_id(), owner.thread_id()), (1, 2));
        for malformed in [WindowProcessOwner { process_id: 0, thread_id: 2 },
                          WindowProcessOwner { process_id: 1, thread_id: 0 }] {
            assert_eq!(observe_fixture(malformed, [Some(99); 2], [Some(malformed); 3], Some(7)),
                (None, vec![]));
        }
    }

    #[test]
    fn one_observation_brackets_metadata_with_exact_owner_and_live_birth() {
        let expected = WindowProcessOwner::new(11, 12).unwrap();
        assert_eq!(observe_fixture(expected, [Some(99), Some(99)], [Some(expected); 3], Some(7)),
            (Some((99, 7)), vec!["birth", "owner", "metadata", "owner", "birth", "owner"]));
    }

    #[test]
    fn incomplete_or_changed_window_owner_never_returns_mixed_metadata() {
        let expected = WindowProcessOwner::new(11, 12).unwrap();
        let changed_pid = WindowProcessOwner::new(13, 12).unwrap();
        let changed_tid = WindowProcessOwner::new(11, 13).unwrap();
        for wrong in [None, Some(changed_pid), Some(changed_tid)] {
            for stage in 0..3 {
                let mut owners = [Some(expected); 3];
                owners[stage] = wrong;
                let (value, trace) = observe_fixture(expected, [Some(99); 2], owners, Some(7));
                assert_eq!(value, None, "stage {stage}, owner {wrong:?}");
                let wanted = match stage {
                    0 => vec!["birth", "owner"],
                    1 => vec!["birth", "owner", "metadata", "owner"],
                    _ => vec!["birth", "owner", "metadata", "owner", "birth", "owner"],
                };
                assert_eq!(trace, wanted); // even if a later owner would equal the original
            }
        }
    }

    #[test]
    fn unavailable_or_changed_process_birth_and_failed_metadata_refuse() {
        let expected = WindowProcessOwner::new(11, 12).unwrap();
        for bad in [None, Some(0)] {
            assert_eq!(observe_fixture(expected, [bad, Some(99)], [Some(expected); 3], Some(7)),
                (None, vec!["birth"]));
        }
        for bad in [None, Some(0), Some(100)] {
            assert_eq!(observe_fixture(expected, [Some(99), bad], [Some(expected); 3], Some(7)),
                (None, vec!["birth", "owner", "metadata", "owner", "birth"]));
        }
        assert_eq!(observe_fixture(expected, [Some(99); 2], [Some(expected); 3], None),
            (None, vec!["birth", "owner", "metadata"]));
    }

    #[test]
    fn own_process_is_live_and_invalid_id_refused() {
        let pid = std::process::id();
        let birth = creation_time(pid).expect("own live process");
        assert_ne!(birth, 0);
        assert_eq!(creation_time(pid), Some(birth));
        assert_eq!(creation_time(0), None);
        // Synthetic owner pair; only our actual process object's held
        // query/synchronize handle is used here, not a window observation.
        let owner = WindowProcessOwner::new(pid, 1).unwrap();
        assert_eq!(with_live_process_birth(owner, || Some(owner), Some), Some(birth));
    }

    // This guard only owns a process it spawned itself. Never terminates
    // anything by PID; no process enumeration or personal desktop access.
    struct OwnedChild(Child);
    impl Drop for OwnedChild {
        fn drop(&mut self) {
            if !matches!(self.0.try_wait(), Ok(Some(_))) {
                if self.0.kill().is_ok() {
                    // Keep test cleanup bounded even if a host mishandles
                    // termination. Dropping Child closes our owned handle.
                    let started = Instant::now();
                    while matches!(self.0.try_wait(), Ok(None))
                        && started.elapsed() < Duration::from_secs(1)
                    {
                        thread::sleep(Duration::from_millis(10));
                    }
                }
            }
        }
    }

    #[test]
    fn owned_exited_child_is_not_live() {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let mut child = OwnedChild(
            Command::new(std::env::current_exe().expect("test executable"))
                .args(["--exact", "selected_process::tests::owned_child_exit_marker"])
                .env(CHILD_FLAG, CHILD_MARKER)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .expect("owned synthetic child"),
        );
        let pid = child.0.id();
        let started = Instant::now();
        let status = loop {
            if let Some(status) = child.0.try_wait().expect("poll owned child") {
                break status;
            }
            assert!(started.elapsed() < Duration::from_secs(5), "owned child timed out");
            thread::sleep(Duration::from_millis(10));
        };
        assert_eq!(status.code(), Some(EXIT_MARKER), "exact marker test ran");
        // The original Child retains its process handle until drop. A birth
        // timestamp may remain queryable after exit, but the liveness probe
        // must reject both this object and its PID. The borrowed handle
        // remains owned exclusively by Child and is not closed here.
        let handle = HANDLE(child.0.as_raw_handle());
        let (mut birth, mut exit, mut kernel, mut user) = (FILETIME::default(),
            FILETIME::default(), FILETIME::default(), FILETIME::default());
        unsafe { GetProcessTimes(handle, &mut birth, &mut exit, &mut kernel, &mut user) }
            .expect("exited owned child still has creation time");
        assert_ne!((u64::from(birth.dwHighDateTime) << 32) | u64::from(birth.dwLowDateTime), 0);
        assert_eq!(unsafe { WaitForSingleObject(handle, 0) }, WAIT_OBJECT_0);
        assert_eq!(creation_time_of_handle(handle), None);
        let owner = WindowProcessOwner::new(pid, 1).unwrap();
        // Reuse the original borrowed child handle. A dead object cannot
        // even begin the owner/metadata observation.
        assert_eq!(observe_bound::<u64>(owner, || creation_time_of_handle(handle),
            || panic!("exited process must not observe an owner"),
            |_| panic!("exited process must not observe metadata")), None);
        assert_eq!(creation_time(pid), None);
    }
}
