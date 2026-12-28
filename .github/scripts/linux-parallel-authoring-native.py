"""Exact installed Linux normal-authoring Parallel acceptance; no model or OS action.

Test-only. Only the fixed synthetic text is entered. The graph is created by actual
visible Step Library/removal/Connect controls from the fresh sample. A narrow passive native Worker observer records typed counts and
exact fixture equality; no synthetic results, held delivery or app state seed.
"""
import hashlib
import json
import math
import os
from pathlib import Path
import re
import signal
import socket
import stat
import subprocess
import sys
import time
import urllib.request

from public_parallel_authoring_evidence import FLAGS, STAGES, COUNTS, INPUT_READINESS, strict_json, identical, typed_final_observation, positive_final_observation, GEOMETRY, typed_final_access, positive_final_access

ROOT_NODE={"id":"1","type":"UserMessage","data":{"label":"Text input"}}
PAIR_NODE_PATTERN=r"node_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"

PAIR={"first":"NormalizeWhitespace","second":"DeduplicateLines","join":"ordered-lf"}
TEXT="  alpha-native-pair  \n beta-native-pair\n  alpha-native-pair  "
FIRST="alpha-native-pair beta-native-pair alpha-native-pair"
SECOND="  alpha-native-pair  \n beta-native-pair"
FINAL=FIRST+"\n"+SECOND
FIXTURE_MARKER="native-pair"
OBSERVATIONS=("worker_pairs","created_native_workers","prepare_posts","trusted_ready_events","start_posts",
              "trusted_result_events","native_terminate_calls_successful","exact_inputs","exact_outputs","observer_violations")
PERMISSION="//dialog[@open and @role='dialog' and @aria-labelledby='permission-required-title']"
FINAL_FIELD="//*[@aria-label='Final text' or @aria-label='Final branch results']"
TOOLS={"first":"Workflow.normalizeWhitespace","second":"Workflow.deduplicateLines","join":"Workflow.joinText"}
CASES=(
    ("first-denial",(("first","Deny"),),"First branch was denied. Neither parallel worker was started.",0),
    ("second-denial",(("first","Allow once"),("second","Deny")),"Second branch was denied. Neither parallel worker was started.",0),
    ("second-stop",(("first","Allow once"),("second","Stop workflow")),"Workflow cancelled. No final result was returned.",0),
    ("join-denial",(("first","Allow once"),("second","Allow once"),("join","Deny")),"The ordered join was denied. No final result was returned.",1),
    ("success",(("first","Allow once"),("second","Allow once"),("join","Allow once")),None,2),
)
PLANS=("First branch · Normalize whitespace (approval before either worker starts)",
       "Second branch · Remove duplicate lines (both approvals before joint start)",
       "Join text · First, one LF, Second (separate approval after both results)")

# Only classify the exact published UI readiness text; never project raw DOM.
PARALLEL_READY="Ready for the local parallel text pair. Both branch approvals precede the workers; Join needs a separate approval."
READINESS_LABELS={
    "Enter input text to run this diagram.":"input-empty",
    PARALLEL_READY:"parallel-ready",
    "This app runtime does not offer local dedicated workers. Parallel is unavailable.":"worker-unavailable",
    "Could not confirm both local parallel workers stopped. Reopen the app before trying this pair again. No final result was returned.":"worker-cleanup-unconfirmed",
    "The parallel text pair needs non-blank input of at most 4,095 characters.":"input-bound-refused",
    "Resolve the refused paste before running.":"paste-refused",
    "Workflow in progress. Wait for its result or choose Stop Run.":"busy",
    "Close the editor dialog before running the workflow.":"dialog-open",
}
def classify_preflight(raw,visible_text):
    if type(raw) is not str or type(visible_text) is not str or raw!=visible_text:return "other"
    return READINESS_LABELS.get(raw,"other")

def classify_fixture_readback(actual):
    """Only fixed boolean comparisons of one existing native input read.

    The canonical synthetic fixture has ordinary ASCII and LF line breaks.
    No text, actual length, actual line count or hash leaves this function.
    CRLF normalization is diagnostic only, never a substitute for equality.
    """
    bounded=type(actual) is str and len(actual)<=8192
    return {
        "input_immediate_readback_bounded_string":bounded,
        "input_immediate_length_exact":bounded and len(actual)==len(TEXT),
        "input_immediate_lf_count_exact":bounded and actual.count("\n")==TEXT.count("\n"),
        "input_immediate_crlf_to_lf_matches":bounded and actual.replace("\r\n","\n")==TEXT,
    }

FINAL_STATUS_LABELS={
    "Workflow completed.":"completed",
    "Workflow cancelled. No final result was returned.":"cancelled",
    "Step 3 of 3: Join text · review exact First and Second results. Waiting for approval or a result.":"waiting",
    "Stopping workflow…":"waiting",
    "Preparing workflow…":"waiting",
    "The local parallel text pair could not be completed. No final result was returned.":"pair-failed",
    "The parallel run could not finish cleanly.":"pair-failed",
    "Local parallel workers did not complete. No final result was returned.":"pair-failed",
    "Local parallel workers timed out. No final result was returned.":"pair-failed",
    "The ordered join was denied. No final result was returned.":"join-denied",
    "The ordered parallel join exceeds the workflow text limit.":"join-limit",
    "Could not confirm both local parallel workers stopped. Reopen the app before trying this pair again. No final result was returned.":"cleanup-unconfirmed",
}
def final_status_kind(count,shown,raw,rendered):
    if count==0:return "missing"
    if count!=1:return "multiple"
    if shown is not True:return "hidden"
    if type(raw) is not str or type(rendered) is not str or raw!=rendered:return "other"
    return FINAL_STATUS_LABELS.get(raw,"other")

def final_count_kind(n):
    return "zero" if n==0 else "one" if n==1 else "multiple"

def final_observation(status,all_count,text_count,visible_count,tag,read_only,value,value_read=True):
    # Keep the same exact final literal test. Even a CRLF-only difference is
    # a failure; other comparisons are strictly diagnostic metadata.
    bounded=type(value) is str and len(value)<=8192
    observed=value_read is True and text_count==1 and visible_count==1
    return {
        "status":status,"all_final_fields":final_count_kind(all_count),
        "text_fields":final_count_kind(text_count),"visible_text_fields":final_count_kind(visible_count),
        "tag":("textarea" if tag=="textarea" else "other") if observed else "not-observed",
        "read_only":("yes" if read_only is True else "no" if read_only is False else "other") if observed else "not-observed",
        "value_read":observed,
        "value_kind":("not-string" if type(value) is not str else "over-bound" if not bounded else "exact" if value==FINAL else "different") if observed else "not-observed",
        "length_exact":observed and bounded and len(value)==len(FINAL),
        "lf_count_exact":observed and bounded and value.count("\n")==FINAL.count("\n"),
        "crlf_to_lf_matches":observed and bounded and value.replace("\r\n","\n")==FINAL,
    }

def require(condition):
    if not condition: raise RuntimeError("native Parallel acceptance refused")

def private_json(path,value):
    path.write_text(json.dumps(value,sort_keys=True,separators=(",",":"))+"\n",encoding="utf-8")

def fixture_send_keys(value,enter):
    """One native WebDriver text/key sequence reconstructing the exact fixture."""
    require(type(value) is str and value==TEXT and enter=="\ue007")
    lines=value.split("\n")
    require(len(lines)==3 and "\r" not in value and "\n".join(lines)==value)
    keys=(lines[0],enter,lines[1],enter,lines[2])
    require("".join("\n" if i%2 else token for i,token in enumerate(keys))==TEXT)
    return keys

def ordinary_bytes(path,limit):
    st=path.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_nlink==1 and 0<st.st_size<=limit)
    raw=path.read_bytes();require(len(raw)==st.st_size)
    return raw

def compiled_worker(repo):
    """Recognize only the emitted fixed Vite worker asset and constructor pair.

    Source explicitly names the two contexts. The locked Vite build may emit
    module or fixed classic IIFE options for that asset; no alternate URL.
    A different emitted syntax/asset/options is a blocked diagnostic, not a
    license to infer, broaden or try a different Worker.
    """
    root=repo/"dist/assets";st=root.lstat()
    require(stat.S_ISDIR(st.st_mode) and root.resolve()==root)
    entries=list(root.iterdir());require(0<len(entries)<=2000)
    asset_paths=[];bundles=[];total=0
    for path in entries:
        if not path.name.endswith(".js"):continue
        raw=ordinary_bytes(path,32*1024*1024);total+=len(raw)
        require(total<=128*1024*1024)
        if re.fullmatch(r"parallelTextWorker-[A-Za-z0-9_-]{6,40}\.js",path.name):
            asset_paths.append((path,hashlib.sha256(raw).hexdigest()))
        if b"manus-parallel-first" in raw or b"manus-parallel-second" in raw:
            bundles.append((path,raw))
    require(len(asset_paths)==1 and len(bundles)==1)
    worker,worker_hash=asset_paths[0];bundle,data=bundles[0]
    require(worker!=bundle)
    text=data.decode("utf-8",errors="strict")
    asset="/assets/"+worker.name
    # Exact emitted native constructor. Only recognized harmless syntax;
    # no generic JS evaluator, dynamic path or searching arbitrary files.
    pattern=r"""new\s+Worker\(\s*new\s+URL\(\s*(['"])(/assets/parallelTextWorker-[A-Za-z0-9_-]{6,40}\.js)\1\s*,\s*import\.meta\.url\s*\)\s*,\s*\{([^{}]{1,160})\}\s*\)"""
    calls=list(re.finditer(pattern,text))
    require(len(calls)==2 and text.count("manus-parallel-first")==text.count("manus-parallel-second")==1)
    known={}
    for match in calls:
        require(match.group(2)==asset)
        options={}
        for fragment in match.group(3).split(","):
            prop=re.fullmatch(r"""\s*(?:['"](?P<quoted>name|type)['"]|(?P<plain>name|type))\s*:\s*(['"])(?P<value>manus-parallel-first|manus-parallel-second|module|classic)\3\s*""",fragment)
            require(prop is not None);key=prop.group("quoted") or prop.group("plain")
            require(key not in options);options[key]=prop.group("value")
        name=options.get("name")
        require(name in ("manus-parallel-first","manus-parallel-second") and name not in known)
        require(set(options) in ({"name"},{"name","type"}) and ("type" not in options or options["type"] in ("module","classic")))
        known[name]=("implicit-classic" if "type" not in options else "module" if options["type"]=="module" else "explicit-classic")
    require(set(known)=={"manus-parallel-first","manus-parallel-second"} and len(set(known.values()))==1)
    return asset,next(iter(known.values())),worker_hash,hashlib.sha256(data).hexdigest()

def saved_graph(raw,pair_id):
    require(type(pair_id) is str and re.fullmatch(PAIR_NODE_PATTERN,pair_id) is not None)
    require(type(raw) is str and 0<len(raw.encode("utf-8"))<=65536 and FIXTURE_MARKER not in raw)
    graph=strict_json(raw.encode())
    require(type(graph) is dict and set(graph)=={"version","format","nodes","edges"} and
            type(graph["version"]) is int and graph["version"]==3 and graph["format"]=="bounded-parallel-text-pair")
    nodes,edges=graph["nodes"],graph["edges"]
    require(type(nodes) is list and len(nodes)==2 and type(edges) is list and len(edges)==1)
    expected_nodes=(ROOT_NODE,{"id":pair_id,"type":"Parallel","data":{"label":"New Parallel","parallelPair":PAIR}})
    for node,expected in zip(nodes,expected_nodes):
        require(type(node) is dict and set(node)=={"id","type","position","data"} and
                node["id"]==expected["id"] and node["type"]==expected["type"])
        pos=node["position"];require(type(pos) is dict and set(pos)=={"x","y"} and
            all(type(v) in (int,float) and math.isfinite(v) and abs(v)<=100000 for v in pos.values()))
        require(identical(node["data"],expected["data"]))
    edge=edges[0]
    require(type(edge) is dict and set(edge)=={"id","source","target","sourceHandle","targetHandle","animated"} and
            edge["id"]=="edge_1" and edge["source"]=="1" and edge["target"]==pair_id and
            edge["sourceHandle"] is None and edge["targetHandle"] is None and edge["animated"] is False)
    return True

def expected_observer(pairs):
    return {"worker_pairs":pairs, **{k:2*pairs for k in OBSERVATIONS[1:-1]},"observer_violations":0}


PANEL_GEOMETRY=r"""
const [panel,field,status,input]=arguments;
const invalid={state:"invalid",hit:false,origin:null,delta:null,chain:[],panelIndex:-1,viewport:null};
if(document.hidden||!document.hasFocus()||document.querySelector('dialog[open],[role="dialog"]')||![panel,field,status,input].every(e=>e&&e.isConnected&&e.ownerDocument===document)||
   !panel.matches('.react-flow__panel.top.right')||![field,status,input].every(e=>e.closest('.react-flow__panel')===panel)||
   !panel.firstElementChild||panel.firstElementChild.textContent.trim()!=="Manual workflow"||
   field.tagName!=="TEXTAREA"||field.getAttribute('aria-label')!=="Final text"||
   input.id!=="workflow-run-text"||status.getAttribute('role')!=="status"||status.previousElementSibling!==input)return invalid;
const vw=innerWidth,vh=innerHeight,finite=v=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=100000;
const good=r=>[r.left,r.top,r.right,r.bottom].every(finite);
const vv=window.visualViewport;
if(!vv||!finite(vw)||!finite(vh)||vw<4||vh<4||vw>16384||vh>16384)return invalid;
const viewportStamp=[vw,vh,scrollX,scrollY,vv.width,vv.height,vv.offsetLeft,vv.offsetTop,vv.pageLeft,vv.pageTop,vv.scale];
if(!viewportStamp.every(finite)||vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0||vv.width<4||vv.height<4)return invalid;
const viewport={left:0,top:0,right:Math.min(vw,vv.width),bottom:Math.min(vh,vv.height)};
const positive=r=>r.right>r.left&&r.bottom>r.top;
const raw=e=>e.getBoundingClientRect();
const client=e=>{const r=raw(e),left=r.left+e.clientLeft,top=r.top+e.clientTop;return {left,top,right:left+e.clientWidth,bottom:top+e.clientHeight};};
const intersects=(a,b)=>({left:Math.max(a.left,b.left),right:Math.min(a.right,b.right),top:Math.max(a.top,b.top),bottom:Math.min(a.bottom,b.bottom)});
const clips=x=>/^(auto|scroll|hidden|clip|overlay)$/.test(x);
const visible=e=>{const c=getComputedStyle(e);return c.display!=="none"&&c.visibility==="visible"&&Number(c.opacity)>0;};
const fr=raw(field),pr=client(panel);
if(!good(fr)||!good(pr))return invalid;
const chain=[];let panelIndex=-1,outer=intersects(pr,viewport),inside=intersects(fr,viewport),innerClip=false;
for(let e=field.parentElement;e;e=e.parentElement){
  if(chain.length>=64||!visible(e))return invalid;
  if(e===panel)panelIndex=chain.length;
  if(!finite(e.scrollLeft)||!finite(e.scrollTop))return invalid;
  chain.push([e,e.scrollLeft,e.scrollTop]);
  const c=getComputedStyle(e),b=client(e);
  if(!good(b))return invalid;
  const cx=clips(c.overflowX),cy=clips(c.overflowY);
  if(cx){inside.left=Math.max(inside.left,b.left);inside.right=Math.min(inside.right,b.right);}
  if(cy){inside.top=Math.max(inside.top,b.top);inside.bottom=Math.min(inside.bottom,b.bottom);}
  if(panelIndex>=0&&e!==panel){
    if(cx){outer.left=Math.max(outer.left,b.left);outer.right=Math.min(outer.right,b.right);}
    if(cy){outer.top=Math.max(outer.top,b.top);outer.bottom=Math.min(outer.bottom,b.bottom);}
  }else if(e!==panel&&(cx||cy))innerClip=true;
}
if(panelIndex<0||!visible(field)||!positive(outer))return invalid;
const result={state:"invalid",hit:false,origin:null,delta:null,chain,panelIndex,viewport:viewportStamp};
if(!positive(fr))return {...result,state:"zero-area"};
if(positive(inside)){
  const x=(inside.left+inside.right)/2,y=(inside.top+inside.bottom)/2;
  const hit=document.elementFromPoint(x,y)===field;
  return {...result,state:"intersects",hit};
}
if(fr.bottom<=pr.top)return {...result,state:"above"};
if(fr.top<pr.bottom)return {...result,state:"clipped"};
// No input/textarea focus or JS scrolling. The only proposed user wheel
// originates at the panel's own visible padding, never a descendant.
const c=getComputedStyle(panel);
const below={...result,state:"below"};
if(innerClip||!(/^(auto|scroll)$/.test(c.overflowY))||panel.scrollHeight<=panel.clientHeight||
   fr.left<outer.left||fr.right>outer.right)return below;
const delta=Math.ceil(fr.bottom-outer.bottom+4),remaining=panel.scrollHeight-panel.clientHeight-panel.scrollTop;
if(!Number.isSafeInteger(delta)||delta<1||delta>1200||!finite(remaining)||remaining<delta||fr.top-delta<outer.top)return below;
const xs=[Math.ceil(outer.left+2),Math.ceil(outer.left+4),Math.floor(outer.right-3)];
const ys=[Math.ceil(outer.top+2),Math.ceil((outer.top+outer.bottom)/2),Math.floor(outer.bottom-3)];
for(const x of xs)for(const y of ys)if(x>outer.left&&x<outer.right&&y>outer.top&&y<outer.bottom&&
   x>0&&x<viewport.right&&y>0&&y<viewport.bottom&&document.elementFromPoint(x,y)===panel)return {...below,origin:[x,y],delta};
return below;
"""

def valid_geometry(value):
    if type(value) is not dict or set(value)!={"state","hit","origin","delta","chain","panelIndex","viewport"}:return False
    if type(value["state"]) is not str or value["state"] not in GEOMETRY or type(value["hit"]) is not bool:return False
    if value["hit"] and value["state"]!="intersects":return False
    chain=value["chain"];idx=value["panelIndex"]
    if type(chain) is not list or len(chain)>64 or type(idx) is not int:return False
    if not chain:return idx==-1 and value["state"]=="invalid" and value["origin"] is None and value["delta"] is None and value["viewport"] is None and not value["hit"]
    if not 0<=idx<len(chain):return False
    viewport=value["viewport"]
    if (type(viewport) is not list or len(viewport)!=11 or any(type(n) not in (int,float) or not math.isfinite(n) or abs(n)>100000 for n in viewport)
            or not 4<=viewport[0]<=16384 or not 4<=viewport[1]<=16384 or min(viewport[4:6])<4 or viewport[6:8]!=[0,0] or viewport[10]!=1):return False
    for row in chain:
        if type(row) is not list or len(row)!=3 or row[0] is None or any(type(n) not in (int,float) or not math.isfinite(n) or abs(n)>100000 for n in row[1:]):return False
    if value["origin"] is None:return value["delta"] is None
    origin=value["origin"];delta=value["delta"]
    return (value["state"]=="below" and type(origin) is list and len(origin)==2 and all(type(n) is int and 0<n<=16384 for n in origin)
            and type(delta) is int and 0<delta<=1200 and not value["hit"])

def panel_scroll_state(before,after):
    # Geometry stays private. The receipt includes no coordinates/offsets.
    if not valid_geometry(before) or not valid_geometry(after):return "wrong-scroll"
    a,b=before["chain"],after["chain"];idx=before["panelIndex"]
    if idx<0 or idx!=after["panelIndex"] or len(a)!=len(b) or before["viewport"]!=after["viewport"]:return "wrong-scroll"
    if any(x[0]!=y[0] or x[1]!=y[1] or (i!=idx and x[2]!=y[2]) for i,(x,y) in enumerate(zip(a,b))):return "wrong-scroll"
    if b[idx][2]<a[idx][2]:return "wrong-scroll"
    return "moved" if b[idx][2]>a[idx][2] else "no-scroll"

def same_final_parts(left,right):
    return type(left) is tuple and type(right) is tuple and len(left)==len(right)==4 and all(x is not None and y is not None and x==y for x,y in zip(left,right))

def main():
    from selenium import webdriver
    from selenium.webdriver.common.by import By
    from selenium.webdriver.common.keys import Keys
    from selenium.webdriver.common.options import ArgOptions
    from selenium.webdriver.support.select import Select
    from selenium.common.exceptions import StaleElementReferenceException, WebDriverException
    if len(sys.argv)!=5:return 1
    work,binary,report,repo=map(Path,sys.argv[1:5])
    r=json.loads(report.read_text())
    r.update(status="running",stage="prepare",flags={},counts={},input_preflight="unobserved",final_observation=None,initial_final_observation=None,
             final_access={"initial":"unobserved","geometry":"unobserved","wheel":"not-attempted"})
    logs=[];processes=[];driver=None;pid=None;installed=False;success=False
    approvals={"allow_once":0,"deny":0,"stop":0,"cases":0,"exact_join_previews":0,"final_text_results":0,
               "author_removals":0,"author_step_adds":0,"author_connections":0,
               "authored_graph_nodes":0,"authored_graph_edges":0}
    def save():private_json(report,r)
    def stage(name):require(name in STAGES);r["stage"]=name;save()
    def checkpoint(name,value):
        require(name in FLAGS and type(value) is bool);r["flags"][name]=value;save()
    def flag(name):checkpoint(name,True)
    def server(args,name):
        handle=(work/name).open("xb");logs.append(handle)
        proc=subprocess.Popen(args,stdout=handle,stderr=subprocess.STDOUT)
        processes.append(proc);return proc
    def wait(pred,seconds=25):
        deadline=time.monotonic()+seconds
        while time.monotonic()<deadline:
            try:
                found=pred()
                if found:return found
            except StaleElementReferenceException:pass
            time.sleep(.25)
        raise RuntimeError("native Parallel deadline")
    def driver_ready(proc):
        if proc.poll() is not None:raise RuntimeError("WebKit driver unavailable")
        try:
            with urllib.request.urlopen("http://127.0.0.1:4445/status",timeout=2) as response:
                raw=response.read(65537);require(0<len(raw)<=65536)
                return response.status==200 and strict_json(raw).get("value",{}).get("ready") is True
        except OSError:return False
    def root_property(key):
        raw=subprocess.check_output(["xprop","-root",key],text=True,timeout=5)
        match=re.search(r"window id # (0x[0-9a-fA-F]+)",raw)
        return int(match[1],16) if match else 0
    def window_pid():
        raw=subprocess.check_output(["xwininfo","-root","-tree"],text=True,timeout=5)
        ids=re.findall(r'(0x[0-9a-fA-F]+) "Manus Agent"',raw)
        require(len(ids)<=1)
        if not ids:return None
        props=subprocess.check_output(["xprop","-id",ids[0],"_NET_WM_PID"],text=True,timeout=5)
        owner=int(props.rsplit("=",1)[-1].strip())
        require(Path(f"/proc/{owner}/exe").resolve(strict=True)==binary.resolve(strict=True))
        return owner if root_property("_NET_ACTIVE_WINDOW")==int(ids[0],16) else None
    def owner():
        require(driver is not None and pid is not None and len(driver.window_handles)==1 and
                re.fullmatch(r"tauri://localhost(?:/[^?#]*)?",driver.current_url) is not None and window_pid()==pid)
    def nodes(selector,root=None,by=By.XPATH):
        return [e for e in (root or driver).find_elements(by,selector) if e.is_displayed()]
    def visible(selector,root=None,by=By.XPATH,seconds=25):
        def exactly():
            target=nodes(selector,root,by);require(len(target)<=1);return target[0] if target else None
        return wait(exactly,seconds)
    def button(label,root=None):
        predicate="[normalize-space(.)="+json.dumps(label)+" or @aria-label="+json.dumps(label)+"]"
        return visible((".//button" if root else "//button")+predicate,root)
    def click(el):
        owner();require(wait(lambda:el.is_enabled() and el.is_displayed(),15))
        owner();require(el.is_enabled() and el.is_displayed());el.click()
    def press(name,root=None):click(button(name,root))
    def field_value(element):require(element.is_displayed());return element.get_property("value")
    def collect_input_state():
        # Read only exact current visible elements, with no injected value,
        # event dispatch, React internals, or retry typing. Current readiness
        # is presentation of React's derived guards, not direct state access.
        owner()
        fields=nodes("//textarea[@id='workflow-run-text']")
        run_buttons=nodes("//button[@aria-describedby='workflow-run-requirements' and normalize-space(.)='Run Now']")
        status=nodes("//*[@id='workflow-run-requirements' and @role='status']")
        exact_field=len(fields)==1 and field_value(fields[0])==TEXT
        ready=classify_preflight(status[0].get_property("textContent"),status[0].text) if len(status)==1 else "ambiguous-or-hidden"
        enabled=len(run_buttons)==1 and run_buttons[0].is_enabled()
        checkpoint("input_current_value_exact",exact_field)
        require(ready in INPUT_READINESS);r["input_preflight"]=ready;save()
        checkpoint("input_react_preflight_ready",ready=="parallel-ready")
        checkpoint("input_run_enabled",enabled)
        return exact_field and ready=="parallel-ready" and enabled
    def fill(element,value):
        # Legitimate WebDriver typing only; retain the original immediate
        # exact-value rejection. No direct DOM setter, JS event or second try.
        require(value==TEXT)
        owner();require(element.is_enabled() and field_value(element)=="")
        flag("input_target_ready")
        stage("input-send-keys")
        # Send explicit genuine Enter keys between the unchanged LF-separated
        # lines. Literal LF follows a different WebKit/GTK keyboard path.
        # Exactly one WebDriver command, no fallback or direct value write.
        element.send_keys(*fixture_send_keys(value,Keys.ENTER))
        flag("input_send_keys_returned")
        stage("input-immediate-readback")
        owner()
        actual=field_value(element)
        immediate=type(actual) is str and actual==value
        for name,matched in classify_fixture_readback(actual).items():checkpoint(name,matched)
        checkpoint("input_immediate_value_exact",immediate)
        collect_input_state()
        require(immediate)
    last_final_parts=None;final_parts=None;settled_geometry=None
    def collect_final_state():
        nonlocal last_final_parts
        last_final_parts=None
        # Original 25s ordinary displayed observation; no value reads.
        # Mounted-but-hidden field metadata cannot certify success.
        owner()
        statuses=driver.find_elements(By.XPATH,"//*[@id='workflow-run-text']/following-sibling::p[@role='status'][1]")
        status=final_status_kind(len(statuses),False,None,None)
        if len(statuses)==1:
            item=statuses[0];shown=item.is_displayed()
            status=final_status_kind(1,shown,item.get_property("textContent") if shown else None,item.text if shown else None)
        all_fields=driver.find_elements(By.XPATH,FINAL_FIELD)
        fields=[f for f in all_fields if f.get_dom_attribute("aria-label")=="Final text"]
        shown=[f for f in fields if f.is_displayed()]
        # Record counts/status before touching a final value; even a later
        # native getter failure then retains exact bounded mount evidence.
        seen=final_observation(status,len(all_fields),len(fields),len(shown),None,None,None,False)
        require(typed_final_observation(seen) is not None)
        r["final_observation"]=seen;save()
        require(len(shown)<=1)
        if status=="completed" and len(statuses)==len(all_fields)==len(fields)==1:
            fresh=exact_final_parts()
            require(fresh[1]==fields[0] and fresh[2]==statuses[0])
            if final_parts is not None:require(same_final_parts(fresh,final_parts))
            last_final_parts=fresh
        return shown[0] if shown else None
    def mark_access(**kwargs):
        next_access={**r["final_access"],**kwargs}
        require(typed_final_access(next_access) is not None)
        r["final_access"]=next_access;save()
    def exact_final_parts(expected=None):
        owner();no_permission()
        require(not driver.find_elements(By.XPATH,"//dialog[@open] | //*[@role='dialog']"))
        statuses=driver.find_elements(By.XPATH,"//*[@id='workflow-run-text']/following-sibling::p[@role='status'][1]")
        all_fields=driver.find_elements(By.XPATH,FINAL_FIELD)
        inputs=driver.find_elements(By.XPATH,"//textarea[@id='workflow-run-text']")
        panel=driver.find_elements(By.CSS_SELECTOR,".react-flow__panel.top.right")
        require(len(statuses)==len(all_fields)==len(inputs)==len(panel)==1)
        field,status,inp,pane=all_fields[0],statuses[0],inputs[0],panel[0]
        require(field.get_dom_attribute("aria-label")=="Final text" and field.tag_name=="textarea" and pane.is_displayed())
        require(status.is_displayed() and final_status_kind(1,True,status.get_property("textContent"),status.text)=="completed")
        parts=(pane,field,status,inp)
        if expected is not None:require(same_final_parts(parts,expected))
        return parts
    def checked_geometry(parts):
        owner();require(same_final_parts(exact_final_parts(parts),parts))
        value=driver.execute_script(PANEL_GEOMETRY,*parts)
        require(valid_geometry(value))
        owner();return value
    def obtain_visible_final():
        # Preserve the original initial observation separately. No hidden
        # values, retry of the task, or fallback if the owned wheel cannot run.
        nonlocal final_parts,settled_geometry,last_final_parts
        deadline=time.monotonic()+25;hidden_completed=False;final=None
        while time.monotonic()<deadline:
            try:
                candidate=collect_final_state()
                seen=r["final_observation"]
                if seen["status"]=="completed" and seen["all_final_fields"]==seen["text_fields"]=="one":
                    if candidate is not None:
                        final=candidate;break
                    hidden_completed=True
            except StaleElementReferenceException:
                # A stale sample cannot donate its old identity or counts to
                # the wheel path. A later sample must establish them anew.
                last_final_parts=None;r["final_observation"]=None;save()
            time.sleep(.25)
        require(typed_final_observation(r["final_observation"]) is not None)
        r["initial_final_observation"]=dict(r["final_observation"])
        require(not r["initial_final_observation"]["value_read"])
        mark_access(initial=("visible-during-original-wait" if hidden_completed else "visible-at-first-completed") if final is not None else "not-visible-through-wait")
        stage("success-final-geometry")
        require(last_final_parts is not None)
        final_parts=exact_final_parts(last_final_parts)
        pane,field,status,inp=final_parts
        require(r["initial_final_observation"]["status"]=="completed" and r["initial_final_observation"]["all_final_fields"]==r["initial_final_observation"]["text_fields"]=="one")
        g=checked_geometry(final_parts);mark_access(geometry=g["state"])
        if final is not None:
            require(final==field and final.is_displayed() and g["state"]=="intersects" and g["hit"])
            settled_geometry=g;return final
        require(r["initial_final_observation"]["visible_text_fields"]=="zero")
        if g["state"]!="below" or g["origin"] is None or field.is_displayed():
            mark_access(wheel="ineligible");raise RuntimeError("Final panel is not eligible for an owned wheel.")
        # One actual WebDriver viewport-origin wheel. No element-origin
        # automatic scroll, no event injection, no focus or alternate action.
        stage("success-final-wheel");mark_access(wheel="armed")
        require(collect_final_state() is None and r["final_observation"]["status"]=="completed")
        immediate=checked_geometry(final_parts)
        require(panel_scroll_state(g,immediate)=="no-scroll" and immediate["state"]=="below"
                and immediate["origin"]==g["origin"] and immediate["delta"]==g["delta"] and not field.is_displayed())
        owner();x,y=immediate["origin"]
        try:
            from selenium.webdriver.common.action_chains import ActionChains
            from selenium.webdriver.common.actions.wheel_input import ScrollOrigin
            ActionChains(driver).scroll_from_origin(ScrollOrigin.from_viewport(x,y),0,immediate["delta"]).perform()
        except (ImportError,AttributeError,WebDriverException):
            mark_access(wheel="unsupported-or-failed");raise RuntimeError("Owned native wheel was not confirmed.") from None
        mark_access(wheel="sent")
        stage("success-final-after-wheel")
        deadline=time.monotonic()+10;last_moved=False
        while time.monotonic()<deadline:
            candidate=collect_final_state()
            require(r["final_observation"]["status"]=="completed")
            after=checked_geometry(final_parts);motion=panel_scroll_state(immediate,after)
            if motion=="wrong-scroll":
                mark_access(wheel="wrong-scroll");raise RuntimeError("A different scroll target moved.")
            last_moved= motion=="moved"
            if last_moved and candidate is not None and candidate==field and after["state"]=="intersects" and after["hit"]:
                require(field.is_displayed());mark_access(wheel="visible-after-wheel")
                settled_geometry=after;return field
            time.sleep(.25)
        mark_access(wheel="still-hidden" if last_moved else "no-scroll")
        raise RuntimeError("Owned panel wheel did not establish visible exact final text.")

    def require_final_owned(final):
        # The original visible wait is not a capability across another
        # native call. Rebind the exact unique current visible textarea
        # immediately before *each* existing getter, with no value polling.
        owner()
        all_fields=driver.find_elements(By.XPATH,FINAL_FIELD)
        fields=[f for f in all_fields if f.get_dom_attribute("aria-label")=="Final text"]
        shown=[f for f in fields if f.is_displayed()]
        seen=final_observation(r["final_observation"]["status"],len(all_fields),len(fields),len(shown),None,None,None,False)
        require(typed_final_observation(seen) is not None)
        r["final_observation"]=seen;save()
        require(len(all_fields)==len(fields)==len(shown)==1 and fields[0]==final and shown[0]==final and final.tag_name=="textarea")
        require(final_parts is not None and final_parts[1]==final and settled_geometry is not None)
        current=checked_geometry(final_parts)
        require(panel_scroll_state(settled_geometry,current)=="no-scroll" and current["state"]=="intersects" and current["hit"])
        owner();require(final.is_displayed())
    def input_field():return visible("//textarea[@id='workflow-run-text']")
    def pair_label(label):
        return visible("//div[contains(concat(' ',normalize-space(@class),' '),' react-flow__node ') and .//div[normalize-space(.)="+json.dumps(label,ensure_ascii=False)+"]]")
    def graph_counts(n,e):
        def observed():
            actual_nodes=len(driver.find_elements(By.CSS_SELECTOR,".react-flow__node"))
            actual_edges=len(driver.find_elements(By.CSS_SELECTOR,".react-flow__edge"))
            require(0<=actual_nodes<=32 and 0<=actual_edges<=32)
            approvals.update(authored_graph_nodes=actual_nodes,authored_graph_edges=actual_edges)
            r["counts"].update(approvals);save()
            return (actual_nodes,actual_edges)==(n,e)
        owner();wait(observed,25)
    def labelled_select(scope,label):
        node=visible(".//label[normalize-space(.)="+json.dumps(label)+"]",scope)
        field_id=node.get_dom_attribute("for")
        require(type(field_id) is str and 0<len(field_id)<=128)
        candidates=scope.find_elements(By.ID,field_id)
        require(len(candidates)==1 and candidates[0].tag_name=="select")
        select=candidates[0];require(select.is_displayed() and select.is_enabled())
        return select
    def choose_option(select,pattern,value_pattern):
        owner();require(select.is_displayed() and select.is_enabled())
        choices=[option for option in Select(select).options if re.fullmatch(pattern,option.text)]
        require(len(choices)==1 and choices[0].is_enabled())
        title=choices[0].text;value=choices[0].get_attribute("value")
        require(type(value) is str and re.fullmatch(value_pattern,value) is not None)
        owner();Select(select).select_by_visible_text(title)
        require(Select(select).first_selected_option.get_attribute("value")==value)
        return value
    def no_final():require(not driver.find_elements(By.XPATH,FINAL_FIELD))
    def no_permission():require(not driver.find_elements(By.XPATH,PERMISSION))
    def current_diagram():
        owner();return driver.execute_script("return localStorage.getItem('manus-workflow-draft');")
    def transcript_sizes():
        owner()
        value=driver.execute_script("""
          const t=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
          const count=map=>Object.values(map||{}).reduce((n,items)=>n+(Array.isArray(items)?items.length:0),0);
          return [count(t?.messagesBySession),count(t?.eventsBySession)];
        """)
        require(type(value) is list and len(value)==2 and all(type(x) is int and 0<=x<=32 for x in value))
        return value
    def observer(action,*args):
        owner();return driver.execute_script(observer_source,action,*args)
    def observe(pairs):
        value=observer("snapshot")
        require(identical(value,expected_observer(pairs)))
        r["counts"]={**value,**approvals};save()
    def exact_dialog(phase,pairs_before):
        def find():
            panels=nodes(PERMISSION)
            require(len(panels)<=1)
            if not panels:return None
            pane=panels[0]
            desc=pane.find_element(By.ID,"permission-required-description")
            tool=desc.find_element(By.TAG_NAME,"span").text
            label="join these two exact local results" if phase=="join" else "approve the "+phase.capitalize()+" branch"
            if tool!=TOOLS[phase] or label not in desc.text:return None
            return pane
        pane=wait(find,20)
        label="Exact parallel join inputs" if phase=="join" else "Exact parallel branch input"
        preview=visible(".//textarea[@aria-label="+json.dumps(label)+"]",pane)
        require(preview.get_property("readOnly") is True)
        raw=field_value(preview);require(type(raw) is str and 0<len(raw.encode())<=65536)
        expected={"first":FIRST,"second":SECOND} if phase=="join" else TEXT
        require(identical(strict_json(raw.encode()),expected))
        require(not pane.find_elements(By.XPATH,".//button[span[normalize-space(.)='Allow always' or normalize-space(.)='Allow this session']]"))
        require("No text is sent to a model." in pane.text)
        no_final();observe(pairs_before)
        if phase=="join":approvals["exact_join_previews"]+=1
        return pane
    def grant(pane,label):
        el=visible(".//button[span[normalize-space(.)="+json.dumps(label)+"]]",pane)
        click(el)
        key={"Allow once":"allow_once","Deny":"deny","Stop workflow":"stop"}[label]
        approvals[key]+=1
    def open_editor():
        press("Workflows")
        visible("//h1[normalize-space(.)='Local text workflow']")
        require(field_value(input_field())=="")
        no_permission();no_final()
    def timeout(_sig,_frame):raise RuntimeError("native Parallel wall deadline")
    signal.signal(signal.SIGALRM,timeout);signal.alarm(360)
    try:
        require(binary.resolve()==Path("/usr/bin/manus-tauri").resolve() and work.resolve()==work and repo.resolve()==repo)
        stage("runtime-isolation")
        require({name for _,name in socket.if_nameindex()}=={"lo"} and Path.home()==work/"home" and Path.cwd()==work/"home")
        flag("loopback_private_runtime")
        stage("compiled-worker")
        worker_binding=compiled_worker(repo);asset,mode=worker_binding[:2]
        observer_source=ordinary_bytes(repo/".github/scripts/parallel_pair_observer.js",65536).decode("utf-8",errors="strict")
        flag("compiled_worker_bound")
        stage("owned-window")
        wm=server(["openbox","--sm-disable"],"openbox.log")
        wait(lambda:wm.poll() is None and root_property("_NET_SUPPORTING_WM_CHECK"))
        wd=server(["WebKitWebDriver","--port=4445","--host=127.0.0.1"],"webdriver.log")
        wait(lambda:driver_ready(wd))
        options=ArgOptions();options.set_capability("webkitgtk:browserOptions",{"binary":str(binary),"args":[]})
        driver=webdriver.Remote(command_executor="http://127.0.0.1:4445",options=options)
        pid=wait(window_pid);owner();flag("native_owned_window")
        stage("skip-setup")
        press("Skip Setup")
        button("Workflows")
        require(current_diagram() is None)
        baseline=transcript_sizes();require(baseline==[0,0])
        open_editor();flag("skipped_without_model")
        stage("observer-install")
        require(observer("install",asset,mode) is True);installed=True
        observe(0);flag("native_observer_installed")
        stage("fresh-sample")
        graph_counts(2,1);pair_label("Text input");pair_label("Word count")
        require(not button("Run Now").is_enabled() and field_value(input_field())=="" and current_diagram() is None)
        no_permission();no_final();observe(0);flag("sample_graph_inert")
        stage("remove-select")
        removal=visible("//details[./summary[normalize-space(.)='Remove steps or connections']]")
        click(visible(".//summary[normalize-space(.)='Remove steps or connections']",removal))
        item=labelled_select(removal,"Item to remove")
        removed=choose_option(item,r"2\. Word count \(x -?[0-9]{1,6}, y -?[0-9]{1,6}\)",r"node:2")
        require(removed=="node:2")
        visible(".//p[@role='status' and normalize-space(.)='Remove this step and 1 connected arrow. You can undo this edit.']",removal)
        stage("remove-confirm")
        press("Remove selected item",removal);approvals["author_removals"]+=1
        graph_counts(1,0);pair_label("Text input")
        require(not nodes("//div[contains(concat(' ',normalize-space(@class),' '),' react-flow__node ') and .//div[normalize-space(.)='Word count']]"))
        require(not button("Run Now").is_enabled() and field_value(input_field())=="" and current_diagram() is None)
        no_permission();no_final();observe(0);flag("sample_word_count_removed")
        stage("add-parallel")
        library=visible("//aside[@aria-label='Step Library']")
        press("Add Parallel Form",library);approvals["author_step_adds"]+=1
        graph_counts(2,0);pair_label("Text input");pair_label("Parallel · Diagram only")
        require(not button("Run Now").is_enabled() and field_value(input_field())=="" and current_diagram() is None)
        no_permission();no_final();observe(0);flag("new_parallel_inert")
        stage("connect-dialog")
        press("Connect steps")
        dialog_selector="//*[@role='dialog' and .//h2[normalize-space(.)='Connect steps']]"
        connect_dialog=visible(dialog_selector)
        stage("connect-select")
        source=labelled_select(connect_dialog,"From step");target=labelled_select(connect_dialog,"To step")
        source_id=choose_option(source,r"1\. Text input \(x -?[0-9]{1,6}, y -?[0-9]{1,6}\)",r"1")
        pair_id=choose_option(target,r"2\. Parallel Form \(x -?[0-9]{1,6}, y -?[0-9]{1,6}\)",PAIR_NODE_PATTERN)
        require(source_id=="1" and source.get_property("value")==source_id and target.get_property("value")==pair_id)
        for label in ("Condition output","Split output","Join input"):
            require(not nodes(".//label[normalize-space(.)="+json.dumps(label)+"]",connect_dialog))
        visible(".//p[@role='status' and normalize-space(.)='Ready to add this connection.']",connect_dialog)
        stage("connect-confirm")
        press("Add connection",connect_dialog);approvals["author_connections"]+=1
        wait(lambda:not nodes(dialog_selector))
        graph_counts(2,1);pair_label("Text input");pair_label("Parallel · Diagram only")
        require(not button("Run Now").is_enabled() and field_value(input_field())=="" and current_diagram() is None)
        no_permission();no_final();observe(0);flag("visible_connection_exact")
        stage("configure")
        first=visible("//select[@aria-label='First operation 1']")
        second=visible("//select[@aria-label='Second operation 1']")
        owner();Select(first).select_by_value(PAIR["first"])
        owner();Select(second).select_by_value(PAIR["second"])
        require(first.get_property("value")==PAIR["first"] and second.get_property("value")==PAIR["second"])
        press("Apply parallel text pair")
        pair_label('Parallel text pair · Two workers')
        require(not button("Run Now").is_enabled() and field_value(input_field())=="")
        click(visible("//summary[normalize-space(.)='Planned local operations (3)']"))
        plan=visible("//ol[@aria-label='Planned local operation plan']")
        require(tuple(e.text for e in plan.find_elements(By.TAG_NAME,"li"))==PLANS)
        observe(0);flag("configured_exact_plan")
        stage("save-before-input")
        press("Save");visible("//p[@role='status' and normalize-space(.)='Saved on this device']")
        saved_before=current_diagram();require(saved_graph(saved_before,pair_id))
        require(field_value(input_field())=="" and not button("Run Now").is_enabled())
        no_permission();no_final();observe(0);flag("saved_authoring_before_input")
        stage("input-target-ready")
        fill(input_field(),TEXT)
        stage("input-derived-readiness")
        require(wait(collect_input_state,15))
        pairs_before=0
        for name,choices,expected,pairs_after in CASES:
            stage(name);require(field_value(input_field())==TEXT and button("Run Now").is_enabled())
            no_permission();no_final();observe(pairs_before)
            press("Run Now")
            for phase,choice in choices:
                p=exact_dialog(phase,pairs_after if phase=="join" else pairs_before)
                grant(p,choice)
            if expected is None:
                stage("success-final-observation")
                final=obtain_visible_final()
                stage("success-final-value")
                # Direct once-only reads only after verified current visible
                # field/hit/owner, including the separate wheel route if used.
                require_final_owned(final);read_only=final.get_property("readOnly")
                require_final_owned(final);actual=field_value(final)
                require_final_owned(final)
                all_fields=driver.find_elements(By.XPATH,FINAL_FIELD)
                fields=[f for f in all_fields if f.get_dom_attribute("aria-label")=="Final text"]
                shown=[f for f in fields if f.is_displayed()]
                if len(fields)==1 and len(shown)==1 and fields[0]==final and shown[0]==final:
                    seen=final_observation(r["final_observation"]["status"],len(all_fields),len(fields),len(shown),final.tag_name,read_only,actual)
                else:
                    seen=final_observation(r["final_observation"]["status"],len(all_fields),len(fields),len(shown),None,None,None,False)
                require(typed_final_observation(seen) is not None)
                r["final_observation"]=seen;save()
                require(read_only is True and actual==FINAL and len(all_fields)==1 and positive_final_observation(seen))
                approvals["final_text_results"]+=1
                flag("ordered_final_exact")
            else:
                visible("//*[@role='status' and normalize-space(.)="+json.dumps(expected)+"] | //p[normalize-space(.)="+json.dumps(expected)+"]")
                no_final();flag({"first-denial":"first_denied_no_final","second-denial":"second_denied_no_final",
                                 "second-stop":"second_stopped_no_final","join-denial":"join_denied_no_final"}[name])
            wait(lambda:not driver.find_elements(By.XPATH,PERMISSION))
            require(wait(lambda:button("Run Now").is_enabled(),15) and field_value(input_field())==TEXT and transcript_sizes()==baseline)
            observe(pairs_after);pairs_before=pairs_after;approvals["cases"]+=1
        observe(2);flag("all_worker_barriers_exact");flag("no_chat_transcript_activity")
        stage("save")
        press("Save");visible("//p[@role='status' and normalize-space(.)='Saved on this device']")
        saved=current_diagram();require(saved_graph(saved,pair_id) and saved==saved_before);flag("saved_inert_version3")
        stage("observer-restore")
        observe(2);require(observer("restore") is True);installed=False
        flag("observer_restored")
        stage("reload")
        owner();driver.refresh();wait(lambda:window_pid()==pid);owner()
        open_editor()
        pair_label('Parallel text pair · Two workers')
        require(not button("Run Now").is_enabled() and current_diagram()==saved and transcript_sizes()==baseline)
        require(compiled_worker(repo)==worker_binding)
        flag("reloaded_blank_inert")
        stage("close")
        no_final();no_permission();driver.quit();driver=None
        wait(lambda:not Path(f"/proc/{pid}").exists(),15)
        success=True
    except BaseException:
        success=False
    finally:
        signal.alarm(0)
        clean=True
        if driver is not None:
            if installed:
                try:
                    observed=observer("snapshot")
                    if type(observed) is dict:r["counts"]={**observed,**approvals}
                    clean=observer("restore") is True
                except Exception:clean=False
            try:driver.quit()
            except Exception:clean=False
        if pid is not None:clean=clean and not Path(f"/proc/{pid}").exists()
        for proc in reversed(processes):
            try:
                if proc.poll() is None:
                    proc.terminate()
                    try:proc.wait(timeout=5)
                    except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=5)
                clean=clean and proc.poll() is not None
            except Exception:clean=False
        for handle in logs:
            try:handle.close()
            except Exception:clean=False
        if success and clean:flag("cleanup_verified")
        r["counts"].update(approvals)
        success=success and clean and identical(r["counts"],COUNTS) and identical(r["flags"],{name:True for name in FLAGS}) and r["input_preflight"]=="parallel-ready" and positive_final_observation(r["final_observation"]) and positive_final_access(r["final_access"],r["initial_final_observation"])
        if success:stage("complete")
        r["status"]="passed" if success else "failed";save()
    return 0 if success else 1

if __name__=="__main__":sys.exit(main())
