"""Test-only closed-input Git checkout and one real Playwright receipt verifier."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess

WORKFLOW = ".github/workflows/public-pinned-voice.yml"
SPEC = "local-voice-pinned-speech.spec.ts"
TITLE = "pinned public-domain speech uses real local Whisper and inserts only the recognized draft"
SOURCE = "96ec4d9823e9d0211944172da35f9f29134af990"
SOURCE_TREE = "bf31a3c3535eea85fef3bb7e5b4fee55132dc1c3"
GENERATED = "bindings/javascript/package.json"
TEMPLATE = "bindings/javascript/package-tmpl.json"
TEMPLATE_SHA = "b84c2b67c48818e9e42addd24559e6d166f884c957628b9d322e45903fce11b6"
GENERATED_SHA = "f57a7d177fbc16a65c9808ccbccaf6cce48a883d62d32c9576c4fcc17d597843"
MODEL = "c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b"
SAMPLE = "59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e"


def require(condition):
    if not condition:
        raise ValueError("fixed acceptance check refused")


def full_sha(value, length):
    return type(value) is str and re.fullmatch("[0-9a-f]{" + str(length) + "}", value) is not None


def git(root, *args):
    return subprocess.run(["git", "-c", "core.fsmonitor=false", *args], cwd=root,
                          check=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout


def rows(data):
    require(data.endswith(b"\0"))
    return data[:-1].split(b"\0")


def reviewed_rows(tree):
    entries = []
    found = []
    for entry in rows(tree):
        header, filename = entry.split(b"\t", 1)
        mode, kind, oid = header.decode("ascii").split()
        name = filename.decode("utf-8")
        require(mode == "100644" and kind == "blob" and full_sha(oid, 40))
        require(not name.startswith("/") and all(part not in ("", ".", "..", ".git") for part in name.split("/"))
                and not any(c in name for c in '\r\n\\\t"'))
        if name == WORKFLOW:
            found.append(entry)
        else:
            entries.append(entry)
    require(len(found) == 1)
    return b"\0".join(entries) + b"\0"


def ordinary(path, directory):
    info = path.lstat()
    require((stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode))
            and not getattr(info, "st_file_attributes", 0) & 0x400
            and (directory or info.st_nlink == 1))
    return info


def physical_identity(info):
    return (info.st_dev, info.st_ino, info.st_nlink, info.st_mode,
            info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def read_ordinary(path, maximum):
    before = ordinary(path, False)
    require(0 <= before.st_size <= maximum)
    identity = physical_identity(before)
    # An exact byte match alone does not authorize a hardlink to another
    # physical source. Check the opened regular inode and the path after read.
    with path.open("rb") as stream:
        require(physical_identity(os.fstat(stream.fileno())) == identity)
        data = stream.read(before.st_size + 1)
        require(len(data) == before.st_size
                and physical_identity(os.fstat(stream.fileno())) == identity)
    require(physical_identity(ordinary(path, False)) == identity)
    return before, data


def exact_checkout(root, head, base, digest, phase):
    require(full_sha(head, 40) and full_sha(base, 40) and full_sha(digest, 64)
            and phase in {"initial", "after"})
    require(root.is_absolute() and root.resolve() == root)
    ordinary(root, True)
    require(git(root, "rev-parse", "HEAD").decode().strip() == head)
    header = git(root, "cat-file", "commit", head).split(b"\n\n", 1)[0]
    require([line for line in header.splitlines() if line.startswith(b"parent ")] == [b"parent " + base.encode()])
    tree = git(root, "ls-tree", "-r", "-z", "HEAD")
    require(hashlib.sha256(reviewed_rows(tree)).hexdigest() == digest)
    expected = {}
    dirs = {root}
    for entry in rows(tree):
        meta, filename = entry.split(b"\t", 1)
        mode, kind, oid = meta.decode().split()
        require(mode == "100644" and kind == "blob")
        name = filename.decode("utf-8")
        require(name not in expected)
        expected[name] = oid
        path = root / name
        directories = [p for p in path.parents if root == p or root in p.parents]
        for parent in directories:
            ordinary(parent, True)
            dirs.add(parent)
        info, data = read_ordinary(path, 128 * 1024 * 1024)
        require(not info.st_mode & 0o111)
        digest_actual = hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()
        require(digest_actual == oid)
    # No hide/assume-unchanged/index intent tricks.
    flags = rows(git(root, "ls-files", "-v", "-z"))
    require(len(flags) == len(expected) and all(row.startswith(b"H ") for row in flags)
            and {row[2:].decode() for row in flags} == set(expected))
    index = {}
    for entry in rows(git(root, "ls-files", "--stage", "-z")):
        meta, filename = entry.split(b"\t", 1)
        mode, oid, level = meta.decode().split()
        name = filename.decode()
        require(mode == "100644" and level == "0" and name not in index)
        index[name] = oid
    require(index == expected)
    untracked = git(root, "ls-files", "--others", "-z")
    for name in rows(untracked) if untracked else []:
        require(phase == "after" and name.startswith(b"node_modules/"))
    # Catch even empty unknown dirs and symlink/shadow ancestors before npm or
    # Vite. Only the fresh, lockfile-installed node_modules directory may exist
    # afterwards; test reports/browser/assets are outside the source tree.
    for folder, subdirs, files in os.walk(root, followlinks=False):
        here = Path(folder)
        for name in list(subdirs):
            path = here / name
            if here == root and name == ".git":
                ordinary(path, True)
                subdirs.remove(name)
            elif here == root and phase == "after" and name == "node_modules":
                ordinary(path, True)
                subdirs.remove(name)
            else:
                require(path in dirs)
                ordinary(path, True)
        for name in files:
            require(str((here / name).relative_to(root)) in expected)


def verify_owned_cmake_output(root, untracked):
    """Only exact upstream configure_file output; never a blanket ignored allowance.

    Whisper v1.9.6 standalone CMake writes this ignored package.json into its
    own temporary source clone even for out-of-tree CPU builds. The pinned
    template and explicit unchanged dev-version option give exact bytes.
    """
    require(root.is_absolute() and root.resolve() == root)
    ordinary(root, True)
    for part in ("bindings", "bindings/javascript"):
        ordinary(root / part, True)
    require(untracked == GENERATED.encode("ascii") + b"\0")
    source = root / TEMPLATE
    output = root / GENERATED
    source_info, template = read_ordinary(source, 612)
    output_info, actual = read_ordinary(output, 604)
    require(source_info.st_size == 612 and output_info.st_size == 604)
    require(len(template) == 612 and hashlib.sha256(template).hexdigest() == TEMPLATE_SHA
            and template.count(b"@WHISPER_VERSION@") == 1)
    require(len(actual) == 604 and hashlib.sha256(actual).hexdigest() == GENERATED_SHA
            and actual == template.replace(b"@WHISPER_VERSION@", b"1.9.6-dev"))
    # Delete only the strictly verified CMake-created ignored file in our
    # owned ephemeral source clone, before reasserting full source cleanliness.
    require(physical_identity(ordinary(source, False)) == physical_identity(source_info)
            and physical_identity(ordinary(output, False)) == physical_identity(output_info))
    output.unlink()


def normalize_upstream_cmake_output(root):
    require(git(root, "rev-parse", "HEAD").decode().strip() == SOURCE)
    require(git(root, "rev-parse", "HEAD^{tree}").decode().strip() == SOURCE_TREE)
    require(git(root, "status", "--porcelain", "--untracked-files=all") == b"")
    verify_owned_cmake_output(root, git(root, "ls-files", "--others", "-z"))
    require(git(root, "status", "--porcelain", "--untracked-files=all") == b"")
    require(git(root, "ls-files", "--others", "-z") == b"")


def strict_json(path):
    info, data = read_ordinary(path, 2 * 1024 * 1024)
    require(0 < info.st_size)
    def unique(pairs):
        out = {}
        for key, value in pairs:
            require(key not in out)
            out[key] = value
        return out
    def not_finite(_):
        raise ValueError("invalid number")
    return json.loads(data.decode("utf-8"), object_pairs_hook=unique, parse_constant=not_finite)


def count(value, target):
    return type(value) is int and value == target


def receipt(report):
    require(type(report) is dict and report.get("errors") == [])
    config = report["config"]
    require(count(config.get("workers"), 1) and type(config.get("projects")) is list
            and len(config["projects"]) == 1 and count(config["projects"][0].get("repeatEach"),1)
            and count(config["projects"][0].get("retries"),0))
    stats = report["stats"]
    require(all(count(stats.get(key), n) for key, n in
                (("expected", 1), ("skipped", 0), ("unexpected", 0), ("flaky", 0))))
    suites = report["suites"]
    require(type(suites) is list and len(suites) == 1)
    suite = suites[0]
    require(suite.get("file") == SPEC and suite.get("title") == SPEC
            and not suite.get("suites") and type(suite.get("specs")) is list
            and len(suite["specs"]) == 1)
    spec = suite["specs"][0]
    require(spec.get("title") == TITLE and spec.get("file") == SPEC and spec.get("ok") is True
            and type(spec.get("tests")) is list and len(spec["tests"]) == 1)
    test = spec["tests"][0]
    require(test.get("expectedStatus") == "passed" and test.get("status") == "expected"
            and type(test.get("results")) is list and len(test["results"]) == 1)
    result = test["results"][0]
    require(result.get("status") == "passed" and count(result.get("retry"), 0)
            and result.get("errors") == [] and "error" not in result
            and result.get("attachments") == [] and result.get("stdout") == [] and result.get("stderr") == [])
    return {"schema": 1, "suite":"pinned-public-jfk-real-whisper", "speech_source_commit":SOURCE,
            "model_sha256":MODEL,"fixture_sha256":SAMPLE,"passed":True,"browser_input_to_draft_verified":True,
            "real_local_recognition_posts":1,"discard_recognition_posts":0,"auto_sent_tasks":0,
            "external_page_requests":0,"physical_microphone_verified":False,"native_app_launch_verified":False}


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="mode", required=True)
    check = sub.add_parser("checkout")
    check.add_argument("--head", required=True); check.add_argument("--base", required=True)
    check.add_argument("--digest", required=True); check.add_argument("--phase", choices=("initial", "after"), required=True)
    normalize = sub.add_parser("normalize-upstream-cmake-output")
    normalize.add_argument("source", type=Path)
    report = sub.add_parser("receipt")
    report.add_argument("report", type=Path)
    report.add_argument("--head", required=True)
    report.add_argument("--server-sha", required=True)
    args = parser.parse_args()
    try:
        if args.mode == "checkout":
            exact_checkout(Path.cwd(), args.head, args.base, args.digest, args.phase)
        elif args.mode == "normalize-upstream-cmake-output":
            normalize_upstream_cmake_output(args.source)
        else:
            require(full_sha(args.head,40) and full_sha(args.server_sha,64))
            result=receipt(strict_json(args.report))
            result.update(head_commit=args.head, server_sha256=args.server_sha,
                          source_tree=SOURCE_TREE,
                          chromium_revision="1217", playwright_version="1.59.1")
            print(json.dumps(result, sort_keys=True, separators=(",", ":")))
    except Exception:
        raise SystemExit("FAIL: pinned voice acceptance guard.")


if __name__ == "__main__":
    main()
