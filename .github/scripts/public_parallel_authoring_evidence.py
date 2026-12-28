"""Whitelist-only typed native Parallel result projection, never raw data."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys

from public_parallel_authoring_scope import verify_environment,verified_source

INPUT_READINESS=("unobserved","ambiguous-or-hidden","input-empty","parallel-ready","worker-unavailable",
                 "worker-cleanup-unconfirmed","input-bound-refused","paste-refused","busy","dialog-open","other")
INPUT_FLAGS=("input_target_ready","input_send_keys_returned","input_immediate_value_exact",
             "input_current_value_exact","input_react_preflight_ready","input_run_enabled",
             "input_immediate_readback_bounded_string","input_immediate_length_exact",
             "input_immediate_lf_count_exact","input_immediate_crlf_to_lf_matches")
FLAGS=("loopback_private_runtime","compiled_worker_bound","native_owned_window","skipped_without_model",
        "native_observer_installed","sample_graph_inert","sample_word_count_removed","new_parallel_inert",
       "visible_connection_exact","configured_exact_plan","saved_authoring_before_input","first_denied_no_final",
       "second_denied_no_final","second_stopped_no_final","join_denied_no_final","ordered_final_exact",
       "all_worker_barriers_exact","no_chat_transcript_activity","saved_inert_version3","observer_restored",
       "reloaded_blank_inert","cleanup_verified")+INPUT_FLAGS
STAGES=( "prepare","runtime-isolation","compiled-worker","owned-window","skip-setup","observer-install",
        "fresh-sample","remove-select","remove-confirm","add-parallel","connect-dialog","connect-select","connect-confirm",
        "configure","save-before-input","input-target-ready","input-send-keys","input-immediate-readback","input-derived-readiness","first-denial","second-denial","second-stop","join-denial","success","success-final-observation","success-final-dock-geometry","success-final-value","success-post-final-input","save","observer-restore",
        "reload","close","complete")
COUNTS={"worker_pairs":2,"created_native_workers":4,"prepare_posts":4,"trusted_ready_events":4,
        "start_posts":4,"trusted_result_events":4,"native_terminate_calls_successful":4,"exact_inputs":4,
        "exact_outputs":4,"observer_violations":0,"allow_once":7,"deny":3,"stop":1,"cases":5,
        "exact_join_previews":2,"final_text_results":1,"author_removals":1,"author_step_adds":1,"author_connections":1,
        "authored_graph_nodes":2,"authored_graph_edges":1}
FINAL_STATUS=("missing","multiple","hidden","completed","cancelled","waiting","pair-failed",
              "join-denied","join-limit","cleanup-unconfirmed","other")
FINAL_COUNTS=("zero","one","multiple")
FINAL_OBSERVATION_KEYS={"status","all_final_fields","text_fields","visible_text_fields",
                        "tag","read_only","value_kind","value_read","length_exact","lf_count_exact","crlf_to_lf_matches"}
FINAL_POSITIVE={"status":"completed","all_final_fields":"one","text_fields":"one","visible_text_fields":"one",
                "tag":"textarea","read_only":"yes","value_kind":"exact","value_read":True,
                "length_exact":True,"lf_count_exact":True,"crlf_to_lf_matches":True}
RECEIPT_KEYS={"source_commit","status","stage","flags","counts","deb_sha256","installed_exe_sha256","input_preflight","final_observation","initial_final_observation","dock_access"}

def typed_final_observation(value):
    # A single bounded native observation. No free-text status, raw field
    # value, actual length, geometry, exception, or arbitrary metadata.
    if type(value) is not dict or set(value)!=FINAL_OBSERVATION_KEYS:return None
    enums={"status":FINAL_STATUS,"all_final_fields":FINAL_COUNTS,"text_fields":FINAL_COUNTS,
           "visible_text_fields":FINAL_COUNTS,"tag":("not-observed","textarea","other"),
           "read_only":("not-observed","yes","no","other"),
           "value_kind":("not-observed","not-string","over-bound","exact","different")}
    if any(type(value[k]) is not str or value[k] not in allowed for k,allowed in enums.items()):return None
    comparisons=("length_exact","lf_count_exact","crlf_to_lf_matches")
    if type(value["value_read"]) is not bool:return None
    if any(type(value[k]) is not bool for k in comparisons):return None
    counts=[FINAL_COUNTS.index(value[k]) for k in ("all_final_fields","text_fields","visible_text_fields")]
    if counts!=sorted(counts,reverse=True):return None
    if not value["value_read"]:
        if any(value[k]!="not-observed" for k in ("tag","read_only","value_kind")):return None
    elif value["text_fields"]!="one" or value["visible_text_fields"]!="one" or any(value[k]=="not-observed" for k in ("tag","read_only","value_kind")):return None
    if value["value_kind"]=="exact" and not all(value[k] for k in comparisons):return None
    if value["value_kind"] not in {"exact","different"} and any(value[k] for k in comparisons):return None
    return dict(value)

def positive_final_observation(value):
    typed=typed_final_observation(value)
    return typed is not None and all(identical(typed[k],v) for k,v in FINAL_POSITIVE.items())




DOCK_ACCESS_KEYS={"dock_count","status_count","input_count","panel_count","layout","status_geometry","field_geometry","post_input_geometry"}
DOCK_GEOMETRY=("unobserved","invalid","zero-area","clipped","hit-refused","full-hit")
def typed_dock_access(value):
    # Fixed no-scroll structural and geometry facts only. No source text,
    # geometry coordinates, DOM IDs, viewport dimensions or exception detail.
    if type(value) is not dict or set(value)!=DOCK_ACCESS_KEYS:return None
    for key in ("dock_count","status_count","input_count","panel_count"):
        if type(value[key]) is not str or value[key] not in ("unobserved",*FINAL_COUNTS):return None
    if type(value["layout"]) is not str or value["layout"] not in {"unobserved","no","yes"}:return None
    geo=("status_geometry","field_geometry","post_input_geometry")
    if any(type(value[k]) is not str or value[k] not in DOCK_GEOMETRY for k in geo):return None
    if value["layout"]=="yes" and not all(value[k]=="one" for k in ("dock_count","status_count","input_count","panel_count")):return None
    if value["layout"]!="yes" and any(value[k] not in {"unobserved","invalid"} for k in geo):return None
    if value["post_input_geometry"]!="unobserved" and (value["status_geometry"]!="full-hit" or value["field_geometry"]!="full-hit"):return None
    return dict(value)

def positive_dock_access(value,initial):
    access=typed_dock_access(value);first=typed_final_observation(initial)
    return (access is not None and first is not None and first["status"]=="completed" and
            first["all_final_fields"]==first["text_fields"]==first["visible_text_fields"]=="one" and
            not first["value_read"] and access["layout"]=="yes" and
            access["status_geometry"]==access["field_geometry"]==access["post_input_geometry"]=="full-hit")


def strict_json(raw):
    def pairs(items):
        result={}
        for key,value in items:
            if key in result:raise ValueError("duplicate key")
            result[key]=value
        return result
    def invalid(_):raise ValueError("invalid constant")
    return json.loads(raw.decode("utf-8",errors="strict"),object_pairs_hook=pairs,parse_constant=invalid)

def identical(a,b):
    if type(a) is not type(b):return False
    if type(a) is dict:return set(a)==set(b) and all(identical(a[k],b[k]) for k in a)
    if type(a) is list:return len(a)==len(b) and all(identical(x,y) for x,y in zip(a,b))
    return a==b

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
            value["installed_exe_sha256"]==exe and identical(value["flags"],{name:True for name in FLAGS}) and
            identical(value["counts"],COUNTS) and value["input_preflight"]=="parallel-ready" and positive_final_observation(value["final_observation"]) and positive_dock_access(value["dock_access"],value["initial_final_observation"]))

def project(value,source,package,exe,exit_code):
    result={"suite":"manual-parallel-dedicated-workers-authoring","passed":False,"source_commit":source,
            "package_sha256":package,"installed_executable_sha256":exe}
    if type(value) is dict:
        stage=value.get("stage")
        if type(stage) is str and stage in STAGES:result["stage"]=stage
        readiness=value.get("input_preflight")
        if type(readiness) is str and readiness in INPUT_READINESS:result["input_preflight"]=readiness
        final_probe=typed_final_observation(value.get("final_observation"))
        if final_probe is not None:result["final_observation"]=final_probe
        initial_probe=typed_final_observation(value.get("initial_final_observation"))
        if initial_probe is not None and not initial_probe["value_read"]:result["initial_final_observation"]=initial_probe
        access=typed_dock_access(value.get("dock_access"))
        if access is not None:result["dock_access"]=access
        counts=value.get("counts")
        if type(counts) is dict:
            result["counts"]={k:v for k,v in counts.items() if k in COUNTS and type(v) is int and 0<=v<=32}
        flags=value.get("flags")
        if type(flags) is dict:result["flags"]={k:v for k,v in flags.items() if k in FLAGS and type(v) is bool}
        result["passed"]=type(exit_code) is int and exit_code==0 and validated(value,source,package,exe)
    return result

def main():
    parser=argparse.ArgumentParser();parser.add_argument("exit_code",type=int);args=parser.parse_args()
    summary={"suite":"manual-parallel-dedicated-workers-authoring","passed":False}
    try:
        source=subprocess.check_output(["git","rev-parse","HEAD"],stderr=subprocess.DEVNULL,text=True).strip()
        if re.fullmatch("[0-9a-f]{40}",source) is None:raise ValueError("source")
        event=read_json(Path(os.environ["GITHUB_EVENT_PATH"]),2000000)
        if not verify_environment(event,source,os.environ) or not verified_source():raise ValueError("scope")
        stamp=Path("native-artifacts/source-commit.txt")
        if stamp.is_symlink() or stamp.stat().st_size!=41 or stamp.read_text(encoding="ascii").strip()!=source:raise ValueError("stamp")
        root=Path("native-artifacts");packs=list(root.glob("*.deb"))
        if root.is_symlink() or len(packs)!=1 or {p.name for p in root.iterdir()}!={packs[0].name,stamp.name}:raise ValueError("package")
        package=checked_hash(packs[0]);exe=checked_hash(Path("/usr/bin/manus-tauri"))
        if exe!=checked_hash(Path(os.environ["RUNNER_TEMP"])/"manus-deb/usr/bin/manus-tauri"):raise ValueError("installed identity")
        directory=Path("native-smoke-evidence")
        if directory.is_symlink() or {p.name for p in directory.iterdir()}!={"linux-parallel-authoring.json"}:raise ValueError("evidence directory")
        summary=project(read_json(directory/"linux-parallel-authoring.json",32768),source,package,exe,args.exit_code)
    except Exception:summary["passed"]=False
    print("ARTIFACT_FREE_NATIVE_PARALLEL_AUTHORING",json.dumps(summary,sort_keys=True,separators=(",",":")))
    return 0 if summary["passed"] else 1

if __name__=="__main__":sys.exit(main())
