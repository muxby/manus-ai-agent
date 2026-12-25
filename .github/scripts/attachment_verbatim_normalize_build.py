"""Exact Attachment-verbatim native package/vault normalization and identity binding.
Executed from an immutable reviewed Git blob; no arbitrary paths or uploads.
"""
import argparse, hashlib, json, os, re, stat, subprocess, sys
from pathlib import Path

HELPER=".github/scripts/normalize_tauri_generated.py"
HELPER_SHA="03a97d8408b36403f2a04473eb2a3d443b8b4c3f6d9f1855e55f5a92e412ff3a"
def require(ok):
    if not ok:raise ValueError("exact local native artifact proof")
def git(*args):
    return subprocess.check_output(["git","-c","core.fsmonitor=false",*args],stderr=subprocess.DEVNULL)
def load_helper():
    src=git("show","HEAD:"+HELPER)
    require(hashlib.sha256(src).hexdigest()==HELPER_SHA)
    m={"__name__":"reviewed_tauri_normalization"}
    exec(compile(src,"<immutable-reviewed-tauri-normalization>","exec"),m)
    return m

def digest_copy(m,repo,rel):
    file=m["regular"](repo,rel,"artifact")
    s=file.lstat()
    require(0<s.st_size<=512*1024*1024)
    h=hashlib.sha256()
    with file.open("rb") as f:
        before=os.fstat(f.fileno());require((before.st_dev,before.st_ino,before.st_size,before.st_nlink)==(s.st_dev,s.st_ino,s.st_size,s.st_nlink))
        for chunk in iter(lambda:f.read(1<<20),b""):h.update(chunk)
        after=os.fstat(f.fileno());require((after.st_dev,after.st_ino,after.st_size,after.st_nlink)==(s.st_dev,s.st_ino,s.st_size,s.st_nlink))
    return h.hexdigest()

def package_identity(m,repo,platform):
    target=repo/m["RELEASE"]
    main=(target/("manus-tauri.exe" if platform=="Windows" else "manus-tauri")).relative_to(repo).as_posix()
    sub,suffix={"Windows":("nsis",".exe"),"Linux":("deb",".deb"),"macOS":("macos",".app")}[platform]
    bundle=m["physical_absolute"](str(target/"bundle"/sub),"artifact")
    matches=[p for p in bundle.iterdir() if p.name.endswith(suffix)]
    require(len(matches)==1)
    other=matches[0]
    if platform=="macOS":
        m["physical_absolute"](str(other),"artifact");other=other/"Contents/MacOS/manus-tauri"
    rel=other.relative_to(repo).as_posix()
    artifacts={main:m["digest_file"](repo,main,True),rel:m["digest_file"](repo,rel)}
    m["artifact_paths"](platform,artifacts)
    mac=m["mac_app_tree_digest"](repo,artifacts) if platform=="macOS" else None
    return artifacts,mac

def private_receipt(m,root,name):
    p=m["physical_absolute"](str(root/name),"artifact","file")
    require(0<p.stat().st_size<=16384)
    return m["strict_json"](p.read_bytes(),"artifact",16384)
def save_private(root,name,value):
    with (root/name).open("xb") as f:f.write(json.dumps(value,sort_keys=True,separators=(",",":")).encode("utf-8"))

def context(m,phase):
    repo=Path.cwd().resolve(strict=True)
    platform=os.environ.get("RUNNER_OS")
    head=os.environ.get("MANUS_PUBLIC_OPEN_VERIFIED_SHA","")
    require(phase in ("package","vault") and m["valid_phase"](platform,phase))
    require(re.fullmatch(r"[0-9a-f]{40}",head) is not None and git("rev-parse","HEAD").decode().strip()==head)
    # The caller creates this precise private per-job directory before the
    # locked build. No repo-relative, user-selected or generalized path.
    temp=Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    proof=m["physical_absolute"](str(temp/("manus-attachment-verbatim-"+phase+"-proof")),"cargo-metadata")
    require(not proof.is_relative_to(repo))
    return repo,head,platform,proof

def build_receipt(m,repo,head,platform,proof,phase):
    artifacts,mac=package_identity(m,repo,platform)
    main=m["artifact_paths"](platform,artifacts)[0]
    copies=m["actual_cargo_proof"](repo,platform,proof,phase,m["expected_capability"](repo),main)
    return {"head":head,"platform":platform,"phase":phase,"artifacts":artifacts,"mac_app_tree_sha256":mac,"out_dirs":list(copies)}
def verify_frozen(m,repo,head,platform,proof,phase):
    # Subsequent native checks repeat authority + actual artifact + clean
    # source proof; a new build or substitution cannot silently use old hashes.
    m["source_guard"](repo,head,())
    m["output_guard"](repo,(),platform,phase)
    current=build_receipt(m,repo,head,platform,proof,phase)
    stored=private_receipt(m,proof,"normalized-build.json")
    require(m["canonical"](current)==m["canonical"](stored))
    m["artifact_guard"](repo,platform,current["artifacts"],current["mac_app_tree_sha256"])
    return stored

def retained(m,repo,platform,head,record):
    root=repo/"native-artifacts";m["local_dir"](root,"artifact")
    main,other=m["artifact_paths"](platform,record["artifacts"])
    name="Manus-macos-arm64.zip" if platform=="macOS" else Path(other).name
    require({p.name for p in root.iterdir()}=={name,"source-commit.txt"})
    stamp=m["read_bounded"](repo,"native-artifacts/source-commit.txt","artifact",128)
    require(stamp in (head.encode()+b"\n",head.encode()+b"\r\n"))
    digest=digest_copy(m,repo,"native-artifacts/"+name)
    if platform!="macOS":require(digest==record["artifacts"][other])
    return {"head":head,"platform":platform,"retained_sha256":digest}

def run(action,phase,m):
    repo,head,platform,proof=context(m,phase)
    if action=="normalize":
        require(not os.path.lexists(proof/"normalized-build.json"))
        before=build_receipt(m,repo,head,platform,proof,phase)
        result=m["normalize"](repo,head,platform,before["artifacts"],proof,phase,before["mac_app_tree_sha256"])
        after=build_receipt(m,repo,head,platform,proof,phase)
        require(m["canonical"](before)==m["canonical"](after) and result["status"]=="passed" and result["artifact_digests_unchanged"] is True)
        save_private(proof,"normalized-build.json",after)
        verify_frozen(m,repo,head,platform,proof,phase)
        print("PASS: exact compiled permissions, canonical generated documents and package digests.")
        return
    record=verify_frozen(m,repo,head,platform,proof,phase)
    if action in ("seal-retained","verify-retained"):
        require(phase=="package")
        value=retained(m,repo,platform,head,record)
        if action=="seal-retained":save_private(proof,"retained-package.json",value)
        else:require(m["canonical"](private_receipt(m,proof,"retained-package.json"))==m["canonical"](value))
    print("PASS: exact normalized local package identity.")

def main():
    p=argparse.ArgumentParser();p.add_argument("action",choices=("normalize","verify","seal-retained","verify-retained"));p.add_argument("phase",choices=("package","vault"))
    a=p.parse_args();m={}
    try:m=load_helper();run(a.action,a.phase,m)
    except Exception as e:
        category=getattr(e,"category","internal")
        if category not in m.get("CATEGORIES",()):category="internal"
        print("FAIL: exact local native normalization or identity ("+category+").",file=sys.stderr)
        return 1
    return 0
if __name__=="__main__":sys.exit(main())
