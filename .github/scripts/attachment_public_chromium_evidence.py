"""Validate actual locked Chromium JSON receipts; print fixed metadata only."""
import argparse
import json
from pathlib import Path
import stat
import sys

FILE="attachment-read.spec.ts"
CASES={
 "ordinary-allow":"selected file stays hidden until approval: allow",
 "ordinary-deny":"selected file stays hidden until approval: deny",
 "reload-and-text-only":"reloading loses access, and text-only never grants it",
 "revoke-batch":"revoking part of a queued batch stops the original task before inference",
 "cloud-preflight-preserves-draft":"cloud attachment preflight preserves the draft and selected file until a local model is chosen",
 "incompatible-cloud-refusal":"incompatible attachments cannot create a new task from Enter or preview; explicit text-only remains available",
 "html-transfer-allow":"HTML fragment attachment requires local extraction and exact plain-text transfer approval: true",
 "html-transfer-deny":"HTML fragment attachment requires local extraction and exact plain-text transfer approval: false",
 "html-exact-repair":"explicit HTML verbatim report uses genuine checked string result and one bounded repair: true",
 "html-exact-refusal":"explicit HTML verbatim report uses genuine checked string result and one bounded repair: false",
 "txt-one-approval-exact":"explicit .txt exact report preserves one permission and literal model response: allow",
 "txt-deny-no-transfer":"explicit .txt exact report preserves one permission and literal model response: deny",
 "txt-wrong-twice-no-final":"explicit .txt exact report preserves one permission and literal model response: wrong-twice",
}
PROOF={"playwright":"1.59.1","chromium_revision":"1217","chromium_version":"147.0.7727.15",
       "actual_headless_launch":True,"loopback_only":True,"synthetic_provider":True,
       "real_model_inference":False,"native_launch_verified":False}

def exact(value,expected):
    if type(value) is not type(expected):return False
    if type(expected) is dict:return set(value)==set(expected) and all(exact(value[k],v) for k,v in expected.items())
    if type(expected) is list:return len(value)==len(expected) and all(exact(a,b) for a,b in zip(value,expected))
    return value==expected

def one(value):
    return type(value) is list and len(value)==1 and type(value[0]) is dict

def strict_int(value,expected):return type(value) is int and value==expected

def read_json(path,limit):
    info=path.lstat()
    if not stat.S_ISREG(info.st_mode) or not 0<info.st_size<=limit or getattr(info,"st_file_attributes",0)&0x400:raise ValueError("receipt")
    with path.open("rb") as f:raw=f.read(limit+1)
    if len(raw)!=info.st_size:raise ValueError("receipt")
    def unique(pairs):
        result=dict(pairs)
        if len(result)!=len(pairs):raise ValueError("duplicate key")
        return result
    def invalid(_):raise ValueError("nonfinite")
    value=json.loads(raw.decode("utf-8"),object_pairs_hook=unique,parse_constant=invalid)
    if type(value) is not dict:raise ValueError("receipt")
    return value

def exact_test(spec):
    if (type(spec) is not dict or spec.get("ok") is not True or spec.get("file")!=FILE or
        type(spec.get("id")) is not str or not spec["id"] or not exact(spec.get("tags"),[]) or not one(spec.get("tests"))):return False
    t=spec["tests"][0]
    if (t.get("projectId")!="chromium" or t.get("projectName")!="chromium" or t.get("status")!="expected" or
        t.get("expectedStatus")!="passed" or not strict_int(t.get("timeout"),30000) or
        not exact(t.get("annotations"),[]) or not one(t.get("results"))):return False
    r=t["results"][0]
    return (r.get("status")=="passed" and strict_int(r.get("retry"),0) and "error" not in r
        and exact(r.get("errors"),[]) and exact(r.get("attachments"),[]) and exact(r.get("annotations"),[]))

def receipt_result(receipt,private):
    good={case:False for case in CASES}
    if type(receipt) is not dict or set(receipt)!={"config","suites","errors","stats"}:return False,good
    if not one(receipt.get("suites")):return False,good
    suite=receipt["suites"][0]
    if suite.get("title")!=FILE or suite.get("file")!=FILE or suite.get("suites",[])!=[]:return False,good
    specs=suite.get("specs")
    if type(specs) is not list or not all(type(s) is dict and type(s.get("title")) is str for s in specs):return False,good
    for case,title in CASES.items():
        matches=[spec for spec in specs if spec["title"]==title]
        good[case]=len(matches)==1 and exact_test(matches[0])
    ids=[spec.get("id") for spec in specs]
    if (len(specs)!=len(CASES) or set(s["title"] for s in specs)!=set(CASES.values()) or
        not all(type(x) is str and x for x in ids) or len(set(ids))!=len(CASES)):return False,good
    cfg=receipt.get("config")
    if (type(cfg) is not dict or not one(cfg.get("projects")) or not strict_int(cfg.get("workers"),1)
        or cfg.get("version")!="1.59.1" or cfg.get("forbidOnly") is not True or not exact(cfg.get("reporter"),[["json"]])):return False,good
    project=cfg["projects"][0]
    if (project.get("id")!="chromium" or project.get("name")!="chromium" or
        not strict_int(project.get("retries"),0) or not strict_int(project.get("repeatEach"),1) or
        project.get("outputDir")!=str(private/"test-results")):return False,good
    stats=receipt.get("stats")
    if type(stats) is not dict or not all(strict_int(stats.get(k),n) for k,n in {"expected":13,"skipped":0,"unexpected":0,"flaky":0}.items()):return False,good
    if not exact(receipt.get("errors"),[]):return False,good
    return all(good.values()),good

def projection(private,rc):
    summary={"suite":"attachment-browser-only","passed":False,"provider":"synthetic fixture; no real inference",
             "native_launch_verified":False,"locked_chromium_launch_verified":False,"cases":{case:False for case in CASES}}
    try:
        info=private.lstat()
        if not stat.S_ISDIR(info.st_mode) or private!=private.resolve(strict=True):raise ValueError("receipt directory")
        summary["locked_chromium_launch_verified"]=exact(read_json(private/"browser-proof.json",4096),PROOF)
        valid,good=receipt_result(read_json(private/"receipt.json",1048576),private)
        summary["cases"]=good
        summary["passed"]=summary["locked_chromium_launch_verified"] and rc==0 and valid
        if summary["locked_chromium_launch_verified"]:summary["chromium_version"]=PROOF["chromium_version"]
    except (OSError,ValueError,TypeError,KeyError,RecursionError):pass
    return summary

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("private",type=Path)
    parser.add_argument("exit_code",type=int)
    args=parser.parse_args()
    summary=projection(args.private,args.exit_code)
    print("ARTIFACT_FREE_ATTACHMENT_CHROMIUM",json.dumps(summary,sort_keys=True,separators=(",",":")))
    return 0 if summary["passed"] else 1

if __name__=="__main__":sys.exit(main())
