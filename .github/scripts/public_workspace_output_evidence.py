"""Verify fixed evidence for the deterministic native output fixture; no raw outputs."""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from public_workspace_output_scope import verify_environment, verified_source

HEX40=re.compile(r"[0-9a-f]{40}")
HEX64=re.compile(r"[0-9a-f]{64}")
PHASES=frozenset((
    "private-runtime","private-accessibility","private-gtk-chooser-preferences",
    "installed-app","configure-fixture","first-owned-folder-picker","in-app-deny","native-no",
    "native-yes-exact-file","native-existing-file-refusal","revoke-output-folder","verify-revoked-output-unoffered",
    "reload-interrupts-unapproved-workspace-run","verify-reloaded-output-unoffered",
    "close-owned-runtime","drain-owned-descendants","drain-owned-fixture",
))
FLAGS=frozenset((
    "private_home_cwd_verified","loopback_only_verified","private_x11_dbus_verified",
    "private_gtk_preferences_verified","owned_installed_executable_verified","single_installed_webview_verified",
    "zero_discovery_posts_verified","native_output_picker_verified","exact_renderer_deny_verified","native_no_verified",
    "native_yes_exact_bytes_verified","collision_refused_original_identity_verified","disconnect_tool_unoffered_verified",
    "reload_revoked_pending_consent_verified","neighbor_and_output_identity_verified","owned_app_exited",
    "owned_driver_exited","owned_window_manager_exited","private_subreaper_verified","owned_descendants_reaped",
))
# This strict independent field schema is finalized only after the owned
# fixture's worker-drain correction and all typed receipt fields are frozen.
DRAIN_TRUE=frozenset((
    "fixture_worker_drain_verified","listener_closed","listener_backlog_empty","serving_thread_joined","shutdown_thread_joined",
    "expected_sequence_verified","owned_app_exited",
))
DRAIN_COUNTS=frozenset((
    "worker_total","worker_started","worker_completed","worker_joined","active_workers",
    "fixture_chat_requests","fixture_observations","invalid_or_late_requests",
))
PASSED_KEYS=frozenset(("source_commit","status","stage","package_sha256","installed_exe_sha256","checks",
                       "drain","fixture_cases","observations"))

def require(ok):
    if not ok:
        raise ValueError("closed receipt refused")

def unique_pairs(pairs):
    result=dict(pairs)
    require(len(result)==len(pairs))
    return result

def strict_load(raw):
    def rejected(_):raise ValueError("non-finite receipt")
    return json.loads(raw.decode("utf-8"),object_pairs_hook=unique_pairs,parse_constant=rejected)

def ordinary_directory(path,private=False):
    s=path.lstat()
    require(stat.S_ISDIR(s.st_mode) and path.resolve(strict=True)==path)
    if private:
        require(s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700)
    return path

def open_regular(path,limit):
    # Caller uses only locally fixed paths and physical parent directories.
    require(path.parent.resolve(strict=True)==path.parent)
    before=path.lstat()
    require(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and 0<before.st_size<=limit)
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        opened=os.fstat(fd)
        identity=lambda s:(s.st_dev,s.st_ino,s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
        require(stat.S_ISREG(opened.st_mode) and identity(before)==identity(opened))
        return fd,identity(opened),identity
    except Exception:
        os.close(fd)
        raise

def read_bounded(path,limit):
    fd,before,identity=open_regular(path,limit)
    with os.fdopen(fd,"rb") as fp:
        raw=fp.read(limit+1)
        require(len(raw)==before[3] and before==identity(os.fstat(fp.fileno())))
    return raw

def file_digest(path):
    fd,before,identity=open_regular(path,512*1024*1024)
    with os.fdopen(fd,"rb") as fp:
        h=hashlib.sha256()
        for data in iter(lambda:fp.read(1<<20),b""):h.update(data)
        require(before==identity(os.fstat(fp.fileno())))
    return h.hexdigest()

def is_hex(value,regex):
    return type(value) is str and regex.fullmatch(value) is not None

def integer(value):
    return type(value) is int

def valid_drain(data):
    if (type(data) is not dict or set(data)!=DRAIN_TRUE|DRAIN_COUNTS
            or not all(data[k] is True for k in DRAIN_TRUE)
            or not all(integer(data[k]) for k in DRAIN_COUNTS)):
        return False
    return (13<=data["worker_total"]<=128
            and data["worker_total"]==data["worker_started"]==data["worker_completed"]==data["worker_joined"]
            and data["active_workers"]==data["invalid_or_late_requests"]==0 and data["fixture_chat_requests"]==13
            and data["fixture_observations"]==2)

def valid_receipt(value,rc,source,deb_digest,exe_digest):
    if (type(rc) is not int or rc!=0 or not is_hex(source,HEX40) or not is_hex(deb_digest,HEX64)
            or not is_hex(exe_digest,HEX64) or type(value) is not dict or set(value)!=PASSED_KEYS):
        return False
    checks=value["checks"]
    return (value["source_commit"]==source and value["package_sha256"]==deb_digest and value["installed_exe_sha256"]==exe_digest
            and value["status"]=="passed" and value["stage"]=="complete"
            and integer(value["fixture_cases"]) and value["fixture_cases"]==7
            and integer(value["observations"]) and value["observations"]==2
            and type(checks) is dict and set(checks)==FLAGS and all(v is True for v in checks.values())
            and valid_drain(value["drain"]))

def failure_phase(value,source):
    # Never print arbitrary fields, exception text or the received receipt.
    if (type(value) is dict and set(value)=={"source_commit","status","stage"}
            and value["source_commit"]==source and value["status"]=="failed"
            and type(value["stage"]) is str and value["stage"] in PHASES):
        return value["stage"]
    return "unclassified"

def local_package_proof(repo,temp,source):
    norm=ordinary_directory(temp/"manus-attachment-verbatim-package-proof",private=True)
    retained=strict_load(read_bounded(norm/"retained-package.json",16384))
    require(type(retained) is dict and set(retained)=={"head","platform","retained_sha256"}
            and retained["head"]==source and retained["platform"]=="Linux"
            and is_hex(retained["retained_sha256"],HEX64))
    local=ordinary_directory(repo/"native-artifacts")
    packages=[p for p in local.iterdir() if p.suffix==".deb"]
    require(len(packages)==1 and {p.name for p in local.iterdir()}=={packages[0].name,"source-commit.txt"})
    require(read_bounded(local/"source-commit.txt",128)==source.encode("ascii")+b"\n")
    deb=file_digest(packages[0])
    require(deb==retained["retained_sha256"])
    extracted=ordinary_directory(temp/"manus-deb"/"usr"/"bin")/"manus-tauri"
    installed=Path("/usr/bin/manus-tauri")
    exe=file_digest(installed)
    require(exe==file_digest(extracted))
    return deb,exe

def main(argv):
    require(len(argv)==1 and re.fullmatch(r"0|[1-9][0-9]{0,2}",argv[0]) is not None)
    rc=int(argv[0]);require(0<=rc<=255)
    repo=Path.cwd().resolve(strict=True)
    source=subprocess.check_output(["git","rev-parse","HEAD"],cwd=repo,text=True,stderr=subprocess.DEVNULL).strip()
    event=Path(os.environ["GITHUB_EVENT_PATH"])
    require(event.stat().st_size<=2_000_000 and verify_environment(strict_load(event.read_bytes()),source,os.environ)
            and verified_source())
    temp=Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    proof=temp/"manus-workspace-output-proof"
    if rc!=0:
        # Failure may precede receipt creation or leave the private runtime
        # directory for hosted runner cleanup. The only optional output is a
        # fixed reviewed stage label after strict receipt validation.
        try:
            ordinary_directory(proof,private=True)
            failure=failure_phase(strict_load(read_bounded(proof/"receipt.json",8192)),source)
        except Exception:
            failure="unclassified"
        print("FAIL: deterministic installed workspace output fixture ("+failure+").")
        return 1
    ordinary_directory(proof,private=True)
    require({p.name for p in proof.iterdir()}=={"receipt.json"})
    value=strict_load(read_bounded(proof/"receipt.json",8192))
    deb,exe=local_package_proof(repo,temp,source)
    require(valid_receipt(value,rc,source,deb,exe))
    # Fixed text and exact typed counts only. No response, desktop data,
    # path, filename, raw receipt, service log or package leaves this runner.
    print("PASS: installed Linux output chooser; deterministic local fixture, no AI inference.")
    print("PASS: seven exact scenarios; 13 POSTs, two observations, zero invalid or late requests.")
    print("PASS: owned process and descendant exit, closed listener and all registered workers drained.")
    return 0

if __name__=="__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Exception:
        print("FAIL: deterministic installed workspace proof refused.")
        sys.exit(1)
