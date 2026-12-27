"""Pure, local checks for the exact Apple Silicon package and owned-window startup diagnostic lane."""
import copy
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from public_attachment_verbatim_scope import (
    BASE_SHA, BASE_TREE, BRANCH, REPO, REPO_ID, SELF_PATH, WORKFLOW_PATH,
    EXPECTED_ADDED_PATHS, REVIEWED_SOURCE_OBJECTS, exact_public_open,
    verify_environment, exact_base_parent, verified_parent, verified_source,
    exact_tree_inventory, source_worktree_clean, canonical_workflow,
    raw_git_blob_matches, expected_bundle_config, strict_bundle_config, exact_reviewed_source,
)

ROOT = Path(__file__).resolve().parents[2]
SHA = "a" * 40
SOURCE_ONLY = os.environ.get("MANUS_MAC_SCOPE_SOURCE_ONLY") == "1"
if SOURCE_ONLY and os.environ.get("GITHUB_ACTIONS") == "true":
    raise RuntimeError("source-only proof is not a hosted acceptance mode")

def oid(raw):
    return hashlib.sha1(b"blob " + str(len(raw)).encode("ascii") + b"\0" + raw).hexdigest()

def overlay_objects():
    result = {}
    for path in REVIEWED_SOURCE_OBJECTS:
        if path in EXPECTED_ADDED_PATHS:
            result[path] = oid((ROOT/path).read_bytes())
        else:
            result[path] = git(ROOT,"rev-parse","HEAD:"+path).decode().strip()
    return result

def receipt(sha=SHA):
    repo = {"id": REPO_ID, "full_name": REPO, "private": False, "owner": {"login": "muxby"}}
    return {"action": "opened", "sender": {"login": "muxby"}, "repository": repo,
            "pull_request": {"number": 101, "draft": True, "state": "open", "user": {"login": "muxby"},
                             "head": {"ref": BRANCH, "sha": sha, "repo": dict(repo)},
                             "base": {"ref": "main", "sha": BASE_SHA, "repo": dict(repo)}}}

def environment(sha=SHA):
    return {"GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted",
            "RUNNER_OS": "macOS", "GITHUB_EVENT_NAME": "pull_request", "GITHUB_REPOSITORY": REPO,
            "MANUS_PUBLIC_OPEN_VERIFIED_SHA": sha, "MANUS_PUBLIC_OPEN_VERIFIED_PR": "101"}

def altered(value, key, replacement):
    result = copy.deepcopy(value)
    target = result
    parts = key.split(".")
    for part in parts[:-1]:
        target = target[part]
    target[parts[-1]] = replacement
    return result

def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), "-c", "user.name=Fixture",
                                    "-c", "user.email=test@localhost.invalid", *args],
                                   stderr=subprocess.DEVNULL)

class MacPackageStartupScope(unittest.TestCase):
    def test_event_and_environment_exact(self):
        self.assertTrue(exact_public_open(receipt(), SHA, 101))
        self.assertTrue(verify_environment(receipt(), SHA, environment()))
        for key, replacement in (
            ("action", "synchronize"), ("action", "reopened"), ("sender.login", "other"),
            ("repository.id", True), ("repository.id", str(REPO_ID)),
            ("repository.private", True), ("repository.owner.login", "other"),
            ("pull_request.number", "101"), ("pull_request.draft", False),
            ("pull_request.state", "closed"), ("pull_request.user.login", "other"),
            ("pull_request.head.ref", BRANCH + "-copy"), ("pull_request.head.sha", "b" * 40),
            ("pull_request.head.repo.full_name", "fork/repo"), ("pull_request.head.repo.private", True),
            ("pull_request.base.ref", "other"), ("pull_request.base.sha", "b" * 40),
            ("pull_request.base.repo.owner.login", "other"),
        ):
            with self.subTest(key=key, replacement=replacement):
                self.assertFalse(exact_public_open(altered(receipt(), key, replacement), SHA, 101))
        for key, replacement in (
            ("RUNNER_OS", "Linux"), ("RUNNER_OS", "Windows"), ("RUNNER_OS", "other"),
            ("RUNNER_OS", "macos"), ("RUNNER_OS", ""), ("RUNNER_ENVIRONMENT", "self-hosted"),
            ("GITHUB_ACTIONS", "false"), ("GITHUB_EVENT_NAME", "workflow_dispatch"),
            ("GITHUB_REPOSITORY", "fork/repo"), ("MANUS_PUBLIC_OPEN_VERIFIED_SHA", "b" * 40),
            ("MANUS_PUBLIC_OPEN_VERIFIED_PR", "0101"), ("MANUS_PUBLIC_OPEN_VERIFIED_PR", "102"),
        ):
            with self.subTest(key=key, replacement=replacement):
                env = environment(); env[key] = replacement
                self.assertFalse(verify_environment(receipt(), SHA, env))
        for key in environment():
            env = environment(); del env[key]
            self.assertFalse(verify_environment(receipt(), SHA, env), key)

    def test_parent_and_fixed_config(self):
        data = b"tree " + b"a" * 40 + b"\nparent " + BASE_SHA.encode() + b"\nauthor synthetic\n\nfixture"
        self.assertTrue(exact_base_parent(data))
        self.assertFalse(exact_base_parent(data.replace(BASE_SHA.encode(), b"b" * 40)))
        self.assertFalse(exact_base_parent(data.replace(b"\nauthor", b"\nparent " + b"b" * 40 + b"\nauthor")))
        self.assertFalse(exact_base_parent(data.replace(b"\n\n", b"\n")))
        if SOURCE_ONLY:
            self.assertEqual(git(ROOT,"rev-parse","HEAD").decode().strip(), BASE_SHA)
            self.assertFalse(verified_parent(ROOT))
        else:
            self.assertTrue(verified_parent(ROOT))
        self.assertEqual(git(ROOT, "rev-parse", BASE_SHA + "^{tree}").decode().strip(), BASE_TREE)
        self.assertEqual(len(EXPECTED_ADDED_PATHS), 9)
        self.assertFalse(any(not p.startswith(".github/") for p in EXPECTED_ADDED_PATHS))
        with tempfile.TemporaryDirectory(prefix="manus-mac-config-fixture-") as temp:
            path = Path(temp) / "ci-bundle.json"
            path.write_text(json.dumps(expected_bundle_config(path.name)))
            self.assertTrue(strict_bundle_config(path))
            path.write_text(json.dumps({"bundle": {"active": False}}))
            self.assertFalse(strict_bundle_config(path))
        self.assertTrue(raw_git_blob_matches(b"synthetic\n", hashlib.sha1(b"blob 10\0synthetic\n").hexdigest()))
        self.assertFalse(raw_git_blob_matches(b"synthetic\r\n", hashlib.sha1(b"blob 10\0synthetic\n").hexdigest()))

    def test_actual_immutable_guard_workflow_and_clean_candidate(self):
        guard = (ROOT / SELF_PATH).read_bytes()
        if SOURCE_ONLY:
            self.assertEqual(git(ROOT,"rev-parse","HEAD").decode().strip(), BASE_SHA)
            self.assertEqual(git(ROOT,"diff","--name-only","--"), b"")
            self.assertEqual(git(ROOT,"diff","--cached","--name-only","--"), b"")
            untracked=git(ROOT,"ls-files","--others","--exclude-standard","-z").decode().split("\0")[:-1]
            self.assertEqual(set(untracked),EXPECTED_ADDED_PATHS)
            self.assertTrue(exact_reviewed_source(overlay_objects().get))
            guard_oid = oid(guard).encode("ascii")
        else:
            self.assertTrue(verified_source(True, ROOT))
            guard_oid = git(ROOT, "rev-parse", "HEAD:" + SELF_PATH).strip()
        digest = hashlib.sha256(guard).hexdigest().encode()
        workflow = (ROOT / WORKFLOW_PATH).read_bytes()
        self.assertTrue(canonical_workflow(workflow, guard_oid, digest))
        for modified in (workflow + b"\n# mutation\n", workflow.replace(guard_oid, b"f" * 40, 1),
                         workflow + guard_oid, workflow + digest):
            self.assertFalse(canonical_workflow(modified, guard_oid, digest))
        text = workflow.decode("utf-8")
        self.assertIn("runs-on: macos-15", text)
        self.assertIn("TARGET_BUNDLE: app", text)
        self.assertIn("mac-package 0", text)
        for forbidden in ("actions/upload-artifact", "actions/cache", "runs-on: windows", "linux-attachment-qwen-native.sh",
                          "windows-attachment-vault-smoke.ps1", "linux-workflow-native.sh", "ollama pull", "self-hosted",
                          "windows-native", "matrix.platform", "create-release", "secrets."):
            self.assertNotIn(forbidden, text)
        self.assertIn(".github/scripts/macos_package_check.py", text)
        self.assertIn("runtime launch", text)
        self.assertIn("macos-owned-startup.py run", text)
        self.assertIn("macos-owned-startup.py project", text)
        self.assertIn("test_macos_owned_startup.py", text)
        self.assertIn("visible-window startup", text)

    def test_local_exact_tree_refuses_changed_source_and_extra_paths(self):
        if SOURCE_ONLY:
            values = overlay_objects()
            self.assertTrue(exact_reviewed_source(values.get))
            for name in ("README.md",".github/scripts/macos_package_check.py",
                         ".github/scripts/macos-owned-startup.py",".github/scripts/macos-owned-window-observer.m",
                         ".github/scripts/test_macos_owned_startup.py"):
                altered = dict(values); altered[name] = "f"*40
                self.assertFalse(exact_reviewed_source(altered.get))
            return
        sha = git(ROOT, "rev-parse", "HEAD").decode().strip()
        with tempfile.TemporaryDirectory(prefix="manus-mac-source-fixture-") as folder:
            repo = Path(folder) / "repo"
            subprocess.run(["git", "init", "-q", str(repo)], check=True)
            git(repo, "fetch", "-q", "--depth=2", str(ROOT), sha)
            git(repo, "checkout", "-q", "--detach", "FETCH_HEAD")
            self.assertTrue(verified_source(True, repo))
            for name in ("README.md", ".github/scripts/macos_package_check.py",
                         ".github/scripts/normalize_tauri_generated.py", ".github/scripts/macos-owned-startup.py",
                         ".github/scripts/macos-owned-window-observer.m", SELF_PATH, WORKFLOW_PATH):
                with self.subTest(path=name):
                    path = repo / name
                    original = path.read_bytes()
                    path.write_bytes(original + b"\n# fixture modification\n")
                    self.assertFalse(source_worktree_clean(True, repo))
                    git(repo, "add", "--", name)
                    self.assertFalse(source_worktree_clean(True, repo))
                    git(repo, "commit", "-qm", "synthetic mutation")
                    self.assertFalse(exact_tree_inventory(repo))
                    self.assertFalse(verified_parent(repo))
                    git(repo, "checkout", "--force", "-q", "--detach", sha)
            shadow = repo / ".github/scripts/synthetic-shadow.py"
            shadow.write_text("# local synthetic fixture\n")
            self.assertFalse(source_worktree_clean(True, repo))
            shadow.unlink()
            extra = repo / "synthetic-empty"
            extra.mkdir()
            self.assertFalse(source_worktree_clean(True, repo))
            extra.rmdir()
            self.assertTrue(verified_source(True, repo))

if __name__ == "__main__":
    unittest.main()
