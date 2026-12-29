"""HELD exact installed Linux functional-smoke package and ACL receipt gate.
Derived from reviewed attachment native normalization. No workflow activation.
"""
import argparse, hashlib, json, os, re, stat, subprocess, sys
from pathlib import Path

HELPER=".github/scripts/normalize_tauri_generated.py"
HELPER_SHA="90721927f50a1946de3162b86cebedf7774d9a7c327e6eb4091c7de85c58450b"
ACTIVATION="owner-open-native-functional-package-receipts"
SELF=".github/scripts/native_functional_package_receipt_held.py"
PRODUCT_BASE="a3187428c35e1f9eb601aadaea56d7b5d8749cc1"
EVIDENCE=".github/scripts/native_functional_qwen_evidence_held.py"
EVIDENCE_SHA="2dddd46f0ed011d0b1e8c60e41666a2e842cd8e1d2db015dfb0434a6b29cd816"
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

def own_guard_hash():
    source=git("show","HEAD:"+SELF)
    return hashlib.sha256(source).hexdigest()

def proof_digests(m,proof):
    return {k:hashlib.sha256(m["proof_file"](proof,name,"artifact",64*1024*1024).read_bytes()).hexdigest()
            for k,name in m["PROOF_FILES"].items()}

def compiled_receipt(m,repo,head,proof,record,*,generated):
    # Bind real build/test compiler records and every actual matched
    # OUT_DIR canonical ACL; no static editor schema is called compiled.
    main=m["artifact_paths"]("Linux",record["artifacts"])[0]
    outs=m["actual_cargo_proof"](repo,"Linux",proof,"package",m["expected_capability"](repo),main)
    require(tuple(record["out_dirs"])==outs and len(outs)>0)
    acl_values=[]
    for out in outs:
        name=out+"/acl-manifests.json"
        m["acl_guard"](repo,name)
        acl_values.append(m["content_hash"](m["read_json"](repo,name,"acl")))
    require(set(acl_values)=={m["ACL_HASH"]})
    result={"head":head,"guard_sha256":own_guard_hash(),"native_tree":m["NATIVE_TREE"],
            "compiled_acl_sha256":acl_values[0],"out_dirs":list(outs),
            "proof_digests":proof_digests(m,proof)}
    if generated:
        # Actual generated schema before normalization is independently
        # validated against the reviewed compiler-derived skeleton and IDs.
        for name in ("desktop-schema.json","linux-schema.json"):
            m["schema_guard"](repo,m["SCHEMA_DIR"]+"/"+name)
        schema=m["read_json"](repo,m["SCHEMA_DIR"]+"/linux-schema.json","schema-skeleton")
        result["compiled_schema_sha256"]=m["content_hash"](schema)
        require(result["compiled_schema_sha256"]==m["SCHEMA_REFERENCE_HASH"])
    return result

def verify_compiled(m,repo,head,proof,record):
    sealed=private_receipt(m,proof,"functional-compiled.json")
    current=compiled_receipt(m,repo,head,proof,record,generated=False)
    require(type(sealed) is dict and set(sealed)==set(current)|{"compiled_schema_sha256"})
    require(all(sealed[k]==v for k,v in current.items())
            and sealed["compiled_schema_sha256"]==m["SCHEMA_REFERENCE_HASH"])
    return sealed

def normalize_functional(m,repo,head,proof):
    require(not os.path.lexists(proof/"normalized-build.json")
            and not os.path.lexists(proof/"functional-compiled.json"))
    record=build_receipt(m,repo,head,"Linux",proof,"package")
    # Original strict plan validates physical source, actual generated
    # schemas, exact compiled permission set, cargo proof and artifact
    # layout before any source restoration.
    m["plan"](repo,head,"Linux",record["artifacts"],proof,"package")
    compiled=compiled_receipt(m,repo,head,proof,record,generated=True)
    result=m["normalize"](repo,head,"Linux",record["artifacts"],proof,"package")
    after=build_receipt(m,repo,head,"Linux",proof,"package")
    require(m["canonical"](record)==m["canonical"](after)
            and result["status"]=="passed" and result["artifact_digests_unchanged"] is True)
    save_private(proof,"normalized-build.json",after)
    save_private(proof,"functional-compiled.json",compiled)
    require(verify_frozen(m,repo,head,"Linux",proof,"package")==after)
    require(verify_compiled(m,repo,head,proof,after)==compiled)
    print("PASS: actual locked Linux compiled ACL and generated schema, restored reviewed source.")

def retained_deb(m,repo,head,record):
    value=retained(m,repo,"Linux",head,record)
    _,other=m["artifact_paths"]("Linux",record["artifacts"])
    return repo/"native-artifacts"/Path(other).name,value

def stage_deb(m,repo,head,proof):
    record=verify_frozen(m,repo,head,"Linux",proof,"package")
    verify_compiled(m,repo,head,proof,record)
    _,other=m["artifact_paths"]("Linux",record["artifacts"])
    out=repo/"native-artifacts"
    require(not os.path.lexists(out))
    out.mkdir(mode=0o700)
    src=m["regular"](repo,other,"artifact")
    dst=out/src.name
    with src.open("rb") as f,dst.open("xb") as d:
        for chunk in iter(lambda:f.read(1024*1024),b""):d.write(chunk)
    (out/"source-commit.txt").write_text(head+"\n",encoding="ascii")
    deb,value=retained_deb(m,repo,head,record)
    require(deb==dst and value["retained_sha256"]==record["artifacts"][other])
    save_private(proof,"retained-package.json",value)
    # Exact generated .deb and contained executable; installed bytes are
    # compared against its extraction, not inferred from product source.
    require(subprocess.check_output(["dpkg-deb","--field",str(deb),"Architecture"]).strip()==b"amd64")
    depends=subprocess.check_output(["dpkg-deb","--field",str(deb),"Depends"]).decode("utf-8")
    require(re.search(r"(^|[ ,])libxdo3([ ,(]|$)",depends) is not None)
    extraction=proof/"functional-deb-extracted"
    require(not os.path.lexists(extraction))
    extraction.mkdir(mode=0o700)
    subprocess.run(["dpkg-deb","--extract",str(deb),str(extraction)],check=True,stdout=subprocess.DEVNULL)
    bins=list((extraction/"usr/bin").iterdir())
    require(bins==[extraction/"usr/bin/manus-tauri"])
    exe=m["physical_absolute"](str(bins[0]),"artifact","file")
    with exe.open("rb") as f:require(f.read(5)==b"\x7fELF\x02")
    extracted={"head":head,"exe_sha256":file_sha(exe),"deb_sha256":value["retained_sha256"]}
    save_private(proof,"extracted-package.json",extracted)
    print("PASS: exact retained unsigned deb and extracted executable.")

def file_sha(p):
    p=Path(p)
    before=p.lstat()
    require(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and 0<before.st_size<=512*1024*1024)
    h=hashlib.sha256()
    with p.open("rb") as f:
        opened=os.fstat(f.fileno())
        require((opened.st_dev,opened.st_ino,opened.st_size)==(before.st_dev,before.st_ino,before.st_size))
        for chunk in iter(lambda:f.read(1024*1024),b""):h.update(chunk)
        after=os.fstat(f.fileno())
    require((after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns)==
            (opened.st_dev,opened.st_ino,opened.st_size,opened.st_mtime_ns))
    return h.hexdigest()

def installed_root_executable(exe):
    # The benign synthetic account must not own or be able to replace the
    # installed executable, or any directory on its physical fixed path.
    require(exe==Path("/usr/bin/manus-tauri") and exe.resolve(strict=True)==exe)
    for path in (exe,*exe.parents):
        st=path.lstat()
        require(st.st_uid==0 and not stat.S_IMODE(st.st_mode)&(0o022|stat.S_ISUID|stat.S_ISGID))
        if path==exe:
            require(stat.S_ISREG(st.st_mode) and st.st_nlink==1 and
                    bool(st.st_mode&stat.S_IXUSR))
        else:
            require(stat.S_ISDIR(st.st_mode))

def installed_receipts(m,repo,head,proof):
    record=verify_frozen(m,repo,head,"Linux",proof,"package")
    compiled=verify_compiled(m,repo,head,proof,record)
    deb,value=retained_deb(m,repo,head,record)
    require(private_receipt(m,proof,"retained-package.json")==value)
    extracted=private_receipt(m,proof,"extracted-package.json")
    exe=Path("/usr/bin/manus-tauri")
    installed_root_executable(exe)
    pkg=subprocess.check_output(["dpkg-deb","--field",str(deb),"Package"]).decode().strip()
    require(re.fullmatch(r"[a-z0-9.+-]{1,128}",pkg))
    fields=subprocess.check_output(["dpkg-query","-W","-f=${Status}\\t${Version}\\t${Architecture}\\n",pkg]).decode().strip().split("\t")
    require(len(fields)==3 and fields[0]=="install ok installed" and fields[2]=="amd64"
            and fields[1]==subprocess.check_output(["dpkg-deb","--field",str(deb),"Version"]).decode().strip())
    owner=subprocess.check_output(["dpkg-query","-S",str(exe)]).decode().strip().split(": ",1)
    require(len(owner)==2 and owner[0].split(":")[0]==pkg and owner[1]==str(exe))
    sha=file_sha(exe)
    installed_root_executable(exe)
    require(extracted=={"head":head,"exe_sha256":sha,"deb_sha256":value["retained_sha256"]})
    package={"source_commit":head,"deb_sha256":value["retained_sha256"],
             "installed_exe_sha256":sha,"guard_sha256":own_guard_hash(),"verified":True}
    acl={"source_commit":head,"guard_sha256":own_guard_hash(),
         "compiled_acl_sha256":compiled["compiled_acl_sha256"],
         "compiled_schema_sha256":compiled["compiled_schema_sha256"],"verified":True}
    return package,acl

def verified_installed_receipts(m,repo,head,proof):
    package,acl=installed_receipts(m,repo,head,proof)
    require(private_receipt(m,proof,"functional-package-receipt.json")==package
            and private_receipt(m,proof,"functional-acl-receipt.json")==acl)
    return package,acl

# Private fixed runner diagnostic receipts. These classify an aborted
# preparation/launcher; they are not the root-sealed semantic case oracle.
PREP_PHASES=("entry","installed-preflight","account-absence","work-create",
    "runtime-fetch","runtime-archive","runtime-extract","runtime-binary",
    "model-manifest","model-layers","runtime-model-tree","root-stage",
    "installed-before-account","group-create","user-create","staged-runner-reproof","dedicated-access",
    "dedicated-access-00-identity","dedicated-access-01-runner-read","dedicated-access-02-installed-exe-read",
    "dedicated-access-03-deb-read","dedicated-access-04-source-read","dedicated-access-05-package-receipt-read",
    "dedicated-access-06-acl-receipt-read","dedicated-access-07-runtime-read","dedicated-access-08-model-manifest-read",
    "dedicated-access-09-installed-exe-exec","dedicated-access-10-runtime-exec",
    "launcher-attempt","account-cleanup","projection-format")
BOOTSTRAP_PHASES=("entry","runner-account","account-arguments","account-records","account-locked-shadow",
                  "account-sudo-provenance","account-sudo-list","account-sudo-denial","stage-path",
                  "source-reproof","stage-runner-reproof","static-pins","root-parent","root-allocate",
                  "root-open","root-own","write-projector","write-supervisor","write-scope","write-meta",
                  "root-final","handoff")
LAUNCHER_PREFIX=("entry","retained-scope","root-bootstrap","root-bootstrap-return")+tuple(
    case+"-"+step for case in ("direct","team0","team1","team2","stop")
    for step in ("prepare-outer","namespace","record-outer","retained-scope","accept-prefix"))
LAUNCHER_TAIL=("project","root-cleanup","projection-format")
CLEANUP_STATUS={"verified","unverified","not-attempted"}
REFUSAL_PHASES={"fresh-installed-receipts-refused","evidence-identity-refused",
    "projection-absent","projection-empty","projection-oversize","projection-identity-refused",
    "projection-malformed","projection-shape-refused","projection-source-runtime-refused",
    "projection-row-refused","projection-count-refused","projection-cleanup-refused",
    "projection-output-refused","publish-context-refused"}
HISTORICAL_REFUSAL={"strict_deny":"pr208-failed-offscreen","explicit_latest":"held-not-run",
    "named_read":"held-not-run","enigo":"unverified","strict_visibility":"not-claimed","atomic_dispatch":"not-claimed"}

class ProjectionRefusal(Exception):
    def __init__(self,code):
        if code not in REFUSAL_PHASES:raise ValueError("refusal enum")
        self.code=code

def receipt_blank(state):
    return {"journal":state,"terminal":state,"phase":None,"first_failure":None,
            "first_rc":None,"rc":None,"cleanup":"unverified","cleanup_command_rc":None,"launcher_attempted":None,"launcher_rc":None,"bootstrap_command_rc":None}

def receipt_dir(proof):
    path=proof/"functional-stage-receipts"
    if not os.path.lexists(path):return "absent",None
    try:
        st=path.lstat()
        require(path.resolve(strict=True)==path and stat.S_ISDIR(st.st_mode)
                and st.st_uid==os.geteuid() and stat.S_IMODE(st.st_mode)==0o700)
        return "verified",path
    except Exception:return "identity-refused",None

def receipt_bytes(root,name,limit):
    path=root/name
    if not os.path.lexists(path):return "absent",None
    fd=None
    try:
        st=path.lstat()
        require(path.resolve(strict=True)==path and stat.S_ISREG(st.st_mode)
                and st.st_uid==os.geteuid() and st.st_nlink==1 and stat.S_IMODE(st.st_mode)==0o600)
        if st.st_size==0:return "empty",None
        if st.st_size>limit:return "oversize",None
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
        before=os.fstat(fd)
        def identity(v):return (v.st_dev,v.st_ino,v.st_size,v.st_mtime_ns,v.st_nlink,v.st_uid,v.st_mode)
        require(identity(before)==identity(st))
        with os.fdopen(fd,"rb",closefd=False) as handle:raw=handle.read(limit+1)
        require(len(raw)==before.st_size and identity(os.fstat(fd))==identity(before)
                and identity(path.lstat())==identity(before))
        return "verified",raw
    except Exception:return "identity-refused",None
    finally:
        if fd is not None:os.close(fd)

def phase_list(raw,kind):
    phases=raw.decode("ascii").splitlines()
    require(phases and raw==("\n".join(phases)+"\n").encode("ascii"))
    if kind=="prep":
        require(tuple(phases)==PREP_PHASES[:len(phases)])
    else:
        if "project" in phases:
            cut=phases.index("project")
            require(cut>=5 and tuple(phases[:cut])==LAUNCHER_PREFIX[:cut]
                    and tuple(phases[cut:])==LAUNCHER_TAIL[:len(phases)-cut])
        else:require(tuple(phases)==LAUNCHER_PREFIX[:len(phases)])
    return phases

def rc_value(v,*,positive=False):
    return type(v) is int and (1 if positive else 0)<=v<=255

def one_phase_receipt(m,root,kind):
    journal_state,raw=receipt_bytes(root,kind+"-phases",4096)
    terminal_state,terminal_raw=receipt_bytes(root,kind+"-terminal.json",4096)
    out=receipt_blank(journal_state);out["terminal"]=terminal_state;phases=None
    if journal_state=="verified":
        try:phases=phase_list(raw,kind);out["phase"]=phases[-1]
        except Exception:out["journal"]="shape-refused"
    if terminal_state!="verified":return out
    try:v=m["strict_json"](terminal_raw,"artifact",4096)
    except Exception:out["terminal"]="malformed";return out
    keys={"phase","first_failure","first_rc","rc","cleanup","cleanup_command_rc"}
    if kind=="prep":keys|={"launcher_attempted","launcher_rc"}
    else:keys|={"bootstrap_command_rc"}
    try:
        require(phases is not None and type(v) is dict and set(v)==keys and v["phase"]==phases[-1]
                and rc_value(v["rc"]) and v["cleanup"] in CLEANUP_STATUS
                and (v["cleanup_command_rc"] is None or rc_value(v["cleanup_command_rc"]))
                and (v["cleanup"]!="verified" or v["cleanup_command_rc"]==0)
                and (v["cleanup"]!="not-attempted" or v["cleanup_command_rc"] is None)
                and ((v["rc"]==0 and v["first_failure"]=="none" and v["first_rc"] is None)
                     or (v["rc"]!=0 and v["first_failure"] in phases and rc_value(v["first_rc"],positive=True))))
        if kind=="prep":
            attempted=v["launcher_attempted"];returned=v["launcher_rc"]
            require(type(attempted) is bool and attempted==("launcher-attempt" in phases)
                    and (returned is None or rc_value(returned))
                    and (attempted or returned is None))
            if "work-create" in phases:
                require(v["cleanup"]!="not-attempted")
            else:require(v["cleanup"]=="not-attempted")
            if v["cleanup"]=="verified":require("account-cleanup" in phases)
            if v["rc"]==0:
                require(tuple(phases)==PREP_PHASES and attempted and returned==0 and v["cleanup"]=="verified")
        else:
            command_rc=v["bootstrap_command_rc"]
            require(command_rc is None or rc_value(command_rc))
            if "root-bootstrap" not in phases:require(command_rc is None)
            if "root-bootstrap-return" in phases:require(command_rc==0)
            if "root-bootstrap" in phases:
                require(v["cleanup"]!="not-attempted")
            else:require(v["cleanup"]=="not-attempted")
            if v["cleanup"]=="verified":require("root-cleanup" in phases)
            if v["rc"]==0:require(tuple(phases)==LAUNCHER_PREFIX+LAUNCHER_TAIL and v["cleanup"]=="verified")
        out.update(v)
        out["journal"]="verified";out["terminal"]="verified"
    except Exception:out["terminal"]="shape-refused"
    return out

def bootstrap_blank(state,command_rc=None):
    return {"state":state,"command_rc":command_rc,"helper_rc":None,"status":None,"phase":None,
            "sudo_list_rc":None,"subcommand_rc":None,"allocation":"unknown",
            "cleanup":"unverified","cleanup_rc":None}


def child_rc(value):
    return type(value) is int and -128<=value<=255


def bootstrap_projection(m,root,launcher):
    # Helper transport is not semantic case evidence. Re-bind bounded
    # private capture to the actual outer launcher command rc and fixed
    # ordered helper stages. Never publish root path/inode or raw output.
    actual=launcher.get("bootstrap_command_rc") if launcher["terminal"]=="verified" else None
    if actual is not None and not rc_value(actual):actual=None
    state,raw=receipt_bytes(root,"bootstrap-transport.json",32768)
    if state!="verified":return bootstrap_blank(state,actual)
    try:transport=m["strict_json"](raw,"artifact",32768)
    except Exception:return bootstrap_blank("transport-malformed",actual)
    try:
        require(type(transport) is dict and set(transport)=={"command_rc","capture","payload"}
                and rc_value(transport["command_rc"]) and actual is not None
                and transport["command_rc"]==actual and transport["capture"] in ("bounded","oversize"))
        if transport["capture"]=="oversize":
            require(transport["payload"] is None)
            return bootstrap_blank("oversize",actual)
        payload=transport["payload"]
        require(type(payload) is str and len(payload.encode("utf8"))<=8192)
    except Exception:return bootstrap_blank("transport-identity-refused",actual)
    if not payload:return bootstrap_blank("helper-absent",actual)
    try:v=m["strict_json"](payload.encode("utf8"),"artifact",8192)
    except Exception:return bootstrap_blank("helper-malformed",actual)
    keys={"kind","run_id","phases","phase","status","rc","sudo_list_rc","subcommand_rc",
          "root_created","root_identity","cleanup","cleanup_rc"}
    try:
        run=os.environ.get("GITHUB_RUN_ID","")
        require(type(v) is dict and set(v)==keys and v["kind"]=="native-functional-root-bootstrap-v1"
                and type(run) is str and re.fullmatch(r"[1-9][0-9]{0,19}",run)
                and v["run_id"]==run and type(v["phases"]) is list and bool(v["phases"])
                and tuple(v["phases"])==BOOTSTRAP_PHASES[:len(v["phases"])]
                and v["phase"]==v["phases"][-1] and type(v["rc"]) is int and v["rc"] in (0,1)
                and v["rc"]==actual and v["status"]==("success" if actual==0 else "refused")
                and (v["sudo_list_rc"] is None or child_rc(v["sudo_list_rc"]))
                and (v["subcommand_rc"] is None or (child_rc(v["subcommand_rc"]) and v["subcommand_rc"]!=0))
                and (v["root_created"] is None or type(v["root_created"]) is bool)
                and v["cleanup"] in ("not-attempted","unverified","verified","handed-off")
                and (v["cleanup_rc"] is None or (type(v["cleanup_rc"]) is int and v["cleanup_rc"] in (0,1))))
        phase=v["phase"];phases=v["phases"];root_identity=v["root_identity"]
        if "account-sudo-denial" in phases:require(child_rc(v["sudo_list_rc"]))
        else:require(v["sudo_list_rc"] is None)
        if "stage-path" in phases:require(v["sudo_list_rc"]==0)
        if "root-allocate" not in phases:
            require(v["root_created"] is False and root_identity is None and v["cleanup"]=="not-attempted"
                    and v["cleanup_rc"] is None)
        else:
            require(v["root_created"] is not False and v["cleanup"]!="not-attempted")
            if v["root_created"] is None:require(root_identity is None)
        if root_identity is not None:
            require(v["root_created"] is True and type(root_identity) is dict
                    and set(root_identity)=={"dev","ino"} and all(type(root_identity[k]) is int
                    and 0<=root_identity[k]<=2**64-1 for k in root_identity) and root_identity["ino"]>0)
        if "root-open" in phases:require(root_identity is not None)
        if v["cleanup"]=="verified":
            require(actual==1 and v["cleanup_rc"]==0 and root_identity is not None and v["root_created"] is True)
        elif v["cleanup"]=="unverified":
            require(actual==1 and (v["cleanup_rc"] is None or v["cleanup_rc"]==1))
        else:require(v["cleanup_rc"] is None)
        if actual==0:
            require(tuple(phases)==BOOTSTRAP_PHASES and v["root_created"] is True and root_identity is not None
                    and v["cleanup"]=="handed-off" and v["sudo_list_rc"]==0 and v["subcommand_rc"] is None
                    and launcher["phase"] not in ("entry","retained-scope","root-bootstrap"))
        else:
            require(v["cleanup"]!="handed-off" and launcher["first_failure"]=="root-bootstrap"
                    and launcher["first_rc"]==actual)
        return {"state":"verified","command_rc":actual,"helper_rc":v["rc"],"status":v["status"],
                "phase":phase,"sudo_list_rc":v["sudo_list_rc"],"subcommand_rc":v["subcommand_rc"],
                "allocation":"created" if v["root_created"] is True else
                    "not-attempted" if v["root_created"] is False else "unknown",
                "cleanup":v["cleanup"],"cleanup_rc":v["cleanup_rc"]}
    except Exception:return bootstrap_blank("helper-shape-refused",actual)


def phase_receipts(m,proof,prep_rc):
    state,root=receipt_dir(proof)
    if root is None:
        return {"prep":receipt_blank(state),"launcher":receipt_blank(state),"bootstrap":bootstrap_blank(state),"launch_state":"unknown"}
    prep=one_phase_receipt(m,root,"prep");launcher=one_phase_receipt(m,root,"launcher")
    if prep["terminal"]=="verified" and prep["rc"]!=prep_rc:
        prep={**receipt_blank(prep["journal"]),"phase":prep["phase"],"terminal":"identity-refused"}
    binding=prep["terminal"]=="verified"
    if binding and launcher["terminal"]=="verified" and prep["launcher_rc"]!=launcher["rc"]:
        launcher={**receipt_blank(launcher["journal"]),"phase":launcher["phase"],"terminal":"identity-refused"}
    # "prelaunch-confirmed" only if a trusted exact prep terminal proves
    # no launcher attempt and neither launcher receipt exists. Missing
    # receipts are never treated as a zero model-request count.
    if binding and prep["launcher_attempted"] is False:
        launch_state=("prelaunch-confirmed" if launcher["journal"]==launcher["terminal"]=="absent" else "receipt-conflict")
    elif launcher["journal"]=="verified":
        launch_state="launcher-entered"
    elif binding and prep["launcher_attempted"] is True:
        launch_state="launcher-attempted-unknown"
    else:launch_state="unknown"
    return {"prep":prep,"launcher":launcher,"bootstrap":bootstrap_projection(m,root,launcher),"launch_state":launch_state}

def safe_phase_receipts(m,proof,prep_rc):
    try:return phase_receipts(m,proof,prep_rc)
    except Exception:return {"prep":receipt_blank("identity-refused"),"launcher":receipt_blank("identity-refused"),"bootstrap":bootstrap_blank("identity-refused"),"launch_state":"unknown"}

def refusal_projection(code,head,prep_rc,package_status,receipts):
    if code not in REFUSAL_PHASES:code="projection-output-refused"
    # Separate always-nonzero envelope. No raw exception/stdout/paths,
    # no new positive or inferred model counts from diagnostic receipts.
    value={"scope":"owned-native-functional-only","status":"functional-smoke-refused",
           "failure_phase":code,"diagnostic_head":head if type(head) is str and re.fullmatch(r"[0-9a-f]{40}",head) else None,
           "product_base":PRODUCT_BASE,"prep_rc":prep_rc if rc_value(prep_rc) else None,
           "package_proof":package_status,"phase_receipts":receipts,"cases":None,
           "successful_cases":None,"observed_http_records_sum":None,"observed_completed_posts_sum":None,
           "all_case_totals_verified":False,"actual_model":None,"historical":HISTORICAL_REFUSAL}
    print(json.dumps(value,sort_keys=True,separators=(",",":")))
    return 1

def public_projection(m,repo,proof,head,prep_rc):
    state={"phase":"fresh-installed-receipts-refused","package_proof":"unverified","receipts":None}
    try:
        return checked_public_projection(m,repo,proof,head,prep_rc,state)
    except ProjectionRefusal as ex:
        code=ex.code
    except Exception:
        code=state["phase"]
    receipts=state["receipts"] or safe_phase_receipts(m,proof,prep_rc)
    return refusal_projection(code,head,prep_rc,state["package_proof"],receipts)

def checked_public_projection(m,repo,proof,head,prep_rc,state):
    # The public evidence must independently reprove the actual installed
    # package and compiler receipts, not merely accept well-shaped hashes
    # reported by the functional case fixture or a previous workflow step.
    package,acl=verified_installed_receipts(m,repo,head,proof)
    state["package_proof"]="verified"
    state["receipts"]=safe_phase_receipts(m,proof,prep_rc)
    state["phase"]="evidence-identity-refused"
    expected_source={"product_base":PRODUCT_BASE,"diagnostic_head":head,
                     "deb_sha256":package["deb_sha256"],
                     "installed_exe_sha256":package["installed_exe_sha256"],
                     "compiled_acl_sha256":acl["compiled_acl_sha256"],
                     "compiled_schema_sha256":acl["compiled_schema_sha256"]}
    # The file is the prospective launcher/projector's bounded JSON only.
    # Never copy raw stdout, model response, paths, IDs or logs to a public
    # job. Re-validate fixed enums/counts and exact known identity metadata.
    src=git("show","HEAD:"+EVIDENCE)
    require(hashlib.sha256(src).hexdigest()==EVIDENCE_SHA)
    e={"__name__":"reviewed_functional_projection"}
    exec(compile(src,"<immutable-functional-evidence>","exec"),e)
    candidate=proof/"functional-public.json"
    if not os.path.lexists(candidate):raise ProjectionRefusal("projection-absent")
    state["phase"]="projection-identity-refused"
    f=m["physical_absolute"](str(candidate),"artifact","file")
    size=f.stat().st_size
    if size==0:raise ProjectionRefusal("projection-empty")
    if size>131072:raise ProjectionRefusal("projection-oversize")
    state["phase"]="projection-malformed"
    v=m["strict_json"](f.read_bytes(),"artifact",131072)
    state["phase"]="projection-shape-refused"
    order=list(e["CASES"])
    keys={"scope","status","successful_cases","cases","historical","observed_http_records_sum",
          "observed_completed_posts_sum","all_case_totals_verified","actual_model","transport","source",
          "observed_runtime","receipt_root_cleanup","outer_control","dedicated_account_and_stage_cleanup"}
    require(type(v) is dict and set(v)==keys and v["scope"]=="owned-native-functional-only"
            and v["historical"]==e["HISTORICAL"] and v["status"] in ("five-functional-semantic-pass","functional-smoke-incomplete")
            and type(v["all_case_totals_verified"]) is bool and type(v["successful_cases"]) is list
            and v["successful_cases"]==order[:len(v["successful_cases"])]
            and type(v["cases"]) is list and len(v["cases"])==len(order))
    state["phase"]="projection-source-runtime-refused"
    source=v["source"]
    if source is not None:
        require(e["valid_source"](source) and source==expected_source)
    runtime=v["observed_runtime"]
    if runtime is not None:
        require(e["valid_runtime"](runtime,complete=False) and "loaded_webkit_sha256" not in runtime)
    transport=v["transport"]
    if transport is not None:require(e["valid_tools"](transport))
    require(v["actual_model"] is None or v["actual_model"]==e["MODEL"])
    state["phase"]="projection-row-refused"
    positive_status={"functional-semantic-pass","prior-sealed-report-changed","prior-sealed-functional-pass"}
    rows=[]
    allowed_status={"functional-semantic-pass","functional-failed","functional-containment-unverified",
                    "functional-provenance-drift","functional-prefix-refused","functional-unsealed",
                    "prior-sealed-report-changed","prior-sealed-functional-pass","accepted-receipt-unverified",
                    "receipt-unverified","not-run","not-run-after-failure","unexpected-after-failure-unverified",
                    "fixture-scope-unverified"}
    for name,row in zip(order,v["cases"]):
        require(type(row) is dict and row.get("case")==name and type(row.get("status")) is str and row["status"] in allowed_status
                and all(e["nullable_count"](row.get(k)) for k in ("completed_posts","http_records")))
        r={k:row.get(k) for k in ("case","status","completed_posts","http_records")}
        if "expected_posts" in row:
            require(e["count"](row["expected_posts"],e["CASES"][name]));r["expected_posts"]=row["expected_posts"]
        if "source" in row:
            require(e["valid_source"](row["source"]));r["source"]=row["source"]
        if "observed_runtime" in row:
            require(e["valid_runtime"](row["observed_runtime"],complete=False));r["observed_runtime"]=row["observed_runtime"]
        if "stage" in row:
            require(row["stage"] in e["STAGES"]);r["stage"]=row["stage"]
        if "semantic" in row:
            require(row["semantic"] in ("not-run","completed-exact","cancelled-exact"));r["semantic"]=row["semantic"]
        if "display" in row:
            require(row["display"] in e["DISPLAY"]);r["display"]=row["display"]
        if "root_sealed" in row:
            require(type(row["root_sealed"]) is bool);r["root_sealed"]=row["root_sealed"]
        if "terminal_attempt_one" in row:
            require(type(row["terminal_attempt_one"]) is bool);r["terminal_attempt_one"]=row["terminal_attempt_one"]
        if "failure" in row:
            require(row["failure"] in e["FAILURES"]);r["failure"]=row["failure"]
        if "report_sha256" in row:
            require(row["report_sha256"] is None or e["sha"](row["report_sha256"]));r["report_sha256"]=row["report_sha256"]
        if "containment" in row:
            c=row["containment"]
            require(type(c) is dict and c.get("status") in ("verified","failed-or-unverified","unverified"))
            r["containment"]=c["status"]
        if "cleanup" in row:
            c=row["cleanup"]
            require(type(c) is dict and set(c)==e["CLEANUP"] and all(type(x) is bool for x in c.values()))
            r["cleanup"]=c
        if "app_identity" in row:
            require(e["valid_app_identity"](row["app_identity"]));r["app_identity"]=row["app_identity"]
        # Historical sealed positives remain historical, not a fresh clean
        # prefix. All positive rows nevertheless require exact identity and
        # original case semantics. Retain each bounded loaded WebKit digest
        # list instead of dropping the only per-case loaded-runtime evidence.
        if row["status"] in positive_status:
            observed=r.get("observed_runtime")
            require(r.get("source")==expected_source and source==expected_source
                    and e["valid_runtime"](observed)
                    and {k:x for k,x in observed.items() if k!="loaded_webkit_sha256"}==runtime
                    and r.get("stage")=="close"
                    and r.get("semantic")==("cancelled-exact" if name=="stop" else "completed-exact")
                    and r.get("display") in (("no-final-expected",) if name=="stop" else ("not-observed","center-display-observed"))
                    and r.get("root_sealed") is True and r.get("terminal_attempt_one") is True
                    and r.get("containment")=="verified" and row["containment"].get("outer_rc")==0
                    and all(e["count"](r.get(k),e["CASES"][name]) for k in ("expected_posts","completed_posts","http_records"))
                    and type(r.get("cleanup")) is dict and all(r["cleanup"].values())
                    and e["valid_app_identity"](r.get("app_identity"))
                    and r["app_identity"]["uid"]==42137 and r["app_identity"]["gid"]==42137
                    and e["sha"](r.get("report_sha256")))
        rows.append(r)
    state["phase"]="projection-count-refused"
    require(v["successful_cases"]==[r["case"] for r in rows if r["status"] in positive_status])
    require(v["observed_http_records_sum"]==sum(r["http_records"] for r in rows if type(r["http_records"]) is int)
            and v["observed_completed_posts_sum"]==sum(r["completed_posts"] for r in rows if type(r["completed_posts"]) is int))
    state["phase"]="projection-cleanup-refused"
    cleanup={k:v[k] for k in ("receipt_root_cleanup","outer_control","dedicated_account_and_stage_cleanup")}
    require(all(value in ("verified","unverified") for value in cleanup.values()))
    positive=(prep_rc==0 and v["status"]=="five-functional-semantic-pass" and v["successful_cases"]==order
              and v["all_case_totals_verified"] is True and all(x=="verified" for x in cleanup.values())
              and source is not None and runtime is not None and transport is not None and v["actual_model"]==e["MODEL"]
              and all(r["status"]=="functional-semantic-pass" and r.get("root_sealed") is True
                      and r.get("terminal_attempt_one") is True and r.get("containment")=="verified"
                      and e["count"](r["completed_posts"],e["CASES"][r["case"]])
                      and e["count"](r["http_records"],e["CASES"][r["case"]]) for r in rows))
    state["phase"]="projection-output-refused"
    print(json.dumps({"scope":"owned-native-functional-only","status":"five-functional-semantic-pass" if positive else "functional-smoke-incomplete",
                      "phase_receipts":state["receipts"],"prep_rc":prep_rc,"package_proof":"verified",
                      "diagnostic_head":head,"product_base":PRODUCT_BASE,"cases":rows,"source":source,
                      "observed_runtime":runtime,"transport":transport,"model":v["actual_model"],
                      "successful_cases":v["successful_cases"],"cleanup":cleanup,
                      "observed_http_records_sum":v["observed_http_records_sum"],
                      "observed_completed_posts_sum":v["observed_completed_posts_sum"],
                      "historical":e["HISTORICAL"]},sort_keys=True,separators=(",",":")))
    return 0 if positive else 1

def functional_main():
    if ACTIVATION is None:
        raise SystemExit("HELD: functional package receipt gate inactive")
    p=argparse.ArgumentParser()
    p.add_argument("action",choices=("normalize","stage","seal-installed","verify-installed","publish"))
    p.add_argument("--prep-rc",type=int)
    a=p.parse_args()
    try:
        m=load_helper()
        repo,head,platform,proof=context(m,"package")
        require(platform=="Linux" and git("rev-parse","HEAD^").decode().strip()==PRODUCT_BASE
                and git("rev-parse","HEAD:src-tauri").decode().strip()==m["NATIVE_TREE"])
        if a.action=="publish":
            require(type(a.prep_rc) is int and 0<=a.prep_rc<=255)
            raise SystemExit(public_projection(m,repo,proof,head,a.prep_rc))
        require(a.prep_rc is None)
        if a.action=="normalize":normalize_functional(m,repo,head,proof)
        elif a.action=="stage":stage_deb(m,repo,head,proof)
        else:
            if a.action=="seal-installed":
                package,acl=installed_receipts(m,repo,head,proof)
                save_private(proof,"functional-package-receipt.json",package)
                save_private(proof,"functional-acl-receipt.json",acl)
            else:
                verified_installed_receipts(m,repo,head,proof)
            print("PASS: retained exact installed executable/package and actual compiled ACL/schema receipt.")
    except Exception:
        if a.action=="publish":
            unread={"prep":receipt_blank("identity-refused"),"launcher":receipt_blank("identity-refused"),"bootstrap":bootstrap_blank("identity-refused"),"launch_state":"unknown"}
            raise SystemExit(refusal_projection("publish-context-refused",None,a.prep_rc,"unverified",unread))
        raise SystemExit("REFUSED: functional native package/ACL proof")

if __name__=="__main__":functional_main()
