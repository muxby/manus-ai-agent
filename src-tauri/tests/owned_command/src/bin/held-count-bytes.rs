//! One benign fixed test executable; never an interpreter or a general CLI.
#![forbid(unsafe_code)]
use manus_held_command_qa::{HELPER_ARG, INPUT, INPUT_PATH, MAX_INPUT_BYTES};
use std::fs::OpenOptions;
use std::io::{self, Read, Write};

fn main() -> io::Result<()> {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new(HELPER_ARG)) || args.next().is_some() {
        return Err(io::Error::other("Only the fixed QA operation is supported"));
    }
    let mut bytes = Vec::with_capacity(MAX_INPUT_BYTES);
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK)
            .open(INPUT_PATH)?;
        if !file.metadata()?.is_file() {
            return Err(io::Error::other("Input not regular"));
        }
        file.take((MAX_INPUT_BYTES + 1) as u64)
            .read_to_end(&mut bytes)?;
    }
    #[cfg(not(target_os = "linux"))]
    return Err(io::Error::other("This QA fixture requires Linux"));
    if bytes.len() > MAX_INPUT_BYTES || std::str::from_utf8(&bytes).is_err() || bytes != INPUT {
        return Err(io::Error::other("Not the exact synthetic fixture"));
    }
    writeln!(io::stdout().lock(), "bytes:{}", bytes.len())
}
