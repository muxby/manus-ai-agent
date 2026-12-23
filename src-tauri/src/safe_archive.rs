//! Extraction into a *new* directory only. Archive content never selects the root,
//! creates links, sets permissions, or replaces a file. Callers must separately
//! authorize the source and destination. This is not a global workspace sandbox.
//! The chosen parent must not be concurrently writable by an untrusted process.
use std::collections::HashSet;
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use zip::{CompressionMethod, ZipArchive};

const MIB: u64 = 1024 * 1024;
const MAX_ARCHIVE: u64 = 32 * MIB;
const MAX_FILE: u64 = 32 * MIB;
const MAX_TOTAL: u64 = 128 * MIB;
const MAX_ENTRIES: usize = 512;

fn allowed_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 1024 {
        return false;
    }
    let path = name.strip_suffix('/').unwrap_or(name);
    let mut count = 0;
    for part in path.split('/') {
        count += 1;
        if count > 16
            || part.is_empty()
            || part.len() > 255
            || part.ends_with([' ', '.'])
            || part
                .chars()
                .any(|c| c.is_control() || r#"\:*?"<>|"#.contains(c))
        {
            return false;
        }
        // Do not allow Windows device names on *any* operating system.
        let stem = part
            .split('.')
            .next()
            .unwrap()
            .trim_end_matches(' ')
            .to_uppercase();
        if matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$" | "CLOCK$"
        ) || ["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|s| {
                matches!(
                    s,
                    "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        }) {
            return false;
        }
    }
    true
}

fn real_directory(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        } // reparse point
    }
    meta.file_type().is_dir()
}

fn private_dir(path: &Path) -> io::Result<()> {
    let mut options = DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        options.mode(0o700);
    }
    options.create(path)
}

// Roll back only names we created. Never recursively delete a caller's directory.
#[derive(Default)]
struct Created {
    files: Vec<PathBuf>,
    dirs: Vec<PathBuf>,
    keep: bool,
}
impl Drop for Created {
    fn drop(&mut self) {
        if self.keep {
            return;
        }
        for path in self.files.iter().rev() {
            let _ = fs::remove_file(path);
        }
        for path in self.dirs.iter().rev() {
            let _ = fs::remove_dir(path);
        }
    }
}
fn io_err(error: impl std::fmt::Display) -> String {
    error.to_string()
}

pub(crate) fn extract(source: &Path, destination: &Path) -> Result<usize, String> {
    let parent = destination
        .parent()
        .ok_or("Choose a new directory below an existing folder")?;
    if !destination.is_absolute()
        || destination.file_name().is_none()
        || destination.components().any(|c| c == Component::ParentDir)
        || !parent.ancestors().all(real_directory)
    {
        return Err("Choose an absolute destination below an existing, non-linked folder".into());
    }
    // Check before opening: opening a FIFO or another special device can block.
    let source_meta = fs::symlink_metadata(source).map_err(io_err)?;
    if !source_meta.file_type().is_file() || source_meta.len() > MAX_ARCHIVE {
        return Err("Choose a regular archive file within the input size limit".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if source_meta.file_attributes() & 0x400 != 0 {
            return Err("Archive source cannot be a reparse point".into());
        }
    }
    let input = File::open(source).map_err(io_err)?;
    let meta = input.metadata().map_err(io_err)?;
    if !meta.is_file() || meta.len() > MAX_ARCHIVE {
        return Err("Archive input limit exceeded or not a regular file".into());
    }
    let mut archive = ZipArchive::new(input).map_err(io_err)?;
    if archive.len() > MAX_ENTRIES {
        return Err("Too many archive entries".into());
    }

    // Validate the entire catalog before creating anything. Reject duplicates and
    // file/directory collisions, including alternate casing for the same path.
    let mut files = HashSet::new();
    let mut dirs = std::collections::HashMap::new();
    let mut explicit = HashSet::new();
    let mut total: u64 = 0;
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(io_err)?;
        let name = std::str::from_utf8(entry.name_raw()).map_err(|_| "Non-UTF-8 archive name")?;
        if !allowed_name(name) {
            return Err("Unsafe or nonportable archive entry name".into());
        }
        let directory = name.ends_with('/');
        let kind = entry.unix_mode().unwrap_or(0) & 0o170000;
        if !(kind == 0 || kind == if directory { 0o040000 } else { 0o100000 }) {
            return Err("Only regular files and directories can be extracted".into());
        }
        if !matches!(
            entry.compression(),
            CompressionMethod::Stored | CompressionMethod::Deflated
        ) || (directory && entry.size() != 0)
            || entry.size() > MAX_FILE
        {
            return Err("Unsupported archive entry type, compression or size".into());
        }
        total = total
            .checked_add(entry.size())
            .ok_or("Archive size overflow")?;
        if total > MAX_TOTAL {
            return Err("Archive output limit exceeded".into());
        }

        let mut relative = String::new();
        let mut components = name.trim_end_matches('/').split('/').peekable();
        while let Some(part) = components.next() {
            if !relative.is_empty() {
                relative.push('/');
            }
            relative.push_str(part);
            let key = relative.to_lowercase();
            if files.contains(&key) {
                return Err("Conflicting archive entries".into());
            }
            if components.peek().is_some() || directory {
                if dirs.entry(key.clone()).or_insert_with(|| relative.clone()) != &relative {
                    return Err("Conflicting directory names".into());
                }
            } else {
                if dirs.contains_key(&key) {
                    return Err("Conflicting archive entries".into());
                }
                files.insert(key.clone());
            }
            if components.peek().is_none() && !explicit.insert(key) {
                return Err("Duplicate archive entry".into());
            }
        }
    }

    // create(), not create_dir_all(): existing directories are never merged.
    private_dir(destination).map_err(|e| format!("A new, unused destination is required: {e}"))?;
    let mut created = Created::default();
    created.dirs.push(destination.to_owned());
    let mut names: Vec<_> = dirs.into_values().collect();
    names.sort_by_key(|n| n.matches('/').count());
    for name in names {
        let path = destination.join(name);
        private_dir(&path).map_err(io_err)?;
        created.dirs.push(path);
    }
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(io_err)?;
        if entry.is_dir() {
            continue;
        }
        let size = entry.size();
        let name = std::str::from_utf8(entry.name_raw()).map_err(|_| "Invalid name")?;
        let out = destination.join(name);
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&out).map_err(io_err)?;
        created.files.push(out);
        // Enforce actual output too, without allocating the uncompressed entry.
        let count = io::copy(&mut entry.take(size + 1), &mut file).map_err(io_err)?;
        if count != size {
            return Err("Archive entry size mismatch".into());
        }
    }
    created.keep = true;
    Ok(created.files.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};
    use zip::{write::FileOptions, ZipWriter};

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let root = std::env::temp_dir().canonicalize().unwrap();
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let p = root.join(format!(
                "manus-archive-test-{}-{now}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            private_dir(&p).unwrap();
            Self(p)
        }
        fn archive(&self, records: &[(&str, &[u8])]) -> PathBuf {
            let path = self.0.join("source.zip");
            let mut writer = ZipWriter::new(File::create(&path).unwrap());
            let options = FileOptions::default().compression_method(CompressionMethod::Stored);
            for &(name, bytes) in records {
                if name.ends_with('/') {
                    writer.add_directory(name, options).unwrap();
                } else {
                    writer.start_file(name, options).unwrap();
                    writer.write_all(bytes).unwrap();
                }
            }
            writer.finish().unwrap();
            path
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn extracts_regular_files_and_empty_folders() {
        let f = Fixture::new();
        let source = f.archive(&[
            ("docs/one.txt", b"one"),
            ("docs/", b""),
            ("empty/", b""),
            ("two.txt", b"two"),
        ]);
        let out = f.0.join("out");
        assert_eq!(extract(&source, &out), Ok(2));
        assert_eq!(fs::read(out.join("docs/one.txt")).unwrap(), b"one");
        assert!(out.join("empty").is_dir());
    }

    #[test]
    fn existing_output_is_not_merged_or_overwritten() {
        let f = Fixture::new();
        let source = f.archive(&[("note.txt", b"new")]);
        let out = f.0.join("out");
        fs::create_dir(&out).unwrap();
        fs::write(out.join("note.txt"), b"original").unwrap();
        assert!(extract(&source, &out).is_err());
        assert_eq!(fs::read(out.join("note.txt")).unwrap(), b"original");
    }

    #[test]
    fn rejects_ambiguous_names_in_pure_validator() {
        assert!(allowed_name("Notes/Café 2.txt"));
        for name in [
            "",
            ".",
            "..",
            "/absolute",
            "a//b",
            "COM1.txt",
            "nul ",
            "notes.",
            "C:notes",
            "a\\b",
            "notes?",
            "CONIN$",
        ] {
            assert!(!allowed_name(name), "{name:?}");
        }
    }

    #[test]
    fn rejects_ambiguous_catalog_before_writing() {
        for names in [
            ["Notes/A", "notes/B"],
            ["report", "report/part"],
            ["notes/a", "notes/A"],
        ] {
            let f = Fixture::new();
            let source = f.archive(&[(names[0], b"a"), (names[1], b"b")]);
            let out = f.0.join("out");
            assert!(extract(&source, &out).is_err());
            assert!(!out.exists());
        }
    }

    #[test]
    fn rejects_excess_entry_count_before_writing() {
        let f = Fixture::new();
        let names: Vec<String> = (0..=MAX_ENTRIES).map(|n| format!("note-{n}")).collect();
        let records: Vec<_> = names.iter().map(|name| (name.as_str(), &b""[..])).collect();
        let source = f.archive(&records);
        let out = f.0.join("out");
        assert!(extract(&source, &out).is_err());
        assert!(!out.exists());
    }
}
