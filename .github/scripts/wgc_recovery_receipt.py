"""Verify the local, disposable fixture's typed results. Never export its input."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys

LABELS = [
    "installed exact packaged release executable",
    "fresh first-run screen in installed Manus WebView2",
    "all three OS caption targets visible on screen while first-run wizard is open",
    "native minimize, maximize and restore system commands changed the installed window state before Skip Setup",
    "WGC cancellation did not create an image or text",
    "WGC confirmation with no chosen window was rejected",
    "WGC read the covered target text, not the topmost decoy text",
    "Closing and reopening the native preview discarded the frame and local OCR text",
    "WGC rejected the expired grant and did not capture a similar replacement or the decoy",
    "WGC refused indistinguishable visible windows without a picker, frame or OCR",
    "Removing the duplicate restored an explicitly cancellable picker without retained data",
    "keyless Skip Setup -> Settings -> AI Models -> visible Ollama discovery",
    "real empty-host Ollama discovery failure reported without key",
    "Manage Endpoints opens working editor and saves local access point without key",
    "native Close exited installed process"
]

def require(ok):
    if not ok:
        raise ValueError("fixed receipt validation failed")

def checked(r, source, installer_hash, standalone_hash, payload_hash):
    require(isinstance(r, dict) and "failure" not in r)
    require(bool(re.fullmatch(r"[0-9a-f]{40}", source)) and r.get("source_commit") == source)
    require(r.get("status") == "passed" and r.get("runner") == "Windows")
    require(r.get("capture_status") == "passed" and r.get("passed") == LABELS)
    require(type(r.get("capture_windows_build")) is int and r["capture_windows_build"] >= 26100)
    require(type(r.get("installer_exit_code")) is int and r["installer_exit_code"] == 0)
    require(type(r.get("capture_fixture_exit_count")) is int and r["capture_fixture_exit_count"] == 4)
    require(r.get("capture_reopened_without_data") is True)
    for key, value in (("installer_sha256", installer_hash), ("standalone_executable_sha256", standalone_hash),
                       ("expected_nsis_executable_sha256", payload_hash), ("installed_executable_sha256", payload_hash)):
        require(isinstance(r.get(key), str) and re.fullmatch(r"[0-9a-fA-F]{64}", r[key]) and r[key].lower() == value)
    def booleans(obj, keys):
        require(isinstance(obj, dict) and all(obj.get(k) is True for k in keys.split()))
    booleans(r.get("capture_frame"), "image_seen sharing_stopped")
    booleans(r.get("capture_stale"), "foreground_before_close target_exited foreground_after_close replacement_distinct_process replacement_same_bounds replacement_covered foreground_after_replacement")
    booleans(r.get("capture_ambiguous_catalog"), "foreground distinct_process same_bounds covered refused_without_dialog recovery_cancelled")
    ocr = r.get("capture_ocr")
    booleans(ocr, "button_invoked output_seen target_marker")
    require(ocr.get("decoy_marker") is False and ocr.get("status") == "text-read-locally")
    for key in ("value_pattern", "output_read_only", "value_nonempty", "text_pattern", "text_nonempty"):
        require(type(ocr.get(key)) is bool)
    require(not ocr["value_pattern"] or ocr["output_read_only"])
    require((ocr.get("value_pattern") is True and ocr.get("output_read_only") is True and ocr.get("value_nonempty") is True)
            or (ocr.get("text_pattern") is True and ocr.get("text_nonempty") is True))

def unique(items):
    d = dict(items)
    require(len(d) == len(items))
    return d

def main():
    root = Path("src-tauri/target/release")
    packs = list((root / "bundle/nsis").glob("*.exe"))
    require(len(packs) == 1 and packs[0].is_file())
    sha = lambda data: hashlib.sha256(data).hexdigest()
    exe = (root / "manus-tauri.exe").read_bytes()
    old, new = b"__TAURI_BUNDLE_TYPE_VAR_UNK", b"__TAURI_BUNDLE_TYPE_VAR_NSS"
    require(exe.count(old) == 1)
    receipt = Path("native-smoke-evidence/windows-startup.json")
    require(receipt.is_file() and 0 < receipt.stat().st_size <= 262144)
    # Windows PowerShell emits a UTF-8 BOM. Never print input, even on schema failure.
    r = json.loads(receipt.read_text(encoding="utf-8-sig"), object_pairs_hook=unique)
    checked(r, os.environ["MANUS_PUBLIC_OPEN_VERIFIED_SHA"], sha(packs[0].read_bytes()),
            sha(exe), sha(exe.replace(old, new, 1)))

if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("FAIL: local Windows WGC receipt.", file=sys.stderr)
        sys.exit(1)
    print("PASS: installed Windows WGC receipt (15 checks; 4 owned fixture processes exited).")
