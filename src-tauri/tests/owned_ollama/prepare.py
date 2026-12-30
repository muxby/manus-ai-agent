"""Explicit offline preparation of the fixed Linux x86_64 QA provider/model.
No URLs, other command paths, credentials, endpoints or user model homes.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1] / "target" / "owned-ollama-qa"
INPUT = ROOT / "input"
PREPARED = ROOT / "prepared"
MANIFEST = Path("manifests/registry.ollama.ai/library/qwen2.5/1.5b")
RELEASE_SHA = "af4d3fd9162092b20626fcf1c28903d45fffe4b32a58a10343121467122a802d"
MANIFEST_SHA = "65ec06548149b04c096a120e4a6da9d4017ea809c91734ea5631e89f96ddc57b"


def require(value, message):
    if not value:
        raise ValueError(message)


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def fixed_file(relative):
    current = INPUT
    for component in relative.parts:
        require(component not in (".", "..") and not current.is_symlink(), "Invalid private input path")
        current = current / component
    require(not current.is_symlink() and current.is_file(), "Missing fixed input file")
    return current


def main():
    require(sys.argv[1:] == ["--stage-fixed-qa-assets"], "Explicit --stage-fixed-qa-assets required")
    require(sys.platform == "linux" and os.uname().machine == "x86_64" and os.getuid() == os.geteuid() != 0, "Unprivileged x86_64 Linux required")
    for directory in (ROOT.parent, ROOT, INPUT):
        require(directory.is_dir() and not directory.is_symlink(), "Missing fixed QA input directory")
        st = directory.stat()
        require(st.st_uid == os.geteuid() and not (st.st_mode & 0o022), "Unsafe staging directory")
    os.umask(0o077)
    archive = fixed_file(Path("ollama-linux-amd64.tar.zst"))
    require(archive.stat().st_size == 1757318934 and digest(archive) == RELEASE_SHA, "Official release mismatch")
    manifest = fixed_file(Path("models") / MANIFEST)
    require(digest(manifest) == MANIFEST_SHA, "Qwen manifest mismatch")
    expected = json.loads((HERE / "runtime-files.json").read_text())
    # Fixed output leaf only. Never merge with/replace any previous staging.
    PREPARED.mkdir()
    runtime = PREPARED / "runtime"
    (runtime / "bin").mkdir(parents=True)
    (runtime / "lib/ollama").mkdir(parents=True)
    seen = set()
    # Only this fixed system decompressor may run. No tar paths are ever
    # extracted by tarfile; each reviewed byte payload materializes at a
    # fixed manifest path, and only manifest-pinned local symlinks exist.
    with subprocess.Popen(["/usr/bin/zstd", "-q", "-dc", str(archive)],
                          stdout=subprocess.PIPE, env={"PATH": "/usr/bin:/bin"}) as proc:
        with tarfile.open(fileobj=proc.stdout, mode="r|") as tar:
            for member in tar:
                name = member.name.removeprefix("./")
                if name not in expected:
                    continue
                require(name not in seen, "Duplicate vendor leaf")
                seen.add(name)
                dest, item = runtime / name, expected[name]
                if "link" in item:
                    require(member.issym() and member.linkname == item["link"] and "/" not in item["link"], "Invalid vendor link")
                    dest.symlink_to(item["link"])
                else:
                    require(member.isfile() and member.size == item["size"], "Invalid vendor file")
                    with tar.extractfile(member) as src, dest.open("xb") as out:
                        shutil.copyfileobj(src, out, 1 << 20)
                    require(digest(dest) == item["sha256"], "CPU runtime checksum mismatch")
                    dest.chmod(0o500 if item["executable"] else 0o400)
        while proc.stdout.read(1 << 20):
            pass
        require(proc.wait() == 0, "Incomplete vendor archive")
    require(seen == set(expected), "Incomplete runtime selection")
    models = PREPARED / "models"
    (models / MANIFEST).parent.mkdir(parents=True)
    (models / "blobs").mkdir()
    shutil.copyfile(manifest, models / MANIFEST)
    catalog = json.loads(manifest.read_bytes())
    for layer in [catalog["config"], *catalog["layers"]]:
        kind, key = layer["digest"].split(":")
        require(kind == "sha256" and len(key) == 64 and set(key) <= set("abcdef0123456789"), "Malformed fixed digest")
        rel = Path("blobs") / ("sha256-" + key)
        src = fixed_file(Path("models") / rel)
        require(src.stat().st_size == layer["size"], "Invalid fixed layer size")
        dest = models / rel
        with src.open("rb") as fi, dest.open("xb") as out:
            shutil.copyfileobj(fi, out, 1 << 20)
        require(digest(dest) == key, "Qwen layer checksum mismatch")
        dest.chmod(0o400)
    print("Staged exact full-release digest, 47 CPU runtime leaves, Qwen manifest and five verified blobs.")


if __name__ == "__main__":
    main()
