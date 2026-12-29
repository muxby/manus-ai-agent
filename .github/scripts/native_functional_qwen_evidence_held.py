"""Pure bounded projection for held native *functional* smoke only.

Not the historical native daily gate and not strict UI visibility or Enigo.
No application launch, input, package, provider, network, or source writes.
"""
import ast
import hashlib
import json
import os
import pwd
import grp
import stat
import tempfile
import subprocess
from pathlib import Path
import re
import sys

BASE = "a3187428c35e1f9eb601aadaea56d7b5d8749cc1"
MODEL = {"name": "qwen2.5:1.5b",
         "digest": "65ec06548149b04c096a120e4a6da9d4017ea809c91734ea5631e89f96ddc57b",
         "runtime": "0.11.10"}
CASES = {"direct": 1, "team0": 1, "team1": 3, "team2": 4, "stop": 1}
# Outer receipt collection stays hard inactive until a reviewed activation.
ACTIVATION = {"app_user":"manus-smoke-qwen-42137","app_uid":42137,"app_gid":42137,"supervisor_sha256":"e7d964b7130584cef14240ae5201457a6201f8c07eeecafa850127821e2c9f47","scope_pin_kind":"owner-open-workflow-literal-blob-and-sha256"}
HISTORICAL = {"strict_deny": "pr208-failed-offscreen", "explicit_latest": "held-not-run",
              "named_read": "held-not-run", "enigo": "unverified",
              "strict_visibility": "not-claimed", "atomic_dispatch": "not-claimed"}
PASS_KEYS = {"case", "scope", "stage", "semantic", "display", "expected_posts",
             "completed_posts", "http_records", "terminal_attempt_one", "cleanup",
             "historical", "status", "source", "runtime", "model", "app_identity"}
REQUIRED_PACKAGES = {"webkit2gtk-driver", "libwebkit2gtk-4.1-0", "libjavascriptcoregtk-4.1-0",
                     "python3-selenium", "python3"}


def count(v, n):
    return type(v) is int and v == n


def sha(v, n=64):
    return type(v) is str and re.fullmatch(r"[0-9a-f]{" + str(n) + "}", v) is not None


def version(v):
    return type(v) is str and re.fullmatch(r"[A-Za-z0-9.+:~_-]{1,128}", v) is not None


def valid_runtime(v, *, complete=True):
    keys = {"packages", "driver_sha256", "python_sha256", "python_version",
            "selenium_version", "selenium_module_sha256", "runner_os_release_sha256"}
    if type(v) is not dict or (set(v) != (keys | {"loaded_webkit_sha256"})
            and (complete or set(v) != keys)):
        return False
    packages = v["packages"]
    loaded = v.get("loaded_webkit_sha256", [])
    if (type(packages) is not dict or not REQUIRED_PACKAGES <= set(packages) or not 5 <= len(packages) <= 8
            or any(type(k) is not str or not re.fullmatch(r"(?:webkit2gtk-driver|libwebkit2gtk-4\.1-0|libjavascriptcoregtk-4\.1-0|python3(?:-selenium|(?:\.[0-9]+)?(?:-minimal)?)?)(?::amd64)?", k)
                   for k in packages)
            or type(loaded) is not list or not (1 if complete else 0) <= len(loaded) <= 8
            or not all(sha(x) for x in loaded) or len(set(loaded)) != len(loaded)
            or not all(sha(v[k]) for k in ("driver_sha256", "python_sha256", "selenium_module_sha256", "runner_os_release_sha256"))
            or not all(version(v[k]) for k in ("python_version", "selenium_version"))):
        return False
    return all(type(p) is dict and set(p) == {"version", "architecture", "inventory_sha256", "entries"}
               and version(p["version"]) and p["architecture"] in ("amd64", "all")
               and sha(p["inventory_sha256"]) and type(p["entries"]) is int and 0 < p["entries"] <= 10000
               for p in packages.values())


def valid_source(v):
    return (type(v) is dict and set(v) == {"product_base", "diagnostic_head", "deb_sha256",
                                         "installed_exe_sha256", "compiled_acl_sha256", "compiled_schema_sha256"}
            and v["product_base"] == BASE and sha(v["diagnostic_head"], 40)
            and v["diagnostic_head"] != BASE
            and all(sha(v[k]) for k in ("deb_sha256", "installed_exe_sha256",
                                        "compiled_acl_sha256", "compiled_schema_sha256")))


def valid_app_identity(v):
    return (type(v) is dict and set(v) == {"uid", "gid", "dedicated_non_elevated",
                                          "supplementary_groups_empty", "capabilities_zero", "no_new_privs"}
            and type(v["uid"]) is int and type(v["gid"]) is int
            and 1000 <= v["uid"] <= 60000 and 1000 <= v["gid"] <= 60000
            and all(v[k] is True for k in ("dedicated_non_elevated", "supplementary_groups_empty",
                                          "capabilities_zero", "no_new_privs")))


def valid_report(v, case):
    if case not in CASES or type(v) is not dict or set(v) != PASS_KEYS:
        return False
    display = ("no-final-expected",) if case == "stop" else ("not-observed", "center-display-observed")
    return (v["case"] == case and v["scope"] == "owned-native-functional-only"
            and v["stage"] == "close" and v["status"] == "functional-semantic-pass"
            and v["semantic"] == ("cancelled-exact" if case == "stop" else "completed-exact")
            and v["display"] in display and v["terminal_attempt_one"] is True
            and all(count(v[k], CASES[case]) for k in ("expected_posts", "completed_posts", "http_records"))
            and v["historical"] == HISTORICAL and v["model"] == MODEL
            and type(v["cleanup"]) is dict and set(v["cleanup"]) == {"driver", "app", "services", "logs"}
            and all(x is True for x in v["cleanup"].values())
            and valid_source(v["source"]) and valid_runtime(v["runtime"]) and valid_app_identity(v["app_identity"]))


def load_report(path):
    require = path.is_file() and not path.is_symlink() and path.stat().st_size <= 65536
    if not require:
        raise ValueError("report scope")
    return json.loads(path.read_bytes())


STAGES = {"prepare", "runtime-identity", "native-start", "setup", "submit",
          "stop-proposal", "stop-dispatch", "await-semantic", "optional-display", "close"}
FAILURES = {"RuntimeError", "TimeoutError", "OSError", "ValueError", "WebDriverException",
            "StaleElementReferenceException", "TimeoutException", "NoSuchElementException", "Other"}
DISPLAY = {"not-observed", "center-display-observed", "display-mismatch",
           "read-unqualified", "no-final-expected"}
CLEANUP = {"driver", "app", "services", "logs"}
START_KEYS = {"case", "head", "namespaces", "tools", "receipt_root_identity", "case_dir_identity", "app_case_identity", "app_uid", "app_gid"}
NAMESPACE_KEYS = {"case", "head", "outer_start_sha256", "private_pid", "private_net", "private_mount",
                  "pid1_private_proc", "initial_empty", "loopback_only", "child_reaped", "child_rc",
                  "receipt_root_identity", "case_dir_identity", "app_case_identity", "dedicated_account_validated", "setpriv_invoked",
                  "descendants_zero", "listeners_zero", "clean_before_namespace_exit"}
OUTER_KEYS = {"case", "head", "outer_start_sha256", "wait_returned", "rc",
              "receipt_root_identity", "case_dir_identity",
              "outer_namespace_unchanged", "tools_unchanged"}


def nullable_count(v):
    return v is None or type(v) is int and 0 <= v <= 1000


def valid_partial(v, case):
    required = PASS_KEYS - {"source", "runtime", "model"}
    if (type(v) is not dict or not required <= set(v) <= PASS_KEYS | {"failure"}
            or v["case"] != case or v["scope"] != "owned-native-functional-only"
            or v["stage"] not in STAGES or v["status"] not in ("failed", "functional-semantic-pass")
            or v["semantic"] not in ("not-run", "completed-exact", "cancelled-exact")
            or v["display"] not in DISPLAY or not count(v["expected_posts"], CASES[case])
            or not all(nullable_count(v[k]) for k in ("completed_posts", "http_records"))
            or type(v["terminal_attempt_one"]) is not bool
            or type(v["cleanup"]) is not dict or set(v["cleanup"]) != CLEANUP
            or not all(type(x) is bool for x in v["cleanup"].values()) or v["historical"] != HISTORICAL):
        return False
    return (("failure" not in v or v["failure"] in FAILURES)
            and ("source" not in v or valid_source(v["source"]))
            and ("runtime" not in v or valid_runtime(v["runtime"], complete=False))
            and ("model" not in v or v["model"] == MODEL)
            and valid_app_identity(v["app_identity"]))


def bytes_sha(path):
    if not path.is_file() or path.is_symlink() or path.stat().st_size > 65536:
        raise ValueError("bounded receipt")
    return hashlib.sha256(path.read_bytes()).hexdigest()


def namespace_values():
    values = {kind: os.readlink("/proc/self/ns/" + kind) for kind in ("pid", "net", "mnt")}
    if not valid_namespace_values(values):
        raise ValueError("namespace identity")
    return values


def valid_namespace_values(values):
    return type(values) is dict and set(values) == {"pid", "net", "mnt"} and all(
        type(v) is str and re.fullmatch(k + r":\[[1-9][0-9]{0,19}\]", v) for k, v in values.items())


def local_command(*args):
    v = subprocess.check_output(list(args), stderr=subprocess.DEVNULL, timeout=5)
    if len(v) > 4096:
        raise ValueError("transport identity")
    return v.decode("ascii")


def transport_tools():
    # Observe exact actual launcher binaries, not a mutable package
    # recommendation. Outer prospective shell uses these same absolute paths.
    out = {}
    for name, package in (("timeout", "coreutils"), ("unshare", "util-linux"), ("setpriv", "util-linux")):
        p = Path("/usr/bin") / name
        real = p.resolve(strict=True)
        owner = local_command("dpkg-query", "-S", str(real)).strip().split(": ", 1)
        if len(owner) != 2 or owner[0].split(":")[0] != package or owner[1] != str(real):
            raise ValueError("transport ownership")
        state, ver, arch = local_command("dpkg-query", "-W", "-f=${Status}\\t${Version}\\t${Architecture}\\n", package).strip().split("\t")
        banner = local_command(str(real), "--version").splitlines()[0]
        native_ver = banner.split()[-1]
        if (state != "install ok installed" or arch != "amd64" or not version(ver)
                or not version(native_ver) or not real.is_file() or real.stat().st_size > 16 * 1024 * 1024):
            raise ValueError("transport provenance")
        out[name] = {"package": package, "package_version": ver, "version": native_ver,
                     "sha256": hashlib.sha256(real.read_bytes()).hexdigest()}
    return out


def valid_tools(v):
    return type(v) is dict and set(v) == {"timeout", "unshare", "setpriv"} and all(
        type(v[k]) is dict and set(v[k]) == {"package", "package_version", "version", "sha256"}
        and v[k]["package"] == pkg and version(v[k]["package_version"]) and version(v[k]["version"])
        and sha(v[k]["sha256"]) for k, pkg in (("timeout", "coreutils"), ("unshare", "util-linux"), ("setpriv", "util-linux")))


# Root-owned receipt storage is physically separate from the app-owned
# synthetic fixture directory. Its distinct dedicated app UID/GID has no
# access to runner-group receipt files and cannot create/replace them.
ROOT_NAME = r"manus-functional-smoke-[a-zA-Z0-9_]{8,32}"
META_KEYS = {"head", "runner_uid", "runner_gid", "app_user", "app_uid", "app_gid", "staging_identity",
             "staging_run_id", "staged_runner_identity", "staged_runner_blob_sha1", "staged_runner_sha256",
             "identity", "projector_sha256", "supervisor_sha256", "scope_sha256"}
STAGE_PARENT = Path("/var/lib")
STAGE_PREFIX = "manus-functional-native-stage-"
RUNNER_PATH = ".github/scripts/native_functional_qwen_smoke_held.py"
STAGED_RUNNER = "runner.py"


def identity(st):
    return {"dev": st.st_dev, "ino": st.st_ino}


def valid_identity(v):
    return type(v) is dict and set(v) == {"dev", "ino"} and all(
        type(v[k]) is int and 0 <= v[k] <= 2**64 - 1 for k in v) and v["ino"] > 0


def same_entry(fd, name, opened):
    return identity(os.stat(name, dir_fd=fd, follow_symlinks=False)) == identity(opened)


def verify_dir(st, gid, mode=0o750):
    if not (stat.S_ISDIR(st.st_mode) and st.st_uid == 0
            and st.st_gid == gid and stat.S_IMODE(st.st_mode) == mode):
        raise ValueError("root receipt dir ownership")


def open_run():
    fd = os.open("/run", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    st = os.fstat(fd)
    if st.st_uid != 0 or stat.S_IMODE(st.st_mode) & 0o022 or not stat.S_ISDIR(st.st_mode):
        os.close(fd)
        raise ValueError("receipt parent")
    return fd


def read_secure(fd, name, gid, limit=65536):
    pfd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=fd)
    try:
        before = os.fstat(pfd)
        if (not stat.S_ISREG(before.st_mode) or before.st_uid != 0 or before.st_gid != gid
                or stat.S_IMODE(before.st_mode) != 0o640 or before.st_nlink != 1
                or not 0 < before.st_size <= limit or not same_entry(fd, name, before)):
            raise ValueError("root receipt file identity")
        with os.fdopen(pfd, "rb", closefd=False) as h:
            raw = h.read(limit + 1)
        after = os.fstat(pfd)
        if (len(raw) != before.st_size or identity(after) != identity(before)
                or after.st_size != before.st_size or after.st_mtime_ns != before.st_mtime_ns
                or not same_entry(fd, name, after)):
            raise ValueError("root receipt changed")
        return raw
    finally:
        os.close(pfd)


def write_secure(fd, name, gid, raw):
    if os.geteuid() != 0 or not isinstance(raw, bytes) or not 0 < len(raw) <= 128 * 1024:
        raise ValueError("root receipt write scope")
    pfd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                 0o640, dir_fd=fd)
    try:
        os.fchown(pfd, 0, gid)
        os.fchmod(pfd, 0o640)
        with os.fdopen(pfd, "wb", closefd=False) as h:
            h.write(raw)
            h.flush()
            os.fsync(h.fileno())
        st = os.fstat(pfd)
        if (st.st_uid != 0 or st.st_gid != gid or stat.S_IMODE(st.st_mode) != 0o640
                or not stat.S_ISREG(st.st_mode) or st.st_nlink != 1
                or st.st_size != len(raw) or not same_entry(fd, name, st)):
            raise ValueError("root receipt write identity")
    finally:
        os.close(pfd)


def encode_receipt(value):
    raw = (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode()
    if not 0 < len(raw) <= 16384:
        raise ValueError("root receipt size")
    return raw


class Receipts:
    def __init__(self, root, head):
        self.runfd = self.rootfd = None
        self.root = Path(root)
        if self.root.parent != Path("/run") or not re.fullmatch(ROOT_NAME, self.root.name) or not sha(head, 40):
            raise ValueError("root receipt path")
        try:
            self.runfd = open_run()
            self.rootfd = os.open(self.root.name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW,
                                  dir_fd=self.runfd)
            st = os.fstat(self.rootfd)
            self.gid = st.st_gid
            verify_dir(st, self.gid)
            self.root_identity = identity(st)
            if not same_entry(self.runfd, self.root.name, st):
                raise ValueError("root receipt replaced")
            # Post-bootstrap receipt tool itself must be the exact physically
            # root-owned projector copy, not a runner-user checkout alias.
            if (Path(__file__) != self.root / "projector.py"
                    or identity(Path(__file__).lstat()) != identity(os.stat("projector.py", dir_fd=self.rootfd, follow_symlinks=False))):
                raise ValueError("receipt projector path")
            self.meta = json.loads(read_secure(self.rootfd, "root-meta.json", self.gid))
            m = self.meta
            if (type(m) is not dict or set(m) != META_KEYS or m["head"] != head
                    or type(m["runner_uid"]) is not int or m["runner_uid"] <= 0
                    or m["runner_gid"] != self.gid or m["identity"] != self.root_identity
                    or type(m["app_user"]) is not str or not re.fullmatch(r"manus-smoke-[a-z0-9][a-z0-9-]{3,23}", m["app_user"])
                    or type(m["app_uid"]) is not int or type(m["app_gid"]) is not int
                    or not 1000 <= m["app_uid"] <= 60000 or not 1000 <= m["app_gid"] <= 60000
                    or m["app_uid"] == m["runner_uid"] or m["app_gid"] == m["runner_gid"]
                    or not valid_identity(m["staging_identity"]) or not valid_identity(m["staged_runner_identity"])
                    or not valid_run_id(m["staging_run_id"]) or not sha(m["staged_runner_blob_sha1"],40)
                    or not sha(m["staged_runner_sha256"])
                    or not sha(m["projector_sha256"]) or not sha(m["supervisor_sha256"]) or not sha(m["scope_sha256"])
                    or (os.geteuid() != 0 and (os.geteuid() != m["runner_uid"] or os.getegid() != self.gid))):
                raise ValueError("root receipt metadata")
            # The root-owned copies, not an app-user-mutable checkout file,
            # are the only post-launch receipt tools.
            for name, key in (("projector.py", "projector_sha256"), ("supervisor.py", "supervisor_sha256"), ("scope.py", "scope_sha256")):
                if hashlib.sha256(read_secure(self.rootfd, name, self.gid, 128*1024)).hexdigest() != m[key]:
                    raise ValueError("root receipt code identity")
            self.check_root()
        except BaseException:
            self.close()
            raise

    def close(self):
        for attr in ("rootfd", "runfd"):
            fd = getattr(self, attr, None)
            if fd is not None:
                os.close(fd)
                setattr(self, attr, None)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def check_root(self):
        st = os.fstat(self.rootfd)
        verify_dir(st, self.gid)
        if identity(st) != self.root_identity or not same_entry(self.runfd, self.root.name, st):
            raise ValueError("root receipt path changed")

    def open_case(self, case, create=False):
        self.check_root()
        if case not in CASES:
            raise ValueError("case receipt name")
        if create:
            if os.geteuid() != 0:
                raise ValueError("root receipt create")
            # No reuse, no precreated case directory, relative root-owned path.
            os.mkdir(case, 0o750, dir_fd=self.rootfd)
            os.chown(case, 0, self.gid, dir_fd=self.rootfd, follow_symlinks=False)
            os.chmod(case, 0o750, dir_fd=self.rootfd)
        fd = os.open(case, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=self.rootfd)
        try:
            st = os.fstat(fd)
            verify_dir(st, self.gid)
            if not same_entry(self.rootfd, case, st):
                raise ValueError("case receipt replaced")
            return fd, identity(st)
        except BaseException:
            os.close(fd)
            raise

    def check_case(self, case, fd, expected):
        self.check_root()
        st = os.fstat(fd)
        verify_dir(st, self.gid)
        if identity(st) != expected or not same_entry(self.rootfd, case, st):
            raise ValueError("case receipt path changed")


def dedicated_account(name, expected_uid, expected_gid, runner_uid, runner_gid):
    """Require a future reviewed, disposable, locked, non-elevated account.
    Never create or modify an account here. Check only the explicitly named
    synthetic account. The separate setpriv/actual-child checks are required.
    """
    if (os.geteuid() != 0 or type(name) is not str
            or not re.fullmatch(r"manus-smoke-[a-z0-9][a-z0-9-]{3,23}", name)
            or type(expected_uid) is not int or type(expected_gid) is not int
            or not 1000 <= expected_uid <= 60000 or not 1000 <= expected_gid <= 60000
            or expected_uid == runner_uid or expected_gid == runner_gid):
        raise ValueError("dedicated app account identity")
    account = pwd.getpwnam(name)
    primary = grp.getgrgid(expected_gid)
    if (account.pw_uid != expected_uid or account.pw_gid != expected_gid
            or primary.gr_name != name or any(x != name for x in primary.gr_mem)
            or set(os.getgrouplist(name, expected_gid)) != {expected_gid}
            or account.pw_shell not in ("/usr/sbin/nologin", "/bin/false")
            or account.pw_dir != "/nonexistent"):
        raise ValueError("dedicated app account group/login")
    # Exact generated account only; require locked password, never output
    # any password/shadow field. Unknown/nameservice policy refuses.
    info = subprocess.check_output(["/usr/bin/getent", "shadow", name],
                                   stderr=subprocess.DEVNULL, timeout=5)
    if len(info) > 1024:
        raise ValueError("dedicated account shadow")
    rows = info.decode("ascii").splitlines()
    fields = rows[0].split(":") if len(rows) == 1 else []
    if len(fields) != 9 or fields[0] != name or not fields[1].startswith(("!", "*")):
        raise ValueError("dedicated account not locked")
    # Root's policy query must explicitly deny this generated user. Merely
    # seeing runuser or a nonzero sudo exit does not establish no elevation.
    policy = subprocess.run(["/usr/bin/sudo", "-n", "-l", "-U", name],
                            env={**os.environ, "LC_ALL": "C"}, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, timeout=5)
    if len(policy.stdout) > 4096:
        raise ValueError("dedicated sudo policy")
    denial = policy.stdout.decode("ascii").strip()
    if policy.returncode != 1 or re.fullmatch(
            r"(?:sudo: )?User " + re.escape(name) + r" is not allowed to run sudo on [A-Za-z0-9_.-]+\.?",
            denial) is None:
        raise ValueError("dedicated sudo policy not explicitly denied")
    return account


def valid_run_id(value):
    return type(value) is str and re.fullmatch(r"[1-9][0-9]{0,19}", value) is not None


def exact_stage_path(run_id):
    if not valid_run_id(run_id):
        raise ValueError("stage run identity")
    return STAGE_PARENT / (STAGE_PREFIX + run_id)


def open_stage_parent():
    # The child never depends on traversing GitHub's runner home/checkout.
    # Require physical root-owned searchable, non-writable ancestors and a
    # fixed local disk filesystem; refuse unsupported hosted layouts.
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    fd = os.open("/", flags)
    try:
        def check(st):
            if (not stat.S_ISDIR(st.st_mode) or st.st_uid != 0 or st.st_gid != 0
                    or stat.S_IMODE(st.st_mode) & 0o022 or not st.st_mode & 0o001):
                raise ValueError("stage parent ownership")
        for name in ("var", "lib"):
            check(os.fstat(fd))
            child = os.open(name, flags, dir_fd=fd)
            try:
                st = os.fstat(child)
                check(st)
                if not same_entry(fd,name,st):
                    raise ValueError("stage parent replaced")
            except BaseException:
                os.close(child)
                raise
            os.close(fd)
            fd = child
        st = os.fstat(fd)
        if STAGE_PARENT.resolve(strict=True) != STAGE_PARENT or identity(STAGE_PARENT.lstat()) != identity(st):
            raise ValueError("stage parent physical identity")
        fstype = subprocess.check_output(["/usr/bin/findmnt","--noheadings","--output","FSTYPE",
                                           "--target",str(STAGE_PARENT)],stderr=subprocess.DEVNULL,timeout=5)
        if fstype.strip() not in (b"ext4",b"xfs",b"btrfs") or len(fstype)>64:
            raise ValueError("stage parent disk filesystem")
        return fd
    except BaseException:
        os.close(fd)
        raise


def verify_stage_stat(st, gid):
    if (not stat.S_ISDIR(st.st_mode) or st.st_uid != 0 or st.st_gid != gid
            or stat.S_IMODE(st.st_mode) != 0o750):
        raise ValueError("staging ownership")


def open_staging(path, meta=None):
    p = Path(path)
    if p.parent != STAGE_PARENT or not p.name.startswith(STAGE_PREFIX):
        raise ValueError("staging path")
    run_id = p.name[len(STAGE_PREFIX):]
    if p != exact_stage_path(run_id) or p.resolve(strict=True) != p:
        raise ValueError("staging exact physical path")
    gid = ACTIVATION.get("app_gid") if meta is None else meta["app_gid"]
    if type(gid) is not int or not 1000 <= gid <= 60000:
        raise ValueError("staging group")
    parent = open_stage_parent()
    fd = None
    try:
        fd = os.open(p.name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
        st = os.fstat(fd)
        verify_stage_stat(st,gid)
        if (not same_entry(parent,p.name,st) or identity(p.lstat()) != identity(st)
                or (meta is not None and (meta["staging_identity"] != identity(st)
                                            or meta["staging_run_id"] != run_id))):
            raise ValueError("staging physical identity")
        return fd, identity(st)
    except BaseException:
        if fd is not None: os.close(fd)
        raise
    finally:
        os.close(parent)


def read_staged_runner(fd,gid):
    pfd = os.open(STAGED_RUNNER,os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,dir_fd=fd)
    try:
        st=os.fstat(pfd)
        if (not stat.S_ISREG(st.st_mode) or st.st_uid!=0 or st.st_gid!=gid
                or stat.S_IMODE(st.st_mode)!=0o440 or st.st_nlink!=1
                or not 0<st.st_size<=128*1024 or not same_entry(fd,STAGED_RUNNER,st)):
            raise ValueError("staged runner identity")
        with os.fdopen(pfd,"rb",closefd=False) as source: raw=source.read(128*1024+1)
        after=os.fstat(pfd)
        if (len(raw)!=st.st_size or identity(after)!=identity(st) or after.st_size!=st.st_size
                or after.st_mtime_ns!=st.st_mtime_ns or not same_entry(fd,STAGED_RUNNER,after)):
            raise ValueError("staged runner changed")
        return raw,identity(st)
    finally:
        os.close(pfd)


def git_blob(raw):
    return hashlib.sha1(b"blob "+str(len(raw)).encode("ascii")+b"\0"+raw).hexdigest()


def write_staged_runner(fd,gid,raw):
    if os.geteuid()!=0 or not 0<len(raw)<=128*1024:
        raise ValueError("staged runner write")
    pfd=os.open(STAGED_RUNNER,os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,0o440,dir_fd=fd)
    try:
        os.fchown(pfd,0,gid)
        os.fchmod(pfd,0o440)
        with os.fdopen(pfd,"wb",closefd=False) as target:
            target.write(raw)
            target.flush()
            os.fsync(target.fileno())
        st=os.fstat(pfd)
        if (not stat.S_ISREG(st.st_mode) or st.st_uid!=0 or st.st_gid!=gid
                or stat.S_IMODE(st.st_mode)!=0o440 or st.st_nlink!=1
                or st.st_size!=len(raw) or not same_entry(fd,STAGED_RUNNER,st)):
            raise ValueError("staged runner write identity")
    finally:
        os.close(pfd)
    actual,runner_id=read_staged_runner(fd,gid)
    if actual!=raw:
        raise ValueError("staged runner write digest")
    return runner_id


def create_stage(repo,head,run_id,scope_blob,scope_sha):
    if os.geteuid()!=0 or type(ACTIVATION) is not dict:
        raise ValueError("stage create authority")
    stage=exact_stage_path(run_id)
    gid=ACTIVATION.get("app_gid")
    if type(gid) is not int or not 1000<=gid<=60000:
        raise ValueError("stage create group")
    # Same existing actual HEAD + scope literal/source gates. No guessed
    # runner digest; the immutable scope pins its exact Git blob.
    _,_,_,runner=verified_scope_bootstrap(repo,head,scope_blob,scope_sha)
    # The numeric future group must not belong to an existing identity,
    # including no-record lookup failures. Check only this fixed account.
    name=ACTIVATION.get("app_user")
    uid=ACTIVATION.get("app_uid")
    if type(name) is not str or type(uid) is not int:
        raise ValueError("stage generated account")
    for database,key in (("passwd",name),("passwd",str(uid)),("group",name),("group",str(gid))):
        lookup=subprocess.run(["/usr/bin/getent",database,key],stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL,timeout=5)
        if lookup.returncode!=2 or lookup.stdout!=b"":
            raise ValueError("stage generated account not absent")
    parent=open_stage_parent()
    fd=None
    try:
        os.mkdir(stage.name,0o750,dir_fd=parent) # exclusive, never reuse
        os.chown(stage.name,0,gid,dir_fd=parent,follow_symlinks=False)
        fd=os.open(stage.name,os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW,dir_fd=parent)
        os.fchmod(fd,0o750)
        st=os.fstat(fd)
        verify_stage_stat(st,gid)
        if not same_entry(parent,stage.name,st) or identity(stage.lstat())!=identity(st):
            raise ValueError("stage created identity")
        write_staged_runner(fd,gid,runner)
        if not same_entry(parent,stage.name,st) or identity(stage.lstat())!=identity(st):
            raise ValueError("stage created identity changed")
        print(str(st.st_dev)+":"+str(st.st_ino))
    finally:
        if fd is not None:os.close(fd)
        os.close(parent)


def verify_prepared_stage(repo,head,run_id,stage_id,scope_blob,scope_sha):
    if os.geteuid()!=0 or not re.fullmatch(r"[0-9]+:[1-9][0-9]*",stage_id):
        raise ValueError("prepared stage identity")
    path=exact_stage_path(run_id)
    _,_,_,runner=verified_scope_bootstrap(repo,head,scope_blob,scope_sha)
    fd,sid=open_staging(path)
    try:
        raw,_=read_staged_runner(fd,ACTIVATION["app_gid"])
        if raw!=runner or str(sid["dev"])+":"+str(sid["ino"])!=stage_id:
            raise ValueError("prepared runner source identity")
    finally:
        os.close(fd)


def app_dir_ok(st, meta):
    return (stat.S_ISDIR(st.st_mode) and st.st_uid == meta["app_uid"]
            and st.st_gid == meta["app_gid"] and stat.S_IMODE(st.st_mode) == 0o700)


def create_app_case(staging, case, meta):
    if os.geteuid() != 0 or case not in CASES:
        raise ValueError("app fixture create scope")
    wfd, _ = open_staging(staging, meta)
    cfd = None
    try:
        name = "functional-" + case
        os.mkdir(name, 0o700, dir_fd=wfd)
        os.chown(name, meta["app_uid"], meta["app_gid"], dir_fd=wfd, follow_symlinks=False)
        cfd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=wfd)
        st = os.fstat(cfd)
        if not app_dir_ok(st, meta) or not same_entry(wfd, name, st):
            raise ValueError("app case directory identity")
        for child in ("home", "xdg", "tmp"):
            os.mkdir(child, 0o700, dir_fd=cfd)
            os.chown(child, meta["app_uid"], meta["app_gid"], dir_fd=cfd, follow_symlinks=False)
            d = os.stat(child, dir_fd=cfd, follow_symlinks=False)
            if not app_dir_ok(d, meta):
                raise ValueError("app case subdir identity")
        if not same_entry(wfd, name, st):
            raise ValueError("app case directory replaced")
        return identity(st)
    finally:
        if cfd is not None:
            os.close(cfd)
        os.close(wfd)


def secure_app_report(staging, case, meta, expected_dir):
    # Only the exact generated fixture directory/file, after its namespace
    # returned. No arbitrary root read, no follow of app-supplied symlink,
    # no provider logs, no personal data.
    wfd, _ = open_staging(staging, meta)
    cfd = pfd = None
    name = "functional-" + case
    try:
        cfd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=wfd)
        d = os.fstat(cfd)
        if not app_dir_ok(d, meta) or identity(d) != expected_dir or not same_entry(wfd, name, d):
            raise ValueError("app report directory identity")
        basename = "functional-report.json"
        expected = os.stat(basename, dir_fd=cfd, follow_symlinks=False)
        if (not stat.S_ISREG(expected.st_mode) or expected.st_uid != meta["app_uid"]
                or expected.st_gid != meta["app_gid"] or stat.S_IMODE(expected.st_mode) != 0o600
                or expected.st_nlink != 1 or not 0 < expected.st_size <= 65536):
            raise ValueError("app report path refused")
        pfd = os.open(basename, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=cfd)
        st = os.fstat(pfd)
        if (not stat.S_ISREG(st.st_mode) or st.st_uid != meta["app_uid"] or st.st_gid != meta["app_gid"]
                or stat.S_IMODE(st.st_mode) != 0o600 or st.st_nlink != 1 or identity(st) != identity(expected)
                or not 0 < st.st_size <= 65536 or not same_entry(cfd, basename, st)):
            raise ValueError("app report file identity")
        with os.fdopen(pfd, "rb", closefd=False) as h:
            raw = h.read(65537)
        after = os.fstat(pfd)
        if (len(raw) != st.st_size or identity(after) != identity(st)
                or after.st_size != st.st_size or after.st_mtime_ns != st.st_mtime_ns
                or not same_entry(cfd, "functional-report.json", after) or not same_entry(wfd, name, d)):
            raise ValueError("app report changed during read")
        return raw
    finally:
        for fd in (pfd, cfd, wfd):
            if fd is not None:
                os.close(fd)


def verified_scope_bootstrap(repo, head, scope_blob, scope_sha):
    # The owner-first workflow carries the literal expected scope pair;
    # source-pinned launcher and prep pass it without embedding their own
    # cyclic literal. Independently cross-check the actual physical and
    # HEAD Git objects before copying any privileged fixture code.
    if not sha(head,40) or not sha(scope_blob,40) or not sha(scope_sha):
        raise ValueError("literal scope identity")
    repo=Path(repo).resolve(strict=True)
    env={"PATH":"/usr/bin:/bin","HOME":"/nonexistent","LC_ALL":"C.UTF-8",
         "GIT_CONFIG_NOSYSTEM":"1","GIT_CONFIG_GLOBAL":"/dev/null","GIT_OPTIONAL_LOCKS":"0"}
    def git(*args,limit=128*1024):
        raw=subprocess.check_output(["/usr/bin/git","-C",str(repo),"-c","safe.directory="+str(repo),
                                     "-c","core.fsmonitor=false",*args],env=env,stderr=subprocess.DEVNULL,timeout=15)
        if not 0<len(raw)<=limit:
            raise ValueError("root source object size")
        return raw
    def git_blob(raw):
        return hashlib.sha1(b"blob "+str(len(raw)).encode("ascii")+b"\0"+raw).hexdigest()
    def exact_source(path,oid):
        if not sha(oid,40) or git("rev-parse","HEAD:"+path,limit=128).strip()!=oid.encode("ascii"):
            raise ValueError("root source HEAD mismatch")
        count=git("cat-file","-s",oid,limit=32).strip()
        if re.fullmatch(rb"[1-9][0-9]{0,5}",count) is None or int(count)>128*1024:
            raise ValueError("root source blob size")
        raw=git("cat-file","blob",oid)
        if len(raw)!=int(count) or git_blob(raw)!=oid:
            raise ValueError("root source Git bytes")
        file=repo/path
        before=file.lstat()
        if (file.resolve(strict=True)!=file or not stat.S_ISREG(before.st_mode)
                or before.st_nlink!=1 or before.st_size!=len(raw) or before.st_mode&0o111):
            raise ValueError("root source physical identity")
        fd=os.open(file,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
        try:
            opened=os.fstat(fd)
            if (not stat.S_ISREG(opened.st_mode) or opened.st_nlink!=1
                    or identity(opened)!=identity(before) or opened.st_size!=len(raw)):
                raise ValueError("root source physical object changed")
            with os.fdopen(fd,"rb",closefd=False) as f:
                actual=f.read(128*1024+1)
            after=os.fstat(fd)
            if (identity(after)!=identity(opened) or after.st_size!=opened.st_size
                    or after.st_mtime_ns!=opened.st_mtime_ns or identity(file.lstat())!=identity(opened)
                    or actual!=raw):
                raise ValueError("root source physical bytes changed")
        finally:
            os.close(fd)
        return raw
    if git("rev-parse","HEAD",limit=128).strip()!=head.encode("ascii"):
        raise ValueError("root source current HEAD")
    scope_path=".github/scripts/native_functional_qwen_scope_held.py"
    scope=exact_source(scope_path,scope_blob)
    if hashlib.sha256(scope).hexdigest()!=scope_sha:
        raise ValueError("root scope workflow SHA mismatch")
    # Pin evidence, supervisor and runner to the already owner-first verified
    # literal scope bytes. No execution or arbitrary path chosen by AST.
    tree=ast.parse(scope)
    assignments=[n.value for n in tree.body if isinstance(n,ast.Assign)
                 and any(isinstance(t,ast.Name) and t.id=="ADDED_PINS" for t in n.targets)]
    if len(assignments)!=1:
        raise ValueError("root source pins")
    pins=ast.literal_eval(assignments[0])
    if type(pins) is not dict or len(pins)!=7:
        raise ValueError("root source pin shape")
    projector_path=".github/scripts/native_functional_qwen_evidence_held.py"
    supervisor_path=".github/scripts/native_functional_qwen_namespace_held.py"
    projector=exact_source(projector_path,pins.get(projector_path))
    supervisor=exact_source(supervisor_path,pins.get(supervisor_path))
    runner=exact_source(RUNNER_PATH,pins.get(RUNNER_PATH))
    if git("rev-parse","HEAD",limit=128).strip()!=head.encode("ascii"):
        raise ValueError("root source HEAD changed")
    return projector,supervisor,scope,runner


def init_root(repo, head, user, staging, app_user, scope_blob, expected_scope_sha, run_id, stage_id):
    # Future owner-first immutable activation must pin this bootstrap,
    # actual supervisor bytes and the independently supplied scope pair.
    # The workflow pair is not an activation flag or a user-selected source.
    if (type(ACTIVATION) is not dict or set(ACTIVATION)!={"app_user","app_uid","app_gid",
                                                       "supervisor_sha256","scope_pin_kind"}
            or ACTIVATION.get("scope_pin_kind")!="owner-open-workflow-literal-blob-and-sha256"
            or os.geteuid()!=0 or not sha(head,40)):
        raise ValueError("held root bootstrap")
    runner_account = pwd.getpwnam(user)
    if runner_account.pw_uid <= 0 or ACTIVATION.get("app_user") != app_user:
        raise ValueError("dedicated app user not activated")
    app = dedicated_account(app_user, ACTIVATION.get("app_uid"), ACTIVATION.get("app_gid"), runner_account.pw_uid, runner_account.pw_gid)
    if Path(staging)!=exact_stage_path(run_id) or not re.fullmatch(r"[0-9]+:[1-9][0-9]*",stage_id):
        raise ValueError("stage workflow run identity")
    projector,supervisor,scope,runner_source=verified_scope_bootstrap(repo,head,scope_blob,expected_scope_sha)
    staged_fd, staging_identity = open_staging(staging)
    try:
        stage_runner,staged_runner_identity=read_staged_runner(staged_fd,app.pw_gid)
        if (stage_runner!=runner_source or str(staging_identity["dev"])+":"+str(staging_identity["ino"])!=stage_id):
            raise ValueError("staged runner exact source or created stage changed")
    finally:
        os.close(staged_fd)
    # Independently pinned scope exact bytes also pin this evidence body;
    # the static activation separately pins the supervisor's raw hash.
    supervisor_sha = hashlib.sha256(supervisor).hexdigest()
    scope_sha = hashlib.sha256(scope).hexdigest()
    if ACTIVATION.get("supervisor_sha256")!=supervisor_sha or expected_scope_sha!=scope_sha:
        raise ValueError("supervisor/scope source not activated")
    if not all(0 < len(code) <= 128*1024 for code in (projector, supervisor, scope)):
        raise ValueError("receipt code size")
    runfd = open_run()
    rootfd = None
    try:
        root = Path(tempfile.mkdtemp(prefix="manus-functional-smoke-", dir="/run"))
        if not re.fullmatch(ROOT_NAME, root.name):
            raise ValueError("root receipt creation")
        os.chown(root.name, 0, runner_account.pw_gid, dir_fd=runfd, follow_symlinks=False)
        os.chmod(root.name, 0o750, dir_fd=runfd)
        rootfd = os.open(root.name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=runfd)
        st = os.fstat(rootfd)
        verify_dir(st, runner_account.pw_gid)
        if not same_entry(runfd, root.name, st):
            raise ValueError("root receipt creation identity")
        metadata = {"head": head, "runner_uid": runner_account.pw_uid, "runner_gid": runner_account.pw_gid,
                    "app_user": app.pw_name, "app_uid": app.pw_uid, "app_gid": app.pw_gid,
                    "staging_identity": staging_identity,"staging_run_id": run_id,
                    "staged_runner_identity": staged_runner_identity,
                    "staged_runner_blob_sha1": git_blob(runner_source),"staged_runner_sha256": hashlib.sha256(runner_source).hexdigest(),
                    "identity": identity(st), "projector_sha256": hashlib.sha256(projector).hexdigest(),
                    "supervisor_sha256": supervisor_sha, "scope_sha256": scope_sha}
        write_secure(rootfd, "projector.py", runner_account.pw_gid, projector)
        write_secure(rootfd, "supervisor.py", runner_account.pw_gid, supervisor)
        write_secure(rootfd, "scope.py", runner_account.pw_gid, scope)
        write_secure(rootfd, "root-meta.json", runner_account.pw_gid, encode_receipt(metadata))
        if not same_entry(runfd, root.name, st):
            raise ValueError("root receipt replaced")
        print(str(root))
    finally:
        if rootfd is not None:
            os.close(rootfd)
        os.close(runfd)


def prepare_outer(root, case, head, staging):
    if ACTIVATION is None or os.geteuid() != 0 or case not in CASES or not sha(head, 40):
        raise ValueError("held outer receipt")
    with Receipts(root, head) as receipts:
        dedicated_account(receipts.meta["app_user"], receipts.meta["app_uid"],
                          receipts.meta["app_gid"], receipts.meta["runner_uid"], receipts.meta["runner_gid"])
        app_case_identity = create_app_case(staging, case, receipts.meta)
        fd, case_identity = receipts.open_case(case, create=True)
        try:
            data = {"case": case, "head": head, "namespaces": namespace_values(),
                    "tools": transport_tools(), "receipt_root_identity": receipts.root_identity,
                    "case_dir_identity": case_identity, "app_case_identity": app_case_identity,
                    "app_uid": receipts.meta["app_uid"], "app_gid": receipts.meta["app_gid"]}
            receipts.check_case(case, fd, case_identity)
            write_secure(fd, "outer-start.json", receipts.gid, encode_receipt(data))
            receipts.check_case(case, fd, case_identity)
        finally:
            os.close(fd)


def record_outer(root, case, head, rc):
    if ACTIVATION is None or os.geteuid() != 0 or case not in CASES or not sha(head, 40) or not 0 <= rc <= 255:
        raise ValueError("held outer receipt")
    with Receipts(root, head) as receipts:
        fd, case_identity = receipts.open_case(case)
        try:
            raw = read_secure(fd, "outer-start.json", receipts.gid)
            start = json.loads(raw)
            if (not valid_start(start, case, head)
                    or start["receipt_root_identity"] != receipts.root_identity
                    or start["case_dir_identity"] != case_identity):
                raise ValueError("outer-start refused")
            out = {"case": case, "head": head, "outer_start_sha256": hashlib.sha256(raw).hexdigest(),
                   "wait_returned": True, "rc": rc,
                   "outer_namespace_unchanged": namespace_values() == start["namespaces"],
                   "tools_unchanged": transport_tools() == start["tools"],
                   "receipt_root_identity": receipts.root_identity, "case_dir_identity": case_identity}
            receipts.check_case(case, fd, case_identity)
            write_secure(fd, "outer-exit.json", receipts.gid, encode_receipt(out))
            receipts.check_case(case, fd, case_identity)
        finally:
            os.close(fd)


def mark_prefix_refusal(root, case, head, reason):
    if (ACTIVATION is None or os.geteuid() != 0 or case not in CASES
            or reason not in ("retained-source-refused", "accepted-prefix-refused")):
        raise ValueError("held prefix refusal")
    with Receipts(root, head) as receipts:
        fd, case_identity = receipts.open_case(case)
        try:
            value = {"case": case, "head": head, "reason": reason,
                     "receipt_root_identity": receipts.root_identity, "case_dir_identity": case_identity}
            receipts.check_case(case, fd, case_identity)
            write_secure(fd, "prefix-refusal.json", receipts.gid, encode_receipt(value))
            receipts.check_case(case, fd, case_identity)
        finally:
            os.close(fd)


def prefix_refusal(receipts, case, head):
    fd = None
    try:
        fd, case_identity = receipts.open_case(case)
        try:
            value = json.loads(read_secure(fd, "prefix-refusal.json", receipts.gid))
        except FileNotFoundError:
            return None
        receipts.check_case(case, fd, case_identity)
        if (type(value) is not dict or set(value) != {"case", "head", "reason", "receipt_root_identity", "case_dir_identity"}
                or value["case"] != case or value["head"] != head
                or value["receipt_root_identity"] != receipts.root_identity or value["case_dir_identity"] != case_identity
                or value["reason"] not in ("retained-source-refused", "accepted-prefix-refused")):
            return "prefix-receipt-unverified"
        return value["reason"]
    except FileNotFoundError:
        return None
    except Exception:
        return "prefix-receipt-unverified"
    finally:
        if fd is not None:
            os.close(fd)


def cleanup_root(root, head):
    # Remove only the exact root-owned receipt entries, never arbitrary
    # app files or recursive paths. The hosted diagnostic is disposable
    # and the parent directory remains untouched.
    if ACTIVATION is None or os.geteuid() != 0:
        raise ValueError("held root cleanup")
    with Receipts(root, head) as receipts:
        cases = set(CASES)
        code = {"projector.py", "scope.py", "supervisor.py", "root-meta.json"}
        names = set(os.listdir(receipts.rootfd))
        if not code <= names <= code | cases:
            raise ValueError("unexpected receipt root entry")
        allowed = {"outer-start.json", "outer-exit.json", "namespace-exit.json", "prefix-refusal.json", "accepted.json"}
        for case in sorted(names & cases):
            fd, case_identity = receipts.open_case(case)
            try:
                sub = set(os.listdir(fd))
                if not sub <= allowed:
                    raise ValueError("unexpected case receipt entry")
                # Check every entry before deletion; then recheck inode
                # of the held root and case directory each time.
                for name in sorted(sub):
                    read_secure(fd, name, receipts.gid, 128*1024)
                for name in sorted(sub):
                    receipts.check_case(case, fd, case_identity)
                    read_secure(fd, name, receipts.gid, 128*1024)
                    os.unlink(name, dir_fd=fd)
                receipts.check_case(case, fd, case_identity)
                if os.listdir(fd):
                    raise ValueError("receipt case not empty")
                os.rmdir(case, dir_fd=receipts.rootfd)
            finally:
                os.close(fd)
        receipts.check_root()
        for name in sorted(code):
            read_secure(receipts.rootfd, name, receipts.gid, 128*1024)
        for name in sorted(code):
            receipts.check_root()
            read_secure(receipts.rootfd, name, receipts.gid, 128*1024)
            os.unlink(name, dir_fd=receipts.rootfd)
        receipts.check_root()
        if os.listdir(receipts.rootfd):
            raise ValueError("receipt root not empty")
        os.rmdir(receipts.root.name, dir_fd=receipts.runfd)
        try:
            os.stat(receipts.root.name, dir_fd=receipts.runfd, follow_symlinks=False)
        except FileNotFoundError:
            return
        raise ValueError("receipt root cleanup unverified")


def valid_start(v, case, head):
    return (type(v) is dict and set(v) == START_KEYS and v["case"] == case
            and v["head"] == head and sha(head, 40) and valid_namespace_values(v["namespaces"])
            and valid_tools(v["tools"]) and valid_identity(v["receipt_root_identity"])
            and valid_identity(v["case_dir_identity"]) and valid_identity(v["app_case_identity"])
            and type(v["app_uid"]) is int and type(v["app_gid"]) is int
            and 1000 <= v["app_uid"] <= 60000 and 1000 <= v["app_gid"] <= 60000)


def containment(receipts, case, head):
    # Only physically root-owned directory entries from the same pinned
    # root/case inodes can support this receipt. User fixture JSON files,
    # precreated final names, symlinks and chowned app files never qualify.
    fd = None
    try:
        fd, case_identity = receipts.open_case(case)
        raw = read_secure(fd, "outer-start.json", receipts.gid)
        start = json.loads(raw)
        ns = json.loads(read_secure(fd, "namespace-exit.json", receipts.gid))
        outer = json.loads(read_secure(fd, "outer-exit.json", receipts.gid))
        anchor = hashlib.sha256(raw).hexdigest()
        receipts.check_case(case, fd, case_identity)
        if (not valid_start(start, case, head)
                or start["receipt_root_identity"] != receipts.root_identity
                or start["case_dir_identity"] != case_identity
                or start["app_uid"] != receipts.meta["app_uid"] or start["app_gid"] != receipts.meta["app_gid"]):
            return {"status": "unverified"}, None
        tools = start["tools"]
        if (type(ns) is not dict or set(ns) != NAMESPACE_KEYS or type(outer) is not dict
                or set(outer) != OUTER_KEYS or ns["case"] != case or outer["case"] != case
                or ns["head"] != head or outer["head"] != head
                or ns["outer_start_sha256"] != anchor or outer["outer_start_sha256"] != anchor
                or any(v["receipt_root_identity"] != receipts.root_identity
                       or v["case_dir_identity"] != case_identity for v in (ns, outer))
                or ns["app_case_identity"] != start["app_case_identity"]
                or not (ns["child_rc"] is None or type(ns["child_rc"]) is int and 0 <= ns["child_rc"] <= 255)
                or type(outer["rc"]) is not int or not 0 <= outer["rc"] <= 255):
            return {"status": "unverified"}, tools
        booleans = NAMESPACE_KEYS - {"case", "head", "outer_start_sha256", "child_rc",
                                     "receipt_root_identity", "case_dir_identity", "app_case_identity"}
        if (not all(type(ns[k]) is bool for k in booleans)
                or not all(type(outer[k]) is bool for k in ("wait_returned", "outer_namespace_unchanged", "tools_unchanged"))):
            return {"status": "unverified"}, tools
        clean = (all(ns[k] for k in booleans)
                 and all(outer[k] for k in ("wait_returned", "outer_namespace_unchanged", "tools_unchanged"))
                 and ns["child_rc"] == outer["rc"] and outer["rc"] not in (124, 125, 126, 127, 137, 143))
        receipts.check_case(case, fd, case_identity)
        return {"status": "verified" if clean else "failed-or-unverified",
                "descendants_zero": ns["descendants_zero"], "listeners_zero": ns["listeners_zero"],
                "namespace_exit_receipt": clean, "child_rc": ns["child_rc"], "outer_rc": outer["rc"],
                "dedicated_account_validated": ns["dedicated_account_validated"],
                "setpriv_invoked": ns["setpriv_invoked"]}, tools
    except Exception:
        return {"status": "unverified"}, None
    finally:
        if fd is not None:
            os.close(fd)


ACCEPT_KEYS = {"case", "head", "receipt_root_identity", "case_dir_identity",
               "app_case_identity", "report_sha256", "report_json", "outer_start_sha256"}


def app_case_start(receipts, case, head):
    fd, case_identity = receipts.open_case(case)
    try:
        raw = read_secure(fd, "outer-start.json", receipts.gid)
        start = json.loads(raw)
        if (not valid_start(start, case, head)
                or start["receipt_root_identity"] != receipts.root_identity
                or start["case_dir_identity"] != case_identity
                or start["app_uid"] != receipts.meta["app_uid"] or start["app_gid"] != receipts.meta["app_gid"]):
            raise ValueError("app case receipt unverified")
        receipts.check_case(case, fd, case_identity)
        return start, hashlib.sha256(raw).hexdigest(), case_identity
    finally:
        os.close(fd)


def raw_report(root, receipts, case, head):
    start, anchor, case_identity = app_case_start(receipts, case, head)
    raw = secure_app_report(root, case, receipts.meta, start["app_case_identity"])
    return raw, start, anchor, case_identity


def sealed_report(receipts, case, head):
    # Accepted reports are root-sealed exact *typed report JSON bytes*:
    # no raw model/task/user content. Compare hash and root/case/app identity.
    try:
        start, anchor, case_identity = app_case_start(receipts, case, head)
        fd, actual = receipts.open_case(case)
    except FileNotFoundError:
        return None
    try:
        if actual != case_identity:
            raise ValueError("accepted case replaced")
        try:
            sealed = json.loads(read_secure(fd, "accepted.json", receipts.gid, 128*1024))
        except FileNotFoundError:
            return None
        receipts.check_case(case, fd, case_identity)
        if (type(sealed) is not dict or set(sealed) != ACCEPT_KEYS
                or sealed["case"] != case or sealed["head"] != head
                or sealed["receipt_root_identity"] != receipts.root_identity
                or sealed["case_dir_identity"] != case_identity
                or sealed["app_case_identity"] != start["app_case_identity"]
                or sealed["outer_start_sha256"] != anchor or not sha(sealed["report_sha256"])
                or type(sealed["report_json"]) is not str):
            raise ValueError("accepted receipt identity")
        raw = sealed["report_json"].encode("utf-8")
        if not 0 < len(raw) <= 65536 or hashlib.sha256(raw).hexdigest() != sealed["report_sha256"]:
            raise ValueError("accepted report digest")
        value = json.loads(raw)
        if (not valid_report(value, case) or value["source"]["diagnostic_head"] != head
                or value["app_identity"]["uid"] != receipts.meta["app_uid"]
                or value["app_identity"]["gid"] != receipts.meta["app_gid"]):
            raise ValueError("accepted typed report")
        return value, sealed["report_sha256"]
    finally:
        os.close(fd)


def clean_admission_prefix(result, prefix, pending_case=None):
    """Historical successful counts alone are not an admission predicate.

    A sealed prior report may still be reportable after observed byte drift;
    that is deliberately not a clean current prefix permitting another case.
    The sole current pre-seal candidate is the only allowed unsealed row.
    """
    if (type(result) is not dict or result.get("successful_cases") != prefix
            or type(result.get("cases")) is not list
            or [row.get("case") if type(row) is dict else None for row in result["cases"]] != list(CASES)
            or prefix != list(CASES)[:len(prefix)]
            or not prefix or (pending_case is not None and pending_case != prefix[-1])):
        return False
    for row, expected in zip(result["cases"], prefix):
        if (row.get("case") != expected
                or row.get("status") != "functional-semantic-pass"
                or row.get("root_sealed") is not (expected != pending_case)
                or "prefix_refusal" in row
                or row.get("accepted_report_current", True) is not True):
            return False
    return True


def accept_prefix(root, receipt_root, head, case):
    if ACTIVATION is None or os.geteuid() != 0 or case not in CASES:
        raise ValueError("held accept prefix")
    with Receipts(receipt_root, head) as receipts:
        # Only the current unsealed case is eligible. Earlier cases must
        # already have root-owned exact byte seals and unchanged app bytes.
        prefix = list(CASES)[:list(CASES).index(case)+1]
        if any(sealed_report(receipts, old, head) is None for old in prefix[:-1]):
            raise ValueError("unsealed earlier case")
        if sealed_report(receipts, case, head) is not None:
            raise ValueError("duplicate case acceptance")
        result = project_receipts(root, receipts, head, pending_case=case)
        if not clean_admission_prefix(result, prefix, pending_case=case):
            raise ValueError("accepted prefix drift")
        if any((root / ("functional-" + later)).exists() for later in list(CASES)[len(prefix):]):
            raise ValueError("unexpected later case")
        row = next(r for r in result["cases"] if r["case"] == case)
        raw, start, anchor, case_identity = raw_report(root, receipts, case, head)
        digest = hashlib.sha256(raw).hexdigest()
        value = json.loads(raw)
        if (row.get("report_sha256") != digest or not valid_report(value, case)
                or value["source"]["diagnostic_head"] != head
                or value["app_identity"]["uid"] != receipts.meta["app_uid"]
                or value["app_identity"]["gid"] != receipts.meta["app_gid"]):
            raise ValueError("current accepted report digest changed")
        fd, actual = receipts.open_case(case)
        try:
            if actual != case_identity:
                raise ValueError("accept root case replaced")
            seal = {"case": case, "head": head, "receipt_root_identity": receipts.root_identity,
                    "case_dir_identity": case_identity, "app_case_identity": start["app_case_identity"],
                    "report_sha256": digest, "report_json": raw.decode("utf-8"),
                    "outer_start_sha256": anchor}
            encoded = (json.dumps(seal, sort_keys=True, separators=(",", ":")) + "\n").encode()
            receipts.check_case(case, fd, case_identity)
            write_secure(fd, "accepted.json", receipts.gid, encoded)
            receipts.check_case(case, fd, case_identity)
        finally:
            os.close(fd)
        # Verify the new seal plus complete accepted prefix before authorizing
        # even one subsequent independent fixture launch.
        if sealed_report(receipts, case, head) != (value, digest):
            raise ValueError("accepted seal readback")
        if not clean_admission_prefix(project_receipts(root, receipts, head), prefix):
            raise ValueError("sealed prefix drift")


def project(root, receipt_root, head):
    if os.geteuid() != 0:
        raise ValueError("root typed projection required")
    with Receipts(receipt_root, head) as receipts:
        return project_receipts(root, receipts, head)


def project_receipts(root, receipts, head, pending_case=None):
    if not sha(head, 40) or os.geteuid() != 0:
        raise ValueError("diagnostic head/root projection")
    projected, successful = [], []
    common_source = common_runtime = common_tools = None
    failed = False
    preserve_sealed_prefix = False
    for case in CASES:
        private = root / ("functional-" + case)
        if failed and not preserve_sealed_prefix:
            projected.append({"case": case, "status": "unexpected-after-failure-unverified" if private.exists()
                              else "not-run-after-failure", "completed_posts": None, "http_records": None})
            continue
        try:
            accepted = sealed_report(receipts, case, head)
        except Exception:
            projected.append({"case": case, "status": "accepted-receipt-unverified",
                              "completed_posts": None, "http_records": None})
            failed = True
            preserve_sealed_prefix = False
            continue
        if failed and accepted is None:
            # After detecting mutable prior-report drift, only pre-existing
            # root-sealed earlier acceptance receipts can still be reported.
            projected.append({"case": case, "status": "unexpected-after-failure-unverified" if private.exists()
                              else "not-run-after-failure", "completed_posts": None, "http_records": None})
            preserve_sealed_prefix = False
            continue
        if not private.exists() and accepted is None:
            projected.append({"case": case, "status": "not-run", "completed_posts": None, "http_records": None})
            failed = True
            continue
        containment_value, tools = containment(receipts, case, head)
        prefix_problem = prefix_refusal(receipts, case, head)
        raw = None
        try:
            raw, _, _, _ = raw_report(root, receipts, case, head)
        except Exception:
            pass
        if accepted is not None:
            v, digest = accepted
            bytes_current = raw is not None and hashlib.sha256(raw).hexdigest() == digest
        else:
            try:
                v = json.loads(raw) if raw is not None else None
            except Exception:
                v = None
            digest = hashlib.sha256(raw).hexdigest() if raw is not None else None
            bytes_current = True
        try:
            partial_ok = valid_partial(v, case)
        except (TypeError, ValueError, KeyError):
            partial_ok = False
        if not partial_ok:
            projected.append({"case": case, "status": "receipt-unverified", "completed_posts": None,
                              "http_records": None, "containment": containment_value})
            failed = True
            continue
        row = {k: v[k] for k in ("case", "stage", "semantic", "display", "terminal_attempt_one",
                                 "expected_posts", "completed_posts", "http_records", "cleanup", "app_identity")}
        row["status"] = "functional-failed"
        row["containment"] = containment_value
        row["report_sha256"] = digest
        row["root_sealed"] = accepted is not None
        if "failure" in v:
            row["failure"] = v["failure"]
        if prefix_problem is not None:
            row["prefix_refusal"] = prefix_problem
        if "source" in v:
            row["source"] = v["source"]
        if "runtime" in v:
            row["observed_runtime"] = v["runtime"]
        if (valid_report(v, case) and containment_value.get("status") == "verified"
                and containment_value.get("outer_rc") == 0):
            installed = {k: x for k, x in v["runtime"].items() if k != "loaded_webkit_sha256"}
            if (v["source"]["diagnostic_head"] != head
                    or v["app_identity"]["uid"] != receipts.meta["app_uid"]
                    or v["app_identity"]["gid"] != receipts.meta["app_gid"]
                    or (common_source is not None and (v["source"] != common_source
                        or installed != common_runtime or tools != common_tools))):
                row["status"] = "functional-provenance-drift"
                failed = True
                preserve_sealed_prefix = False
            elif accepted is not None and not bytes_current:
                # Preserve the already verified exact sealed report/counts,
                # not a mutated app-owned file. Do not admit the next case.
                row["status"] = "prior-sealed-report-changed"
                row["accepted_report_current"] = False
                common_source, common_runtime, common_tools = v["source"], installed, tools
                successful.append(case)
                failed = True
                preserve_sealed_prefix = True
            elif prefix_problem is not None:
                row["status"] = "functional-prefix-refused"
                failed = True
                preserve_sealed_prefix = False
            elif accepted is None and pending_case != case:
                row["status"] = "functional-unsealed"
                failed = True
                preserve_sealed_prefix = False
            else:
                common_source, common_runtime, common_tools = v["source"], installed, tools
                row["status"] = "prior-sealed-functional-pass" if failed else "functional-semantic-pass"
                successful.append(case)
        else:
            failed = True
            preserve_sealed_prefix = False
            if containment_value.get("status") != "verified":
                row["status"] = "functional-containment-unverified"
        projected.append(row)
    total = len(successful) == len(CASES) and not failed and pending_case is None
    return {"scope": "owned-native-functional-only",
            "status": "five-functional-semantic-pass" if total else "functional-smoke-incomplete",
            "successful_cases": successful, "cases": projected, "historical": HISTORICAL,
            "observed_http_records_sum": sum(x["http_records"] for x in projected
                                             if type(x.get("http_records")) is int),
            "observed_completed_posts_sum": sum(x["completed_posts"] for x in projected
                                                 if type(x.get("completed_posts")) is int),
            "all_case_totals_verified": total,
            "actual_model": MODEL if successful else None,
            "transport": common_tools, "source": common_source, "observed_runtime": common_runtime}


if __name__ == "__main__":
    try:
        mode = sys.argv[1]
        if mode == "--create-stage":
            if len(sys.argv)!=7:raise ValueError("args")
            create_stage(*sys.argv[2:])
        elif mode == "--verify-prepared-stage":
            if len(sys.argv)!=8:raise ValueError("args")
            verify_prepared_stage(*sys.argv[2:])
        elif mode == "--init-root":
            if len(sys.argv) != 11:
                raise ValueError("args")
            init_root(*sys.argv[2:])
        elif mode == "--prepare-outer":
            if len(sys.argv) != 6:
                raise ValueError("args")
            prepare_outer(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5])
        elif mode == "--record-outer":
            if len(sys.argv) != 6:
                raise ValueError("args")
            record_outer(sys.argv[2], sys.argv[3], sys.argv[4], int(sys.argv[5]))
        elif mode == "--mark-prefix-refusal":
            if len(sys.argv) != 6:
                raise ValueError("args")
            mark_prefix_refusal(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5])
        elif mode == "--cleanup-root":
            if len(sys.argv) != 4:
                raise ValueError("args")
            cleanup_root(sys.argv[2], sys.argv[3])
        elif mode == "--accept-prefix":
            if len(sys.argv) != 6 or sys.argv[4] not in CASES or not sha(sys.argv[5], 40):
                raise ValueError("args")
            accept_prefix(Path(sys.argv[2]).resolve(strict=True), sys.argv[3], sys.argv[5], sys.argv[4])
        elif mode == "--project":
            if len(sys.argv) != 5:
                raise ValueError("args")
            result = project(Path(sys.argv[2]).resolve(strict=True), sys.argv[3], sys.argv[4])
            print(json.dumps(result, sort_keys=True, separators=(",", ":")))
            if result["status"] != "five-functional-semantic-pass":
                raise SystemExit(1)
        else:
            raise ValueError("args")
    except Exception:
        # No raw report, text or exception message on a refused projection.
        raise SystemExit("REFUSED: functional semantic projection")
