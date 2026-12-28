"""Strict typed receipt only: never emit model text, prompt, IDs, paths or raw exception."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from utility_input_qwen_fixture import CASES,CASE_NAMES,DIGEST,OLLAMA,MODEL,strict_json,identical,STAGES,FLAGS,CASE_FLAGS,DIAGNOSTIC_CASE_FLAGS,ROUTE_NAMES,HELPER_REPLY_KINDS
PROVIDER={"ollama":OLLAMA,"model":MODEL,"digest":DIGEST}
EXPECTED_CASES=[
    {"case":c[0],"catalog":1,"posts":c[6],"completed":c[6],
     "replies":["exact","exact"]+(["nonempty","nonempty"] if c[1]=="panel" and c[5] else []),
     "decision":"allow" if c[5] else "deny","owner_confirmed":True,"helper_reply_kind":"exact"}
    for c in CASES]
EXPECTED_COUNTS={"setup_get":2,"cases":EXPECTED_CASES,"model_posts":8,"model_completed":8,
                 "unexpected_model":0,"pending":False,"ollama_completed_chats":8,"ollama_chat_http_records":8}
RECEIPT_KEYS={"source_commit","status","stage","flags","counts","deb_sha256","installed_exe_sha256","provider","cases","session_routes"}

def complete_session_routes(routes,cases):
    if type(routes) is not dict or set(routes)!=set(CASE_NAMES) or type(cases) is not dict or set(cases)!=set(CASE_NAMES):return False
    if routes["review-allow"] not in ROUTE_NAMES[:2] or routes["panel-allow"]!="native-blank-shortcut" or routes["panel-deny"]!="native-blank-shortcut":return False
    for k,route in routes.items():
        fixed=set(CASE_FLAGS)|{"draft_entered","submit_started"}
        if k in {"review-allow","panel-allow"}:fixed.add("actual_fact_visible")
        if k=="panel-allow":fixed.add("separate_advisory_visible")
        if route=="initial-empty-unselected":fixed.add("initial_null_owner")
        elif route=="initial-empty-generated":fixed.add("initial_generated_owner")
        else:fixed|={"shortcut_started","shortcut_returned","blank_owner_preflight"}
        if not identical(cases.get(k),{n:True for n in fixed}):return False
    return True

def validated(value,source,package,exe):
    return (type(value) is dict and set(value)==RECEIPT_KEYS and value["source_commit"]==source and
            value["status"]=="passed" and value["stage"]=="complete" and value["deb_sha256"]==package and value["installed_exe_sha256"]==exe
            and identical(value["provider"],PROVIDER) and identical(value["flags"],{n:True for n in FLAGS})
            and identical(value["counts"],EXPECTED_COUNTS) and complete_session_routes(value["session_routes"],value["cases"]))

def typed_flags(row,names):
    return {k:v for k,v in row.items() if k in names and type(v) is bool} if type(row) is dict else {}
def typed_counts(counts):
    if type(counts) is not dict:return {}
    bounded={k:v for k,v in counts.items() if k in EXPECTED_COUNTS and k!="cases" and
             ((type(EXPECTED_COUNTS[k]) is int and type(v) is int and 0<=v<=32) or
              (type(EXPECTED_COUNTS[k]) is bool and type(v) is bool))}
    rows=counts.get("cases")
    if type(rows) is not list or len(rows)>3:return bounded
    clean=[]
    for i,row in enumerate(rows):
        if type(row) is not dict or row.get("case")!=CASE_NAMES[i]:break
        item={"case":CASE_NAMES[i]}
        for n in ("catalog","posts","completed"):
            if type(row.get(n)) is int and 0<=row[n]<=(1 if n=="catalog" else CASES[i][6]):item[n]=row[n]
        if type(row.get("decision")) is str and row["decision"] in {"none","allow","deny"}:item["decision"]=row["decision"]
        if type(row.get("owner_confirmed")) is bool:item["owner_confirmed"]=row["owner_confirmed"]
        replies=row.get("replies")
        if type(replies) is list and len(replies)<=CASES[i][6] and all(type(v) is str and v in ({"exact","different-or-invalid","incomplete"} if j<2 else {"nonempty","different-or-invalid","incomplete"}) for j,v in enumerate(replies)):item["replies"]=replies
        # Only project a closed phase-one reason consistent with the old
        # terminal outcome. Never print model text, JSON keys, lengths,
        # exception messages, or unverified contradictory metadata.
        kind=row.get("helper_reply_kind");accepted=item.get("replies")
        if type(kind) is str and kind in HELPER_REPLY_KINDS and type(accepted) is list:
            first=accepted[0] if accepted else None
            if (kind=="not-received" and first is None or kind=="incomplete" and first=="incomplete"
                or kind=="exact" and first=="exact" or kind not in {"not-received","incomplete","exact"} and first=="different-or-invalid"):
                item["helper_reply_kind"]=kind
        clean.append(item)
    bounded["cases"]=clean
    return bounded

def project(value,source,package,exe,exit_code):
    result={"suite":"local-qwen-independent-utility-input-review","passed":False,"source_commit":source,
            "package_sha256":package,"installed_executable_sha256":exe,"setup_route":"settings-after-explicit-skip",
            "initial_setup_wizard_tested":False,"session_template_route_tested":False,"reviewed_response_policy":"unchanged-upstream-bytes","requested_runtime":"pinned-local-ollama"}
    if type(value) is dict:
        stage=value.get("stage")
        if stage in STAGES:result["stage"]=stage
        result["counts"]=typed_counts(value.get("counts"))
        result["flags"]=typed_flags(value.get("flags"),FLAGS)
        rows=value.get("cases")
        result["cases"]={k:typed_flags(v,CASE_FLAGS+DIAGNOSTIC_CASE_FLAGS) for k,v in rows.items() if k in CASE_NAMES and type(v) is dict} if type(rows) is dict else {}
        routes=value.get("session_routes")
        result["session_routes"]={k:v for k,v in routes.items() if k in CASE_NAMES and type(v) is str and v in ROUTE_NAMES} if type(routes) is dict else {}
        result["passed"]=type(exit_code) is int and exit_code==0 and validated(value,source,package,exe)
    return result

def checked_hash(path):
    st=path.lstat()
    if not stat.S_ISREG(st.st_mode) or st.st_nlink!=1 or not 0<st.st_size<=256*1024*1024:raise ValueError("invalid local package")
    h=hashlib.sha256()
    with path.open("rb") as stream:
        before=os.fstat(stream.fileno())
        if (before.st_dev,before.st_ino,before.st_size,before.st_nlink)!=(st.st_dev,st.st_ino,st.st_size,st.st_nlink):raise ValueError("changed local package")
        for block in iter(lambda:stream.read(1024*1024),b""):h.update(block)
        after=os.fstat(stream.fileno())
        if (after.st_dev,after.st_ino,after.st_size,after.st_nlink)!=(st.st_dev,st.st_ino,st.st_size,st.st_nlink):raise ValueError("changed local package")
    return h.hexdigest()

def read_json(path,limit):
    st=path.lstat()
    if not stat.S_ISREG(st.st_mode) or st.st_nlink!=1 or not 0<st.st_size<=limit:raise ValueError("receipt bound")
    data=path.read_bytes()
    if len(data)!=st.st_size:raise ValueError("receipt changed")
    result=strict_json(data)
    if type(result) is not dict:raise ValueError("receipt object")
    return result

# Imported only by the hosted classifier main; pure policy tests can
# exercise the closed projection before the future exact repin.
def main():
    from public_utility_input_qwen_scope import verify_environment,verified_source
    parser=argparse.ArgumentParser()
    parser.add_argument("exit_code",type=int)
    args=parser.parse_args()
    summary={"suite":"local-qwen-independent-utility-input-review","passed":False,
             "setup_route":"settings-after-explicit-skip","initial_setup_wizard_tested":False}
    try:
        source=subprocess.check_output(["git","rev-parse","HEAD"],stderr=subprocess.DEVNULL,text=True).strip()
        if not re.fullmatch("[0-9a-f]{40}",source):raise ValueError("source")
        event=read_json(Path(os.environ["GITHUB_EVENT_PATH"]),2000000)
        if not verify_environment(event,source,os.environ) or not verified_source():raise ValueError("scope")
        stamp=Path("native-artifacts/source-commit.txt")
        if stamp.is_symlink() or stamp.stat().st_size!=41 or stamp.read_text(encoding="ascii").strip()!=source:raise ValueError("stamp")
        root=Path("native-artifacts")
        packs=list(root.glob("*.deb"))
        if root.is_symlink() or len(packs)!=1 or {p.name for p in root.iterdir()}!={packs[0].name,stamp.name}:raise ValueError("package")
        package=checked_hash(packs[0])
        exe=checked_hash(Path("/usr/bin/manus-tauri"))
        if exe!=checked_hash(Path(os.environ["RUNNER_TEMP"])/"manus-deb/usr/bin/manus-tauri"):raise ValueError("installed identity")
        directory=Path("native-smoke-evidence")
        if directory.is_symlink() or {p.name for p in directory.iterdir()}!={"linux-utility-input-qwen.json"}:raise ValueError("evidence directory")
        summary=project(read_json(directory/"linux-utility-input-qwen.json",32768),source,package,exe,args.exit_code)
    except Exception:
        summary["passed"]=False
    print("ARTIFACT_FREE_NATIVE_UTILITY_INPUT_QWEN",json.dumps(summary,sort_keys=True,separators=(",",":")))
    return 0 if summary["passed"] else 1

if __name__=="__main__":sys.exit(main())
