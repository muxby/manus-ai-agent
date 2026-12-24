"""Synthetic package structures only; no actual app execution or signing."""
import hashlib
import json
from pathlib import Path
import plistlib
import struct
import subprocess
import sys
import tempfile
import unittest
import warnings
import zipfile

from macos_package_check import PackageCheckError, verify_bundle


CONFIG = {"productName": "Manus", "identifier": "com.manus.app", "version": "0.1.0",
          "bundle": {"macOS": {"minimumSystemVersion": "11.0"}}}
INFO = {"CFBundleIdentifier": "com.manus.app", "CFBundleName": "Manus", "CFBundleVersion": "0.1.0",
        "CFBundleShortVersionString": "0.1.0", "CFBundleExecutable": "manus-tauri", "LSMinimumSystemVersion": "11.0"}


def macho(cpu=0x0100000C, minimum=11 << 16, platform=1, dylib="/usr/lib/libSystem.B.dylib", malformed=False):
    name = dylib.encode() + b"\0"
    padding = b"\0" * ((-len(name)) % 8)
    load = struct.pack("<IIIIII", 0xC, 24 + len(name) + len(padding), 24, 0, 0, 0) + name + padding
    build = struct.pack("<IIIIII", 0x32, 24 if not malformed else 7, platform, minimum, 15 << 16, 0)
    return struct.pack("<IIIIIIII", 0xFEEDFACF, cpu, 0, 2, 2, len(build) + len(load), 0, 0) + build + load


def member(archive, name, payload, mode):
    entry = zipfile.ZipInfo(name)
    entry.create_system = 3
    entry.external_attr = mode << 16
    archive.writestr(entry, payload)


class MacPackageCheckTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.path = self.root / "Manus-macos-arm64.zip"

    def tearDown(self):
        self.temp.cleanup()

    def fixture(self, info=None, binary=None, binary_mode=0o100755, duplicate=False, omit_binary=False):
        with zipfile.ZipFile(self.path, "w") as archive:
            member(archive, "Manus.app/Contents/Info.plist", plistlib.dumps(INFO if info is None else info), 0o100644)
            if not omit_binary:
                data = macho() if binary is None else binary
                member(archive, "Manus.app/Contents/MacOS/manus-tauri", data, binary_mode)
                if duplicate:
                    with warnings.catch_warnings():
                        warnings.simplefilter("ignore", UserWarning)
                        member(archive, "Manus.app/Contents/MacOS/manus-tauri", data, binary_mode)

    def reject(self, category, config=CONFIG):
        report = {}
        with self.assertRaisesRegex(PackageCheckError, f"^{category}$"):
            verify_bundle(self.path, config, report)
        self.assertNotEqual(report.get("status"), "passed")
        return report

    def test_valid_arm64_metadata_and_exact_hashes(self):
        self.fixture()
        report = {}
        verify_bundle(self.path, CONFIG, report)
        self.assertEqual(report["status"], "passed")
        self.assertEqual(report["architecture"], "arm64")
        self.assertEqual(report["macho_minimum"], "11.0.0")
        self.assertEqual(report["plist_minimum"], "11.0.0")
        self.assertEqual(report["archive_sha256"], hashlib.sha256(self.path.read_bytes()).hexdigest())
        self.assertEqual(report["executable_sha256"], hashlib.sha256(macho()).hexdigest())
        self.assertEqual(report["system_dylib_count"], 1)

    def test_old_false_plist_minimum(self):
        self.fixture(info={**INFO, "LSMinimumSystemVersion": "10.13"})
        report = self.reject("macos-minimum-mismatch")
        self.assertEqual((report["plist_minimum"], report["macho_minimum"]), ("10.13.0", "11.0.0"))

    def test_actual_linker_floor_higher_than_declared(self):
        self.fixture(binary=macho(minimum=(14 << 16) | (2 << 8)))
        self.reject("macos-minimum-mismatch")

    def test_intel_label_cannot_pass_arm64_gate(self):
        self.fixture(binary=macho(cpu=0x01000007))
        self.reject("not-arm64-macho-executable")

    def test_legacy_or_wrong_platform_cannot_pass(self):
        self.fixture(binary=macho(platform=2))
        self.reject("not-macos-build-version")

    def test_wrong_bundle_identity(self):
        self.fixture(info={**INFO, "CFBundleIdentifier": "com.example.other"})
        self.reject("bundle-identity-mismatch")

    def test_wrong_version(self):
        self.fixture(info={**INFO, "CFBundleShortVersionString": "9.9.9"})
        self.reject("bundle-identity-mismatch")

    def test_ambiguous_executable(self):
        self.fixture(duplicate=True)
        self.reject("missing-or-ambiguous-bundle-member")

    def test_missing_executable(self):
        self.fixture(omit_binary=True)
        self.reject("missing-or-ambiguous-bundle-member")

    def test_symlink_not_regular_executable(self):
        self.fixture(binary_mode=0o120777)
        self.reject("invalid-bundle-member")

    def test_missing_execute_permission(self):
        self.fixture(binary_mode=0o100644)
        self.reject("binary-not-executable")

    def test_malformed_load_command(self):
        self.fixture(binary=macho(malformed=True))
        self.reject("invalid-macho-load-commands")

    def test_runner_local_dependency_not_accepted(self):
        self.fixture(binary=macho(dylib="/opt/homebrew/lib/libfixture.dylib"))
        report = self.reject("non-system-dylib-requires-bundle-verification")
        self.assertEqual(report["other_dylib_count"], 1)

    def test_undeclared_rpath_dependency_not_accepted(self):
        self.fixture(binary=macho(dylib="@rpath/libfixture.dylib"))
        self.reject("non-system-dylib-requires-bundle-verification")

    def test_no_implicit_or_older_config_minimum(self):
        self.fixture()
        self.reject("invalid-minimum-version", {k: v for k, v in CONFIG.items() if k != "bundle"})
        self.reject("arm64-minimum-must-be-explicit", {**CONFIG, "bundle": {"macOS": {"minimumSystemVersion": "10.13"}}})

    def test_cli_source_stamp_and_no_runtime_claim(self):
        self.fixture()
        config = self.root / "config.json"
        config.write_text(json.dumps(CONFIG), encoding="utf-8")
        stamp = self.root / "source-commit.txt"
        stamp.write_text("a" * 40 + "\n", encoding="utf-8")
        evidence = self.root / "evidence.json"
        cmd = [sys.executable, "-B", str(Path(__file__).with_name("macos_package_check.py")),
               "--archive", str(self.path), "--config", str(config), "--source-stamp", str(stamp),
               "--expected-commit", "a" * 40, "--evidence", str(evidence)]
        passed = subprocess.run(cmd, capture_output=True, text=True)
        self.assertEqual(passed.returncode, 0)
        report = json.loads(evidence.read_text(encoding="utf-8"))
        self.assertEqual(report["source_commit"], "a" * 40)
        self.assertFalse(report["runtime_launch_verified"])
        self.assertFalse(report["notarization_verified"])
        stamp.write_text("b" * 40, encoding="utf-8")
        failed = subprocess.run(cmd, capture_output=True, text=True)
        self.assertNotEqual(failed.returncode, 0)
        report = json.loads(evidence.read_text(encoding="utf-8"))
        self.assertEqual(report["failure_category"], "source-stamp-mismatch")
        self.assertNotIn("archive_sha256", report)


if __name__ == "__main__":
    unittest.main()
