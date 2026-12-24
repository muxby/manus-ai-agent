#!/usr/bin/env python3
"""Inspect the exact Apple Silicon distribution ZIP without extracting or running it.

This is package metadata evidence, NOT a macOS launch, compatibility, or signing test.
"""
import argparse
import hashlib
import json
import plistlib
from pathlib import Path
import re
import stat
import struct
import zipfile


class PackageCheckError(ValueError):
    """A fixed diagnostic category, never raw archive or user content."""


def require(condition, category):
    if not condition:
        raise PackageCheckError(category)


def sha256_file(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as src:
        for block in iter(lambda: src.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def version_tuple(value):
    require(isinstance(value, str) and re.fullmatch(r"[0-9]{1,5}\.[0-9]{1,3}(?:\.[0-9]{1,3})?", value),
            "invalid-minimum-version")
    parts = tuple(map(int, value.split(".")))
    parts += (0,) * (3 - len(parts))
    require(parts[0] <= 65535 and all(x <= 255 for x in parts[1:]), "invalid-minimum-version")
    return parts


def version_text(parts):
    return ".".join(map(str, parts))


def exact_member(archive, name, max_bytes, executable=False):
    matches = [m for m in archive.infolist() if m.filename == name]
    require(len(matches) == 1, "missing-or-ambiguous-bundle-member")
    member = matches[0]
    mode = member.external_attr >> 16
    require(member.create_system == 3 and stat.S_ISREG(mode) and 0 < member.file_size <= max_bytes,
            "invalid-bundle-member")
    require(not executable or bool(mode & 0o111), "binary-not-executable")
    return archive.read(member)


def macho_info(binary):
    require(len(binary) >= 32, "invalid-macho-header")
    magic, cpu, _, filetype, ncmds, sizeofcmds, _, _ = struct.unpack_from("<IIIIIIII", binary)
    # The CI lane is Apple Silicon only. Fat/universal or Intel builds require
    # a separately verified target; do not infer architecture from ZIP name.
    require(magic == 0xFEEDFACF and cpu == 0x0100000C and filetype == 2, "not-arm64-macho-executable")
    require(0 < ncmds <= 4096 and 32 + sizeofcmds <= len(binary), "invalid-macho-load-commands")
    pos, end = 32, 32 + sizeofcmds
    versions, system_dylibs, other_dylibs, signature = [], 0, 0, False
    for _ in range(ncmds):
        require(pos + 8 <= end, "invalid-macho-load-commands")
        cmd, size = struct.unpack_from("<II", binary, pos)
        require(size >= 8 and size % 8 == 0 and pos + size <= end, "invalid-macho-load-commands")
        basic_cmd = cmd & 0x7FFFFFFF
        if cmd == 0x32:  # LC_BUILD_VERSION
            require(size >= 24, "invalid-macho-build-version")
            platform, minimum, _, tools = struct.unpack_from("<IIII", binary, pos + 8)
            require(platform == 1 and size == 24 + tools * 8, "not-macos-build-version")
            versions.append((minimum >> 16, (minimum >> 8) & 255, minimum & 255))
        elif basic_cmd in (0xC, 0x18, 0x1F, 0x20, 0x23):  # dylib load families
            require(size >= 24, "invalid-macho-dylib-command")
            offset = struct.unpack_from("<I", binary, pos + 8)[0]
            require(24 <= offset < size, "invalid-macho-dylib-command")
            raw = binary[pos + offset:pos + size]
            require(b"\0" in raw, "invalid-macho-dylib-command")
            name = raw.split(b"\0", 1)[0].decode("utf-8", "strict")
            # The current app is system-framework-only. If bundled libraries
            # are added later, verify their payload/resolution before expanding
            # this gate; a runner-local or unresolved dylib is not acceptable.
            if (name.startswith(("/System/Library/Frameworks/", "/usr/lib/")) and
                    all(part not in ("", ".", "..") for part in name.split("/")[1:])):
                system_dylibs += 1
            else:
                other_dylibs += 1
        elif cmd == 0x1D:  # LC_CODE_SIGNATURE is not Developer ID/notarization proof.
            signature = True
        pos += size
    require(pos == end and len(versions) == 1, "invalid-macho-build-version")
    return versions[0], system_dylibs, other_dylibs, signature


def verify_bundle(archive_path, config, report):
    report["stage"] = "bundle-metadata"
    product = config.get("productName")
    require(isinstance(product, str) and re.fullmatch(r"[A-Za-z0-9 _-]{1,64}", product), "invalid-product-name")
    expected_min = version_tuple(config.get("bundle", {}).get("macOS", {}).get("minimumSystemVersion"))
    require(expected_min >= (11, 0, 0), "arm64-minimum-must-be-explicit")
    report["archive_sha256"] = sha256_file(archive_path)
    report["configured_minimum"] = version_text(expected_min)
    prefix = product + ".app/Contents/"
    with zipfile.ZipFile(archive_path) as archive:
        info = plistlib.loads(exact_member(archive, prefix + "Info.plist", 64 * 1024))
        require(isinstance(info, dict), "invalid-info-plist")
        require(info.get("CFBundleIdentifier") == config.get("identifier") and info.get("CFBundleName") == product and
                info.get("CFBundleShortVersionString") == config.get("version") and
                info.get("CFBundleVersion") == config.get("version") and
                info.get("CFBundleExecutable") == "manus-tauri", "bundle-identity-mismatch")
        report["bundle_identity_verified"] = True
        declared_min = version_tuple(info.get("LSMinimumSystemVersion"))
        report["plist_minimum"] = version_text(declared_min)
        report["stage"] = "macho-executable"
        binary = exact_member(archive, prefix + "MacOS/manus-tauri", 128 * 1024 * 1024, executable=True)
        report["executable_sha256"] = hashlib.sha256(binary).hexdigest()
        minimum, system_dylibs, other_dylibs, signature = macho_info(binary)
        report.update({"architecture": "arm64", "macho_minimum": version_text(minimum),
                       "system_dylib_count": system_dylibs, "other_dylib_count": other_dylibs,
                       "code_signature_load_command": signature})
        report["stage"] = "deployment-target"
        require(minimum >= (11, 0, 0) and declared_min == expected_min and declared_min >= minimum,
                "macos-minimum-mismatch")
        report["stage"] = "dynamic-dependencies"
        require(other_dylibs == 0, "non-system-dylib-requires-bundle-verification")
    report.update({"status": "passed", "stage": "complete"})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("archive", "config", "source-stamp", "expected-commit", "evidence"):
        parser.add_argument("--" + name, required=True)
    args = parser.parse_args()
    report = {"method": "nonexecuting Apple Silicon app ZIP/Info.plist/Mach-O package check",
              "status": "not-verified", "stage": "source-stamp",
              "runtime_launch_verified": False, "notarization_verified": False}
    try:
        require(re.fullmatch(r"[0-9a-f]{40}", args.expected_commit) and
                Path(args.source_stamp).read_text(encoding="utf-8").strip() == args.expected_commit,
                "source-stamp-mismatch")
        report["source_commit"] = args.expected_commit
        config = json.loads(Path(args.config).read_text(encoding="utf-8"))
        verify_bundle(args.archive, config, report)
    except PackageCheckError as error:
        report["failure_category"] = str(error)
    except (OSError, ValueError, TypeError, AttributeError, KeyError, zipfile.BadZipFile, plistlib.InvalidFileException, struct.error):
        report["failure_category"] = "invalid-or-unreadable-package"
    evidence = Path(args.evidence)
    evidence.parent.mkdir(parents=True, exist_ok=True)
    evidence.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    if report["status"] != "passed":
        raise SystemExit("macOS package not verified: " + report["failure_category"])
    print("PASS: exact packaged ARM64 app metadata and dependency check (no launch or notarization claim)")


if __name__ == "__main__":
    main()
