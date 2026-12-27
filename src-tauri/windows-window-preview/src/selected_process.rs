// Adapted from Freefall clients/windows/src/win/probe.rs, lines 22–67
// at 9c899c04a16f013cac4e5ec325580dcf4c4253e4, blob
// b801213f8a676f80885998c7b0790bc5a18164df. MIT License,
// Copyright (c) 2026 Freefall contributors; public/licenses/freefall-mit.txt.
// No process enumeration, image path lookup, foreground change or OS input.
use windows::Win32::{
    Foundation::{CloseHandle, FILETIME, HANDLE, WAIT_TIMEOUT},
    System::Threading::{
        GetProcessTimes, OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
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

pub(crate) fn creation_time(pid: u32) -> Option<u64> {
    let p = open(pid)?;
    creation_time_of_handle(p.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::Foundation::WAIT_OBJECT_0;
    use std::{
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

    #[test]
    fn own_process_is_live_and_invalid_id_refused() {
        let pid = std::process::id();
        let birth = creation_time(pid).expect("own live process");
        assert_ne!(birth, 0);
        assert_eq!(creation_time(pid), Some(birth));
        assert_eq!(creation_time(0), None);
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
        assert_eq!(creation_time(pid), None);
    }
}
