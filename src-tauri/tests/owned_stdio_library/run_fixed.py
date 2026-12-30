"""Explicit fixed native library QA. No arbitrary inputs/commands/model/URLs.
No use of a user's provider or workspace. No downloader.
"""
import ctypes as C
import errno
import hashlib
import json
import os
from pathlib import Path
import resource
import shutil
import subprocess
import sys
import tempfile

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]/"target"/"owned-stdio-library-qa"
PREPARED=ROOT/"prepared"
BUILD=ROOT/"build"
PIN=json.loads((HERE/"pinned-inputs.json").read_text())
ENV={"PATH":"/usr/bin:/bin","LANG":"C.UTF-8"}


def check(value,message):
    if not value:raise RuntimeError(message)


def digest(path):
    with path.open("rb")as f:return hashlib.file_digest(f,"sha256").hexdigest()


def fixed_elf(path,allowed,required,rpath):
    check(path.is_file()and not path.is_symlink()and path.stat().st_uid==os.geteuid()
          and not path.stat().st_mode&0o022 and 0<path.stat().st_size<=16*1024*1024,"Missing fixed built binary")
    p=subprocess.run(["/usr/bin/readelf","-l","-d",str(path)],stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                     env=ENV,check=True,timeout=5)
    actual={l.split(b"[",1)[1].split(b"]",1)[0] for l in p.stdout.splitlines()if b"(NEEDED)"in l}
    paths=[l.split(b"[",1)[1].split(b"]",1)[0]for l in p.stdout.splitlines()if b"(RPATH)"in l or b"(RUNPATH)"in l]
    check(required<=actual<=allowed and paths==rpath and b"Requesting program interpreter: /lib64/ld-linux-x86-64.so.2"in p.stdout,
          "Unexpected native build ELF surface")


def policy(path):
    # Same reviewed fresh-down-loopback/no-socket restriction used by prior
    # fixed-worker/command QA. No TCP or namespace policy exception.
    lib=C.CDLL("libseccomp.so.2")
    lib.seccomp_init.argtypes=[C.c_uint32];lib.seccomp_init.restype=C.c_void_p
    lib.seccomp_syscall_resolve_name.argtypes=[C.c_char_p];lib.seccomp_syscall_resolve_name.restype=C.c_int
    lib.seccomp_rule_add.argtypes=[C.c_void_p,C.c_uint32,C.c_int,C.c_uint];lib.seccomp_rule_add.restype=C.c_int
    lib.seccomp_export_bpf.argtypes=[C.c_void_p,C.c_int];lib.seccomp_export_bpf.restype=C.c_int
    lib.seccomp_release.argtypes=[C.c_void_p]
    ctx=lib.seccomp_init(0x7fff0000);check(bool(ctx),"Missing reviewed seccomp")
    try:
        denied=b"""socket socketpair connect bind listen accept accept4 sendmsg recvmsg sendmmsg recvmmsg
          io_uring_setup io_uring_enter io_uring_register pidfd_getfd ptrace setns unshare bpf
          mount umount2 pivot_root chroot open_by_handle_at name_to_handle_at process_vm_readv process_vm_writev"""
        for name in denied.split():
            nr=lib.seccomp_syscall_resolve_name(name)
            check(nr>=0 and lib.seccomp_rule_add(ctx,0x00050000|errno.EPERM,nr,0)==0,"Required seccomp rule unavailable")
        with path.open("xb")as f:check(lib.seccomp_export_bpf(ctx,f.fileno())==0,"Cannot export reviewed policy")
    finally:lib.seccomp_release(ctx)


def limits():
    resource.setrlimit(resource.RLIMIT_NOFILE,(256,256))
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))
    resource.setrlimit(resource.RLIMIT_CPU,(120,120))
    resource.setrlimit(resource.RLIMIT_AS,(4*1024**3,4*1024**3))


def protected(path):
    check(path.is_dir()and not path.is_symlink()and path.stat().st_uid==os.geteuid()
          and not path.stat().st_mode&0o022,"Unsafe fixed QA directory")


def main():
    check(sys.argv[1:]==["--run-fixed-library-qa"],"Explicit fixed library QA flag required")
    check(sys.platform=="linux" and os.uname().machine=="x86_64" and os.getuid()==os.geteuid()!=0,"Unprivileged x86_64 Linux required")
    os.umask(0o077)
    for d in [ROOT,PREPARED,PREPARED/"system",PREPARED/"runtime",BUILD]:protected(d)
    worker=BUILD/"worker";probe=BUILD/"rust"/"release"/"manus-held-stdio-library-qa"
    three={b"libgcc_s.so.1",b"libc.so.6",b"ld-linux-x86-64.so.2"}
    fixed_elf(probe,three,three,[])
    vendor={b"libllama.so.1",b"libggml.so.1",b"libggml-base.so.1"}
    fixed_elf(worker,three|vendor|{b"libstdc++.so.6",b"libm.so.6"},vendor,[b"$ORIGIN"])
    actual=PREPARED/"runtime"
    check({p.name for p in actual.iterdir()}==set(PIN["vendor_runtime"]),"Unexpected pre-existing worker/runtime")
    with worker.open("rb")as src,(actual/"worker").open("xb")as dest:shutil.copyfileobj(src,dest)
    (actual/"worker").chmod(0o500)
    check(digest(worker)==digest(actual/"worker"),"Changed built worker")
    # Fixed model path from staged exact private fixture; native supervisor
    # verifies actual read-only mounted model hash before child launch.
    model=PREPARED/"model.gguf"
    check(model.is_file()and not model.is_symlink()and model.stat().st_size==PIN["model"]["size"],"Missing staged model")
    runs=ROOT/"runs";runs.mkdir(mode=0o700,exist_ok=True);protected(runs)
    run=Path(tempfile.mkdtemp(prefix="run-",dir=runs))
    bad=run/"bad-runtime";bad.mkdir(mode=0o700)
    for leaf,item in PIN["vendor_runtime"].items():
        source=actual/leaf;dest=bad/leaf
        if "link"in item:dest.symlink_to(item["link"])
        else:
            with source.open("rb")as f,dest.open("xb")as out:shutil.copyfileobj(f,out)
            dest.chmod(0o400)
    # A harmless non-program file; never execute this negative.
    with (bad/"worker").open("xb")as f:f.write(b"not the fixed library worker\n")
    (bad/"worker").chmod(0o500)
    bpf=run/"deny-network.bpf";policy(bpf)
    host_ns=os.readlink("/proc/self/ns/net")
    bindings=[]
    for leaf,item in PIN["system_runtime"].items():
        p=PREPARED/"system"/leaf
        check(p.is_file()and not p.is_symlink()and p.stat().st_size==item["size"]and digest(p)==item["sha256"],
               "Pinned system library changed")
        where="/lib64/"+leaf if leaf=="ld-linux-x86-64.so.2"else"/lib/x86_64-linux-gnu/"+leaf
        bindings+=["--ro-bind",str(p),where]

    def invoke(runtime,phase,label):
        with bpf.open("rb")as f:
            command=["/usr/bin/unshare","--user","--map-current-user","--net","--",
                     "/usr/bin/bwrap","--unshare-user","--uid","1000","--gid","1000","--disable-userns","--cap-drop","ALL",
                     "--unshare-pid","--unshare-ipc","--unshare-uts","--die-with-parent","--new-session",
                     "--proc","/proc","--dev","/dev","--tmpfs","/tmp","--chdir","/tmp",
                     "--ro-bind",str(runtime),"/runtime","--ro-bind",str(model),"/verified-model.gguf",
                     "--ro-bind",str(probe),"/probe"]+bindings+["--clearenv","--setenv","HOME","/tmp",
                     "--seccomp",str(f.fileno()),"--","/probe",phase]
            p=subprocess.run(command,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                             env=ENV,pass_fds=(f.fileno(),),preexec_fn=limits,timeout=140)
        check(len(p.stdout)<=4096 and len(p.stderr)<=4096,"Unexpected fixture report size")
        (run/(label+".log")).write_bytes(p.stdout+p.stderr)
        out=p.stdout.decode("utf8",errors="strict");err=p.stderr.decode("utf8",errors="strict")
        print(label,"exit",p.returncode,out.strip(),flush=True)
        if err:print(err.strip(),flush=True)
        return p.returncode,out,err

    e,out,err=invoke(bad,"--fixed-liveness","negative-mismatched-fixed-worker")
    check(e!=0 and "REFUSED BEFORE CHILD LAUNCH: Pinned asset size/type mismatch"in err and
          "LAUNCHED EXACT OWNED NATIVE LIBRARY WORKER"not in out,"No exact negative pre-launch denial")
    print("Benign wrong-worker asset rejected before actual child launch.",flush=True)

    def positive(phase,label,expect,allow_refusal=False):
        e,out,err=invoke(actual,phase,label)
        ns=[line.split("namespace ",1)[1].split(",",1)[0]for line in out.splitlines()
            if line.startswith("verified isolated no-network namespace ")]
        check(len(ns)==1 and ns[0].startswith("net:[")and ns[0]!=host_ns,"Missing actual distinct network namespace")
        check("LAUNCHED EXACT OWNED NATIVE LIBRARY WORKER"in out and
              "owned library worker root exit status: 0; kernel ECHILD"in out,"No actual clean owned whole-cohort proof")
        if allow_refusal and e==2:
            check("actual valid model refusal"in out,"No validated refusal")
            print("Valid model refusal, no tool or answer; no retry.",flush=True)
            return
        check(e==0 and expect in out,f"{label} did not meet strict actual acceptance; no next generation")
    positive("--fixed-liveness","liveness","actual raw fixed digit 7")
    positive("--fixed-proposal","proposal","actual exact typed proposal",allow_refusal=True)
    print("Fixed library QA complete. No actual app consent, operation, answer, marker or production gate.",flush=True)


if __name__=="__main__":main()
