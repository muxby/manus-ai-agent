"""HELD private PID-namespace supervisor for benign native smoke only.

This process is the actual PID 1 of a new pid/net/mount namespace. It does
not enumerate host processes. A positive cleanup receipt requires the
case subprocess reaped, no remaining namespace descendants or listeners,
and the outer unshare/wait receipt separately verified. No workflow exists.
"""
import hashlib
import json
import os
from pathlib import Path
import pwd
import grp
import re
import signal
import socket
import stat
import subprocess
import sys
import time

ACTIVATION = "owner-open-owned-native-functional-only"
CASES = {"direct", "team0", "team1", "team2", "stop"}
STAGE_PARENT = Path("/var/lib")
STAGE_PREFIX = "manus-functional-native-stage-"
STAGED_RUNNER = "runner.py"


def require(ok):
    if not ok:
        raise RuntimeError("private namespace refused")


def namespaces():
    out = {}
    for kind in ("pid", "net", "mnt"):
        value = os.readlink("/proc/self/ns/" + kind)
        require(re.fullmatch(kind + r":\[[1-9][0-9]{0,19}\]", value))
        out[kind] = value
    return out


def proc_ids():
    # The proc mount is verified to represent the fresh PID namespace.
    # Only the numeric process entries in that namespace are inspected.
    return {int(x.name) for x in Path("/proc").iterdir()
            if re.fullmatch(r"[1-9][0-9]{0,8}", x.name)}


def empty_listeners():
    # Loopback TCP listeners and bound UDP sockets must be gone. Ignore
    # non-listening TCP time-wait states; they are not listening services.
    for name in ("tcp", "tcp6", "udp", "udp6"):
        path = Path("/proc/net") / name
        if not path.exists() and name.endswith("6"):
            continue
        rows = path.read_text(encoding="ascii").splitlines()
        require(rows and len(rows) <= 4096)
        for row in rows[1:]:
            columns = row.split()
            require(len(columns) >= 4 and re.fullmatch(r"[0-9A-Fa-f]{2}", columns[3]))
            if name.startswith("udp") or columns[3].upper() == "0A":
                return False
    rows = Path("/proc/net/unix").read_text(encoding="ascii").splitlines()
    require(rows and len(rows) <= 4096)
    for row in rows[1:]:
        columns = row.split()
        require(len(columns) >= 7 and re.fullmatch(r"[0-9A-Fa-f]{8}", columns[3]))
        if int(columns[3], 16) & 0x00010000:
            return False
    return True


def identity(st):
    return {"dev": st.st_dev, "ino": st.st_ino}


def same_entry(fd, name, st):
    return identity(os.stat(name, dir_fd=fd, follow_symlinks=False)) == identity(st)


def valid_identity(value):
    return type(value) is dict and set(value)=={"dev","ino"} and all(
        type(value[key]) is int and 0<=value[key]<=2**64-1 for key in value) and value["ino"]>0


def hexadecimal(value,size):
    return type(value) is str and re.fullmatch("[0-9a-f]{"+str(size)+"}",value) is not None


def verified_staged_runner(root,meta):
    # The root receipt carries source-derived SHA/blob+inode; this supervisor
    # never embeds the runner hash (which would create a source-pin cycle).
    run_id=meta["staging_run_id"]
    require(type(run_id) is str and re.fullmatch(r"[1-9][0-9]{0,19}",run_id)
            and root==STAGE_PARENT/(STAGE_PREFIX+run_id) and root.resolve(strict=True)==root)
    flags=os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    fd=os.open("/",flags)
    wfd=pfd=None
    try:
        def trusted_parent(st):
            require(stat.S_ISDIR(st.st_mode) and st.st_uid==0 and st.st_gid==0
                    and not stat.S_IMODE(st.st_mode)&0o022 and st.st_mode&0o001)
        for name in ("var","lib"):
            trusted_parent(os.fstat(fd))
            child=os.open(name,flags,dir_fd=fd)
            try:
                st=os.fstat(child)
                trusted_parent(st)
                require(same_entry(fd,name,st))
            except BaseException:
                os.close(child)
                raise
            os.close(fd)
            fd=child
        require(STAGE_PARENT.resolve(strict=True)==STAGE_PARENT
                and identity(STAGE_PARENT.lstat())==identity(os.fstat(fd)))
        wfd=os.open(root.name,flags,dir_fd=fd)
        stage=os.fstat(wfd)
        verify_dir(stage,meta["app_gid"])
        require(same_entry(fd,root.name,stage) and identity(root.lstat())==identity(stage)
                and identity(stage)==meta["staging_identity"])
        pfd=os.open(STAGED_RUNNER,os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,dir_fd=wfd)
        st=os.fstat(pfd)
        require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and st.st_gid==meta["app_gid"]
                and stat.S_IMODE(st.st_mode)==0o440 and st.st_nlink==1
                and 0<st.st_size<=128*1024 and identity(st)==meta["staged_runner_identity"]
                and same_entry(wfd,STAGED_RUNNER,st))
        with os.fdopen(pfd,"rb",closefd=False) as source:raw=source.read(128*1024+1)
        after=os.fstat(pfd)
        path=root/STAGED_RUNNER
        require(len(raw)==st.st_size and identity(after)==identity(st) and after.st_size==st.st_size
                and after.st_mtime_ns==st.st_mtime_ns and same_entry(wfd,STAGED_RUNNER,after)
                and path.resolve(strict=True)==path and identity(path.lstat())==identity(st)
                and hashlib.sha256(raw).hexdigest()==meta["staged_runner_sha256"]
                and hashlib.sha1(b"blob "+str(len(raw)).encode("ascii")+b"\0"+raw).hexdigest()==meta["staged_runner_blob_sha1"]
                and same_entry(fd,root.name,stage))
        return path
    finally:
        for opened in (pfd,wfd,fd):
            if opened is not None:os.close(opened)


def verify_dir(st, gid):
    require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and st.st_gid == gid
            and stat.S_IMODE(st.st_mode) == 0o750)


def read_secure(fd, name, gid, limit=65536):
    pfd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=fd)
    try:
        st = os.fstat(pfd)
        require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and st.st_gid == gid
                and stat.S_IMODE(st.st_mode) == 0o640 and st.st_nlink == 1
                and 0 < st.st_size <= limit and same_entry(fd, name, st))
        with os.fdopen(pfd, "rb", closefd=False) as h:
            raw = h.read(limit + 1)
        after = os.fstat(pfd)
        require(len(raw) == st.st_size and identity(after) == identity(st)
                and after.st_size == st.st_size and after.st_mtime_ns == st.st_mtime_ns
                and same_entry(fd, name, after))
        return raw
    finally:
        os.close(pfd)


def write_secure(fd, name, gid, value):
    raw = (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode()
    require(os.geteuid() == 0 and 0 < len(raw) <= 16384)
    pfd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o640, dir_fd=fd)
    try:
        os.fchown(pfd, 0, gid)
        os.fchmod(pfd, 0o640)
        with os.fdopen(pfd, "wb", closefd=False) as h:
            h.write(raw)
            h.flush()
            os.fsync(h.fileno())
        st = os.fstat(pfd)
        require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and st.st_gid == gid
                and stat.S_IMODE(st.st_mode) == 0o640 and st.st_nlink == 1
                and st.st_size == len(raw) and same_entry(fd, name, st))
    finally:
        os.close(pfd)


class ReceiptDirectory:
    def __init__(self, root, case, account, head):
        self.root = Path(root)
        self.case = case
        self.gid = None
        self.runfd = self.rootfd = self.casefd = None
        require(self.root.parent == Path("/run") and re.fullmatch(r"manus-functional-smoke-[a-zA-Z0-9_]{8,32}", self.root.name)
                and case in CASES)
        try:
            flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
            self.runfd = os.open("/run", flags)
            top = os.fstat(self.runfd)
            require(top.st_uid == 0 and not (stat.S_IMODE(top.st_mode) & 0o022))
            self.rootfd = os.open(self.root.name, flags, dir_fd=self.runfd)
            r = os.fstat(self.rootfd)
            self.gid = r.st_gid
            verify_dir(r, self.gid)
            self.root_identity = identity(r)
            require(same_entry(self.runfd, self.root.name, r))
            meta = json.loads(read_secure(self.rootfd, "root-meta.json", self.gid))
            require(type(meta) is dict and set(meta) == {"head", "runner_uid", "runner_gid", "app_user",
                                                       "app_uid", "app_gid", "staging_identity", "identity",
                                                       "staging_run_id","staged_runner_identity",
                                                       "staged_runner_blob_sha1","staged_runner_sha256",
                                                       "projector_sha256", "supervisor_sha256", "scope_sha256"}
                    and meta["head"] == head and meta["app_user"] == account.pw_name
                    and meta["app_uid"] == account.pw_uid and meta["app_gid"] == account.pw_gid
                    and meta["runner_uid"] != account.pw_uid and meta["runner_gid"] != account.pw_gid
                    and meta["runner_gid"] == self.gid and meta["identity"] == self.root_identity
                    and valid_identity(meta["staging_identity"]) and valid_identity(meta["staged_runner_identity"])
                    and type(meta["staging_run_id"]) is str and re.fullmatch(r"[1-9][0-9]{0,19}",meta["staging_run_id"])
                    and hexadecimal(meta["staged_runner_blob_sha1"],40) and hexadecimal(meta["staged_runner_sha256"],64))
            self.meta = meta
            for name, key in (("projector.py", "projector_sha256"), ("supervisor.py", "supervisor_sha256"), ("scope.py", "scope_sha256")):
                raw = read_secure(self.rootfd, name, self.gid, 128*1024)
                require(hashlib.sha256(raw).hexdigest() == meta[key])
            require(Path(__file__) == self.root / "supervisor.py"
                    and identity(Path(__file__).lstat()) ==
                        identity(os.stat("supervisor.py", dir_fd=self.rootfd, follow_symlinks=False)))
            self.casefd = os.open(case, flags, dir_fd=self.rootfd)
            c = os.fstat(self.casefd)
            verify_dir(c, self.gid)
            self.case_identity = identity(c)
            self.check()
        except BaseException:
            self.close()
            raise

    def check(self):
        r, c = os.fstat(self.rootfd), os.fstat(self.casefd)
        verify_dir(r, self.gid)
        verify_dir(c, self.gid)
        require(identity(r) == self.root_identity and identity(c) == self.case_identity
                and same_entry(self.runfd, self.root.name, r)
                and same_entry(self.rootfd, self.case, c))

    def read_start(self):
        self.check()
        return read_secure(self.casefd, "outer-start.json", self.gid)

    def write_exit(self, value, anchor):
        self.check()
        require(hashlib.sha256(self.read_start()).hexdigest() == anchor)
        # Root-owned directory and final file; app UID can read via group
        # but cannot create, chown, replace, or modify this receipt.
        write_secure(self.casefd, "namespace-exit.json", self.gid, value)
        self.check()

    def close(self):
        for attr in ("casefd", "rootfd", "runfd"):
            fd = getattr(self, attr, None)
            if fd is not None:
                os.close(fd)
                setattr(self, attr, None)
def reap_orphans():
    while True:
        try:
            child, _ = os.waitpid(-1, os.WNOHANG)
            if child == 0:
                return
        except ChildProcessError:
            return


def stock_sudo_package_file(path,cap,executable=False):
    # These are fixed installed-file/manifest paths, not caller paths.
    # Protected physical ancestry plus a held regular-file descriptor
    # binds the bounded read to the exact root-owned identity.
    for parent in path.parents:
        st=parent.lstat()
        if (parent.resolve(strict=True)!=parent or not stat.S_ISDIR(st.st_mode)
                or st.st_uid!=0 or stat.S_IMODE(st.st_mode)&0o022):
            raise ValueError("stock sudo package parent")
    st=path.lstat()
    if (path.resolve(strict=True)!=path or not stat.S_ISREG(st.st_mode) or st.st_uid!=0
            or stat.S_IMODE(st.st_mode)&0o022 or (executable and not st.st_mode&0o111)
            or st.st_nlink!=1 or not 0<st.st_size<=cap):
        raise ValueError("stock sudo package file")
    key=lambda x:(x.st_dev,x.st_ino,x.st_uid,x.st_gid,x.st_mode,x.st_size,x.st_mtime_ns,x.st_nlink)
    fd=os.open(path,os.O_RDONLY | os.O_NOFOLLOW)
    try:
        if key(os.fstat(fd))!=key(st):
            raise ValueError("stock sudo package file opened identity")
        with os.fdopen(fd,"rb",closefd=False) as handle:
            raw=handle.read(cap+1)
        if len(raw)!=st.st_size or key(os.fstat(fd))!=key(st) or key(path.lstat())!=key(st):
            raise ValueError("stock sudo package file changed")
    finally:
        os.close(fd)
    return raw,key(st)


def stock_sudo_identity():
    # Bind all three actual protected executable/plugin bytes to the
    # current installed stock dpkg package's own unique md5sums rows.
    # MD5 is the distro installed-file metadata format, not a security
    # signature; SHA256 and exact physical identities remain stable.
    targets=(("usr/bin/sudo",True),("usr/libexec/sudo/sudoers.so",False),("usr/sbin/visudo",True))
    candidates=(Path("/var/lib/dpkg/info/sudo.md5sums"),Path("/var/lib/dpkg/info/sudo:amd64.md5sums"))
    present=[]
    for path in candidates:
        try:path.lstat()
        except FileNotFoundError:continue
        present.append(path)
    if len(present)!=1:
        raise ValueError("unique stock sudo package checksums")
    env={"PATH":"/usr/bin:/bin","LANG":"C","LC_ALL":"C"}
    selected=subprocess.check_output(["/usr/bin/dpkg-query","--control-path","sudo","md5sums"],
                                     env=env,stderr=subprocess.DEVNULL,timeout=5)
    if selected!=(str(present[0])+"\n").encode("ascii"):
        raise ValueError("stock sudo selected package metadata")
    manifest,manifest_key=stock_sudo_package_file(present[0],256*1024)
    if not manifest.endswith(b"\n"):
        raise ValueError("stock sudo checksum manifest terminator")
    expected={}
    required={name for name,_ in targets}
    for line in manifest.decode("ascii").splitlines():
        match=re.fullmatch(r"([0-9a-f]{32})  ([^\x00\r\n]+)",line)
        if match is None:
            raise ValueError("stock sudo checksum manifest shape")
        digest,name=match.groups()
        if name in required:
            if name in expected:
                raise ValueError("duplicate stock sudo checksum row")
            expected[name]=digest
    if set(expected)!=required:
        raise ValueError("missing stock sudo checksum row")
    identities=[(str(present[0]),manifest_key,hashlib.sha256(manifest).hexdigest())]
    for name,executable in targets:
        raw,key=stock_sudo_package_file(Path("/"+name),16*1024*1024,executable)
        if hashlib.md5(raw,usedforsecurity=False).hexdigest()!=expected[name]:
            raise ValueError("stock sudo installed package file mismatch")
        identities.append((name,key,hashlib.sha256(raw).hexdigest()))
    check_manifest,check_key=stock_sudo_package_file(present[0],256*1024)
    if check_manifest!=manifest or check_key!=manifest_key:
        raise ValueError("stock sudo package checksums changed")
    return tuple(identities)


def local_sudo_policy_identity():
    # In the reviewed Linux stock source, absent sudoers NSS entry
    # defaults to files. The local file query itself always succeeds
    # after parse; do not mistake a failed LDAP/SSSD backend for no grants.
    path=Path("/etc/nsswitch.conf")
    st=path.lstat()
    parent=path.parent.lstat()
    if (path.resolve(strict=True)!=path or not stat.S_ISREG(st.st_mode) or st.st_uid!=0
            or stat.S_IMODE(st.st_mode)&0o022 or not 0<st.st_size<=65536
            or path.parent.resolve(strict=True)!=path.parent or not stat.S_ISDIR(parent.st_mode)
            or parent.st_uid!=0 or stat.S_IMODE(parent.st_mode)&0o022):
        raise ValueError("local sudo NSS identity")
    raw=path.read_bytes()
    after=path.lstat()
    key=lambda x:(x.st_dev,x.st_ino,x.st_uid,x.st_gid,x.st_mode,x.st_size,x.st_mtime_ns)
    if len(raw)!=st.st_size or key(after)!=key(st):
        raise ValueError("local sudo NSS changed")
    entries=[]
    for line in raw.decode("ascii").splitlines():
        active=line.split("#",1)[0].strip()
        if "\\" in active:raise ValueError("ambiguous local NSS continuation")
        if re.match(r"(?i)^sudoers\b",active):
            entries.append(active.lower())
    if len(entries)>1 or (entries and re.fullmatch(r"sudoers:[ \t]+files",entries[0]) is None):
        raise ValueError("nonlocal or ambiguous sudo policy")
    return key(st),hashlib.sha256(raw).hexdigest()


def stock_sudo_conf_identity():
    # The Noble package's default conffile is required, in addition to
    # inspecting active plugin directives. No alternate policy source,
    # plugin_dir, ignore_perms or plugin argument is trusted.
    path=Path("/etc/sudo.conf")
    st=path.lstat()
    parent=path.parent.lstat()
    if (path.resolve(strict=True)!=path or not stat.S_ISREG(st.st_mode) or st.st_uid!=0
            or stat.S_IMODE(st.st_mode)&0o022 or not 0<st.st_size<=65536
            or path.parent.resolve(strict=True)!=path.parent or not stat.S_ISDIR(parent.st_mode)
            or parent.st_uid!=0 or stat.S_IMODE(parent.st_mode)&0o022):
        raise ValueError("stock sudo conffile identity")
    raw=path.read_bytes()
    key=lambda x:(x.st_dev,x.st_ino,x.st_uid,x.st_gid,x.st_mode,x.st_size,x.st_mtime_ns)
    if len(raw)!=st.st_size or key(path.lstat())!=key(st):
        raise ValueError("stock sudo conffile changed")
    allowed={("Plugin","sudoers_policy","sudoers.so"),("Plugin","sudoers_audit","sudoers.so"),
             ("Plugin","sudoers_io","sudoers.so")}
    active=[tuple(line.split("#",1)[0].strip().split()) for line in raw.decode("ascii").splitlines()
            if line.split("#",1)[0].strip()]
    if (len(active)!=len(set(active)) or not set(active)<=allowed
            or (active and ("Plugin","sudoers_policy","sudoers.so") not in active)):
        raise ValueError("stock sudo default plugin configuration")
    return key(st),hashlib.sha256(raw).hexdigest(),hashlib.md5(raw,usedforsecurity=False).hexdigest()


def verify_stock_sudo():
    start=stock_sudo_identity()
    nss=local_sudo_policy_identity()
    conf=stock_sudo_conf_identity()
    env={"PATH":"/usr/bin:/bin","LANG":"C","LC_ALL":"C"}
    for path in ("/usr/bin/sudo","/usr/libexec/sudo/sudoers.so"):
        owner=subprocess.check_output(["/usr/bin/dpkg-query","-S",path],
                                      env=env,stderr=subprocess.DEVNULL,timeout=5)
        if owner not in (("sudo: "+path+"\n").encode("ascii"),("sudo:amd64: "+path+"\n").encode("ascii")):
            raise ValueError("stock sudo package owner")
    package=subprocess.check_output(["/usr/bin/dpkg-query","-W","-f=${Status}\\t${Version}\\t${Architecture}","sudo"],
                                    env=env,stderr=subprocess.DEVNULL,timeout=5)
    if not 0<len(package)<=1024:
        raise ValueError("stock sudo package receipt")
    fields=package.decode("ascii").strip().split("\t")
    if (len(fields)!=3 or fields[0]!="install ok installed" or fields[2]!="amd64"
            or re.fullmatch(r"1\.9\.15p5-3ubuntu5(?:\.24\.04\.[0-9]{1,6})?",fields[1]) is None):
        raise ValueError("unsupported stock Noble sudo package")
    manifest=subprocess.check_output(["/usr/bin/dpkg-query","-W","-f=${Conffiles}","sudo"],
                                     env=env,stderr=subprocess.DEVNULL,timeout=5)
    if not 0<len(manifest)<=16384:
        raise ValueError("stock sudo conffile package receipt")
    rows=[line.split() for line in manifest.decode("ascii").splitlines()
          if line.split() and line.split()[0]=="/etc/sudo.conf"]
    if len(rows)!=1 or rows[0]!=["/etc/sudo.conf",conf[2]]:
        raise ValueError("stock sudo package conffile mismatch")
    banner=subprocess.check_output(["/usr/bin/sudo","--version"],env=env,
                                     stderr=subprocess.DEVNULL,timeout=5)
    if (not 0<len(banner)<=65536 or banner.splitlines()[0]!=b"Sudo version 1.9.15p5"
            or b"Sudoers policy plugin version 1.9.15p5" not in banner.splitlines()
            or b"Sudoers path: /etc/sudoers" not in banner.splitlines()):
        raise ValueError("unsupported stock sudo version or plugin")
    checker=Path("/usr/sbin/visudo")
    check_stat=checker.lstat()
    check_owner=subprocess.check_output(["/usr/bin/dpkg-query","-S",str(checker)],
                                        env=env,stderr=subprocess.DEVNULL,timeout=5)
    if (checker.resolve(strict=True)!=checker or not stat.S_ISREG(check_stat.st_mode) or check_stat.st_uid!=0
            or stat.S_IMODE(check_stat.st_mode)&0o022 or not check_stat.st_mode&0o111
            or check_owner not in (b"sudo: /usr/sbin/visudo\n",b"sudo:amd64: /usr/sbin/visudo\n")):
        raise ValueError("stock local sudo syntax checker")
    # Read-only local policy syntax/permissions check. Do not print
    # sudoers or included-file names; no edit or alternate policy source.
    checked=subprocess.run([str(checker),"-c","-q"],env=env,stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE,timeout=8)
    if checked.returncode!=0:
        raise subprocess.CalledProcessError(checked.returncode,[str(checker),"-c","-q"])
    if checked.stdout!=b"" or checked.stderr!=b"":
        raise ValueError("local sudo policy syntax not verified")
    if (stock_sudo_identity()!=start or local_sudo_policy_identity()!=nss or stock_sudo_conf_identity()!=conf):
        raise ValueError("stock sudo or local policy identity changed")
    return start,nss,conf


def explicit_sudo_denial(name,start,progress=None):
    # Upstream SUDO_1_9_15p5 display_privs emits the single zero-privilege
    # denial and returns success; successful root listing is distinct from
    # target authorization. Do not accept a generic rc0 or arbitrary rc1.
    policy=subprocess.run(["/usr/bin/sudo","-n","-l","-U",name],
                          env={"PATH":"/usr/bin:/bin","LANG":"C","LC_ALL":"C"},
                          stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=5)
    if progress is not None:
        progress.sudo_list_rc=policy.returncode
        progress.mark("account-sudo-denial")
    host=socket.gethostname().split(".",1)[0]
    if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,62}",host) is None:
        raise ValueError("local short host identity")
    exact=("User "+name+" is not allowed to run sudo on "+host+".\n").encode("ascii")
    if (policy.returncode!=0 or policy.stderr!=b"" or not 0<len(policy.stdout)<=4096
            or policy.stdout!=exact or stock_sudo_identity()!=start[0]
            or local_sudo_policy_identity()!=start[1] or stock_sudo_conf_identity()!=start[2]):
        raise ValueError("dedicated sudo policy not explicitly denied")


def dedicated_account(name, expected_uid, expected_gid, runner_uid, runner_gid, progress=None):
    """Require a future reviewed, disposable, locked, non-elevated account.
    Never create or modify an account here. Check only the explicitly named
    synthetic account. The separate setpriv/actual-child checks are required.
    """
    if progress is not None:progress.mark("account-arguments")
    if (os.geteuid() != 0 or type(name) is not str
            or not re.fullmatch(r"manus-smoke-[a-z0-9][a-z0-9-]{3,23}", name)
            or type(expected_uid) is not int or type(expected_gid) is not int
            or not 1000 <= expected_uid <= 60000 or not 1000 <= expected_gid <= 60000
            or expected_uid == runner_uid or expected_gid == runner_gid):
        raise ValueError("dedicated app account identity")
    if progress is not None:progress.mark("account-records")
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
    if progress is not None:progress.mark("account-locked-shadow")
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
    if progress is not None:progress.mark("account-sudo-provenance")
    sudo_identity=verify_stock_sudo()
    if progress is not None:progress.mark("account-sudo-list")
    explicit_sudo_denial(name,sudo_identity,progress)
    return account


def run(args):
    require(ACTIVATION is not None and len(args) == 11 and os.getpid() == 1 and os.geteuid() == 0)
    user, root, binary, deb, source, private, case, package, acl, head, receipt_root = args
    account = pwd.getpwnam(user)
    require(account.pw_uid >= 1000 and case in CASES
            and re.fullmatch(r"[0-9a-f]{40}", head))
    root, private = (Path(x).resolve(strict=True) for x in (root, private))
    require(private == root / ("functional-" + case) and private.stat().st_uid == account.pw_uid
            and private.is_dir() and not private.is_symlink())
    for name in ("home", "xdg", "tmp"):
        p = private / name
        require(p.is_dir() and not p.is_symlink() and p.stat().st_uid == account.pw_uid)
    receipts = ReceiptDirectory(receipt_root, case, account, head)
    account = dedicated_account(user, receipts.meta["app_uid"], receipts.meta["app_gid"],
                                receipts.meta["runner_uid"], receipts.meta["runner_gid"])
    root_stat = root.stat()
    verify_dir(root_stat,account.pw_gid)
    require(identity(root_stat) == receipts.meta["staging_identity"])
    app_st = private.stat()
    require(app_st.st_uid == account.pw_uid and app_st.st_gid == account.pw_gid
            and stat.S_IMODE(app_st.st_mode) == 0o700)
    before_raw = receipts.read_start()
    before = json.loads(before_raw)
    require(type(before) is dict and before.get("case") == case and before.get("head") == head
            and before.get("receipt_root_identity") == receipts.root_identity
            and before.get("case_dir_identity") == receipts.case_identity
            and before.get("app_case_identity") == identity(app_st)
            and before.get("app_uid") == account.pw_uid and before.get("app_gid") == account.pw_gid
            and type(before.get("namespaces")) is dict and set(before["namespaces"]) == {"pid", "net", "mnt"})
    actual = namespaces()
    require(all(actual[k] != before["namespaces"][k] for k in actual)
            and os.readlink("/proc/1/ns/pid") == actual["pid"] and proc_ids() == {1})
    require({name for _, name in socket.if_nameindex()} == {"lo"})
    require(empty_listeners())
    # Identity of the actual outer-start receipt is bound, not raw namespace
    # identifiers projected. Root PID1 writes only after the child is gone.
    anchor = hashlib.sha256(before_raw).hexdigest()
    receipt = {"case": case, "head": head, "outer_start_sha256": anchor,
               "receipt_root_identity": receipts.root_identity, "case_dir_identity": receipts.case_identity,
               "app_case_identity": identity(app_st), "dedicated_account_validated": True,
               "setpriv_invoked": False, "private_pid": True, "private_net": True, "private_mount": True,
               "pid1_private_proc": True, "initial_empty": True,
               "loopback_only": True, "child_reaped": False, "child_rc": None,
               "descendants_zero": False, "listeners_zero": False,
               "clean_before_namespace_exit": False}
    child = None
    namespace_rc = 79
    try:
        subprocess.run(["/usr/sbin/ip", "link", "set", "lo", "up"],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)
        require({name for _, name in socket.if_nameindex()} == {"lo"})
        env = [
            "HOME=" + str(private / "home"), "XDG_RUNTIME_DIR=" + str(private / "xdg"),
            "TMPDIR=" + str(private / "tmp"), "PATH=/usr/local/bin:/usr/bin:/bin",
            "LANG=C.UTF-8", "LC_ALL=C.UTF-8",
            "XDG_CONFIG_HOME=" + str(private / "home/.config"),
            "XDG_DATA_HOME=" + str(private / "home/.local/share"),
            "XDG_CACHE_HOME=" + str(private / "home/.cache"),
            "GDK_BACKEND=x11", "LIBGL_ALWAYS_SOFTWARE=1", "WEBKIT_DISABLE_DMABUF_RENDERER=1",
            "TAURI_WEBVIEW_AUTOMATION=true", "OLLAMA_HOST=127.0.0.1:11434",
            "OLLAMA_MODELS=" + str(root / "model"), "OLLAMA_NO_CLOUD=1",
            "OLLAMA_NUM_PARALLEL=1", "OLLAMA_MAX_LOADED_MODELS=1",
            "OLLAMA_CONTEXT_LENGTH=4096", "OLLAMA_KEEP_ALIVE=10m",
            "MANUS_FUNCTIONAL_VERIFIED_HEAD=" + head,
            "MANUS_FUNCTIONAL_APP_UID=" + str(account.pw_uid),
            "MANUS_FUNCTIONAL_APP_GID=" + str(account.pw_gid),
        ]
        # Actual exec boundary removes all supplementary groups, all
        # capability sets/bounding authority, and prevents SUID/capability
        # elevation (including sudo). No passwordless runner account.
        staged_runner=verified_staged_runner(root,receipts.meta)
        argv = ["/usr/bin/setpriv", "--reuid=" + str(account.pw_uid),
                "--regid=" + str(account.pw_gid), "--clear-groups", "--no-new-privs",
                "--inh-caps=-all", "--ambient-caps=-all", "--bounding-set=-all",
                "/usr/bin/env", "-i", *env,
                "/usr/bin/xvfb-run", "-a", "-s", "-screen 0 1920x1080x24 -nolisten tcp",
                "/usr/bin/dbus-run-session", "--", "/usr/bin/python3", "-I", "-B",
                str(staged_runner),
                str(root), binary, deb, source, str(private), case, package, acl]
        # Only this subprocess starts inside the private namespace. No
        # arbitrary command supplied by an outside user or agent.
        child = subprocess.Popen(argv, cwd=private / "home", umask=0o077)
        receipt["setpriv_invoked"] = True
        try:
            rc = child.wait(timeout=725)
            receipt["child_reaped"] = True
            receipt["child_rc"] = rc if 0 <= rc <= 255 else None
        except subprocess.TimeoutExpired:
            # No unrelated process signal: exiting actual namespace PID1
            # terminates any residual namespace-owned members by kernel.
            return 79
        end = time.monotonic() + 12
        while time.monotonic() < end:
            reap_orphans()
            receipt["descendants_zero"] = proc_ids() == {1}
            if receipt["descendants_zero"]:
                receipt["listeners_zero"] = empty_listeners()
                if receipt["listeners_zero"]:
                    break
            time.sleep(.1)
        require(namespaces() == actual and {name for _, name in socket.if_nameindex()} == {"lo"}
                and identity(private.stat()) == receipt["app_case_identity"])
        dedicated_account(user, receipts.meta["app_uid"], receipts.meta["app_gid"],
                          receipts.meta["runner_uid"], receipts.meta["runner_gid"])
        require(verified_staged_runner(root,receipts.meta)==staged_runner)
        receipt["clean_before_namespace_exit"] = (
            receipt["child_reaped"] and receipt["descendants_zero"] and receipt["listeners_zero"]
        )
        namespace_rc = receipt["child_rc"] if receipt["clean_before_namespace_exit"] and receipt["child_rc"] is not None else 79
        return namespace_rc
    finally:
        # File cannot replace anything created by the child. Any receipt
        # failure or residual child cannot earn a complete teardown PASS.
        try:
            receipts.write_exit(receipt, anchor)
        finally:
            receipts.close()


if __name__ == "__main__":
    if ACTIVATION is None:
        raise SystemExit("HELD: namespace supervisor is not activated")
    try:
        raise SystemExit(run(sys.argv[1:]))
    except Exception:
        raise SystemExit("REFUSED: private namespace")
