"""Private proof only for the exact native read-only preview acceptance.
No desktop input authority. No new capture/permission/product native code.
The workflow invokes this guard from an immutable blob before any local
program, including after the compiler and native fixture. All real identity
and Cargo records remain private; never return raw output or filenames.
"""
from __future__ import annotations
import argparse, hashlib, json, os, re, stat, subprocess, sys
from pathlib import Path, PurePosixPath

BASE="98623f86e427a4ac8868adc54640140208eddbd6"
BASE_TREE="6e7db59a705fc24d0ebf93c740d63c80e57173b9"
NATIVE="71275e8ac5c77c0d8eba08b0c68d36594039644f"
WORKFLOW=".github/workflows/public-wgc-preview-typed.yml"
NORMALIZER=".github/scripts/normalize_tauri_generated.py"
NORMALIZER_SHA="da6ce7f355917050bf1323deac607ddded9c863f6d6a40cc5584556af35f2e71"
RECEIPT=".github/scripts/wgc_recovery_receipt.py"
EVIDENCE="native-smoke-evidence/windows-startup.json"
BASELINE="wgc-owned-build-baseline.json"
PHASES=("initial","dependencies","prebuild","normalize","normalized","receipt")
ROOTS=("node_modules","dist","src-tauri/target")
GENERATED_TRACKED=tuple("src-tauri/gen/schemas/"+name for name in
 ("capabilities.json","acl-manifests.json","desktop-schema.json","windows-schema.json"))

def need(value):
    if not value:raise ValueError("fixed WGC boundary refused")
def git(repo,*args):
    return subprocess.check_output(["git","-c","core.fsmonitor=false","-C",str(repo),*args],stderr=subprocess.DEVNULL)
def rows(raw):
    need(not raw or raw.endswith(b"\0"))
    return raw.split(b"\0")[:-1]
def immutable_module(repo,path,sha=None):
    source=git(repo,"show","HEAD:"+path)
    if sha is not None:need(hashlib.sha256(source).hexdigest()==sha)
    mod={"__name__":"reviewed_support","__file__":"<reviewed-support>"}
    exec(compile(source,"<reviewed-support>","exec"),mod)
    return mod
def reviewed_tree(repo,head,digest):
    need(re.fullmatch(r"[0-9a-f]{40}",head) and re.fullmatch(r"[0-9a-f]{64}",digest))
    need(git(repo,"rev-parse","HEAD").decode().strip()==head)
    header=git(repo,"cat-file","commit",head).split(b"\n\n",1)[0]
    need([x for x in header.splitlines() if x.startswith(b"parent ")]==[b"parent "+BASE.encode()])
    need(git(repo,"rev-parse",BASE+"^{tree}").decode().strip()==BASE_TREE)
    need(git(repo,"rev-parse","HEAD:src-tauri").decode().strip()==NATIVE)
    tree=rows(git(repo,"ls-tree","-r","-z","HEAD"))
    entries=[];tracked=set();found=0
    for row in tree:
        meta,name=row.split(b"\t",1);mode,kind,oid=meta.decode("ascii").split()
        name=name.decode("utf-8")
        need(mode=="100644" and kind=="blob" and re.fullmatch(r"[0-9a-f]{40}",oid))
        need(name not in tracked and not name.startswith("/") and not any(c in name for c in '\\:\t\r\n"') and
             all(p not in ("",".","..",".git") for p in name.split("/")))
        tracked.add(name)
        if name==WORKFLOW:found+=1
        else:entries.append(row)
    need(found==1 and hashlib.sha256(b"\0".join(entries)+b"\0").hexdigest()==digest)
    return tracked

def phase_inventory(repo,tracked,m,phase):
    need(phase in PHASES)
    roots=() if phase=="initial" else (ROOTS[:1] if phase in ("dependencies","prebuild") else ROOTS)
    extra=set()
    if phase in ("prebuild","normalize","normalized","receipt"):extra.add("ci-bundle.json")
    if phase=="normalize":extra.update(m["PERMISSION_PATHS"])
    if phase=="receipt":extra.add(EVIDENCE)
    files=set(tracked)|extra
    need(not any(f==r or f.startswith(r+"/") for f in files for r in roots))
    dirs=set(roots)
    for f in files|set(roots):
        dirs.update(p.as_posix() for p in PurePosixPath(f).parents if p!=PurePosixPath("."))
    actual_files=set();actual_dirs=set();stack=[repo]
    while stack:
        for path in stack.pop().iterdir():
            name=path.relative_to(repo).as_posix()
            if name==".git":m["local_dir"](path,"output-path")
            elif name in dirs:
                m["local_dir"](path,"output-path");actual_dirs.add(name)
                if name not in roots:stack.append(path)
            elif name in files:
                m["regular"](repo,name,"output-path");actual_files.add(name)
            else:need(False)
    need(actual_files==files and actual_dirs==dirs)
    # No ignore exemption outside strictly permitted compilation roots.
    args=["ls-files","--others","-z","--","."]
    args.extend(":(exclude,top)"+r+"/**" for r in roots)
    need(m["git_paths"](repo,*args,category="output-path")==extra)
    if "ci-bundle.json" in extra:
        config=m["read_json"](repo,"ci-bundle.json","output-path",4096)
        need(m["canonical"](config)==m["canonical"](m["expected_config"]("ci-bundle.json","wgc")))

def preflight(repo,head,digest,phase):
    repo=Path(repo)
    need(repo.is_absolute() and repo.resolve(strict=True)==repo)
    tracked=reviewed_tree(repo,head,digest)
    m=immutable_module(repo,NORMALIZER,NORMALIZER_SHA)
    m["source_guard"](repo,head,GENERATED_TRACKED if phase=="normalize" else ())
    phase_inventory(repo,tracked,m,phase)
    return m

def artifacts(repo,m):
    release=m["RELEASE"]
    nsis=repo/release/"bundle/nsis"
    m["local_dir"](nsis,"artifact")
    packs=list(nsis.glob("*.exe"))
    need(len(packs)==1)
    path=packs[0].relative_to(repo).as_posix()
    files={release+"/manus-tauri.exe":"",path:""}
    standalone,_=m["artifact_paths"]("Windows",files)
    return {p:m["digest_file"](repo,p,p==standalone) for p in files}

def proof_root(repo,m,root):
    path=m["physical_absolute"](str(root),"cargo-metadata")
    need(not path.is_relative_to(repo) and not repo.is_relative_to(path))
    return path

def check_compiled(repo,m,root,files):
    m["artifact_guard"](repo,"Windows",files)
    standalone,_=m["artifact_paths"]("Windows",files)
    return m["actual_cargo_proof"](repo,"Windows",root,"wgc",m["expected_capability"](repo),standalone)

def normalize(repo,head,digest,proof):
    m=preflight(repo,head,digest,"normalize")
    root=proof_root(repo,m,proof)
    baseline=root/BASELINE
    need(not os.path.lexists(baseline))
    files=artifacts(repo,m)
    copies=check_compiled(repo,m,root,files)
    # Both actual Cargo metadata and exact generated permission files must
    # pass before restoring only the four tracked generated editor docs.
    result=m["normalize"](repo,head,"Windows",files,root,"wgc")
    need(result=={"status":"passed","restored_documents":4,"removed_exact_generated_files":16,
                  "validated_app_out_dirs":len(copies),"artifact_digests_unchanged":True,
                  "mac_app_tree_content_and_selected_metadata_unchanged":False})
    m=preflight(repo,head,digest,"normalized")
    need(check_compiled(repo,m,root,files)==copies)
    with baseline.open("xb") as f:f.write(m["canonical"]({"head":head,"artifacts":files,"execution_out_dirs":list(copies)}))
    m["proof_file"](root,"cargo-build.jsonl","cargo-build",64*1024*1024)
    print("PASS: exact Windows WGC build-only generated permission normalization.")

def read_baseline(repo,head,digest,proof,phase):
    m=preflight(repo,head,digest,phase)
    root=proof_root(repo,m,proof)
    path=m["physical_absolute"](str(root/BASELINE),"artifact","file")
    need(0<path.stat().st_size<=16384)
    state=m["strict_json"](path.read_bytes(),"artifact",16384)
    need(type(state) is dict and set(state)=={"head","artifacts","execution_out_dirs"} and state["head"]==head)
    files=state["artifacts"]
    need(artifacts(repo,m)==files)
    copies=check_compiled(repo,m,root,files)
    need(state["execution_out_dirs"]==list(copies))
    return m,files

def check_receipt(repo,head,digest,proof):
    m,files=read_baseline(repo,head,digest,proof,"receipt")
    standalone,package=m["artifact_paths"]("Windows",files)
    path=m["regular"](repo,standalone,"artifact") if (repo/standalone).stat().st_nlink==1 else m["physical_absolute"](str(repo/standalone),"artifact","file",True)
    need(path.stat().st_size<=256*1024*1024)
    exe=path.read_bytes()
    old,new=b"__TAURI_BUNDLE_TYPE_VAR_UNK",b"__TAURI_BUNDLE_TYPE_VAR_NSS"
    need(exe.count(old)==1 and hashlib.sha256(exe).hexdigest()==files[standalone])
    payload=hashlib.sha256(exe.replace(old,new,1)).hexdigest()
    private=m["read_bounded"](repo,EVIDENCE,"artifact",262144)
    # The installed Windows script emits UTF-8 BOM. Strict duplicate/nonfinite
    # refusal; original 15 exact typed WGC checks and 4 owned exits untouched.
    data=m["strict_json"](private.removeprefix(b"\xef\xbb\xbf"),"artifact",262144)
    receipt=immutable_module(repo,RECEIPT)
    receipt["checked"](data,head,files[package],files[standalone],payload)
    print("PASS: installed read-only WGC; 15 exact checks; four owned fixture processes exited; no native input authority.")

def main():
    p=argparse.ArgumentParser();p.add_argument("phase",choices=PHASES);p.add_argument("--head",required=True);p.add_argument("--digest",required=True);p.add_argument("--proof")
    a=p.parse_args()
    try:
        repo=Path.cwd()
        if a.phase=="normalize":need(a.proof is not None);normalize(repo,a.head,a.digest,Path(a.proof))
        elif a.phase=="normalized":need(a.proof is not None);read_baseline(repo,a.head,a.digest,Path(a.proof),"normalized");print("PASS: exact normalized WGC source and executable identity.")
        elif a.phase=="receipt":need(a.proof is not None);check_receipt(repo,a.head,a.digest,Path(a.proof))
        else:need(a.proof is None);preflight(repo,a.head,a.digest,a.phase);print("PASS: exact reviewed WGC source phase.")
    except Exception:
        print("FAIL: fixed exact WGC source/proof boundary.",file=sys.stderr);return 1
    return 0
if __name__=="__main__":raise SystemExit(main())
