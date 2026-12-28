"""Daily genuine local-Qwen subset; typed-only public receipt, no arbitrary data."""
import hashlib,json,os,re,stat,subprocess,sys
from pathlib import Path
from public_daily_qwen_scope import verify_environment,verified_source

MODEL={"ollama":"0.11.10","model":"qwen2.5:1.5b","digest":"65ec06548149b04c096a120e4a6da9d4017ea809c91734ea5631e89f96ddc57b"}
SUITES={"core":4,"team":8,"cancel":1}
STAGES={"prepare","install","provider-download","model-download","isolated-native-runtime","starting-Ollama","starting-WebKitWebDriver",
        "direct-answer","allow-once","deny","team-solo","team-review","team-panel","stop","native-close"}
CANCEL_KEYS={"exact_proposal","visible_preview","stop_clicked","no_result_or_final","queue_cancelled","graph_cancelled","no_coordination_activity"}
TEAM_FLAGS=("correct_input","text_only","no_tools_or_errors","expected_review_order","correct_answer","assistant_bubble_displayed","answer_visible")

def all_true(row,names):return type(row) is dict and all(row.get(k) is True for k in names)
def count(v,n):return type(v) is int and v==n
def sha(v,n):return type(v) is str and re.fullmatch(r"[0-9a-f]{"+str(n)+"}",v) is not None
def cancel_trace(events,messages,queue,prompt,text):
    if any(type(x) is not list or len(x)>200 or any(type(y) is not dict for y in x) for x in (events,messages,queue)):return False
    user=[m for m in messages if m.get("role")=="user"]
    relevant=[e for e in events if e.get("type") in {"tool_call","tool_result","final_answer","error"}]
    if len(user)!=1 or user[0].get("content")!=prompt or not isinstance(user[0].get("taskId"),str) or not user[0]["taskId"] or any(m.get("role")=="assistant" for m in messages):return False
    if len(queue)!=1 or queue[0].get("id")!=user[0]["taskId"] or queue[0].get("status")!="cancelled" or not count(queue[0].get("attempts"),1):return False
    if len(relevant)!=2:return False
    a,b=relevant
    if a.get("type")!="tool_call" or a.get("label")!="Tool: Utility.wordCount" or b.get("type")!="error" or b.get("detail")!="Agent was aborted by user.":return False
    try:args=json.loads(a.get("detail",""))
    except (TypeError,ValueError):return False
    sid=queue[0].get("sessionId")
    return type(sid) is str and bool(sid) and a.get("sessionId")==b.get("sessionId")==sid and args=={"text":text}

def valid_suite(kind,v,source,pkg,exe):
    if type(v) is not dict or v.get("source_commit")!=source or v.get("status")!="passed" or v.get("stage")!="native-close" or v.get("deb_sha256")!=pkg or v.get("installed_exe_sha256")!=exe or v.get("provider")!=MODEL or v.get("selected_local_response_style")!="Repeatable (temperature 0)" or not all_true(v,("owner_verified","cleanup_verified")) or not count(v.get("completed_local_chat_requests"),SUITES[kind]) or not count(v.get("completed_http_chat_records"),SUITES[kind]):return False
    checks=v.get("checks")
    if type(checks) is not list or "closing the isolated session terminated the native application" not in checks:return False
    if kind=="core":
        d=v.get("deny_evidence")
        return (all_true(d,("input_fidelity","visible_input_matches_live_proposal","deny_click_completed","truthful_terminal_denial")) and
                all(count(d.get(k),0) for k in ("successful_tool_results","completed_local_chats_after_denial","chat_http_records_after_denial")) and
                {"real local inference produced visible correct answer 42","one-time approval, exactly one real tool result 7, and visible model report of 7"}.issubset(checks))
    if kind=="cancel":
        d=v.get("cancel_evidence")
        return type(d) is dict and set(d)==CANCEL_KEYS and all_true(d,CANCEL_KEYS)
    cases=v.get("cases")
    return type(cases) is list and len(cases)==3 and all(type(row) is dict and row.get("case")==name and row.get("status")=="passed" and count(row.get("observed_chats"),chats) and count(row.get("observed_helper_completions"),helpers) and all_true(row,TEAM_FLAGS) for row,name,chats,helpers in zip(cases,("solo","review","panel"),(1,3,4),(0,1,2)))

def project_suite(kind,v,source,pkg,exe):
    out={"passed":False}
    if type(v) is not dict:return out
    stage=v.get("stage")
    if type(stage) is str and stage in STAGES:out["stage"]=stage
    for k in ("completed_local_chat_requests","completed_http_chat_records"):
        n=v.get(k)
        if type(n) is int and 0<=n<=32:out[k]=n
    for k in ("owner_verified","cleanup_verified"):
        if type(v.get(k)) is bool:out[k]=v[k]
    if kind=="cancel" and type(v.get("cancel_evidence")) is dict:
        out["cancel"]={k:x for k,x in v["cancel_evidence"].items() if k in CANCEL_KEYS and type(x) is bool}
    if kind=="team" and type(v.get("cases")) is list:
        out["cases"]=[]
        for row in v["cases"][:3]:
            if type(row) is not dict or row.get("case") not in {"solo","review","panel"}:continue
            m={"case":row["case"]}
            for k in ("observed_chats","observed_helper_completions"):
                if type(row.get(k)) is int and 0<=row[k]<=32:m[k]=row[k]
            m.update({k:row[k] for k in TEAM_FLAGS if type(row.get(k)) is bool});out["cases"].append(m)
    if kind=="core" and type(v.get("deny_evidence")) is dict:
        out["deny"]={k:x for k,x in v["deny_evidence"].items() if k in {"input_fidelity","visible_input_matches_live_proposal","deny_click_completed","truthful_terminal_denial"} and type(x) is bool}
    try:out["passed"]=valid_suite(kind,v,source,pkg,exe)
    except (TypeError,ValueError,KeyError,AttributeError):pass
    return out

def strict_json(raw):
    def reject(pairs):
        out={}
        for k,v in pairs:
            if k in out:raise ValueError("duplicate key")
            out[k]=v
        return out
    def constant(_):raise ValueError("nonfinite")
    return json.loads(raw.decode("utf8"),object_pairs_hook=reject,parse_constant=constant)

def read_file(p,limit):
    s=p.lstat()
    if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or not 0<s.st_size<=limit:raise ValueError("local receipt")
    return p.read_bytes()
def file_hash(p):
    s=p.lstat()
    if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or not 0<s.st_size<=256*1024*1024:raise ValueError("local package")
    h=hashlib.sha256()
    with p.open("rb") as f:
        def stamp():return (os.fstat(f.fileno()).st_dev,os.fstat(f.fileno()).st_ino,os.fstat(f.fileno()).st_size)
        if stamp()!=(s.st_dev,s.st_ino,s.st_size):raise ValueError("package identity")
        for block in iter(lambda:f.read(1024*1024),b""):h.update(block)
        if stamp()!=(s.st_dev,s.st_ino,s.st_size):raise ValueError("package identity")
    return h.hexdigest()

def main():
    result={"suite":"daily-genuine-local-qwen-core-team-stop","passed":False,"selected_native_workspace_read":"not-run-native-folder-chooser-unverified","six_suite_acceptance":False}
    try:
        if len(sys.argv)!=2:raise ValueError("exit")
        code=int(sys.argv[1]);source=subprocess.check_output(["git","rev-parse","HEAD"],text=True,stderr=subprocess.DEVNULL).strip()
        if not sha(source,40):raise ValueError("source")
        event=strict_json(read_file(Path(os.environ["GITHUB_EVENT_PATH"]),2_000_000))
        if not verify_environment(event,source,os.environ) or not verified_source():raise ValueError("scope")
        root=Path("native-artifacts");packs=list(root.glob("*.deb"));stamp=root/"source-commit.txt"
        if root.is_symlink() or len(packs)!=1 or set(root.iterdir())!={packs[0],stamp} or read_file(stamp,41)!=(source+"\n").encode():raise ValueError("package")
        pkg=file_hash(packs[0]);exe=file_hash(Path("/usr/bin/manus-tauri"))
        if exe!=file_hash(Path(os.environ["RUNNER_TEMP"])/"manus-deb/usr/bin/manus-tauri"):raise ValueError("installed identity")
        directory=Path("native-smoke-evidence");files={kind:directory/f"linux-daily-qwen-{kind}.json" for kind in SUITES}
        if directory.is_symlink() or set(directory.iterdir())!=set(files.values()):raise ValueError("receipt inventory")
        outcomes={}
        for kind,p in files.items():
            try:outcomes[kind]=project_suite(kind,strict_json(read_file(p,65536)),source,pkg,exe)
            except Exception:outcomes[kind]={"passed":False}
        result.update(source_commit=source,package_sha256=pkg,installed_executable_sha256=exe,models=outcomes,
                      passed=code==0 and all(x["passed"] is True for x in outcomes.values()))
    except Exception:pass
    print("ARTIFACT_FREE_DAILY_QWEN",json.dumps(result,sort_keys=True,separators=(",",":")))
    return 0 if result["passed"] else 1
if __name__=="__main__":sys.exit(main())
