"""Pure/fixture-only tests for exact Mac launch gate. No native app or compiler."""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import stat
import subprocess
import tempfile
import types
import unittest
from unittest import mock
import warnings
import zipfile

SPEC = importlib.util.spec_from_file_location("mac_startup_gate", Path(__file__).with_name("macos-owned-startup.py"))
gate = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(gate)
HEAD, PACKAGE, EXE = "a" * 40, "b" * 64, "c" * 64


def static_receipt():
    return {"method": "nonexecuting Apple Silicon app ZIP/Info.plist/Mach-O package check",
            "status": "passed", "stage": "complete", "runtime_launch_verified": False,
            "notarization_verified": False, "source_commit": HEAD, "archive_sha256": PACKAGE,
            "configured_minimum": "11.0.0", "bundle_identity_verified": True,
            "plist_minimum": "11.0.0", "executable_sha256": EXE, "architecture": "arm64",
            "macho_minimum": "11.0.0", "system_dylib_count": 7, "other_dylib_count": 0,
            "code_signature_load_command": False}


def positive():
    row = gate.base_receipt(HEAD, PACKAGE, EXE)
    row.update(status="passed", stage="complete", reason="none", runtime_launch_verified=True)
    row["checks"] = {k: True for k in gate.CHECK_KEYS}
    return row


def failed_window():
    row = gate.base_receipt(HEAD, PACKAGE, EXE)
    row.update(stage="window-proof", reason="owned-title-unavailable")
    for k in (*gate.CHECK_KEYS[:3], "owned_direct_exit_reaped", "private_scratch_removed"):
        row["checks"][k] = True
    return row


class ArchiveFixtureBase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="manus-mac-pure-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.source = self.root / "Manus.app"
        self.source.mkdir(mode=0o755)
        contents = self.source / "Contents"
        contents.mkdir(mode=0o755)
        macos = contents / "MacOS"
        macos.mkdir(mode=0o755)
        resources = contents / "Resources"
        resources.mkdir(mode=0o755)
        binary = macos / "manus-tauri"
        binary.write_bytes(b"synthetic-not-executable-program")
        binary.chmod(0o755)
        config = contents / "Info.plist"
        config.write_bytes(b"synthetic-info")
        config.chmod(0o644)
        icon = resources / "icon.icns"
        icon.write_bytes(b"synthetic-icon")
        icon.chmod(0o644)
        self.records = gate.inventory_tree(self.source)
        self.archive = self.root / "Manus-macos-arm64.zip"
        self.work = self.root / "work"
        self.work.mkdir(mode=0o700)

    def make_zip(self, *, extra=(), omit=(), changes=None, payload=None):
        changes, payload = changes or {}, payload or {}
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            with zipfile.ZipFile(self.archive, "w") as out:
                for name, row in self.records.items():
                    if name in omit:
                        continue
                    kind, mode, _, _ = row
                    directory = kind == "directory"
                    item = zipfile.ZipInfo(name + "/" if directory else name)
                    item.create_system = 3
                    item.external_attr = ((stat.S_IFDIR if directory else stat.S_IFREG) | mode) << 16
                    item.compress_type = zipfile.ZIP_DEFLATED
                    if name in changes:
                        item.external_attr = changes[name] << 16
                    raw = b"" if directory else (self.source.parent / name).read_bytes()
                    out.writestr(item, payload.get(name, raw))
                for name, entry_mode, data in extra:
                    item = zipfile.ZipInfo(name)
                    item.create_system = 3
                    item.external_attr = entry_mode << 16
                    out.writestr(item, data)
        return gate.hash_file(self.archive)

    def extract(self, package=None):
        return gate.extract_exact(self.archive, self.source, self.work,
                                  package or gate.hash_file(self.archive), self.records[gate.EXE][3])

class ArchiveTests(ArchiveFixtureBase):
    def test_whole_exact_zip_copy_with_hashes_and_modes(self):
        package = self.make_zip()
        self.assertEqual(self.extract(package), self.records)
        self.assertEqual(gate.inventory_tree(self.work / "Manus.app"), self.records)
        self.assertEqual(gate.inventory_tree(self.source), self.records)
        self.assertEqual(gate.hash_file(self.archive), package)

    def test_unsafe_member_names_and_unknown_metadata_refuse_preextraction(self):
        bad = (
            ("../escape", stat.S_IFREG | 0o644, b"unsafe"),
            ("Manus.app/Contents/../../escape", stat.S_IFREG | 0o644, b"unsafe"),
            ("__MACOSX/._Manus.app", stat.S_IFREG | 0o644, b"metadata"),
            ("Manus.app/Contents/Resources/é", stat.S_IFREG | 0o644, b"unsafe"),
            ("Manus.app/Contents/Resources/icon.icns", stat.S_IFREG | 0o644, b"duplicate"),
            ("Manus.app/Contents/Resources/ICON.ICNS", stat.S_IFREG | 0o644, b"collision"),
            ("Manus.app/Contents/Resources/other", stat.S_IFLNK | 0o777, b"/tmp/outside"),
        )
        for entry in bad:
            with self.subTest(entry=entry[0]):
                self.make_zip(extra=(entry,))
                with self.assertRaises(gate.Refused):
                    self.extract()
                self.assertFalse((self.work / "Manus.app").exists())

    def test_missing_exact_directory_refuses(self):
        self.make_zip(omit=("Manus.app/Contents/Resources",))
        with self.assertRaises(gate.Refused):
            self.extract()
        self.assertFalse((self.work / "Manus.app").exists())

    def test_wrong_kind_mode_and_setuid_refuse_before_write(self):
        for wrong in (stat.S_IFLNK | 0o755, stat.S_IFREG | 0o4755, stat.S_IFREG | 0o777, stat.S_IFREG | 0o644):
            self.make_zip(changes={gate.EXE:wrong})
            with self.assertRaises(gate.Refused):
                self.extract()
            self.assertFalse((self.work / "Manus.app").exists())

    def test_same_size_tampered_payload_refuses_exact_file_hash(self):
        raw = (self.source.parent / gate.EXE).read_bytes()
        self.make_zip(payload={gate.EXE: b"x" * len(raw)})
        with self.assertRaises(gate.Refused):
            self.extract()

    def test_wrong_archive_hash_or_exe_sha_refuses(self):
        self.make_zip()
        with self.assertRaises(gate.Refused):
            self.extract("d" * 64)
        with self.assertRaises(gate.Refused):
            gate.extract_exact(self.archive, self.source, self.work, gate.hash_file(self.archive), "d" * 64)
        self.assertFalse((self.work / "Manus.app").exists())

    def test_existing_copy_refuses(self):
        self.make_zip()
        (self.work / "Manus.app").mkdir()
        with self.assertRaises(gate.Refused):
            self.extract()

    def test_source_symlink_and_hardlink_refuse(self):
        extra = self.source / "Contents/Resources/alias"
        extra.symlink_to(self.source / "Contents/Info.plist")
        with self.assertRaises(gate.Refused):
            gate.inventory_tree(self.source)
        extra.unlink()
        os.link(self.source / "Contents/Info.plist", extra)
        with self.assertRaises(gate.Refused):
            gate.inventory_tree(self.source)

    def test_archive_symlink_refuses(self):
        self.make_zip()
        real = self.archive.with_name("real.zip")
        self.archive.rename(real)
        self.archive.symlink_to(real)
        with self.assertRaises(gate.Refused):
            gate.hash_file(self.archive)


class ReceiptTests(unittest.TestCase):
    def test_exact_static_receipt_and_no_extra_fields(self):
        self.assertTrue(gate.static_package_valid(static_receipt(), HEAD, PACKAGE))
        for key, val in (("runtime_launch_verified", True), ("architecture", "x86_64"),
                         ("system_dylib_count", True), ("other_dylib_count", False),
                         ("bundle_identity_verified", 1), ("archive_sha256", "d"*64),
                         ("source_commit", "e"*40), ("notarization_verified", True),
                         ("new_private_field", "never log")):
            row = static_receipt()
            row[key] = val
            self.assertFalse(gate.static_package_valid(row, HEAD, PACKAGE))

    def test_duplicate_json_and_nonfinite_refuse(self):
        with tempfile.TemporaryDirectory(prefix="manus-mac-json-") as tmp:
            path = Path(tmp) / "receipt.json"
            for raw in (b'{"a":1,"a":2}', b'{"a":NaN}', b'{"a":Infinity}'):
                path.write_bytes(raw)
                with self.assertRaises(gate.Refused):
                    gate.strict_json(path, 2048, "receipt")

    def test_pass_requires_all_typed_checks_and_zero_exit(self):
        row = positive()
        summary = gate.project(row, HEAD, PACKAGE, EXE, 0)
        self.assertTrue(summary["passed"])
        self.assertTrue(summary["runtime_launch_verified"])
        for field in ("webview_content_verified", "native_helper_isolation_verified", "model_or_provider_task_verified", "notarization_verified"):
            self.assertIs(summary[field], False)
        self.assertFalse(gate.project(row, HEAD, PACKAGE, EXE, 1)["passed"])
        for key in gate.CHECK_KEYS:
            for replacement in (False, 1, "true"):
                mutated = copy.deepcopy(row)
                mutated["checks"][key] = replacement
                self.assertFalse(gate.project(mutated, HEAD, PACKAGE, EXE, 0)["passed"])

    def test_fixed_failure_receipt_requires_nonzero_and_preserves_category(self):
        row = failed_window()
        got = gate.project(row, HEAD, PACKAGE, EXE, 1)
        self.assertFalse(got["passed"])
        self.assertEqual(got["stage"], "window-proof")
        self.assertEqual(got["reason"], "owned-title-unavailable")
        self.assertTrue(got["checks"]["owned_direct_exit_reaped"])
        self.assertFalse(got["runtime_launch_verified"])
        self.assertNotIn("reason", gate.project(row, HEAD, PACKAGE, EXE, 0))
        self.assertNotIn("reason", gate.project(row, HEAD, PACKAGE, EXE, 137))

    def test_malformed_diagnostics_do_not_project_private_values(self):
        for key, val in (("reason", "/private/never-display"), ("stage", "untrusted-stage"),
                         ("source_commit", "f"*40), ("package_sha256", "e"*64),
                         ("private_memory", "secret-not-evidence"), ("native_helper_isolation_verified", 1)):
            row = failed_window()
            row[key] = val
            summary = gate.project(row, HEAD, PACKAGE, EXE, 1)
            self.assertEqual(summary, {"suite": "mac-startup", "passed": False, "runtime_launch_verified": False})
        row = failed_window()
        row["checks"]["owned_visible_title_stable_verified"] = True
        self.assertNotIn("reason", gate.project(row, HEAD, PACKAGE, EXE, 1))
        row = failed_window()
        row["stage"], row["reason"] = "package-copy", "archive-inventory"
        self.assertNotIn("reason", gate.project(row, HEAD, PACKAGE, EXE, 1))
        row = failed_window()
        row["checks"]["owned_direct_exit_reaped"] = False
        self.assertNotIn("reason", gate.project(row, HEAD, PACKAGE, EXE, 1))


class OwnedProcessTests(unittest.TestCase):
    def test_observer_exact_status_no_raw_fallback(self):
        for output, rc, expected in (
            (b"passed\n", 0, "passed"), (b"passed\n", 1, "observer-unverified"),
            (b"owned-title-unavailable\n", 1, "owned-title-unavailable"),
            (b"owned-title-unavailable\n", 0, "observer-unverified"),
            (b"/private/window title\n", 1, "observer-unverified"),
            (b"passed\nextra\n", 0, "observer-unverified"),
            (b"owned-title-unavailable\n", 137, "observer-unverified"),
        ):
            with mock.patch.object(gate.subprocess, "run", return_value=types.SimpleNamespace(returncode=rc, stdout=output)) as ran:
                actual = gate.run_observer(Path("/not-run/helper"), ["123"], Path("/not-run"), {})
                self.assertEqual(actual, expected)
                self.assertEqual(ran.call_args.args[0], ["/not-run/helper", "123"])
                self.assertEqual(ran.call_args.kwargs["timeout"], 50)
                self.assertEqual(ran.call_args.kwargs["stderr"], subprocess.DEVNULL)

    def test_observer_timeout_and_pure_self_test_typed(self):
        with mock.patch.object(gate.subprocess, "run", side_effect=subprocess.TimeoutExpired("private", 50)):
            self.assertEqual(gate.run_observer(Path("/not-run/helper"), ["123"], Path("/not-run"), {}), "observer-timeout")
        for out, status in ((b"self-test-passed\n", "passed"), (b"passed\n", "observer-self-test")):
            with mock.patch.object(gate.subprocess, "run", return_value=types.SimpleNamespace(returncode=0,stdout=out)):
                self.assertEqual(gate.run_observer(Path("/not-run/helper"), ["--self-test"], Path("/not-run"), {},True), status)

    def test_exact_owned_process_term_wait_and_no_global_signal(self):
        process = mock.Mock()
        process.returncode = -15
        process.poll.side_effect = [None, -15]
        process.wait.return_value = -15
        self.assertTrue(gate.stop_owned(process))
        process.terminate.assert_called_once_with()
        process.kill.assert_not_called()
        self.assertEqual(process.wait.call_args_list, [mock.call(timeout=8),mock.call(timeout=1)])

    def test_exact_owned_process_kill_only_after_bounded_timeout(self):
        process = mock.Mock()
        process.returncode = -9
        process.poll.side_effect = [None, None, -9]
        process.wait.side_effect = [subprocess.TimeoutExpired("private",8),-9,-9]
        self.assertTrue(gate.stop_owned(process))
        process.terminate.assert_called_once_with()
        process.kill.assert_called_once_with()
        self.assertEqual(process.wait.call_args_list,[mock.call(timeout=8),mock.call(timeout=5),mock.call(timeout=1)])

    def test_already_reaped_child_not_signalled(self):
        process = mock.Mock()
        process.poll.return_value = 0
        process.returncode = 0
        self.assertTrue(gate.stop_owned(process))
        process.terminate.assert_not_called()
        process.kill.assert_not_called()

    def test_only_fixed_sterile_app_env(self):
        with mock.patch.dict(os.environ, {"GITHUB_TOKEN":"synthetic","OPENAI_API_KEY":"synthetic","SSH_AUTH_SOCK":"synthetic"}):
            env = gate.sterile_env(Path("/private/synthetic"))
        self.assertEqual(set(env), {"PATH","HOME","TMPDIR","USER","LOGNAME","LANG","LC_ALL",
                                   "XDG_CONFIG_HOME","XDG_DATA_HOME","XDG_CACHE_HOME"})
        self.assertEqual(env["HOME"], "/private/synthetic/home")
        self.assertFalse(set(env) & {"GITHUB_TOKEN","OPENAI_API_KEY","SSH_AUTH_SOCK"})


class FakeProcess:
    pid = 12345
    def __init__(self): self.returncode = None
    def poll(self): return self.returncode
    def terminate(self): self.returncode = -15
    def kill(self): self.returncode = -9
    def wait(self, timeout): return self.returncode


class PureRunTests(ArchiveFixtureBase):
    # Reuse archive setup for independent synthetic lifecycle fixtures.
    def mocked_run(self, observer_status, cleanup_ok=True):
        package = self.make_zip()
        exe = self.records[gate.EXE][3]
        repo = self.root / "repo"
        (repo / ".github/scripts").mkdir(parents=True)
        (repo / gate.OBSERVER).write_text("// synthetic observer; never compiled")
        runner = self.root / "runner"
        runner.mkdir(mode=0o700)
        calls = []
        proc = FakeProcess()
        def compile_only(args, **kwargs):
            self.assertEqual(args[:4], ["/usr/bin/xcrun","--sdk","macosx","clang"])
            self.assertEqual(kwargs["env"]["HOME"], str(kwargs["cwd"] / "home"))
            out = Path(args[-1])
            out.write_bytes(b"synthetic compiled artifact")
            out.chmod(0o755)
            calls.append("compiler")
            return types.SimpleNamespace(returncode=0)
        def launch_only(args, **kwargs):
            self.assertEqual(args, [str(kwargs["cwd"].parent / gate.EXE)])
            self.assertEqual(kwargs["env"]["HOME"], str(kwargs["cwd"]))
            self.assertEqual(gate.hash_file(Path(args[0])), exe)
            self.assertTrue(kwargs["close_fds"])
            self.assertNotIn("GITHUB_TOKEN", kwargs["env"])
            calls.append("app")
            return proc
        def observer_only(binary, args, work, env, self_test=False):
            self.assertEqual(binary, work / "manus-window-observer")
            self.assertEqual(env["HOME"], str(work / "home"))
            calls.append("self-test" if self_test else "observer")
            self.assertEqual(args, ["--self-test"] if self_test else [str(proc.pid)])
            return "passed" if self_test else observer_status
        with mock.patch.object(gate.subprocess, "run", side_effect=compile_only), \
             mock.patch.object(gate.subprocess, "Popen", side_effect=launch_only), \
             mock.patch.object(gate, "run_observer", side_effect=observer_only):
            if cleanup_ok:
                rc = gate.run_startup(repo, runner, HEAD, self.archive, self.source, package, exe)
            else:
                with mock.patch.object(gate, "stop_owned", return_value=False):
                    rc = gate.run_startup(repo, runner, HEAD, self.archive, self.source, package, exe)
        self.assertEqual(calls, ["compiler","self-test","app","observer"])
        receipt = gate.strict_json(runner / gate.PRIVATE_RECEIPT, 8192, "receipt")
        self.assertTrue(gate.valid_receipt(receipt, HEAD, package, exe))
        result = gate.project(receipt, HEAD, package, exe, rc)
        self.assertEqual(gate.inventory_tree(self.source), self.records)
        self.assertEqual(gate.hash_file(self.archive), package)
        return rc, result, runner

    def test_mocked_exact_owned_startup_and_reap(self):
        rc, value, runner = self.mocked_run("passed")
        self.assertEqual(rc, 0)
        self.assertTrue(value["passed"])
        self.assertEqual(set(x.name for x in runner.iterdir()), {gate.PRIVATE_RECEIPT})

    def test_mocked_missing_title_failure_preserved_after_cleanup(self):
        rc, value, runner = self.mocked_run("owned-title-unavailable")
        self.assertEqual(rc, 1)
        self.assertFalse(value["passed"])
        self.assertEqual(value["reason"], "owned-title-unavailable")
        self.assertTrue(value["checks"]["owned_direct_exit_reaped"])
        self.assertTrue(value["checks"]["private_scratch_removed"])
        self.assertFalse(value["checks"]["owned_visible_title_stable_verified"])
        self.assertEqual(set(x.name for x in runner.iterdir()), {gate.PRIVATE_RECEIPT})

    def test_mocked_cleanup_refusal_preserves_first_failure_no_delete(self):
        rc, value, runner = self.mocked_run("window-server-unavailable", cleanup_ok=False)
        self.assertEqual(rc, 1)
        self.assertFalse(value["passed"])
        self.assertEqual(value["reason"], "window-server-unavailable")
        self.assertFalse(value["checks"]["owned_direct_exit_reaped"])
        self.assertFalse(value["checks"]["private_scratch_removed"])
        self.assertEqual(len(list(runner.iterdir())),2)


class SourceOracleTests(unittest.TestCase):
    def test_exact_observer_scope_and_no_input_capture_or_global_process_api(self):
        src = Path(__file__).with_name("macos-owned-window-observer.m").read_text()
        for required in ("PROC_PIDTBSDINFO","pbi_start_tvsec","pbi_start_tvusec","pbi_ppid",
                         "proc_pidpath","PROC_PIDVNODEPATHINFO","runningApplicationWithProcessIdentifier",
                         "com.manus.app","isEqual:again","finishedLaunching","CGWindowListCopyWindowInfo",
                         "kCGWindowOwnerPID","kCGWindowName","Manus Agent","observations == 3"):
            self.assertIn(required, src)
        for forbidden in ("CGEventPost","CGEventCreate","CGWindowListCreateImage","CGRequestScreenCaptureAccess",
                          "AXUIElement","AXIsProcessTrusted","NSWorkspace","activateWithOptions","proc_listpids",
                          "kill(","system(","popen("):
            self.assertNotIn(forbidden, src)
        self.assertLess(src.index("if (owner != pid) continue;"), src.index("kCGWindowName"))
        self.assertLess(src.index("if (owner != pid) continue;"), src.index("kCGWindowBounds"))

if __name__ == "__main__":
    unittest.main()
