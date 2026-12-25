"""Test-only exact public source and one browser fixture receipt verifier."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess

WORKFLOW = ".github/workflows/public-subworkflow-browser.yml"
SPEC = "workflow-subworkflow.spec.ts"
TITLE = "configure one named composite, inspect its expanded plan, save, deny, stop and complete only by fresh approvals"
BASE = "503eb43587b3e4df8298e5a0924e8641c46d67ed"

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


def exact_checkout(root, head, base, digest, phase):
    require(full_sha(head, 40) and base == BASE and full_sha(digest, 64)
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
        info = ordinary(path, False)
        require(not info.st_mode & 0o111 and info.st_size <= 128 * 1024 * 1024)
        data = path.read_bytes()
        after = ordinary(path, False)
        require((info.st_dev,info.st_ino,info.st_size,info.st_mode,info.st_mtime_ns) ==
                (after.st_dev,after.st_ino,after.st_size,after.st_mode,after.st_mtime_ns) and len(data) == info.st_size)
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


def strict_json(path):
    info = ordinary(path, False)
    require(0 < info.st_size <= 2 * 1024 * 1024)
    data = path.read_bytes()
    require(len(data) == info.st_size)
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
            and count(config["projects"][0].get("retries"),0) and config["projects"][0].get("name")=="chromium")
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
    require(test.get("expectedStatus") == "passed" and test.get("status") == "expected" and test.get("projectName")=="chromium"
            and type(test.get("results")) is list and len(test["results"]) == 1)
    result = test["results"][0]
    require(result.get("status") == "passed" and count(result.get("retry"), 0)
            and result.get("errors") == [] and "error" not in result
            and result.get("attachments") == [] and result.get("stdout") == [] and result.get("stderr") == [])
    # Counts are from the exact, reviewed single browser fixture, not a
    # native run or model call. The fixture exercises actual local registry.
    return {"schema":1,"suite":"named-subworkflow-editor","passed":True,
            "browser_tests":1,"model_requests":0,"actual_local_registry":True,
            "one_visible_composite_node":True,"expanded_plan_operations":5,
            "old_v1_draft_preserved_until_save":True,"v2_snapshot_saved":True,
            "fresh_approval_deny_stop_complete_verified":True,
            "native_app_launch_verified":False,"provider_inference_verified":False}

def main():
    p=argparse.ArgumentParser()
    sub=p.add_subparsers(dest="action",required=True)
    c=sub.add_parser("checkout")
    c.add_argument("--head",required=True);c.add_argument("--base",required=True)
    c.add_argument("--digest",required=True);c.add_argument("--phase",required=True)
    r=sub.add_parser("receipt");r.add_argument("report");r.add_argument("--head",required=True)
    a=p.parse_args()
    try:
        if a.action=="checkout":
            exact_checkout(Path.cwd(),a.head,a.base,a.digest,a.phase)
            print("PASS: exact reviewed local source.")
        else:
            require(full_sha(a.head,40))
            data=receipt(strict_json(Path(a.report)));data["head"]=a.head
            print(json.dumps(data,sort_keys=True,separators=(",",":")))
    except Exception:
        print("FAIL: named Sub-Workflow acceptance boundary.");return 1
    return 0
if __name__=="__main__":raise SystemExit(main())
