"""Artifact-free selected static PNG guide classifier. No raw fields, output values,
paths, exception strings, package files, model text or network bytes emitted."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys

from freefall_png_guide_fixture import FLAGS,STAGES,DIGEST,OLLAMA,MODEL,strict_json,identical,project_picker,picker_receipts_complete
from public_freefall_png_guide_scope import verify_environment,verified_source

EXPECTED_COUNTS={"setup_get":2,"guide_get":1,"model_posts":1,"model_http_200":1,"model_reply_exact":True,
                 "unexpected_model":0,"cancel_get":1,"cancel_catalog_genuine":True,"cancelled_prepost":True,"cancel_post":0,
                 "ollama_completed_chats":1,"ollama_chat_http_records":1}
PROVIDER={"ollama":OLLAMA,"model":MODEL,"digest":DIGEST}
RECEIPT_KEYS={"source_commit","status","stage","flags","counts","deb_sha256","installed_exe_sha256","provider","picker_observations"}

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

def validated(value,source,package,exe):
    return (type(value) is dict and set(value)==RECEIPT_KEYS and value["source_commit"]==source and
            value["status"]=="passed" and value["stage"]=="complete" and value["deb_sha256"]==package and
            value["installed_exe_sha256"]==exe and identical(value["provider"],PROVIDER) and
            identical(value["flags"],{name:True for name in FLAGS}) and identical(value["counts"],EXPECTED_COUNTS)
            and picker_receipts_complete(value["picker_observations"]))

def project(value,source,package,exe,exit_code):
    result={"suite":"selected-static-png-local-qwen-guide","passed":False,"source_commit":source,
            "package_sha256":package,"installed_executable_sha256":exe,
            "native_screen_capture_tested":False,"vision_model_input":False,"desktop_input_tested":False,
            "setup_route":"settings-after-explicit-skip","initial_setup_wizard_tested":False}
    if type(value) is dict:
        stage=value.get("stage")
        if stage in STAGES:result["stage"]=stage
        counts=value.get("counts")
        if type(counts) is dict:
            # Whitelist names and types; observed counts are strictly bounded
            # and no arbitrary model or tool response content can be emitted.
            result["counts"]={k:v for k,v in counts.items() if k in EXPECTED_COUNTS and
                              ((type(EXPECTED_COUNTS[k]) is bool and type(v) is bool) or
                              (type(EXPECTED_COUNTS[k]) is int and type(v) is int and 0<=v<=32))}
        flags=value.get("flags")
        if type(flags) is dict:result["flags"]={k:v for k,v in flags.items() if k in FLAGS and type(v) is bool}
        result["picker_observations"]=project_picker(value.get("picker_observations"))
        result["passed"]=type(exit_code) is int and exit_code==0 and validated(value,source,package,exe)
    return result

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("exit_code",type=int)
    args=parser.parse_args()
    summary={"suite":"selected-static-png-local-qwen-guide","passed":False,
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
        if directory.is_symlink() or {p.name for p in directory.iterdir()}!={"linux-freefall-png-guide.json"}:raise ValueError("evidence directory")
        summary=project(read_json(directory/"linux-freefall-png-guide.json",32768),source,package,exe,args.exit_code)
    except Exception:
        summary["passed"]=False
    print("ARTIFACT_FREE_NATIVE_SELECTED_PNG_GUIDE",json.dumps(summary,sort_keys=True,separators=(",",":")))
    return 0 if summary["passed"] else 1

if __name__=="__main__":sys.exit(main())
