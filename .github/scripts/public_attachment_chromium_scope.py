"""After-checkout exact synthetic public PR opening receipt. No network or actions."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import stat

REPO = "muxby/manus-ai-agent"
REPO_ID = 1245806311
OWNER = "muxby"
BASE_SHA = "da8b95536c0d291a575d91c5a8f09006129243c7"
BRANCH = "manus-sprint-attachment-chromium-20261225-v2-artifact-free"


# A locked Chromium synthetic attachment fixture run is legitimate only for the
# exact independently reviewed corrected product/test source and test-only
# browser harness. Pin every non-CI top-level object and all independent CI scripts/workflows.
REVIEWED_SOURCE_OBJECTS = {
    ".github/scripts/attachment-browser-version.mjs": "dc30b1f507239b056dd22099bcc806ca13e525dc",
    ".github/scripts/attachment-public-chromium.sh": "3d7e8815532a05cd048b63e5676c7c1b9896726e",
    ".github/scripts/attachment_public_chromium_evidence.py": "b4c0c12313783ac4fc68e30b9d63481dc52c93f4",
    ".github/scripts/linux-qwen-native.py": "5ed58ad801adbb19497fcd018889b50749ddc4a8",
    ".github/scripts/linux-qwen-native.sh": "996753784a571913e7a1fdffeded2ffc1dbf8522",
    ".github/scripts/linux-workflow-native.sh": "3bd21cdc8ec58615bad99b5ef954fde22ee2782c",
    ".github/scripts/linux-workspace-native.py": "2947e6db4e6f189c11a5d7c3b9bea0670d613103",
    ".github/scripts/linux-workspace-native.sh": "53762a84f6c5acd9e005b3d2cba578829453528e",
    ".github/scripts/linux_qwen_note_lookup.py": "b83d2c4fd4e33d6953d778cf6be5806650cd2197",
    ".github/scripts/linux_qwen_notes.py": "7cfe134d66b9e66becb1442d00c2e38c2842bdce",
    ".github/scripts/linux_qwen_team.py": "5edfad82cc1159733ff456b2304c8e60cd1110d1",
    ".github/scripts/macos_package_check.py": "fb75572e0aab22790fcb37e94ba9a63a2ae60e5e",
    ".github/scripts/public-native-build-env.sh": "5f2503874acf402ff3cb28486be2d8feb765b2a3",
    ".github/scripts/public_native_evidence.py": "aa2ae919f025ee38b196266a667e3e09860ce1bb",
    ".github/scripts/public_native_open_scope.py": "358d88c4cf3932e57cd7b1915f231060645d6151",
    ".github/scripts/test_attachment_public_chromium.py": "6814fceeb1fd56ec765782042b9320370df5b2e9",
    ".github/scripts/test_macos_package_check.py": "4ace45ff51f196eabd933e083e0348ddefe53b87",
    ".github/scripts/test_pr32_native_guards.py": "7784cfde8b20d5f70b7c9f8820976fa8993333a3",
    ".github/scripts/test_public_native_build_env.py": "271ecba51059a9a490502798a95c16c61927b363",
    ".github/scripts/test_public_native_evidence.py": "e8e675206753bb047f575da3ec9bede2870ce86b",
    ".github/scripts/test_public_native_open_scope.py": "3edbe912c76b7e98c02c46d01ea5d37475f79b42",
    ".github/scripts/test_workflow_native_cases.py": "cf6a76bf9a84ec41e76629d1c5906298ef533ad8",
    ".github/scripts/windows-caption.cs": "85c879e7a7a9dc5fabc0cd6d12c81d15f8b38276",
    ".github/scripts/windows-preview-fixture.ps1": "3d47f242bed17ac922affa3465804620870cc0c3",
    ".github/scripts/windows-startup.ps1": "d0f503db7266a61970e31a05b0ddbd07e341e62d",
    ".github/scripts/windows-vault-slot.cs": "6d22a08a4872d2bf291f44cdd622847136ded0a4",
    ".github/scripts/windows-vault-smoke.ps1": "6dc429b5e20c96f7af447b483d34b36a20a0dd2f",
    ".github/scripts/windows-window-preview.ps1": "fa3d472f0ecb428e144c624d255dadf9ee978523",
    ".github/scripts/workflow_native_cases.py": "79232e644702a2d2b8745a5739e4aaaba772ba1b",
    ".github/scripts/workspace-native-dialog.ps1": "d0699da4092fb7a7fff4a692de1e5177a0c8e2ae",
    ".github/scripts/workspace_native_cases.py": "850334ab617dbb6917452ff1b22999c4ed3eedf8",
    ".github/scripts/workspace_native_dialog.py": "c7decc27ad230181917c2c646a9353bd14902fe6",
    ".github/workflows/native-packages.yml": "10c93d46fcbb84ee53abaa68a892f378cd638c1d",
    ".github/workflows/native-public-synthetic-open.yml": "92ac0bafb95bc44bf58a0b15fe80e9f927b863da",
    ".github/workflows/offline-regression.yml": "6401cc1e69e5ebb9b6a8d7fcdebdee610c0c3ae9",
    ".github/workflows/windows-native-check.yml": "dfd4f77c46074ebc686762252dcd704209486728",
    ".github/workflows/windows-native-vault.yml": "bc23a33d7da9c7de9200dce4d282a74fa4b5800b",
    ".github/workflows/windows-native-window-preview.yml": "74ca7fbae1d0affdac623da9708e218366e4b638",
    ".gitignore": "d055d3da447321b4b38e79533ed133652d8c4f60",
    "CHANGELOG.md": "5bb4186b95136f167a7e1cbcb9618c78bdd8a20c",
    "GUIDE.md": "f74759f1ce98d11fac4aabb6b18a903bab27dd65",
    "LICENSE": "72558902aa82df436df50e4a1546ec5bac979659",
    "README.md": "99f16a0aa7f2cb35a29efcf5f39399a1f2f5a1d7",
    "check_console.mjs": "aa9838ac12538a0587531630983727ff7671a34c",
    "docs": "9e045ad1dd98d3bca7eda3f9d7b6071efbaf216f",
    "index.html": "dcec7a89a5f3a919fd01985c234bfe5eaa9b167e",
    "metadata.json": "1ec059c99ecab1ec2a7a8353cee9218d944c5017",
    "package-lock.json": "2a89ba7d18705711d0d015e06a2a7781526d72dd",
    "package.json": "a6a81d0242fa1768e7e0128691d0e47aab37d913",
    "playwright.config.ts": "d7e2f337944faec033cbf22ad7ed14232a3f8389",
    "pnpm-lock.yaml": "b7a646897b707ae1c5c89ac71dbc441b0e9513b4",
    "pnpm-workspace.yaml": "1564903718d38cd7efef4be97508075d2df6dbfe",
    "public": "4ba5aad17af156a4fd14ce835811905a8cfaa619",
    "src": "a89e3f47e421e7d8f4f214c8e5447851f1b10d14",
    "src-tauri": "71275e8ac5c77c0d8eba08b0c68d36594039644f",
    "src/agent-core/agent.ts": "dcf4aa6efc55ad9c6c31906d0c3a92a1f293f472",
    "src/agent-core/htmlVerbatimReport.ts": "cca2cf904591def4042bc90e344791c229556664",
    "src/agent-core/os/index.ts": "25d06d8b806d410d5680fe626f9d1e47992fec46",
    "src/components/MessageFeed/MessageItem.tsx": "354f1405d274c9eb3d6ee6716034e7311a27c700",
    "src/components/layout/WorkspaceCanvas.tsx": "355b0331deabf46d61d72985d8c587c629c17b8c",
    "src/tools/attachments/index.ts": "72e9ff186a2045bcf336501136ae96760e6f8cac",
    "src/tools/registry.ts": "318cdc0c465290752860945941c749acaf4b5a16",
    "tests": "5944eeea9cc1b8f1ffae15b9e360a35e51d776ea",
    "tests/e2e/attachment-read.spec.ts": "ea17e55667dae2794458cf41252c8bf665d0255d",
    "tsconfig.json": "0057fbd7fb911f65d09b3e7e6450c336f07b592e",
    "vite.config.ts": "8e03af38a3637ae7744fef63a50f6eb2ebb7a1fe",
    "vitest.config.ts": "a4297a48fb479fc3ada2819829a7e00b7190e360"
}


def exact_reviewed_source(resolve):
    return all(resolve(path)==oid for path,oid in REVIEWED_SOURCE_OBJECTS.items())


def exact_reviewed_root(paths):
    return set(paths)=={".github"}|{path for path in REVIEWED_SOURCE_OBJECTS if "/" not in path}


def pristine_scripts(cwd=None):
    # Test/fixture/projector code executes from the worktree. No generated
    # outputs are expected in this directory. Include ignored/shadow files;
    # ls-files --others intentionally DOES NOT use --exclude-standard.
    for args in (["git","diff","--quiet","--",".github/scripts"],
                 ["git","diff","--cached","--quiet","--",".github/scripts"]):
        if subprocess.run(args,cwd=cwd,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode!=0:return False
    untracked=subprocess.run(["git","ls-files","--others","-z","--",".github/scripts"],cwd=cwd,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    return untracked.returncode==0 and not untracked.stdout


# The immutable workflow executes this independently from its pinned Git
# object and SHA-256, not from potentially modified worktree source. Its own
# canonical identity is bound below, normalizing only those exact references.
SELF_PATH = ".github/scripts/public_attachment_chromium_scope.py"
WORKFLOW_PATH = ".github/workflows/attachment-public-chromium-open.yml"
WORKFLOW_CANONICAL_SHA256 = "74d0acc4c78171bbaf2d1ddb2890b442b25a203d643a4def4aa90764ecc58a1f"
WORKFLOW_GUARD_PINS = 9
ROOT_DIRS = {".github","docs","public","src","src-tauri","tests"}
# No Tauri, no generated native configuration, no in-repo receipts.
# After dependency installation only the exact node_modules output root
# may be untracked. All tracked source is rehashed physically throughout.
OUTPUT_DIRS = ("node_modules",)

def tree_entries(tree,cwd=None):
    proc=subprocess.run(["git","ls-tree","-z",tree],cwd=cwd,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    if proc.returncode or not proc.stdout.endswith(b"\0"):return None
    result={}
    for item in proc.stdout[:-1].split(b"\0"):
        header,path=item.split(b"\t",1)
        mode,kind,oid=header.decode("ascii").split()
        name=path.decode("utf-8")
        if name in result:return None
        result[name]=(mode,kind,oid)
    return result

def git_blob(oid,cwd=None):
    if re.fullmatch(r"[0-9a-f]{40}",oid) is None:return None
    proc=subprocess.run(["git","cat-file","blob",oid],cwd=cwd,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    if proc.returncode:return None
    body=proc.stdout
    if hashlib.sha1(b"blob "+str(len(body)).encode("ascii")+b"\0"+body).hexdigest()!=oid:return None
    return body

def canonical_workflow(workflow,oid,digest):
    return (workflow.count(oid)==WORKFLOW_GUARD_PINS and workflow.count(digest)==WORKFLOW_GUARD_PINS
            and hashlib.sha256(workflow.replace(oid,b"<reviewed-attachment-chromium-guard-blob>").replace(
                digest,b"<reviewed-attachment-chromium-guard-sha256>")).hexdigest()==WORKFLOW_CANONICAL_SHA256)

def workflow_identity(guard_oid,workflow_oid,cwd=None):
    guard=git_blob(guard_oid,cwd)
    workflow=git_blob(workflow_oid,cwd)
    if guard is None or workflow is None:return False
    return canonical_workflow(workflow,guard_oid.encode("ascii"),hashlib.sha256(guard).hexdigest().encode("ascii"))

def exact_tree_inventory(cwd=None,expected_guard=None):
    root=tree_entries("HEAD",cwd)
    if not root or not exact_reviewed_root(root):return False
    for path,(mode,kind,oid) in root.items():
        if (mode,kind)!=(("040000","tree") if path in ROOT_DIRS else ("100644","blob")):return False
        if path!=".github" and oid!=REVIEWED_SOURCE_OBJECTS[path]:return False
    github=tree_entries("HEAD:.github",cwd)
    if not github or set(github)!={"scripts","workflows"} or any(info[:2]!=("040000","tree") for info in github.values()):return False
    scripts=tree_entries("HEAD:.github/scripts",cwd)
    pinned={key.removeprefix(".github/scripts/"):value for key,value in REVIEWED_SOURCE_OBJECTS.items() if key.startswith(".github/scripts/")}
    own=SELF_PATH.rsplit("/",1)[1]
    if not scripts or set(scripts)!=set(pinned)|{own}:return False
    if not all(mode=="100644" and typ=="blob" and (name==own or oid==pinned[name])
               for name,(mode,typ,oid) in scripts.items()):return False
    guard_oid=scripts[own][2]
    if expected_guard is not None and guard_oid!=expected_guard:return False
    workflows=tree_entries("HEAD:.github/workflows",cwd)
    pinned={key.removeprefix(".github/workflows/"):value for key,value in REVIEWED_SOURCE_OBJECTS.items()
            if key.startswith(".github/workflows/")}
    own=WORKFLOW_PATH.rsplit("/",1)[1]
    if not workflows or set(workflows)!=set(pinned)|{own}:return False
    if not all(mode=="100644" and typ=="blob" and (name==own or oid==pinned[name])
               for name,(mode,typ,oid) in workflows.items()):return False
    return workflow_identity(guard_oid,workflows[own][2],cwd)

def raw_git_blob_matches(raw,oid,windows=False):
    # Hash raw bytes ourselves. Git clean filters and attribute rules are not
    # trusted to reinterpret source. On Windows permit only the *entire*
    # canonical UTF-8 LF blob transformed to checkout CRLF, never mixed edits.
    def matches(data):
        return hashlib.sha1(b"blob "+str(len(data)).encode("ascii")+b"\0"+data).hexdigest()==oid
    if matches(raw):return True
    if not windows or b"\r\n" not in raw or b"\0" in raw:return False
    plain=raw.replace(b"\r\n",b"\n")
    try:plain.decode("utf-8")
    except UnicodeError:return False
    return plain.replace(b"\n",b"\r\n")==raw and matches(plain)

def physical_index_inventory(initial,cwd=None,roots=(),files=()):
    root=Path(cwd).resolve() if cwd is not None else Path.cwd().resolve()
    def read(args):
        p=subprocess.run(["git","-c","core.fsmonitor=false",*args],cwd=root,
                         stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        return p.stdout if p.returncode==0 else None
    def normal_directory(path):
        st=path.lstat()
        return stat.S_ISDIR(st.st_mode) and not getattr(st,"st_file_attributes",0)&0x400
    def normal_file(st):
        return (stat.S_ISREG(st.st_mode) and st.st_nlink==1
                and not getattr(st,"st_file_attributes",0)&0x400
                and (os.name=="nt" or not st.st_mode&0o111))
    def dirs_of(paths):
        return {p.as_posix() for name in paths for p in Path(name).parents if p!=Path(".")}
    try:
        if not normal_directory(root):return False
        admin=(root/".git").lstat()
        # Hosted checkout must own a real Git directory. A local Git worktree
        # metadata file is accepted only for source-policy helper testing.
        if not normal_directory(root/".git"):
            if os.environ.get("GITHUB_ACTIONS")=="true" or not normal_file(admin):return False
        rows=read(["ls-tree","-r","-z","HEAD"])
        if not rows or not rows.endswith(b"\0"):return False
        tracked={}
        for row in rows[:-1].split(b"\0"):
            meta,name=row.split(b"\t",1);mode,kind,oid=meta.split()
            path=name.decode("utf-8")
            if (mode!=b"100644" or kind!=b"blob" or not re.fullmatch(rb"[0-9a-f]{40}",oid)
                or not path or path in tracked or any(c in path for c in ("\\","\r","\n",":"))
                or any(c in ("",".","..") for c in path.split("/"))):return False
            tracked[path]=(mode,oid)
        flags=read(["ls-files","-v","-z"])
        if not flags or not flags.endswith(b"\0") or any(not x.startswith(b"H ") for x in flags[:-1].split(b"\0")):return False
        rows=read(["ls-files","--stage","-z"])
        if not rows or not rows.endswith(b"\0"):return False
        index={}
        for row in rows[:-1].split(b"\0"):
            meta,name=row.split(b"\t",1);mode,oid,stage=meta.split()
            path=name.decode("utf-8")
            if stage!=b"0" or path in index:return False
            index[path]=(mode,oid)
        if index!=tracked:return False
        roots=set() if initial else set(roots);files=set() if initial else set(files)
        tracked_dirs=dirs_of(tracked)
        possible_dirs=tracked_dirs|dirs_of(roots|files)
        actual_files=set();actual_dirs=set();actual_generated=set();todo=[root];total=0
        while todo:
            for path in todo.pop().iterdir():
                name=path.relative_to(root).as_posix()
                if name==".git":continue
                if name in roots:
                    if not normal_directory(path):return False
                    actual_dirs.add(name);actual_generated.add(name);continue
                if name in possible_dirs:
                    if not normal_directory(path):return False
                    actual_dirs.add(name);todo.append(path);continue
                if name in files:
                    if not normal_file(path.lstat()):return False
                    actual_generated.add(name);continue
                if name not in tracked:return False
                st=path.lstat()
                if not normal_file(st) or st.st_size>64*1024*1024:return False
                total+=st.st_size
                if total>256*1024*1024:return False
                with path.open("rb") as handle:raw=handle.read(st.st_size+1)
                if len(raw)!=st.st_size or not raw_git_blob_matches(raw,tracked[name][1].decode("ascii"),os.name=="nt"):return False
                actual_files.add(name)
        # Exact physical inventory catches ignored/untracked files, links,
        # hardlinks, *empty* unknown dirs, and generated-path parent shadows.
        return (actual_files==set(tracked) and
                actual_dirs==tracked_dirs|dirs_of(actual_generated)|(actual_generated&roots))
    except (OSError,ValueError,TypeError,UnicodeError):return False

def ordinary_path(path, directory):
    # Windows junctions/other reparse tags are not all reported by is_symlink.
    # Missing generated outputs are allowed; dangling links are not.
    try:info=path.lstat()
    except FileNotFoundError:return True
    except OSError:return False
    return (not (getattr(info,"st_file_attributes",0)&0x400)
            and (stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)))

def exact_base_parent(commit):
    # cat-file reads the immutable commit header, including on a depth-one
    # checkout where rev-list deliberately hides parents. No second parent.
    if type(commit) is not bytes:return False
    header,sep,_=commit.partition(b"\n\n")
    if not sep:return False
    parents=[line for line in header.split(b"\n") if line.startswith(b"parent ")]
    return parents==[b"parent "+BASE_SHA.encode("ascii")]

def verified_parent(cwd=None):
    p=subprocess.run(["git","cat-file","commit","HEAD"],cwd=cwd,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    return p.returncode==0 and exact_base_parent(p.stdout)

def source_worktree_clean(initial,cwd=None):
    return physical_index_inventory(initial,cwd,OUTPUT_DIRS)

def verified_source(check_worktree=False,cwd=None,expected_guard=None):
    def resolve(path):
        result=subprocess.run(["git","rev-parse","--verify","HEAD:"+path],cwd=cwd,text=True,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        return result.stdout.strip() if result.returncode==0 else None
    return (verified_parent(cwd) and exact_tree_inventory(cwd,expected_guard) and exact_reviewed_source(resolve)
            and source_worktree_clean(check_worktree,cwd))

def public_repo(value):
    return (type(value) is dict and type(value.get("id")) is int and value["id"] == REPO_ID
            and value.get("full_name") == REPO and value.get("private") is False)


def owner(value):
    return type(value) is dict and value.get("login")==OWNER

def exact_public_open(event, sha, pr_number):
    if (type(event) is not dict or event.get("action") != "opened" or not owner(event.get("sender")) or not public_repo(event.get("repository"))
            or type(sha) is not str or re.fullmatch(r"[0-9a-f]{40}", sha) is None
            or type(pr_number) is not int or pr_number <= 0):
        return False
    pr = event.get("pull_request")
    if (type(pr) is not dict or type(pr.get("number")) is not int or pr["number"] != pr_number
            or pr.get("draft") is not True or pr.get("state")!="open" or not owner(pr.get("user"))):
        return False
    head, base = pr.get("head"), pr.get("base")
    return (type(head) is dict and type(base) is dict and head.get("ref") == BRANCH
            and head.get("sha") == sha and base.get("ref") == "main" and base.get("sha")==BASE_SHA
            and public_repo(head.get("repo")) and public_repo(base.get("repo")))


def verify_environment(event, sha, env):
    number = env.get("MANUS_PUBLIC_OPEN_VERIFIED_PR", "")
    return (env.get("GITHUB_ACTIONS") == "true" and env.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and env.get("RUNNER_OS") == "Linux"
            and env.get("GITHUB_EVENT_NAME") == "pull_request" and env.get("GITHUB_REPOSITORY") == REPO
            and env.get("MANUS_PUBLIC_OPEN_VERIFIED_SHA") == sha
            and type(number) is str and re.fullmatch(r"[1-9][0-9]*", number) is not None
            and exact_public_open(event, sha, int(number)))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true", required=True)
    parser.add_argument("--pristine", action="store_true")
    args=parser.parse_args()
    try:
        sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
        path = Path(os.environ["GITHUB_EVENT_PATH"])
        if path.stat().st_size > 2_000_000:
            raise ValueError("event bound")
        event = json.loads(path.read_text(encoding="utf-8"))
        if not verify_environment(event, sha, os.environ) or not verified_source(check_worktree=args.pristine,expected_guard=globals().get("EXPECTED_GUARD_BLOB")):
            raise ValueError("scope")
    except Exception:
        raise SystemExit("Artifact-free Chromium attachment acceptance refused: exact public opened draft/receipt/checkout not proved.") from None

if __name__ == "__main__":
    main()
