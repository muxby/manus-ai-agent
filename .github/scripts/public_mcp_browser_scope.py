"""Exact one-open public MCP browser lane; no native/artifact authority."""
import argparse, hashlib, json, os, re, stat, subprocess, sys
from pathlib import Path

REPO="muxby/manus-ai-agent"
REPO_ID=1245806311
BASE="da8b95536c0d291a575d91c5a8f09006129243c7"
BASE_TREE="78f7e8859af4722a3fdfc2dd37647ffd0fbdc5eb"
BRANCH="manus-sprint-browser-mcp-20261225-artifact-free"
GUARD=".github/scripts/public_mcp_browser_scope.py"
WORKFLOW=".github/workflows/public-mcp-browser-open.yml"
PRODUCT_TREE="18147eebed855f2f8229ac31ef80b7fb4316a90a"
REVIEWED_RECORDS_SHA="6a73be139774e12b24cbc537ad1160bfc6a6b551c65e9a35c6915af713681db3"
CANONICAL_WORKFLOW_SHA="f652ff1bf73b845ecd07f1f968f299d65273e64b9146c05f8237d475bd5fabcd"
UNIT_FILES={
    ".github/scripts/mcp-browser-protocol.test.ts":1,
    "tests/unit/local-mcp-loopback.test.ts":1,
    "tests/unit/local-mcp.test.ts":42,
    "tests/unit/manual-mcp-composer-draft.test.ts":11,
    "tests/unit/manual-mcp-contract.test.ts":81,
    "tests/unit/manual-mcp-execution.test.ts":6,
}
SPEC="local-mcp.spec.ts"
TITLES={
    "MCP Settings saves locally, discovers real metadata on explicit click, and never runs tools",
    "MCP metadata refuses stale saves and unreadable storage without contacting any endpoint",
    "MCP discovery blocks legacy and stale same-view selections before subsequent local requests",
}
VERSION="147.0.7727.15"

def require(ok):
    if not ok:raise ValueError("exact MCP browser acceptance refused")
def git(*args):
    return subprocess.check_output(["git","-c","core.fsmonitor=false",*args],stderr=subprocess.DEVNULL)
def blob_hash(data):
    return hashlib.sha1(b"blob "+str(len(data)).encode("ascii")+b"\0"+data).hexdigest()
def digest(data):return hashlib.sha256(data).hexdigest()
def count(value,expected):return type(value) is int and value==expected
def repo(v):
    return type(v) is dict and count(v.get("id"),REPO_ID) and v.get("full_name")==REPO and v.get("private") is False
def owner(v):
    return type(v) is dict and v.get("login")=="muxby"
def exact_event(event,head,number):
    if not(type(event) is dict and type(head) is str and re.fullmatch(r"[0-9a-f]{40}",head)
      and type(number) is int and number>0 and event.get("action")=="opened" and repo(event.get("repository")) and owner(event.get("sender"))):return False
    pr=event.get("pull_request")
    if not(type(pr) is dict and count(pr.get("number"),number) and pr.get("state")=="open" and pr.get("draft") is True and owner(pr.get("user"))):return False
    a,b=pr.get("head"),pr.get("base")
    return (type(a) is dict and type(b) is dict and a.get("ref")==BRANCH and a.get("sha")==head and b.get("ref")=="main" and b.get("sha")==BASE and repo(a.get("repo")) and repo(b.get("repo")))
def pairs(items):
    result=dict(items);require(len(result)==len(items));return result
def reject_number(_):raise ValueError("nonfinite")
def read_json(path,limit):
    p=Path(path);st=p.lstat();require(stat.S_ISREG(st.st_mode) and st.st_nlink==1 and 0<st.st_size<=limit)
    with p.open("rb") as f:raw=f.read(limit+1)
    require(len(raw)==st.st_size)
    return json.loads(raw.decode("utf-8"),object_pairs_hook=pairs,parse_constant=reject_number)
def local_directory(path):
    s=path.lstat();require(stat.S_ISDIR(s.st_mode) and not (getattr(s,"st_file_attributes",0)&1024))
def canonical_workflow(data,guard_oid,guard_sha):
    oid=guard_oid.encode("ascii");sha=guard_sha.encode("ascii")
    return (data.count(oid)==1 and data.count(sha)==1 and digest(data.replace(oid,b"__GUARD_BLOB__").replace(sha,b"__GUARD_SHA256__"))==CANONICAL_WORKFLOW_SHA)
def recursive_inventory(raw):
    require(raw and raw.endswith(b"\0"));result={};others=[]
    for row in raw[:-1].split(b"\0"):
        meta,name=row.split(b"\t",1);mode,kind,oid=meta.split()
        require(mode==b"100644" and kind==b"blob" and re.fullmatch(rb"[a-f0-9]{40}",oid))
        path=name.decode("utf-8")
        require(path not in result and path and not any(x in path for x in ("\\",":","\r","\n")) and all(c not in ("",".","..") for c in path.split("/")))
        result[path]=(mode,oid)
        if path not in (GUARD,WORKFLOW):others.append(row+b"\0")
    return result,b"".join(others)
def physical_source(phase,tree):
    require(phase in ("initial","after"))
    root=Path.cwd();local_directory(root);local_directory(root/".git")
    require(not git("diff","--cached","--name-only","-z","HEAD") and not git("diff","--name-only","-z"))
    flags=git("ls-files","-v","-z")
    require(flags.endswith(b"\0") and all(x.startswith(b"H ") for x in flags[:-1].split(b"\0")))
    index={};rows=git("ls-files","--stage","-z");require(rows.endswith(b"\0"))
    for row in rows[:-1].split(b"\0"):
        meta,name=row.split(b"\t",1);mode,oid,stage=meta.split();p=name.decode("utf-8")
        require(stage==b"0" and p not in index);index[p]=(mode,oid)
    require(index==tree)
    directories=set()
    for path in tree:
        directories.update(p.as_posix() for p in Path(path).parents if p!=Path("."))
    # Physical complete inventory, including empty directories, ignored files
    # and disguised symlinks. Only the locked install's ordinary root may
    # appear after npm ci; all reports/browser files are outside this checkout.
    actual_files=set();actual_dirs=set();todo=[root];total=0
    deps="node_modules";allowed={deps} if phase=="after" else set()
    while todo:
        for p in todo.pop().iterdir():
            name=p.relative_to(root).as_posix()
            if name==".git":continue
            if name in allowed:
                local_directory(p);actual_dirs.add(name);continue
            if name in directories:
                local_directory(p);actual_dirs.add(name);todo.append(p);continue
            require(name in tree)
            s=p.lstat();require(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and not (s.st_mode&0o111) and not (getattr(s,"st_file_attributes",0)&1024) and s.st_size<=64*1024*1024)
            total+=s.st_size;require(total<=256*1024*1024)
            with p.open("rb") as f:data=f.read(s.st_size+1)
            require(len(data)==s.st_size and blob_hash(data)==tree[name][1].decode("ascii"))
            actual_files.add(name)
    require(actual_files==set(tree) and actual_dirs==directories|allowed)
def source_current(head,number,phase,expected_guard,event):
    require(os.environ.get("GITHUB_ACTIONS")=="true" and os.environ.get("RUNNER_ENVIRONMENT")=="github-hosted" and os.environ.get("RUNNER_OS")=="Linux" and os.environ.get("GITHUB_EVENT_NAME")=="pull_request" and os.environ.get("GITHUB_REPOSITORY")==REPO)
    require(exact_event(event,head,number))
    require(git("rev-parse","HEAD").decode().strip()==head)
    require(git("rev-list","--parents","-n","1","HEAD").decode().split()==[head,BASE])
    require(git("rev-parse",BASE+"^{tree}").decode().strip()==BASE_TREE)
    tree,records=recursive_inventory(git("ls-tree","-r","-z","HEAD"))
    require(digest(records)==REVIEWED_RECORDS_SHA and GUARD in tree and WORKFLOW in tree)
    require(type(expected_guard) is str and tree[GUARD][1].decode()==expected_guard)
    guard=git("cat-file","blob",expected_guard);require(blob_hash(guard)==expected_guard)
    require(canonical_workflow(git("show","HEAD:"+WORKFLOW),expected_guard,digest(guard)))
    physical_source(phase,tree)
def verify_units(report,root):
    require(type(report) is dict and report.get("success") is True)
    for k,n in (("numTotalTestSuites",10),("numPassedTestSuites",10),("numFailedTestSuites",0),("numPendingTestSuites",0),
      ("numTotalTests",142),("numPassedTests",142),("numFailedTests",0),("numPendingTests",0),("numTodoTests",0)):
        require(count(report.get(k),n))
    require(type(report.get("testResults")) is list and len(report["testResults"])==len(UNIT_FILES))
    seen=set()
    for r in report["testResults"]:
        require(type(r) is dict and type(r.get("name")) is str and Path(r["name"]).is_absolute() and r.get("status")=="passed")
        path=Path(r["name"]).relative_to(root).as_posix()
        require(path in UNIT_FILES and path not in seen and type(r.get("assertionResults")) is list and len(r["assertionResults"])==UNIT_FILES[path])
        seen.add(path)
        for test in r["assertionResults"]:
            require(type(test) is dict and test.get("status")=="passed" and test.get("failureMessages")==[])
    require(seen==set(UNIT_FILES))
def verify_browser(report,identity):
    require(identity=={"browser":"chromium","mode":"headless","version":VERSION})
    require(type(report) is dict and report.get("errors")==[])
    config=report["config"];projects=config.get("projects")
    require(count(config.get("workers"),1) and type(projects) is list and len(projects)==1)
    project=projects[0]
    require(project.get("name")=="chromium" and project.get("id")=="chromium" and count(project.get("repeatEach"),1) and count(project.get("retries"),0) and project.get("testMatch")==["**/local-mcp.spec.ts"])
    for k,n in (("expected",3),("unexpected",0),("skipped",0),("flaky",0)):require(count(report["stats"].get(k),n))
    suites=report.get("suites");require(type(suites) is list and len(suites)==1)
    suite=suites[0];specs=suite.get("specs")
    require(suite.get("file")==SPEC and suite.get("title")==SPEC and not suite.get("suites") and type(specs) is list and len(specs)==3)
    seen=set()
    for spec in specs:
        title=spec.get("title")
        require(title in TITLES and title not in seen and spec.get("file")==SPEC and spec.get("ok") is True and type(spec.get("tests")) is list and len(spec["tests"])==1)
        seen.add(title);test=spec["tests"][0];results=test.get("results")
        require(test.get("projectName")=="chromium" and test.get("projectId")=="chromium" and test.get("expectedStatus")=="passed" and test.get("status")=="expected" and type(results) is list and len(results)==1)
        result=results[0]
        require(result.get("status")=="passed" and count(result.get("retry"),0) and result.get("errors")==[] and "error" not in result and result.get("attachments")==[] and result.get("stdout")==[] and result.get("stderr")==[])
    require(seen==TITLES)
def main():
    parser=argparse.ArgumentParser();sub=parser.add_subparsers(dest="action",required=True)
    p=sub.add_parser("source");p.add_argument("--head",required=True);p.add_argument("--pr",type=int,required=True);p.add_argument("--phase",choices=("initial","after"),required=True);p.add_argument("--event",required=True)
    p=sub.add_parser("receipt");p.add_argument("--head",required=True);p.add_argument("--units",required=True);p.add_argument("--browser",required=True);p.add_argument("--identity",required=True)
    a=parser.parse_args()
    try:
        if a.action=="source":
            source_current(a.head,a.pr,a.phase,globals().get("EXPECTED_GUARD_BLOB"),read_json(a.event,2_000_000))
            print("PASS: exact MCP browser source.")
        else:
            require(type(a.head) is str and re.fullmatch(r"[0-9a-f]{40}",a.head) and git("rev-parse","HEAD").decode().strip()==a.head)
            verify_units(read_json(a.units,8*1024*1024),Path.cwd())
            verify_browser(read_json(a.browser,8*1024*1024),read_json(a.identity,4096))
            print(json.dumps({"schema":1,"suite":"local-mcp-browser","tested_head":a.head,"product_tree":PRODUCT_TREE,
              "unit_passed":142,"browser_passed":3,"chromium_version":VERSION,"loopback_only":True,
              "native_launch_verified":False},sort_keys=True))
    except Exception:
        raise SystemExit("FAIL: exact MCP browser source or strict typed receipt.") from None
if __name__=="__main__":main()
