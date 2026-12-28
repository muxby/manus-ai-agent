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

from public_parallel_authoring_evidence import FLAGS, STAGES, COUNTS, INPUT_READINESS, strict_json, identical, typed_final_observation, positive_final_observation, DOCK_GEOMETRY, typed_dock_access, positive_dock_access, RETURN_NOTICE, typed_return_access, positive_return_access, CLEANUP_FIELDS, positive_cleanup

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


DOCK_GEOMETRY_SCRIPT=r"""
const [dock,field,status,input,panel]=arguments;
const invalid={layout:"no",field:"invalid",status:"invalid",input:"invalid",viewport:null,chain:[]};
if(document.hidden||!document.hasFocus()||document.querySelector('dialog[open],[role="dialog"]')||
   ![dock,field,status,input,panel].every(e=>e&&e.isConnected&&e.ownerDocument===document))return invalid;
const unique=(selector,e)=>{const list=document.querySelectorAll(selector);return list.length===1&&list[0]===e;};
if(!unique('section[aria-label="Workflow run result"]',dock)||!unique('#workflow-run-status',status)||
   !unique('textarea#workflow-run-text',input)||!unique('.react-flow__panel.top.right',panel)||
   !unique('textarea[aria-label="Final text"]',field)||document.querySelector('[aria-label="Final branch results"]')||
   !dock.contains(status)||!dock.contains(field)||dock.contains(input)||dock.contains(panel)||
   dock.closest('.react-flow__panel')||field.closest('.react-flow__panel')||status.closest('.react-flow__panel')||
   input.closest('.react-flow__panel')!==panel||
   !dock.nextElementSibling||!dock.nextElementSibling.contains(panel)||
   status.tagName!=="P"||status.getAttribute('role')!=="status"||
   field.tagName!=="TEXTAREA"||dock.getAttribute('tabindex')!=="0")return invalid;
const vw=innerWidth,vh=innerHeight,finite=v=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=100000;
const vv=window.visualViewport;
if(!vv||!finite(vw)||!finite(vh)||vw<4||vh<4||vw>16384||vh>16384)return invalid;
const viewport=[vw,vh,scrollX,scrollY,vv.width,vv.height,vv.offsetLeft,vv.offsetTop,vv.pageLeft,vv.pageTop,vv.scale];
if(!viewport.every(finite)||vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0||vv.width<4||vv.height<4)return invalid;
const visibleBox={left:0,top:0,right:Math.min(vw,vv.width),bottom:Math.min(vh,vv.height)};
const good=r=>[r.left,r.top,r.right,r.bottom].every(finite);
const positive=r=>r.right>r.left&&r.bottom>r.top;
const clip=x=>/^(auto|scroll|hidden|clip|overlay)$/.test(x);
const visible=e=>{const s=getComputedStyle(e);return s.display!=="none"&&s.visibility==="visible"&&Number(s.opacity)>0;};
const chain=[],seen=new Set();
for(const node of [field,status,input]){
 for(let e=node;e;e=e.parentElement){
  if(seen.has(e))continue;
  if(chain.length>=128||!finite(e.scrollLeft)||!finite(e.scrollTop))return invalid;
  seen.add(e);chain.push([e,e.scrollLeft,e.scrollTop]);
 }
}
const classify=node=>{
 const original=node.getBoundingClientRect();
 if(!good(original)||!visible(node))return "invalid";
 if(!positive(original))return "zero-area";
 const available={...visibleBox};
 for(let e=node.parentElement;e;e=e.parentElement){
   if(!visible(e))return "invalid";
   const s=getComputedStyle(e),r=e.getBoundingClientRect(),left=r.left+e.clientLeft,top=r.top+e.clientTop,
         b={left,top,right:left+e.clientWidth,bottom:top+e.clientHeight};
   if(!good(b))return "invalid";
   if(clip(s.overflowX)){available.left=Math.max(available.left,b.left);available.right=Math.min(available.right,b.right);}
   if(clip(s.overflowY)){available.top=Math.max(available.top,b.top);available.bottom=Math.min(available.bottom,b.bottom);}
 }
 // Full control box, with no clipped edge tolerated; no auto-scroll
 // or DOM/elements modified by geometry checking.
 if(!positive(available)||original.left<available.left||original.right>available.right||
       original.top<available.top||original.bottom>available.bottom)return "clipped";
 return document.elementFromPoint((original.left+original.right)/2,(original.top+original.bottom)/2)===node?"full-hit":"hit-refused";
};
return {layout:"yes",field:classify(field),status:classify(status),input:classify(input),viewport,chain};
"""

def valid_dock_geometry(value):
    if type(value) is not dict or set(value)!={"layout","field","status","input","viewport","chain"}:return False
    if type(value["layout"]) is not str or value["layout"] not in {"yes","no"} or any(type(value[k]) is not str or value[k] not in DOCK_GEOMETRY[1:] for k in ("field","status","input")):return False
    chain=value["chain"];viewport=value["viewport"]
    if value["layout"]=="no":
        return chain==[] and viewport is None and all(value[k]=="invalid" for k in ("field","status","input"))
    if type(chain) is not list or not 1<=len(chain)<=128 or type(viewport) is not list or len(viewport)!=11:return False
    if any(type(n) not in (int,float) or not math.isfinite(n) or abs(n)>100000 for n in viewport):return False
    if not (4<=viewport[0]<=16384 and 4<=viewport[1]<=16384 and min(viewport[4:6])>=4 and viewport[6:8]==[0,0] and viewport[10]==1):return False
    for row in chain:
        if type(row) is not list or len(row)!=3 or row[0] is None or any(type(n) not in (int,float) or not math.isfinite(n) or abs(n)>100000 for n in row[1:]):return False
    return True

def same_dock_geometry(left,right):
    if not valid_dock_geometry(left) or not valid_dock_geometry(right) or left["layout"]!="yes" or right["layout"]!="yes":return False
    a,b=left["chain"],right["chain"]
    return left["viewport"]==right["viewport"] and len(a)==len(b) and all(x[0]==y[0] and x[1:]==y[1:] for x,y in zip(a,b))

RETURN_GEOMETRY_SCRIPT=r"""
const [dock,field,status,input,panel,control,notice]=arguments;
const invalid={layout:"no",field:"invalid",status:"invalid",input:"invalid",control:"invalid",focus:"unobserved",receipt:"unobserved",viewport:null,chain:[],stableBoxes:[],inputBox:null,panelStamp:null};
if(document.hidden||!document.hasFocus()||document.querySelector('dialog[open],[role="dialog"]')||
   ![dock,field,status,input,panel,control,notice].every(e=>e&&e.isConnected&&e.ownerDocument===document))return invalid;
const unique=(selector,e)=>{const list=document.querySelectorAll(selector);return list.length===1&&list[0]===e;};
if(!unique('section[aria-label="Workflow run result"]',dock)||!unique('#workflow-run-status',status)||
   !unique('textarea#workflow-run-text',input)||!unique('.react-flow__panel.top.right',panel)||
   !unique('textarea[aria-label="Final text"]',field)||document.querySelector('[aria-label="Final branch results"]')||
   !unique('button[aria-controls="workflow-run-text"][aria-describedby="workflow-input-return-status"]',control)||
   !dock.contains(control)||control.tagName!=="BUTTON"||control.type!=="button"||control.disabled||control.getAttribute("aria-disabled")==="true"||
   !unique('#workflow-input-return-status',notice)||!dock.contains(notice)||notice.parentElement!==control.parentElement||
   control.nextElementSibling!==notice||notice.tagName!=="P"||notice.getAttribute('role')!=="status"||
   !dock.contains(status)||!dock.contains(field)||dock.contains(input)||dock.contains(panel)||
   dock.closest('.react-flow__panel')||field.closest('.react-flow__panel')||status.closest('.react-flow__panel')||
   input.closest('.react-flow__panel')!==panel||input.parentElement!==panel||
   !dock.nextElementSibling||!dock.nextElementSibling.contains(panel)||
   status.tagName!=="P"||status.getAttribute('role')!=="status"||
   field.tagName!=="TEXTAREA"||dock.getAttribute('tabindex')!=="0")return invalid;
const vw=innerWidth,vh=innerHeight,finite=v=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=100000;
const vv=window.visualViewport;
if(!vv||!finite(vw)||!finite(vh)||vw<4||vh<4||vw>16384||vh>16384)return invalid;
const viewport=[vw,vh,scrollX,scrollY,vv.width,vv.height,vv.offsetLeft,vv.offsetTop,vv.pageLeft,vv.pageTop,vv.scale];
if(!viewport.every(finite)||vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0||vv.width<4||vv.height<4)return invalid;
const visibleBox={left:0,top:0,right:Math.min(vw,vv.width),bottom:Math.min(vh,vv.height)};
const good=r=>[r.left,r.top,r.right,r.bottom].every(finite);
const positive=r=>r.right>r.left&&r.bottom>r.top;
const clip=x=>/^(auto|scroll|hidden|clip|overlay)$/.test(x);
const visible=e=>{const s=getComputedStyle(e);return !e.hasAttribute("hidden")&&e.getAttribute("aria-hidden")!=="true"&&!e.hasAttribute("inert")&&s.display!=="none"&&s.visibility==="visible"&&Number(s.opacity)>0;};
const chain=[],seen=new Set();
for(const node of [field,status,input,control,notice]){
 for(let e=node;e;e=e.parentElement){
  if(seen.has(e))continue;
  if(chain.length>=128||!finite(e.scrollLeft)||!finite(e.scrollTop))return invalid;
  seen.add(e);chain.push([e,e.scrollLeft,e.scrollTop]);
 }
}
const classify=node=>{
 const original=node.getBoundingClientRect();
 if(!good(original)||!visible(node))return "invalid";
 if(!positive(original))return "zero-area";
 const available={...visibleBox};
 for(let e=node.parentElement;e;e=e.parentElement){
   if(!visible(e))return "invalid";
   const s=getComputedStyle(e),r=e.getBoundingClientRect(),left=r.left+e.clientLeft,top=r.top+e.clientTop,
         b={left,top,right:left+e.clientWidth,bottom:top+e.clientHeight};
   if(!good(b))return "invalid";
   if(clip(s.overflowX)){available.left=Math.max(available.left,b.left);available.right=Math.min(available.right,b.right);}
   if(clip(s.overflowY)){available.top=Math.max(available.top,b.top);available.bottom=Math.min(available.bottom,b.bottom);}
 }
 // Full control box, with no clipped edge tolerated; no auto-scroll
 // or DOM/elements modified by geometry checking.
 if(!positive(available)||original.left<available.left||original.right>available.right||
       original.top<available.top||original.bottom>available.bottom)return "clipped";
 return document.elementFromPoint((original.left+original.right)/2,(original.top+original.bottom)/2)===node?"full-hit":"hit-refused";
};
const rect=e=>{const r=e.getBoundingClientRect();return good(r)&&positive(r)?[r.left,r.top,r.right,r.bottom]:null;};
const stableBoxes=[dock,field,status,control,panel,notice].map(rect),inputBox=rect(input);
const maxTop=panel.scrollHeight-panel.clientHeight,panelStamp=[panel.scrollLeft,panel.scrollTop,maxTop];
if(stableBoxes.some(x=>!x)||!inputBox||!panelStamp.every(finite)||maxTop<0||panelStamp[1]<0||panelStamp[1]>maxTop)return invalid;
// A click returning from WebDriver is not a handler receipt. Read only
// the exact visible, current fixed product status with no internal clipping
// or child element/hidden text. Only the fixed enum leaves this probe.
let receipt="unobserved";
if(classify(notice)==="full-hit"&&notice.scrollLeft===0&&notice.scrollTop===0&&
   notice.scrollWidth<=notice.clientWidth&&notice.scrollHeight<=notice.clientHeight&&
   Array.from(notice.childNodes).every(n=>n.nodeType===Node.TEXT_NODE)){
 const rendered=notice.innerText;
 if(rendered==="")receipt="empty";
 else if(rendered==="Input focused."){
  const range=document.createRange();range.selectNodeContents(notice);
  const rs=Array.from(range.getClientRects()),nr=notice.getBoundingClientRect();
  const client={left:nr.left+notice.clientLeft,top:nr.top+notice.clientTop,
                right:nr.left+notice.clientLeft+notice.clientWidth,bottom:nr.top+notice.clientTop+notice.clientHeight};
  if(rs.length>=1&&rs.length<=8&&good(client)&&rs.every(r=>good(r)&&positive(r)&&
        r.left>=client.left&&r.right<=client.right&&r.top>=client.top&&r.bottom<=client.bottom&&
        document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2)===notice))receipt="focused";
 }else receipt="other";
}
return {layout:"yes",field:classify(field),status:classify(status),input:classify(input),control:classify(control),
        focus:document.activeElement===input?"yes":"no",receipt,viewport,chain,stableBoxes,inputBox,panelStamp};
"""

def valid_return_geometry(value):
    keys={"layout","field","status","input","control","focus","receipt","viewport","chain","stableBoxes","inputBox","panelStamp"}
    if type(value) is not dict or set(value)!=keys:return False
    old={k:value[k] for k in ("layout","field","status","input","viewport","chain")}
    if not valid_dock_geometry(old):return False
    if value["layout"]=="no":return value["control"]=="invalid" and value["focus"]=="unobserved" and value["receipt"]=="unobserved" and value["stableBoxes"]==[] and value["inputBox"] is None and value["panelStamp"] is None
    finite=lambda x:type(x) in (int,float) and math.isfinite(x) and abs(x)<=100000
    box=lambda b:type(b) is list and len(b)==4 and all(finite(n) for n in b) and b[2]>b[0] and b[3]>b[1]
    if type(value["control"]) is not str or value["control"] not in DOCK_GEOMETRY[1:] or type(value["focus"]) is not str or value["focus"] not in {"yes","no"}:return False
    if type(value["receipt"]) is not str or value["receipt"] not in RETURN_NOTICE:return False
    if type(value["stableBoxes"]) is not list or len(value["stableBoxes"])!=6 or not all(box(b) for b in value["stableBoxes"]) or not box(value["inputBox"]):return False
    stamp=value["panelStamp"]
    return type(stamp) is list and len(stamp)==3 and all(finite(n) for n in stamp) and 0<=stamp[1]<=stamp[2]

def same_return_scope(before,after,panel):
    # Local ephemeral identities/geometry only; permit at most exactly the
    # existing graph panel's vertical position and the corresponding input
    # Y translation. No other viewport/scroll/box changes or fallback.
    if not valid_return_geometry(before) or not valid_return_geometry(after) or before["layout"]!="yes" or after["layout"]!="yes" or panel is None:return "invalid"
    if before["viewport"]!=after["viewport"] or before["stableBoxes"]!=after["stableBoxes"]:return "invalid"
    a,b=before["chain"],after["chain"]
    if len(a)!=len(b):return "invalid"
    previous,next_=before["panelStamp"],after["panelStamp"]
    if previous[0]!=next_[0] or previous[2]!=next_[2]:return "invalid"
    panel_rows=0
    for x,y in zip(a,b):
        if x[0]!=y[0] or x[1]!=y[1]:return "invalid"
        if x[0]==panel:
            panel_rows+=1
            if x[1:]!=previous[:2] or y[1:]!=next_[:2]:return "invalid"
        elif x[2]!=y[2]:return "invalid"
    if panel_rows!=1:return "invalid"
    dx,dy=before["inputBox"],after["inputBox"];delta=next_[1]-previous[1]
    if dx[0]!=dy[0] or dx[2]!=dy[2]:return "invalid"
    if delta==0:return "unchanged" if dx==dy else "invalid"
    # Float arithmetic alone may incur sub-pixel error; the actual full
    # clip-box and exact hit proof uses no such tolerance.
    if abs((dx[1]-dy[1])-delta)>.01 or abs((dx[3]-dy[3])-delta)>.01:return "invalid"
    return "vertical-only"

def return_matches_ordinary(ordinary,returned):
    if not valid_dock_geometry(ordinary) or not valid_return_geometry(returned) or ordinary["layout"]!="yes" or returned["layout"]!="yes":return False
    a,b=ordinary["chain"],returned["chain"]
    return ordinary["viewport"]==returned["viewport"] and len(b)>=len(a) and all(x[0]==y[0] and x[1:]==y[1:] for x,y in zip(a,b)) and all(ordinary[k]==returned[k] for k in ("field","status","input"))


# Fresh input after reopening has no dock, final, Return or permission UI.
# This is a read-only full-box hit probe and exact current identity stamp;
# it deliberately cannot reveal, focus, type or read the field value.
REOPEN_INPUT_GEOMETRY_SCRIPT=r"""
const [input,panel]=arguments;
const invalid={layout:"no",input:"invalid",viewport:null,chain:[],inputBox:null,panelBox:null};
const unique=(selector,e)=>{const list=document.querySelectorAll(selector);return list.length===1&&list[0]===e;};
if(document.hidden||!document.hasFocus()||document.querySelector('dialog[open],[role="dialog"],section[aria-label="Workflow run result"],#workflow-run-status,#workflow-input-return-status,[aria-label="Final text"],[aria-label="Final branch results"]')||
   ![input,panel].every(e=>e&&e.isConnected&&e.ownerDocument===document)||
   !unique('textarea#workflow-run-text',input)||!unique('.react-flow__panel.top.right',panel)||
   !input.parentElement||input.parentElement!==panel||input.disabled||input.readOnly||
   !Array.from(panel.children).some(e=>e.tagName==="DIV"&&e.innerText.trim()==="Manual workflow"))return invalid;
const vw=innerWidth,vh=innerHeight,finite=v=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=100000;
const vv=window.visualViewport;
if(!vv||!finite(vw)||!finite(vh)||vw<4||vh<4||vw>16384||vh>16384)return invalid;
const viewport=[vw,vh,scrollX,scrollY,vv.width,vv.height,vv.offsetLeft,vv.offsetTop,vv.pageLeft,vv.pageTop,vv.scale];
if(!viewport.every(finite)||vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0||vv.width<4||vv.height<4)return invalid;
const available={left:0,top:0,right:Math.min(vw,vv.width),bottom:Math.min(vh,vv.height)};
const good=r=>[r.left,r.top,r.right,r.bottom].every(finite);
const positive=r=>r.right>r.left&&r.bottom>r.top;
const clip=x=>/^(auto|scroll|hidden|clip|overlay)$/.test(x);
const visible=e=>{const s=getComputedStyle(e);return !e.hasAttribute("hidden")&&e.getAttribute("aria-hidden")!=="true"&&!e.hasAttribute("inert")&&s.display!=="none"&&s.visibility==="visible"&&Number(s.opacity)>0;};
const original=input.getBoundingClientRect(),pr=panel.getBoundingClientRect(),chain=[];
if(!good(original)||!good(pr)||!positive(original)||!positive(pr)||!visible(input))return invalid;
for(let e=input;e;e=e.parentElement){
 if(chain.length>=128||!finite(e.scrollLeft)||!finite(e.scrollTop)||!visible(e))return invalid;
 chain.push([e,e.scrollLeft,e.scrollTop]);
 if(e===input)continue;
 const s=getComputedStyle(e),r=e.getBoundingClientRect(),left=r.left+e.clientLeft,top=r.top+e.clientTop,
       b={left,top,right:left+e.clientWidth,bottom:top+e.clientHeight};
 if(!good(b))return invalid;
 if(clip(s.overflowX)){available.left=Math.max(available.left,b.left);available.right=Math.min(available.right,b.right);}
 if(clip(s.overflowY)){available.top=Math.max(available.top,b.top);available.bottom=Math.min(available.bottom,b.bottom);}
}
const result=!positive(available)||original.left<available.left||original.right>available.right||
 original.top<available.top||original.bottom>available.bottom?"clipped":
 document.elementFromPoint((original.left+original.right)/2,(original.top+original.bottom)/2)===input?"full-hit":"hit-refused";
const box=r=>[r.left,r.top,r.right,r.bottom];
return {layout:"yes",input:result,viewport,chain,inputBox:box(original),panelBox:box(pr)};
"""

def valid_reopen_input_geometry(value,input_node,panel):
    if type(value) is not dict or set(value)!={"layout","input","viewport","chain","inputBox","panelBox"}:return False
    mapped={"layout":value["layout"],"field":"invalid","status":"invalid","input":value["input"],"viewport":value["viewport"],"chain":value["chain"]}
    if not valid_dock_geometry(mapped):return False
    if value["layout"]=="no":return value["inputBox"] is None and value["panelBox"] is None
    finite=lambda n:type(n) in (int,float) and math.isfinite(n) and abs(n)<=100000
    box=lambda b:type(b) is list and len(b)==4 and all(finite(n) for n in b) and b[2]>b[0] and b[3]>b[1]
    return input_node is not None and panel is not None and input_node!=panel and len(value["chain"])>=2 and value["chain"][0][0]==input_node and value["chain"][1][0]==panel and box(value["inputBox"]) and box(value["panelBox"])

def same_reopen_input_geometry(before,after,input_node,panel):
    return (valid_reopen_input_geometry(before,input_node,panel) and valid_reopen_input_geometry(after,input_node,panel) and
            before["layout"]==after["layout"]=="yes" and before["input"]==after["input"]=="full-hit" and before==after)

def same_final_parts(left,right):
    return type(left) is tuple and type(right) is tuple and len(left)==len(right)==5 and all(x is not None and y is not None and x==y for x,y in zip(left,right))

def main():
    from selenium import webdriver
    from selenium.webdriver.common.by import By
    from selenium.webdriver.common.keys import Keys
    from selenium.webdriver.common.options import ArgOptions
    from selenium.webdriver.support.select import Select
    from selenium.common.exceptions import StaleElementReferenceException
    if len(sys.argv)!=5:return 1
    work,binary,report,repo=map(Path,sys.argv[1:5])
    r=json.loads(report.read_text())
    r.update(status="running",stage="prepare",flags={},counts={},input_preflight="unobserved",final_observation=None,initial_final_observation=None,
             dock_access={"dock_count":"unobserved","status_count":"unobserved","input_count":"unobserved","panel_count":"unobserved",
                          "layout":"unobserved","status_geometry":"unobserved","field_geometry":"unobserved","post_input_geometry":"unobserved"},
             return_access={"control_count":"unobserved","control_geometry":"unobserved","before_input_geometry":"unobserved","before_focus":"unobserved","before_receipt":"unobserved","after_receipt":"unobserved","action":"unobserved",
                            "panel_motion":"unobserved","post_input_geometry":"unobserved","focus":"unobserved","post_status_geometry":"unobserved",
                            "post_field_geometry":"unobserved","input_value_read":False,"input_value_exact":False},
             cleanup_phase={name:"unobserved" for name in CLEANUP_FIELDS})
    logs=[];processes=[];driver=None;pid=None;birth=None;handle=None;session=None;installed=False;ever_installed=False;success=False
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
    def process_birth(p):
        try:
            parts=Path(f"/proc/{p}/stat").read_text(encoding="ascii").rsplit(")",1)[1].strip().split()
            return parts[19] if len(parts)>19 and re.fullmatch(r"[1-9][0-9]*",parts[19]) else None
        except (OSError,IndexError,UnicodeError):return None
    def owned_exit(p,token,seconds=15):
        if type(p) is not int or p<=1 or type(token) is not str or re.fullmatch(r"[1-9][0-9]*",token) is None:return "unverified"
        deadline=time.monotonic()+seconds;path=Path(f"/proc/{p}")
        while time.monotonic()<deadline:
            try:path.stat()
            except (FileNotFoundError,ProcessLookupError):return "absent"
            except OSError:pass
            live=process_birth(p)
            if live is not None and live!=token:return "different-birth"
            time.sleep(.1)
        return "unverified"
    def cleanup_mark(name,value):
        require(name in CLEANUP_FIELDS and value in CLEANUP_FIELDS[name]);r["cleanup_phase"][name]=value;save()
    def owner():
        require(driver is not None and pid is not None and birth is not None and handle is not None and session is not None and
                driver.session_id==session and driver.window_handles==[handle] and driver.current_window_handle==handle and
                re.fullmatch(r"tauri://localhost(?:/[^?#]*)?",driver.current_url) is not None and window_pid()==pid and process_birth(pid)==birth)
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
    final_parts=None;settled_geometry=None
    def mark_dock(**kwargs):
        observation={**r["dock_access"],**kwargs}
        require(typed_dock_access(observation) is not None)
        r["dock_access"]=observation;save()
    def mounted_dock_parts():
        owner()
        docks=driver.find_elements(By.CSS_SELECTOR,'section[aria-label="Workflow run result"]')
        statuses=driver.find_elements(By.ID,"workflow-run-status")
        all_fields=driver.find_elements(By.XPATH,FINAL_FIELD)
        inputs=driver.find_elements(By.XPATH,"//textarea[@id='workflow-run-text']")
        panels=driver.find_elements(By.CSS_SELECTOR,".react-flow__panel.top.right")
        fields=[f for f in all_fields if f.get_dom_attribute("aria-label")=="Final text"]
        shown=[f for f in fields if f.is_displayed()]
        status=final_status_kind(len(statuses),False,None,None)
        if len(statuses)==1:
            node=statuses[0];displayed=node.is_displayed()
            status=final_status_kind(1,displayed,node.get_property("textContent") if displayed else None,node.text if displayed else None)
        observation=final_observation(status,len(all_fields),len(fields),len(shown),None,None,None,False)
        require(typed_final_observation(observation) is not None)
        return docks,statuses,all_fields,fields,inputs,panels,observation
    def exact_final_parts(expected=None):
        owner();no_permission()
        require(not driver.find_elements(By.XPATH,"//dialog[@open] | //*[@role='dialog']"))
        docks,statuses,all_fields,fields,inputs,panels,observation=mounted_dock_parts()
        require(len(docks)==len(statuses)==len(all_fields)==len(fields)==len(inputs)==len(panels)==1
                and observation["status"]=="completed" and fields[0].tag_name=="textarea")
        parts=(docks[0],fields[0],statuses[0],inputs[0],panels[0])
        if expected is not None:require(same_final_parts(parts,expected))
        return parts,observation
    def checked_dock_geometry(parts):
        owner();rebound,_=exact_final_parts(parts);require(same_final_parts(rebound,parts))
        geometry=driver.execute_script(DOCK_GEOMETRY_SCRIPT,*parts)
        require(valid_dock_geometry(geometry))
        owner();return geometry
    def collect_final_state():
        # Fresh ordinary observation only; no wheel/focus/click/value read.
        docks,statuses,all_fields,fields,inputs,panels,observation=mounted_dock_parts()
        r["final_observation"]=observation;save()
        mark_dock(dock_count=final_count_kind(len(docks)),status_count=final_count_kind(len(statuses)),
                  input_count=final_count_kind(len(inputs)),panel_count=final_count_kind(len(panels)),
                  layout="unobserved",status_geometry="unobserved",field_geometry="unobserved",post_input_geometry="unobserved")
        if observation["status"]!="completed" or not len(docks)==len(statuses)==len(all_fields)==len(fields)==len(inputs)==len(panels)==1:return None
        if driver.find_elements(By.XPATH,"//dialog[@open] | //*[@role='dialog']"):return None
        parts=(docks[0],fields[0],statuses[0],inputs[0],panels[0]);geometry=checked_dock_geometry(parts)
        mark_dock(layout=geometry["layout"],status_geometry=geometry["status"],field_geometry=geometry["field"])
        if geometry["layout"]=="yes" and geometry["field"]==geometry["status"]=="full-hit" and observation["visible_text_fields"]=="one":
            require(parts[1].is_displayed() and parts[2].is_displayed())
            return parts,geometry
        return None
    def obtain_visible_final():
        nonlocal final_parts,settled_geometry
        deadline=time.monotonic()+25;found=None
        while time.monotonic()<deadline:
            try:
                found=collect_final_state()
                if found is not None:break
            except StaleElementReferenceException:
                # A stale sample cannot certify a new mounted control.
                r["final_observation"]=None;save()
                mark_dock(dock_count="unobserved",status_count="unobserved",input_count="unobserved",panel_count="unobserved",
                          layout="unobserved",status_geometry="unobserved",field_geometry="unobserved",post_input_geometry="unobserved")
            time.sleep(.25)
        require(typed_final_observation(r["final_observation"]) is not None)
        r["initial_final_observation"]=dict(r["final_observation"]);save()
        require(not r["initial_final_observation"]["value_read"])
        stage("success-final-dock-geometry")
        require(found is not None)
        final_parts,settled_geometry=found
        require(r["initial_final_observation"]["status"]=="completed" and
                r["initial_final_observation"]["all_final_fields"]==r["initial_final_observation"]["text_fields"]==r["initial_final_observation"]["visible_text_fields"]=="one")
        current=checked_dock_geometry(final_parts)
        require(same_dock_geometry(settled_geometry,current) and current["field"]==current["status"]=="full-hit")
        return final_parts[1]
    def require_final_owned(final):
        # Rebind exact current owner/unique sibling dock and full visible
        # hit geometry immediately before each existing once-only getter.
        owner();require(final_parts is not None and final_parts[1]==final and settled_geometry is not None)
        parts,observation=exact_final_parts(final_parts)
        require(parts[1]==final and observation["visible_text_fields"]=="one")
        r["final_observation"]=observation;save()
        current=checked_dock_geometry(parts)
        mark_dock(layout=current["layout"],status_geometry=current["status"],field_geometry=current["field"])
        require(same_dock_geometry(settled_geometry,current) and current["field"]==current["status"]=="full-hit")
        owner();require(final.is_displayed())
    def mark_return(**values):
        changed={**r["return_access"],**values}
        require(typed_return_access(changed) is not None);r["return_access"]=changed;save()
    def return_buttons():
        owner();return driver.find_elements(By.XPATH,"//button[normalize-space(.)='Return to workflow input']")
    def return_notices():
        owner();return driver.find_elements(By.CSS_SELECTOR,"#workflow-input-return-status")
    def checked_return_geometry(parts,control,notice):
        owner();rebound,_=exact_final_parts(parts)
        controls=return_buttons();notices=return_notices()
        require(same_final_parts(rebound,parts) and len(controls)==len(notices)==1 and controls[0]==control and notices[0]==notice)
        result=driver.execute_script(RETURN_GEOMETRY_SCRIPT,*parts,control,notice)
        require(valid_return_geometry(result));owner();return result
    def verify_post_final_input():
        # The immutable ordinary current result was already fully visible,
        # read-only and exact before any Return action. Do not read it again.
        require(final_parts is not None and settled_geometry is not None and
                positive_final_observation(r["final_observation"]) and r["flags"].get("ordered_final_exact") is True and approvals["final_text_results"]==1)
        stage("success-return-control")
        parts,_=exact_final_parts(final_parts)
        ordinary=checked_dock_geometry(parts)
        require(same_dock_geometry(settled_geometry,ordinary) and ordinary["field"]==ordinary["status"]=="full-hit")
        def ready_return():
            owner();controls=return_buttons()
            mark_return(control_count=final_count_kind(len(controls)))
            require(len(controls)<=1)
            if not controls:return None
            target=controls[0];notices=return_notices()
            require(len(notices)<=1)
            if not notices:return None
            notice=notices[0];geometry=checked_return_geometry(parts,target,notice)
            mark_return(control_geometry=geometry["control"],before_input_geometry=geometry["input"],before_focus=geometry["focus"],before_receipt=geometry["receipt"])
            require(return_matches_ordinary(ordinary,geometry) and geometry["field"]==geometry["status"]=="full-hit")
            if geometry["control"]!="full-hit" or not target.is_displayed() or not target.is_enabled():return None
            require(geometry["input"] in {"full-hit","clipped"})
            require(geometry["receipt"]=="empty")
            return target,notice,geometry
        control,notice,before=wait(ready_return,15)
        now=checked_return_geometry(parts,control,notice)
        require(same_return_scope(before,now,parts[4])=="unchanged" and now["field"]==now["status"]==now["control"]=="full-hit" and now["input"]==before["input"] and now["focus"]==before["focus"] and now["receipt"]=="empty")
        owner();require(control.is_displayed() and control.is_enabled() and control.text=="Return to workflow input")
        # One genuine WebDriver user click of this already fully visible
        # exact control. The product may move only its owned panel.
        stage("success-return-click");mark_return(action="armed")
        current=checked_return_geometry(parts,control,notice)
        require(same_return_scope(before,current,parts[4])=="unchanged" and current["field"]==current["status"]==current["control"]=="full-hit" and current["input"]==before["input"] and current["focus"]==before["focus"] and current["receipt"]=="empty")
        owner();require(control.is_displayed() and control.is_enabled());control.click();owner()
        mark_return(action="returned")
        stage("success-return-focus")
        def after_return():
            geometry=checked_return_geometry(parts,control,notice)
            motion=same_return_scope(before,geometry,parts[4])
            mark_return(panel_motion=motion,post_input_geometry=geometry["input"],focus=geometry["focus"],after_receipt=geometry["receipt"],
                        post_status_geometry=geometry["status"],post_field_geometry=geometry["field"])
            require(motion!="invalid" and geometry["field"]==geometry["status"]==geometry["control"]=="full-hit")
            if before["input"]=="full-hit":require(motion=="unchanged")
            expected_motion="unchanged" if before["input"]=="full-hit" else "vertical-only"
            if motion!=expected_motion or geometry["input"]!="full-hit" or geometry["focus"]!="yes" or geometry["receipt"]!="focused":return None
            require(parts[3].is_displayed() and parts[3].is_enabled())
            return geometry
        after=wait(after_return,25)
        stage("success-post-final-input")
        current=checked_return_geometry(parts,control,notice)
        require(same_return_scope(after,current,parts[4])=="unchanged" and current["field"]==current["status"]==current["control"]==current["input"]=="full-hit" and current["focus"]=="yes" and current["receipt"]=="focused")
        owner();require(parts[3].is_displayed() and parts[3].is_enabled())
        actual=field_value(parts[3])
        mark_return(input_value_read=True,input_value_exact=False)
        owner();verified=checked_return_geometry(parts,control,notice)
        require(same_return_scope(current,verified,parts[4])=="unchanged" and verified["field"]==verified["status"]==verified["control"]==verified["input"]=="full-hit" and verified["focus"]=="yes" and verified["receipt"]=="focused")
        mark_return(input_value_read=True,input_value_exact=(type(actual) is str and actual==TEXT))
        require(actual==TEXT and positive_return_access(r["return_access"]))
        mark_dock(post_input_geometry="full-hit")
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
    def no_final():
        require(not driver.find_elements(By.XPATH,FINAL_FIELD) and not return_buttons())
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
    def checked_reopen_input_geometry(parts):
        owner()
        inputs=driver.find_elements(By.CSS_SELECTOR,"textarea#workflow-run-text")
        panels=driver.find_elements(By.CSS_SELECTOR,".react-flow__panel.top.right")
        require(len(inputs)==len(panels)==1 and (inputs[0],panels[0])==parts)
        result=driver.execute_script(REOPEN_INPUT_GEOMETRY_SCRIPT,*parts)
        require(valid_reopen_input_geometry(result,*parts));owner();return result
    def verify_fresh_blank_input(reloaded=False):
        # No display-only, clipped or old identity fallback. The one getter
        # occurs only after the freshly mounted owned field is fully visible;
        # same identity and geometry are rechecked before certifying blank.
        owner()
        def fresh():
            owner()
            inputs=driver.find_elements(By.CSS_SELECTOR,"textarea#workflow-run-text")
            panels=driver.find_elements(By.CSS_SELECTOR,".react-flow__panel.top.right")
            require(len(inputs)<=1 and len(panels)<=1)
            if not inputs or not panels:return None
            parts=(inputs[0],panels[0]);geometry=checked_reopen_input_geometry(parts)
            if geometry["layout"]!="yes" or geometry["input"]!="full-hit" or not parts[0].is_displayed() or not parts[0].is_enabled():return None
            return parts,geometry
        parts,before=wait(fresh,15)
        current=checked_reopen_input_geometry(parts)
        require(same_reopen_input_geometry(before,current,*parts))
        if reloaded:
            require(final_parts is not None and parts[0]!=final_parts[3])
            flag("reloaded_input_full_hit")
        owner();require(parts[0].is_displayed() and parts[0].is_enabled())
        actual=field_value(parts[0])
        if reloaded:flag("reloaded_input_value_read")
        verified=checked_reopen_input_geometry(parts)
        require(same_reopen_input_geometry(current,verified,*parts))
        exact=type(actual) is str and actual==""
        if reloaded:checkpoint("reloaded_input_exact_blank",exact)
        require(exact)
    def open_editor():
        press("Workflows")
        visible("//h1[normalize-space(.)='Local text workflow']")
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
        pid=wait(window_pid);birth=process_birth(pid);handle=driver.current_window_handle;session=driver.session_id;owner();flag("native_owned_window")
        stage("skip-setup")
        press("Skip Setup")
        button("Workflows")
        require(current_diagram() is None)
        baseline=transcript_sizes();require(baseline==[0,0])
        open_editor();verify_fresh_blank_input();flag("skipped_without_model")
        stage("observer-install")
        require(observer("install",asset,mode) is True);installed=True;ever_installed=True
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
                # sibling dock / field / status / hit / owner.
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
                verify_post_final_input()
            else:
                visible("//section[@aria-label='Workflow run result']//p[@id='workflow-run-status' and @role='status' and normalize-space(.)="+json.dumps(expected)+"]")
                no_final();flag({"first-denial":"first_denied_no_final","second-denial":"second_denied_no_final",
                                 "second-stop":"second_stopped_no_final","join-denial":"join_denied_no_final"}[name])
            wait(lambda:not driver.find_elements(By.XPATH,PERMISSION))
            require(wait(lambda:button("Run Now").is_enabled(),15) and (expected is None or field_value(input_field())==TEXT) and transcript_sizes()==baseline)
            observe(pairs_after);pairs_before=pairs_after;approvals["cases"]+=1
        observe(2);flag("all_worker_barriers_exact");flag("no_chat_transcript_activity")
        stage("save")
        press("Save");visible("//p[@role='status' and normalize-space(.)='Saved on this device']")
        saved=current_diagram();require(saved_graph(saved,pair_id) and saved==saved_before);flag("saved_inert_version3")
        stage("observer-restore")
        observe(2);require(observer("restore") is True);installed=False;cleanup_mark("observer_disarmed","yes")
        flag("observer_restored")
        stage("reload")
        owner();driver.refresh();wait(lambda:window_pid()==pid);owner()
        open_editor()
        pair_label('Parallel text pair · Two workers')
        require(not button("Run Now").is_enabled() and current_diagram()==saved and transcript_sizes()==baseline)
        require(not driver.find_elements(By.CSS_SELECTOR,'section[aria-label="Workflow run result"],#workflow-run-status'))
        require(compiled_worker(repo)==worker_binding)
        stage("reload-input")
        verify_fresh_blank_input(reloaded=True)
        require(not button("Run Now").is_enabled() and current_diagram()==saved and transcript_sizes()==baseline)
        no_final();no_permission()
        flag("reloaded_blank_inert")
        stage("close")
        no_final();no_permission();owner();driver.quit();driver=None;cleanup_mark("driver_quit","yes")
        exit_status=owned_exit(pid,birth,15);cleanup_mark("owned_app_exit",exit_status);require(exit_status=="absent")
        success=True
    except BaseException:
        success=False
    finally:
        signal.alarm(0)
        if driver is not None:
            if installed:
                try:
                    observed=observer("snapshot")
                    if type(observed) is dict:r["counts"]={**observed,**approvals}
                    if observer("restore") is True:installed=False;cleanup_mark("observer_disarmed","yes")
                    else:cleanup_mark("observer_disarmed","no")
                except Exception:cleanup_mark("observer_disarmed","no")
            try:driver.quit();cleanup_mark("driver_quit","yes")
            except Exception:cleanup_mark("driver_quit","no")
        if not ever_installed:cleanup_mark("observer_disarmed","not-installed")
        if pid is not None and r["cleanup_phase"]["owned_app_exit"]!="absent":
            cleanup_mark("owned_app_exit",owned_exit(pid,birth,15))
        services=True
        for proc in reversed(processes):
            try:
                if proc.poll() is None:
                    proc.terminate()
                    try:proc.wait(timeout=5)
                    except subprocess.TimeoutExpired:proc.kill();proc.wait(timeout=5)
                services=services and proc.poll() is not None
            except Exception:services=False
        cleanup_mark("services_stopped","yes" if services else "no")
        log_cleanup=True
        for h in logs:
            try:h.close()
            except Exception:log_cleanup=False
        cleanup_mark("logs_closed","yes" if log_cleanup else "no")
        clean=positive_cleanup(r["cleanup_phase"])
        if success and clean:flag("cleanup_verified")
        r["counts"].update(approvals)
        success=success and clean and identical(r["counts"],COUNTS) and identical(r["flags"],{name:True for name in FLAGS}) and r["input_preflight"]=="parallel-ready" and positive_final_observation(r["final_observation"]) and positive_dock_access(r["dock_access"],r["initial_final_observation"]) and positive_return_access(r["return_access"]) and positive_cleanup(r["cleanup_phase"])
        if success:stage("complete")
        r["status"]="passed" if success else "failed";save()
    return 0 if success else 1

if __name__=="__main__":sys.exit(main())
