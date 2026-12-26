"""Exact synthetic Mac ARM64 launch-only diagnostic; no provider or input.

The immutable owner-only workflow seals the package before and after. This
script verifies the whole ordinary ZIP/app tree, uses a fresh private copy,
starts one direct child with a fixed sterile environment, and delegates only
read-only current-own-PID window metadata observation to the exact compiled
observer. The observer cannot launch, signal, activate, or inject input.
No accessibility, TCC request, capture, vault, or WebView content is tested.
Only a fixed typed result is projected; native/raw data never leaves the job.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import pwd
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import unicodedata
import zipfile

METHOD = "direct exact private ARM64 app copy and owned macOS visible-title observation"
SCHEMA = "mac-startup-only-v1"
ARCHIVE = "native-artifacts/Manus-macos-arm64.zip"
STAMP = "native-artifacts/source-commit.txt"
STATIC_RECEIPT = "native-smoke-evidence/macos-package.json"
BUILT_APP = "src-tauri/target/release/bundle/macos/Manus.app"
EXE = "Manus.app/Contents/MacOS/manus-tauri"
OBSERVER = ".github/scripts/macos-owned-window-observer.m"
RETAINED = "manus-attachment-verbatim-package-proof/retained-package.json"
PRIVATE_RECEIPT = "manus-macos-startup-proof.json"
MAX_NODES = 20000
MAX_ONE_FILE = 256 * 1024 * 1024
MAX_TOTAL_BYTES = 512 * 1024 * 1024
OBSERVATIONS = {
    "window-server-unavailable", "owned-window-absent", "owned-window-ambiguous",
    "owned-window-invalid", "owned-title-unavailable", "owned-title-mismatch",
    "owned-process-unverified", "owned-registration-unverified", "observer-unverified",
}
STAGES = {
    "package-copy": {"private-workspace", "archive-inventory", "archive-extraction", "archive-copy-changed", "internal"},
    "observer-build": {"observer-compile", "observer-unverified", "internal"},
    "observer-pure": {"observer-self-test", "archive-copy-changed", "internal"},
    "launch": {"app-launch", "internal"},
    "window-proof": OBSERVATIONS | {"observer-timeout", "app-exited-before-proof", "internal"},
    "cleanup": {"cleanup-unverified", "archive-copy-changed", "internal"},
}
CHECK_KEYS = (
    "whole_archive_app_copy_verified", "observer_pure_verified", "direct_child_started",
    "owned_pid_start_exe_verified", "owned_bundle_finished_verified",
    "owned_visible_title_stable_verified", "owned_direct_exit_reaped",
    "private_scratch_removed",
)
STATIC_KEYS = {
    "method", "status", "stage", "runtime_launch_verified", "notarization_verified",
    "source_commit", "archive_sha256", "configured_minimum", "bundle_identity_verified",
    "plist_minimum", "executable_sha256", "architecture", "macho_minimum",
    "system_dylib_count", "other_dylib_count", "code_signature_load_command",
}


class Refused(RuntimeError):
    def __init__(self, code):
        # Never interpolate exception data, paths, window metadata or PID.
        super().__init__("fixed Mac startup diagnostic refusal")
        self.code = code


def need(ok, code):
    if not ok:
        raise Refused(code)


def known_sha(value, length=64):
    return type(value) is str and re.fullmatch(f"[0-9a-f]{{{length}}}", value) is not None


def unique_json(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate field")
        result[key] = value
    return result


def no_json_constant(_):
    raise ValueError("nonfinite JSON")


def ident(info):
    return (info.st_dev, info.st_ino, info.st_mode, info.st_size, info.st_nlink,
            info.st_uid, info.st_gid, info.st_mtime_ns, info.st_ctime_ns)


def ordinary_file(path, limit, code):
    info = path.lstat()
    need(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and
         info.st_uid == os.getuid() and 0 <= info.st_size <= limit, code)
    return info


def ordinary_dir(path, code):
    info = path.lstat()
    need(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid(), code)
    return info


def exact_under(root, rel, directory, code):
    # All callers pass fixed relative product/proof names or already reviewed
    # archive components. No symlink or alias in the physical hierarchy.
    need(type(rel) is str and not any(x in ("", ".", "..") for x in rel.split("/")) and
         not rel.startswith("/") and "\\" not in rel and ":" not in rel, code)
    path = root
    ordinary_dir(path, code)
    for segment in rel.split("/")[:-1]:
        path = path / segment
        ordinary_dir(path, code)
    path = path / rel.split("/")[-1]
    if directory:
        ordinary_dir(path, code)
    else:
        ordinary_file(path, MAX_TOTAL_BYTES, code)
    need(path.resolve(strict=True) == path, code)
    return path


def bounded_bytes(path, limit, code):
    info = ordinary_file(path, limit, code)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as src:
        need(ident(os.fstat(src.fileno())) == ident(info), code)
        raw = src.read(limit + 1)
        need(len(raw) == info.st_size and ident(os.fstat(src.fileno())) == ident(info), code)
    need(ident(path.lstat()) == ident(info), code)
    return raw


def strict_json(path, limit, code):
    try:
        raw = bounded_bytes(path, limit, code)
        value = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_json, parse_constant=no_json_constant)
        need(type(value) is dict, code)
        return value
    except Refused:
        raise
    except Exception:
        raise Refused(code) from None


def hash_file(path, limit=MAX_TOTAL_BYTES, code="archive-inventory"):
    info = ordinary_file(path, limit, code)
    digest = hashlib.sha256()
    total = 0
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as src:
        need(ident(os.fstat(src.fileno())) == ident(info), code)
        for block in iter(lambda: src.read(1024 * 1024), b""):
            total += len(block)
            need(total <= limit, code)
            digest.update(block)
        need(total == info.st_size and ident(os.fstat(src.fileno())) == ident(info), code)
    need(ident(path.lstat()) == ident(info), code)
    return digest.hexdigest()


def static_package_valid(value, source, package):
    return (
        type(value) is dict and set(value) == STATIC_KEYS and
        value["method"] == "nonexecuting Apple Silicon app ZIP/Info.plist/Mach-O package check" and
        value["status"] == "passed" and value["stage"] == "complete" and
        value["source_commit"] == source and value["archive_sha256"] == package and
        value["runtime_launch_verified"] is False and value["notarization_verified"] is False and
        value["bundle_identity_verified"] is True and value["architecture"] == "arm64" and
        value["configured_minimum"] == value["plist_minimum"] == value["macho_minimum"] == "11.0.0" and
        known_sha(value["executable_sha256"]) and
        type(value["system_dylib_count"]) is int and 0 < value["system_dylib_count"] <= 4096 and
        type(value["other_dylib_count"]) is int and value["other_dylib_count"] == 0 and
        type(value["code_signature_load_command"]) is bool
    )


def safe_bundle_name(name):
    if type(name) is not str or len(name.encode("ascii", "ignore")) != len(name) or len(name) > 4096:
        return False
    parts = name.split("/")
    return (parts[0] == "Manus.app" and all(re.fullmatch(r"[A-Za-z0-9_. @+()-]{1,255}", p) and
            p not in (".", "..") and p == p.strip() and not p.endswith(".") for p in parts))


def collision_key(name):
    # APFS may be case-insensitive and normalize Unicode. ASCII is required
    # above; reject equivalent spellings even on a case-sensitive test host.
    return unicodedata.normalize("NFC", name).casefold()


def ordinary_mode(mode, directory):
    return type(mode) is int and not mode & (stat.S_ISUID | stat.S_ISGID | stat.S_ISVTX | 0o022) and (
        mode & 0o700 == 0o700 if directory else mode & 0o400 == 0o400
    )


# Values are (kind, mode, byte count, digest). No raw paths or bytes are
# emitted, and all members including directories are represented.
def inventory_tree(app):
    code = "archive-inventory"
    need(app.name == "Manus.app" and app.resolve(strict=True) == app, code)
    pending = [app]
    records = {}
    dirs = []
    seen = set()
    total = 0
    while pending:
        path = pending.pop()
        name = path.relative_to(app.parent).as_posix()
        key = collision_key(name)
        need(len(records) < MAX_NODES and safe_bundle_name(name) and key not in seen, code)
        seen.add(key)
        info = path.lstat()
        need(info.st_uid == os.getuid(), code)
        mode = stat.S_IMODE(info.st_mode)
        if stat.S_ISDIR(info.st_mode):
            need(ordinary_mode(mode, True), code)
            children = sorted(path.iterdir(), key=lambda child: child.name)
            need(len(children) <= MAX_NODES and len(pending) + len(records) + len(children) <= MAX_NODES, code)
            dirs.append((path, ident(info), tuple(child.name for child in children)))
            records[name] = ("directory", mode, 0, None)
            pending.extend(reversed(children))
        else:
            need(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and ordinary_mode(mode, False), code)
            total += info.st_size
            need(info.st_size <= MAX_ONE_FILE and total <= MAX_TOTAL_BYTES, code)
            dig = hash_file(path, MAX_ONE_FILE, code)
            need(ident(path.lstat()) == ident(info), code)
            records[name] = ("file", mode, info.st_size, dig)
    for path, before, children in dirs:
        need(ident(path.lstat()) == before and tuple(sorted(x.name for x in path.iterdir())) == children, code)
    need(EXE in records and records[EXE][0] == "file" and records[EXE][1] & 0o100 and
         "Manus.app/Contents/Info.plist" in records, code)
    return records


def archive_members(archive, expected):
    code = "archive-inventory"
    members = {}
    seen = set()
    total = 0
    rows = archive.infolist()
    need(0 < len(rows) <= MAX_NODES, code)
    for item in rows:
        rawname = item.filename
        directory = item.is_dir()
        name = rawname[:-1] if directory else rawname
        key = collision_key(name)
        mode = item.external_attr >> 16
        need(safe_bundle_name(name) and key not in seen and name in expected and
             item.orig_filename == rawname and item.create_system == 3 and not item.flag_bits & 1 and
             item.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) and
             item.file_size >= 0 and item.compress_size >= 0 and
             stat.S_IFMT(mode) == (stat.S_IFDIR if directory else stat.S_IFREG), code)
        seen.add(key)
        k, expected_mode, size, _ = expected[name]
        need(k == ("directory" if directory else "file") and
             stat.S_IMODE(mode) == expected_mode and ordinary_mode(expected_mode, directory) and
             item.file_size == size and size <= MAX_ONE_FILE and
             (not directory or item.file_size == 0), code)
        total += size
        need(total <= MAX_TOTAL_BYTES, code)
        members[name] = item
    # No silent __MACOSX/resource-fork, aliases, implicit directories or
    # missing entries. If such metadata appears, the launch lane refuses.
    need(set(members) == set(expected), code)
    return members


def extract_exact(archive_path, built, workspace, package_sha, exe_sha):
    code = "archive-extraction"
    info = ordinary_file(archive_path, MAX_TOTAL_BYTES, "archive-inventory")
    expected = inventory_tree(built)
    need(expected[EXE][3] == exe_sha, "archive-inventory")
    need(not os.path.lexists(workspace / "Manus.app"), code)
    fd = os.open(archive_path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as source:
        need(ident(os.fstat(source.fileno())) == ident(info), "archive-inventory")
        digest = hashlib.sha256()
        total = 0
        for block in iter(lambda: source.read(1024 * 1024), b""):
            total += len(block)
            need(total <= MAX_TOTAL_BYTES, "archive-inventory")
            digest.update(block)
        need(total == info.st_size and digest.hexdigest() == package_sha and
             ident(os.fstat(source.fileno())) == ident(info), "archive-inventory")
        source.seek(0)
        with zipfile.ZipFile(source, "r") as archive:
            members = archive_members(archive, expected)
            dirs = sorted((name for name, row in expected.items() if row[0] == "directory"),
                          key=lambda name: (name.count("/"), name))
            for name in dirs:
                # mkdir exclusive; every parent is another exact reviewed
                # directory under the newly created private workspace.
                (workspace / name).mkdir(mode=0o700)
            for name, row in expected.items():
                if row[0] != "file":
                    continue
                dest = workspace / name
                ordinary_dir(dest.parent, code)
                need(dest.parent.resolve(strict=True) == dest.parent, code)
                fd = os.open(dest, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
                digest = hashlib.sha256()
                total = 0
                with os.fdopen(fd, "wb") as output, archive.open(members[name], "r") as src:
                    for block in iter(lambda: src.read(1024 * 1024), b""):
                        total += len(block)
                        need(total <= row[2], code)
                        digest.update(block)
                        output.write(block)
                    need(total == row[2] and digest.hexdigest() == row[3], code)
                    os.fchmod(output.fileno(), row[1])
            for name in reversed(dirs):
                (workspace / name).chmod(expected[name][1])
        need(ident(os.fstat(source.fileno())) == ident(info), "archive-inventory")
    need(ident(archive_path.lstat()) == ident(info), "archive-inventory")
    need(hash_file(archive_path) == package_sha and inventory_tree(built) == expected and
         inventory_tree(workspace / "Manus.app") == expected, code)
    return expected


def scope_context():
    # Same exact owner/opened/checkout guard as the prior Mac package lane.
    # This helper is not a generic executable launcher.
    from public_attachment_verbatim_scope import verify_environment, verified_source
    need(sys.platform == "darwin" and platform.machine() == "arm64" and
         os.getuid() == os.geteuid() and os.getgid() == os.getegid(), "scope")
    repo = Path.cwd().resolve(strict=True)
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], stderr=subprocess.DEVNULL,
                                   text=True, timeout=5).strip()
    event_path = Path(os.environ["GITHUB_EVENT_PATH"]).resolve(strict=True)
    event = strict_json(event_path, 2_000_000, "scope")
    need(known_sha(head, 40) and verify_environment(event, head, os.environ) and verified_source(), "scope")
    runner = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    ordinary_dir(runner, "scope")
    need(not runner.is_relative_to(repo) and not repo.is_relative_to(runner), "scope")
    return repo, runner, head


def package_context(repo, runner, head):
    code = "static-package-unverified"
    archive = exact_under(repo, ARCHIVE, False, code)
    stamp = exact_under(repo, STAMP, False, code)
    built = exact_under(repo, BUILT_APP, True, code)
    need({p.name for p in archive.parent.iterdir()} == {"Manus-macos-arm64.zip", "source-commit.txt"} and
         bounded_bytes(stamp, 128, code) == (head + "\n").encode("ascii") and
         {p.name for p in built.parent.iterdir() if p.name.endswith(".app")} == {"Manus.app"}, code)
    digest = hash_file(archive, code=code)
    static = strict_json(exact_under(repo, STATIC_RECEIPT, False, code), 8192, code)
    retained = strict_json(exact_under(runner, RETAINED, False, code), 8192, code)
    need(static_package_valid(static, head, digest) and
         retained == {"head": head, "platform": "macOS", "retained_sha256": digest}, code)
    return archive, built, digest, static["executable_sha256"]


def sterile_env(work):
    home, temp = work / "home", work / "tmp"
    name = pwd.getpwuid(os.getuid()).pw_name
    return {"PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "HOME": str(home), "TMPDIR": str(temp),
            "USER": name, "LOGNAME": name, "LANG": "en_US.UTF-8", "LC_ALL": "en_US.UTF-8",
            "XDG_CONFIG_HOME": str(home / ".config"), "XDG_DATA_HOME": str(home / ".local/share"),
            "XDG_CACHE_HOME": str(home / ".cache")}


def run_observer(binary, args, work, env, self_test=False):
    # Known exact compiled helper, one private owned subprocess. On timeout
    # subprocess.run terminates only this child; the app is cleaned separately.
    try:
        result = subprocess.run([str(binary), *args], cwd=work, env=env, stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=8 if self_test else 50)
    except subprocess.TimeoutExpired:
        return "observer-self-test" if self_test else "observer-timeout"
    except Exception:
        return "observer-self-test" if self_test else "observer-unverified"
    if self_test:
        return "passed" if result.returncode == 0 and result.stdout == b"self-test-passed\n" else "observer-self-test"
    if result.returncode == 0 and result.stdout == b"passed\n":
        return "passed"
    # A nonzero exit and one exact fixed enum are required: arbitrary bytes,
    # extra output, malformed success, or hidden exceptions never project.
    if result.returncode == 1 and result.stdout in {x.encode("ascii") + b"\n" for x in OBSERVATIONS}:
        return result.stdout[:-1].decode("ascii")
    return "observer-unverified"


def stop_owned(process):
    # Only one actual directly spawned unreaped Popen is ever acted on.
    # No PID list, inherited process group or unrelated process is targeted.
    try:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=8)
            except subprocess.TimeoutExpired:
                if process.poll() is None:
                    process.kill()
                    process.wait(timeout=5)
        if process.poll() is not None:
            process.wait(timeout=1)
            return process.returncode is not None
    except Exception:
        try:
            if process.poll() is not None:
                process.wait(timeout=1)
                return process.returncode is not None
        except Exception:
            pass
    return False


def base_receipt(head, package, exe):
    return {"schema": SCHEMA, "method": METHOD, "source_commit": head,
            "package_sha256": package, "executable_sha256": exe, "architecture": "arm64",
            "status": "failed", "stage": "package-copy", "reason": "internal",
            "checks": {x: False for x in CHECK_KEYS},
            "runtime_launch_verified": False, "notarization_verified": False,
            "webview_content_verified": False, "model_or_provider_task_verified": False,
            "native_helper_isolation_verified": False}


def primary_reason(stage, error):
    if isinstance(error, Refused) and error.code in STAGES.get(stage, ()):
        return error.code
    if stage == "package-copy":
        return "archive-extraction"
    if stage == "observer-build":
        return "observer-compile"
    if stage == "observer-pure":
        return "observer-self-test"
    if stage == "launch":
        return "app-launch"
    return "internal"


def write_receipt(path, value):
    payload = (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode("ascii")
    need(len(payload) <= 8192, "receipt")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "wb") as dst:
        dst.write(payload)


def run_startup(repo, runner, head, archive, built, package, exe):
    receipt_path = runner / PRIVATE_RECEIPT
    need(not os.path.lexists(receipt_path), "receipt")
    report = base_receipt(head, package, exe)
    checks = report["checks"]
    work = None
    work_identity = None
    process = None
    expected = None
    stage = "package-copy"
    primary = None
    try:
        work = Path(tempfile.mkdtemp(prefix="manus-macos-startup.", dir=runner)).resolve(strict=True)
        info = ordinary_dir(work, "private-workspace")
        need(work.parent == runner and stat.S_IMODE(info.st_mode) == 0o700 and
             shutil.rmtree.avoids_symlink_attacks, "private-workspace")
        work_identity = (info.st_dev, info.st_ino, info.st_uid, info.st_mode)
        (work / "home").mkdir(mode=0o700)
        (work / "tmp").mkdir(mode=0o700)
        expected = extract_exact(archive, built, work, package, exe)
        checks["whole_archive_app_copy_verified"] = True
        stage = "observer-build"
        env = sterile_env(work)
        source = exact_under(repo, OBSERVER, False, "observer-compile")
        binary = work / "manus-window-observer"
        need(not os.path.lexists(binary), "observer-compile")
        compiler = subprocess.run(
            ["/usr/bin/xcrun", "--sdk", "macosx", "clang", "-arch", "arm64", "-fobjc-arc",
             "-Wall", "-Wextra", "-framework", "AppKit", "-framework", "CoreGraphics",
             "-framework", "Foundation", str(source), "-o", str(binary)],
            cwd=work, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, timeout=90)
        need(compiler.returncode == 0, "observer-compile")
        info = ordinary_file(binary, MAX_ONE_FILE, "observer-compile")
        need(info.st_size > 0 and ordinary_mode(stat.S_IMODE(info.st_mode), False) and
             info.st_mode & 0o100 and binary.resolve(strict=True) == binary, "observer-unverified")
        observer_sha = hash_file(binary, MAX_ONE_FILE, "observer-unverified")
        stage = "observer-pure"
        need(run_observer(binary, ["--self-test"], work, env, self_test=True) == "passed",
             "observer-self-test")
        need(hash_file(binary, MAX_ONE_FILE, "observer-self-test") == observer_sha and
             inventory_tree(work / "Manus.app") == expected and inventory_tree(built) == expected and
             hash_file(archive) == package, "archive-copy-changed")
        checks["observer_pure_verified"] = True
        stage = "launch"
        actual_exe = work / EXE
        need(hash_file(actual_exe, MAX_ONE_FILE, "app-launch") == exe, "app-launch")
        process = subprocess.Popen([str(actual_exe)], cwd=work / "home", env=env,
                                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                   stderr=subprocess.DEVNULL, close_fds=True)
        checks["direct_child_started"] = True
        stage = "window-proof"
        need(process.poll() is None, "app-exited-before-proof")
        need(hash_file(binary, MAX_ONE_FILE, "observer-unverified") == observer_sha, "observer-unverified")
        observed = run_observer(binary, [str(process.pid)], work, env)
        need(observed == "passed", observed)
        need(hash_file(binary, MAX_ONE_FILE, "observer-unverified") == observer_sha, "observer-unverified")
        need(process.poll() is None, "app-exited-before-proof")
        # The observer provides this exact conjunction only after three
        # stable normal titled window observations with current identity.
        checks["owned_pid_start_exe_verified"] = True
        checks["owned_bundle_finished_verified"] = True
        checks["owned_visible_title_stable_verified"] = True
    except Exception as err:
        primary = (stage, primary_reason(stage, err))
    finally:
        cleanup_ok = True
        if process is not None:
            checks["owned_direct_exit_reaped"] = stop_owned(process)
            cleanup_ok = checks["owned_direct_exit_reaped"]
        # Do not remove the private executable underneath an unproved live
        # child. If the first operation failed, retain its exact category;
        # cleanup is a separate required receipt boolean.
        if work is not None and cleanup_ok:
            if expected is not None and process is not None:
                try:
                    need(inventory_tree(work / "Manus.app") == expected and inventory_tree(built) == expected and
                         hash_file(archive) == package, "archive-copy-changed")
                except Exception:
                    if primary is None:
                        primary = ("cleanup", "archive-copy-changed")
            try:
                current = ordinary_dir(work, "cleanup-unverified")
                need(work_identity is not None and (current.st_dev, current.st_ino, current.st_uid, current.st_mode) == work_identity and
                     work.resolve(strict=True) == work and shutil.rmtree.avoids_symlink_attacks, "cleanup-unverified")
                shutil.rmtree(work)
                checks["private_scratch_removed"] = not os.path.lexists(work)
            except Exception:
                checks["private_scratch_removed"] = False
            cleanup_ok = checks["private_scratch_removed"]
        if not cleanup_ok and primary is None:
            primary = ("cleanup", "cleanup-unverified")
    if primary is None and all(checks.values()):
        report.update(status="passed", stage="complete", reason="none", runtime_launch_verified=True)
    else:
        report["stage"], report["reason"] = primary or ("cleanup", "cleanup-unverified")
    write_receipt(receipt_path, report)
    return 0 if report["status"] == "passed" else 1


def valid_receipt(value, head, package, exe):
    base = base_receipt(head, package, exe)
    if type(value) is not dict or set(value) != set(base):
        return False
    for name in ("schema", "method", "source_commit", "package_sha256", "executable_sha256", "architecture",
                 "notarization_verified", "webview_content_verified", "model_or_provider_task_verified",
                 "native_helper_isolation_verified"):
        if type(value[name]) is not type(base[name]) or value[name] != base[name]:
            return False
    checks = value["checks"]
    if type(checks) is not dict or set(checks) != set(CHECK_KEYS) or any(type(x) is not bool for x in checks.values()):
        return False
    # Each proof implies the preceding one; the three observer booleans
    # are atomic, and a reaped direct child was actually started.
    ordered = CHECK_KEYS[:6]
    if any(checks[b] and not checks[a] for a,b in zip(ordered, ordered[1:])) or not (
            checks[ordered[3]] == checks[ordered[4]] == checks[ordered[5]]) or (
            checks["owned_direct_exit_reaped"] and not checks["direct_child_started"]) or (
            checks["private_scratch_removed"] and checks["direct_child_started"] and not checks["owned_direct_exit_reaped"]):
        return False
    if type(value["runtime_launch_verified"]) is not bool or type(value["stage"]) is not str or type(value["reason"]) is not str:
        return False
    if value["status"] == "passed":
        return value["stage"] == "complete" and value["reason"] == "none" and value["runtime_launch_verified"] is True and all(checks.values())
    if value["status"] != "failed" or value["runtime_launch_verified"] is not False or value["reason"] not in STAGES.get(value["stage"], ()):
        return False
    # A failure cannot claim checkpoints that occur after its fixed stage.
    before = {"package-copy":0, "observer-build":1, "observer-pure":1, "launch":2, "window-proof":3, "cleanup":6}[value["stage"]]
    return all(checks[k] is (i < before) for i, k in enumerate(ordered))


def project(value, head, package, exe, exit_code):
    # Only fixed enum/status/booleans and validated source/package hashes
    # can reach the public job log. Never echo an unknown receipt field.
    summary = {"suite": "mac-startup", "passed": False, "runtime_launch_verified": False}
    if not known_sha(head, 40) or not known_sha(package) or not known_sha(exe) or not valid_receipt(value, head, package, exe):
        return summary
    if type(exit_code) is not int or exit_code not in (0,1) or (exit_code == 0) != (value["status"] == "passed"):
        return summary
    summary.update({"source_commit": head, "package_sha256": package, "mac_executable_sha256": exe,
                    "architecture": "arm64", "stage": value["stage"], "reason": value["reason"],
                    "checks": {k: value["checks"][k] for k in CHECK_KEYS},
                    "passed": exit_code == 0 and value["status"] == "passed",
                    "webview_content_verified": False, "model_or_provider_task_verified": False,
                    "native_helper_isolation_verified": False, "notarization_verified": False})
    summary["runtime_launch_verified"] = summary["passed"]
    return summary


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("run", "project"))
    parser.add_argument("exit_code", nargs="?", type=int)
    args = parser.parse_args()
    summary = {"suite": "mac-startup", "passed": False, "runtime_launch_verified": False}
    try:
        need((args.mode == "run" and args.exit_code is None) or
             (args.mode == "project" and args.exit_code is not None), "scope")
        repo, runner, head = scope_context()
        archive, built, package, exe = package_context(repo, runner, head)
        if args.mode == "run":
            return run_startup(repo, runner, head, archive, built, package, exe)
        value = strict_json(exact_under(runner, PRIVATE_RECEIPT, False, "receipt"), 8192, "receipt")
        summary = project(value, head, package, exe, args.exit_code)
    except Exception:
        pass
    if args.mode == "project":
        print("ARTIFACT_FREE_MAC_STARTUP", json.dumps(summary, sort_keys=True, separators=(",", ":")))
    return 0 if summary["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
