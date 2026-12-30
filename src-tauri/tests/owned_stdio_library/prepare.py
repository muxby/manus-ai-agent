"""Fixed offline QA preparation. No URLs, model/path/flag arguments, downloader.
Input bytes must already be staged in the fixed ignored fixture directory.
"""
from pathlib import Path
import hashlib
import json
import os
import shutil
import sys
import tarfile

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]/"target"/"owned-stdio-library-qa"
PIN=json.loads((HERE/"pinned-inputs.json").read_text())


def check(value, message):
    if not value:
        raise RuntimeError(message)


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()


def fixed_file(path, size, sha):
    check(path.is_file() and not path.is_symlink() and path.stat().st_size==size,
          "Missing expected regular fixed asset")
    check(digest(path)==sha, "Fixed asset digest mismatch")


def protected_dir(path):
    check(path.is_dir() and not path.is_symlink(), "Missing fixed fixture directory")
    s=path.stat()
    check(s.st_uid==os.geteuid() and not s.st_mode&0o022, "Unsafe fixture directory")


def exact_copy(source, dest, size, sha, mode):
    fixed_file(source,size,sha)
    with source.open("rb")as src,dest.open("xb")as out:
        shutil.copyfileobj(src,out,1024*1024)
    fixed_file(dest,size,sha)
    dest.chmod(mode)


def main():
    check(sys.argv[1:]==["--stage-fixed-reviewed-assets"],"Explicit fixed offline staging required")
    check(sys.platform=="linux" and os.uname().machine=="x86_64" and os.getuid()==os.geteuid()!=0,
          "Unprivileged x86_64 Linux required")
    os.umask(0o077)
    inputs=ROOT/"input"
    for d in [ROOT.parent,ROOT,inputs,inputs/"headers"]:
        protected_dir(d)
    release=PIN["official_cpu_archive"]
    archive=inputs/release["filename"]
    fixed_file(archive,release["size"],release["sha256"])
    prepared=ROOT/"prepared"
    prepared.mkdir(mode=0o700)  # never overwrite/reuse an earlier staging
    headers=prepared/"headers";headers.mkdir()
    runtime=prepared/"runtime";runtime.mkdir()
    syslibs=prepared/"system";syslibs.mkdir()
    for name,item in PIN["headers"].items():
        leaf=Path(name).name
        exact_copy(inputs/"headers"/leaf,headers/leaf,item["size"],item["sha256"],0o400)
        data=(headers/leaf).read_bytes()
        check(hashlib.sha1(f"blob {len(data)}\0".encode()+data).hexdigest()==item["git_blob"],
              "Pinned official Git blob mismatch")
    # Exact allowlist only; no tar path extraction or unreviewed links.
    expected=PIN["vendor_runtime"];seen=set()
    with tarfile.open(archive,"r:gz")as tar:
        for member in tar:
            leaf=member.name.removeprefix("llama-b13368/")
            if member.name!="llama-b13368/"+leaf or leaf not in expected:continue
            check(leaf not in seen,"Duplicate fixed runtime leaf")
            seen.add(leaf);dest=runtime/leaf;item=expected[leaf]
            if "link" in item:
                check(member.issym()and member.linkname==item["link"] and member.linkname in expected,
                      "Unknown fixed vendor link")
                dest.symlink_to(item["link"])
            else:
                check(member.isfile()and member.size==item["size"],"Wrong fixed vendor leaf")
                with tar.extractfile(member)as src,dest.open("xb")as out:shutil.copyfileobj(src,out,1024*1024)
                fixed_file(dest,item["size"],item["sha256"]);dest.chmod(0o400)
    check(seen==set(expected),"Incomplete fixed runtime allowlist")
    for name,item in PIN["system_runtime"].items():
        # Exact reviewed host *system library leaves* only, no directory mount.
        path=Path("/usr/lib/x86_64-linux-gnu")/item["resolved_name"]
        check(path.parent==Path("/usr/lib/x86_64-linux-gnu"),"Unexpected library source")
        exact_copy(path,syslibs/name,item["size"],item["sha256"],0o500)
    model=PIN["model"]
    exact_copy(inputs/"model.gguf",prepared/"model.gguf",model["size"],model["sha256"],0o400)
    print("Verified exact official CPU archive, seven headers, ten vendor leaves, six pinned system libraries and exact private GGUF bytes.")


if __name__=="__main__":main()
