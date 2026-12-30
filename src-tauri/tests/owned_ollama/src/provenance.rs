//! Offline trust boundary for a fixed released executable and exact model.
//! Trusted OS and private same-account fixture; not hostile same-UID code.
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
};
use uuid::Uuid;

const MANIFEST: &str = "manifests/registry.ollama.ai/library/qwen2.5/1.5b";
const MANIFEST_SHA: &str = "65ec06548149b04c096a120e4a6da9d4017ea809c91734ea5631e89f96ddc57b";
fn fail(m: &'static str) -> io::Error {
    io::Error::other(m)
}
fn private_dir(p: &Path) -> io::Result<()> {
    let m = fs::symlink_metadata(p)?;
    if !m.is_dir() || m.uid() != unsafe { libc::geteuid() } || m.mode() & 0o022 != 0 {
        return Err(fail("Unsafe fixture directory"));
    }
    Ok(())
}
fn new_dir(p: &Path) -> io::Result<()> {
    let mut b = fs::DirBuilder::new();
    b.mode(0o700).create(p)
}
fn regular(p: &Path) -> io::Result<File> {
    let f = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(p)?;
    let m = f.metadata()?;
    if !m.is_file() || m.uid() != unsafe { libc::geteuid() } || m.mode() & 0o022 != 0 {
        return Err(fail("Unsafe fixture file"));
    }
    Ok(f)
}
fn check_file(
    path: &Path,
    expected_size: u64,
    expected_sha: &str,
    destination: Option<&Path>,
) -> io::Result<()> {
    let mut input = regular(path)?;
    if input.metadata()?.len() != expected_size {
        return Err(fail("File size mismatch"));
    }
    let mut out = destination
        .map(|p| {
            OpenOptions::new()
                .create_new(true)
                .write(true)
                .mode(0o400)
                .open(p)
        })
        .transpose()?;
    let mut h = Sha256::new();
    let mut total = 0u64;
    let mut buffer = [0u8; 65536];
    loop {
        let n = input.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > expected_size {
            return Err(fail("Changed fixture size"));
        }
        h.update(&buffer[..n]);
        if let Some(o) = out.as_mut() {
            o.write_all(&buffer[..n])?;
        }
    }
    if total != expected_size || format!("{:x}", h.finalize()) != expected_sha {
        return Err(fail("Fixture digest mismatch"));
    }
    Ok(())
}
fn verify_runtime(root: &Path) -> io::Result<()> {
    let expected: Value = serde_json::from_str(include_str!("../runtime-files.json"))?;
    let expected = expected
        .as_object()
        .ok_or_else(|| fail("Invalid fixed inventory"))?;
    let mut checked = BTreeSet::new();
    let mut dirs = vec![PathBuf::new()];
    while let Some(relative) = dirs.pop() {
        let p = root.join(&relative);
        private_dir(&p)?;
        for entry in fs::read_dir(p)? {
            let entry = entry?;
            let rel = relative.join(entry.file_name());
            let key = rel
                .to_str()
                .ok_or_else(|| fail("Unexpected fixture entry"))?;
            let file_type = entry.file_type()?;
            if file_type.is_dir() {
                if !matches!(key, "bin" | "lib" | "lib/ollama") {
                    return Err(fail("Unexpected vendor directory"));
                }
                dirs.push(rel);
                continue;
            }
            let e = expected
                .get(key)
                .ok_or_else(|| fail("Unexpected vendor file"))?;
            if let Some(target) = e["link"].as_str() {
                if !file_type.is_symlink() || fs::read_link(entry.path())? != Path::new(target) {
                    return Err(fail("Wrong vendor link"));
                }
            } else {
                if !file_type.is_file() {
                    return Err(fail("Unexpected vendor object"));
                }
                check_file(
                    &entry.path(),
                    e["size"].as_u64().ok_or_else(|| fail("Missing size"))?,
                    e["sha256"].as_str().ok_or_else(|| fail("Missing digest"))?,
                    None,
                )?;
            }
            checked.insert(key.to_owned());
        }
    }
    if checked.len() != expected.len() {
        return Err(fail("Incomplete vendor runtime"));
    }
    Ok(())
}
pub(super) fn verified_fresh_stage() -> io::Result<(PathBuf, PathBuf)> {
    let uid = unsafe { libc::getuid() };
    if uid == 0 || uid != unsafe { libc::geteuid() } {
        return Err(fail("Unprivileged account required"));
    }
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR")).canonicalize()?;
    let native = manifest_dir
        .parent()
        .and_then(Path::parent)
        .ok_or_else(|| fail("Unknown fixture layout"))?;
    let target = native.join("target");
    private_dir(&target)?;
    let base = target.join("owned-ollama-qa");
    private_dir(&base)?;
    let prepared = base.join("prepared");
    private_dir(&prepared)?;
    let runtime = prepared.join("runtime");
    verify_runtime(&runtime)?;
    let runs = base.join("runs");
    match new_dir(&runs) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => private_dir(&runs)?,
        Err(e) => return Err(e),
    }
    let run = runs.join(Uuid::new_v4().to_string());
    new_dir(&run)?;
    for name in ["home", "config", "cache", "data", "state", "tmp", "models"] {
        new_dir(&run.join(name))?;
    }
    let model_src = prepared.join("models");
    private_dir(&model_src)?;
    for rel in [
        "manifests",
        "manifests/registry.ollama.ai",
        "manifests/registry.ollama.ai/library",
        "manifests/registry.ollama.ai/library/qwen2.5",
        "blobs",
    ] {
        private_dir(&model_src.join(rel))?;
        new_dir(&run.join("models").join(rel))?;
    }
    let dest = run.join("models").join(MANIFEST);
    check_file(&model_src.join(MANIFEST), 857, MANIFEST_SHA, Some(&dest))?;
    let catalog: Value = serde_json::from_slice(&fs::read(dest)?)?;
    let layers = catalog["layers"]
        .as_array()
        .ok_or_else(|| fail("Wrong fixed manifest"))?;
    if layers.len() != 4 {
        return Err(fail("Wrong fixed layer count"));
    }
    for layer in std::iter::once(&catalog["config"]).chain(layers.iter()) {
        let sha = layer["digest"]
            .as_str()
            .and_then(|x| x.strip_prefix("sha256:"))
            .ok_or_else(|| fail("Invalid model digest"))?;
        if sha.len() != 64
            || !sha
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err(fail("Invalid fixed blob"));
        }
        let rel = format!("blobs/sha256-{sha}");
        check_file(
            &model_src.join(&rel),
            layer["size"]
                .as_u64()
                .ok_or_else(|| fail("Missing model size"))?,
            sha,
            Some(&run.join("models").join(rel)),
        )?;
    }
    println!("Verified fixed CPU runtime and exact private copied Qwen model before launch");
    Ok((runtime, run))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn wrong_data_symlink_and_existing_destination_are_never_accepted_as_verified_inputs() {
        let root =
            std::env::temp_dir().join(format!("owned-provider-provenance-{}", Uuid::new_v4()));
        new_dir(&root).unwrap();
        let file = root.join("known.bin");
        let alias = root.join("alias.bin");
        let existing = root.join("existing.bin");
        fs::write(&file, b"abc").unwrap();
        fs::write(&existing, b"unchanged").unwrap();
        symlink(&file, &alias).unwrap();
        let valid = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert!(check_file(&file, 3, valid, None).is_ok());
        assert!(check_file(&file, 2, valid, None).is_err());
        assert!(check_file(&file, 3, &"0".repeat(64), None).is_err());
        assert!(check_file(&alias, 3, valid, None).is_err());
        assert_eq!(
            check_file(&file, 3, valid, Some(&existing))
                .unwrap_err()
                .kind(),
            io::ErrorKind::AlreadyExists
        );
        assert_eq!(fs::read(&existing).unwrap(), b"unchanged");
        for path in [alias, existing, file] {
            fs::remove_file(path).unwrap();
        }
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn extra_library_and_missing_inventory_cannot_be_a_verified_runtime() {
        let root =
            std::env::temp_dir().join(format!("owned-provider-inventory-{}", Uuid::new_v4()));
        new_dir(&root).unwrap();
        assert!(verify_runtime(&root).is_err());
        let extra = root.join("unexpected.so");
        fs::write(&extra, b"not a runtime").unwrap();
        assert!(verify_runtime(&root).is_err());
        fs::remove_file(extra).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
