"""Hosted Ubuntu: the installed native app + WebKitGTK + actual official loopback Ollama/Qwen.
Only visible UI is driven. Read-only transcript inspection cross-checks actual tool results.
"""
import json
import os
import pathlib
import re
import signal
import socket
import subprocess
import sys
import time
import urllib.request

from daily_qwen_evidence import cancel_trace,denied_identity,typed_deny_phase,typed_deny_geometry,typed_deny_counts,DENY_PHASE_FIELDS,DENY_COUNT_KEYS,CLEANUP_FIELDS,NAV_FIELDS,NAV_DIRECT_CLIP,DENY_PHASE_POSITIVE,typed_navigation,NAV_EARLY_FIELDS,typed_navigation_early,PASSIVE_FIELDS,PASSIVE_SAMPLE,typed_passive_geometry,DIRECT_BOUNDARY_FIELDS,DIRECT_STALE_EMPTY,DIRECT_STALE_MAX_DISCARDS
from selenium import webdriver
from selenium.common.exceptions import TimeoutException,StaleElementReferenceException,NoSuchElementException,WebDriverException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.options import ArgOptions
from selenium.webdriver.support.select import Select
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

w, binary, report_path = map(pathlib.Path, sys.argv[1:4])
digest = sys.argv[4]
suite = sys.argv[5]
private = pathlib.Path(sys.argv[6])
if suite not in ("core", "team", "cancel") or private.resolve() != (w/suite).resolve():
    raise RuntimeError("Wrong private native Qwen acceptance suite")
team_ok = True
r = json.loads(report_path.read_text())
r.update(status="running", method="packaged Tauri + WebKitGTK; real local Ollama; private Xvfb/DBus and loopback-only network",
         cleanup_phase={k:"unobserved" for k in CLEANUP_FIELDS})
processes, logs, driver = [], [], None
attempt = {}
pid=None; birth=None; handle=None; session=None

def save():
    report_path.write_text(json.dumps(r, indent=2) + "\n")

def deny_mark(stage=None, **values):
    if "deny_progress" not in r:return
    changed={**r["deny_progress"],**values}
    need(typed_deny_phase(changed) is not None)
    r["deny_progress"]=changed
    if stage is not None:r["stage"]=stage
    save()

def deny_count_mark(**values):
    if "deny_counts" not in r:return
    updated={**r["deny_counts"],**values}
    need(typed_deny_counts(updated) is not None)
    r["deny_counts"]=updated;save()

def observe_denial_counts(where):
    counts=r.get("deny_counts",{})
    before=counts.get("before_completed");http_before=counts.get("before_http")
    if type(before) is not int or type(http_before) is not int:return None
    now=chat_count()-before;http=chat_http_record_count()-http_before
    deny_count_mark(**{where+"_completed_delta":now,where+"_http_delta":http})
    return now==0 and http==0

def cleanup_mark(key,value):
    need(key in CLEANUP_FIELDS and value in CLEANUP_FIELDS[key])
    r["cleanup_phase"][key]=value;save()

def check(label):
    r["checks"].append(label)
    save()
    print("PASS:", label, flush=True)

def server(args, logfile, env=None):
    handle = (private / logfile).open("wb")
    logs.append(handle)
    p = subprocess.Popen(args, stdout=handle, stderr=subprocess.STDOUT, env=env)
    processes.append(p)
    return p

def local(path, port=11434):
    with urllib.request.urlopen(f"http://127.0.0.1:{port}" + path, timeout=4) as resp:
        return json.load(resp)

def wait(f, seconds=25):
    return WebDriverWait(driver, seconds, poll_frequency=.3).until(lambda _: f())

def boot_failure(which, process, path, port, timed_out=False):
    # Inspect at most 16 KiB privately. Never upload the raw service log: it may contain
    # paths, environment values, generated key material, or model/tool content.
    with (private / {"Ollama":"ollama.log", "WebKitWebDriver":"webdriver.log"}[which]).open("rb") as src:
        src.seek(0, 2)
        src.seek(max(0, src.tell() - 16384))
        tail = src.read(16384).decode("utf-8", errors="replace").lower()
    rules = [
        ("bad origin: origins must contain", "invalid-cors-origin"),
        ("address already in use", "loopback-port-in-use"),
        ("unrecognized option", "invalid-service-option"),
        ("unknown option", "invalid-service-option"),
        ("cannot open display", "x-display-unavailable"),
        ("error while loading shared libraries", "native-library-missing"),
        ("no space left", "disk-full"),
        ("out of memory", "out-of-memory"),
        ("permission denied", "permission-denied"),
        ("panic:", "provider-panic"),
    ]
    reason = next((category for marker,category in rules if marker in tail), "unclassified")
    code=process.poll()
    r["startup_failure"] = {"process":which, "result":"timeout" if timed_out else "exited",
                            "exit_code":code, "port":port, "health_path":path, "category":reason}
    save()
    return RuntimeError(f"{which} startup: {r['startup_failure']['result']}; exit={code}; reason={reason}")

def ready(which, process, path, port):
    r["stage"] = "starting-" + which
    save()
    for _ in range(100):
        if process.poll() is not None:
            raise boot_failure(which, process, path, port)
        try:
            return local(path, port)
        except OSError:
            time.sleep(.25)
    raise boot_failure(which, process, path, port, timed_out=True)

def need(condition):
    if not condition:raise RuntimeError("Daily native owner or state refused")

def proc_birth(p):
    try:
        parts=pathlib.Path(f"/proc/{p}/stat").read_text(encoding="ascii").rsplit(")",1)[1].strip().split()
        return parts[19] if len(parts)>19 and re.fullmatch(r"[1-9][0-9]*",parts[19]) else None
    except (OSError,IndexError,UnicodeError):return None

def owned_exit(p,token,seconds=15):
    if type(p) is not int or p<=1 or type(token) is not str or re.fullmatch(r"[1-9][0-9]*",token) is None:return "unverified"
    deadline=time.monotonic()+seconds;path=pathlib.Path(f"/proc/{p}")
    while time.monotonic()<deadline:
        try:path.stat()
        except (FileNotFoundError,ProcessLookupError):return "absent"
        except OSError:pass
        current=proc_birth(p)
        if current is not None and current!=token:return "different-birth"
        time.sleep(.1)
    return "unverified"

def foreground():
    tree=subprocess.check_output(["xwininfo","-root","-tree"],text=True,timeout=5)
    rows=re.findall(r'(0x[0-9a-fA-F]+) "Manus Agent"',tree)
    need(len(rows)<=1)
    if not rows:return None
    info=subprocess.check_output(["xprop","-id",rows[0],"_NET_WM_PID"],text=True,timeout=5)
    p=int(info.rsplit("=",1)[-1].strip());token=proc_birth(p)
    need(token and pathlib.Path(f"/proc/{p}/exe").resolve(strict=True)==binary.resolve(strict=True))
    active=subprocess.check_output(["xprop","-root","_NET_ACTIVE_WINDOW"],text=True,timeout=5)
    m=re.search(r"window id # (0x[0-9a-fA-F]+)",active)
    return (p,token) if m and int(rows[0],16)==int(m[1],16) else None

def owner():
    need(driver is not None and pid is not None and birth is not None and handle is not None and session is not None and
         driver.session_id==session and driver.window_handles==[handle] and driver.current_window_handle==handle and
         re.fullmatch(r"tauri://localhost(?:/[^?#]*)?",driver.current_url) is not None and foreground()==(pid,birth))

def visible(xpath,seconds=25):
    def find():
        owner();rows=[e for e in driver.find_elements(By.XPATH,xpath) if e.is_displayed()]
        need(len(rows)<=1)
        return rows[0] if rows else None
    return wait(find,seconds)

def btn(label):
    return visible("//button[normalize-space(.)='%s' or @aria-label='%s']" % (label,label))

def hit(e):
    owner();need(e.is_displayed())
    ok=driver.execute_script("""const e=arguments[0],r=e.getBoundingClientRect();
      if(!e.isConnected||document.hidden||!document.hasFocus()||r.width<=0||r.height<=0||r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight)return false;
      let l=0,t=0,b=innerHeight,rt=innerWidth;
      for(let p=e.parentElement;p;p=p.parentElement){const s=getComputedStyle(p),q=p.getBoundingClientRect();
        if(s.display==='none'||s.visibility!=='visible'||+s.opacity<=0)return false;
        const x=q.left+p.clientLeft,y=q.top+p.clientTop;
        if(/^(auto|scroll|hidden|clip|overlay)$/.test(s.overflowX)){l=Math.max(l,x);rt=Math.min(rt,x+p.clientWidth);}
        if(/^(auto|scroll|hidden|clip|overlay)$/.test(s.overflowY)){t=Math.max(t,y);b=Math.min(b,y+p.clientHeight);}
      }
      if(r.left<l||r.right>rt||r.top<t||r.bottom>b)return false;
      const h=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);return !!h&&(h===e||e.contains(h));""",e)
    owner();return ok is True

# Narrow read-only diagnostic for the owned denial chat field, not a new
# action or alternate result. Only typed categories leave this probe.
DENY_CHAT_GEOMETRY_SCRIPT=r"""
const [row,field,paragraph,id]=arguments;
const both=kind=>({field:kind,paragraph:kind});
if(![row,field,paragraph].every(e=>e&&e.isConnected&&e.ownerDocument===document)||
   typeof id!=="string"||!/^msg_[0-9]{1,20}_[a-z0-9]{1,6}$/.test(id))return both("identity-refused");
const candidates=document.querySelectorAll('[data-message-id="'+id+'"]');
if(candidates.length!==1||candidates[0]!==row||row.getAttribute("data-message-id")!==id||!row.hasAttribute("data-index")||
   row.querySelectorAll(".prose").length!==1||row.querySelector(".prose")!==field||
   field.children.length!==1||field.firstElementChild!==paragraph||paragraph.tagName!=="P"||
   !Array.from(paragraph.childNodes).every(n=>n.nodeType===Node.TEXT_NODE))return both("identity-refused");
if(document.hidden||!document.hasFocus())return both("inactive-document");
if(document.querySelector('dialog[open],[role="dialog"]'))return both("dialog-present");
const finite=n=>typeof n==="number"&&Number.isFinite(n)&&Math.abs(n)<=100000;
const vw=innerWidth,vh=innerHeight,vv=window.visualViewport;
if(!finite(vw)||!finite(vh)||vw<4||vh<4||vw>16384||vh>16384)return both("viewport-unverified");
if(vv&&(![vv.width,vv.height,vv.offsetLeft,vv.offsetTop,vv.scale].every(finite)||
   vv.width<4||vv.height<4||vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return both("viewport-unverified");
// A missing visualViewport is not proof that any zoom offset exists. The
// old full inner-viewport hit gate is retained independently; if provided,
// its verified visible bound is an additional conservative restriction.
const viewport={left:0,top:0,right:vv?Math.min(vw,vv.width):vw,bottom:vv?Math.min(vh,vv.height):vh};
const good=r=>[r.left,r.top,r.right,r.bottom].every(finite);
const positive=r=>r.right>r.left&&r.bottom>r.top;
const clipped=(r,b)=>r.left<b.left||r.top<b.top||r.right>b.right||r.bottom>b.bottom;
const overflow=x=>/^(auto|scroll|hidden|clip|overlay)$/.test(x);
const visible=e=>{const s=getComputedStyle(e);return !e.hasAttribute("hidden")&&e.getAttribute("aria-hidden")!=="true"&&!e.hasAttribute("inert")&&
  s.display!=="none"&&s.visibility==="visible"&&Number.isFinite(Number(s.opacity))&&Number(s.opacity)>0;};
const classify=e=>{
  const r=e.getBoundingClientRect();
  if(!good(r))return "invalid-geometry";
  if(!positive(r))return "zero-area";
  if(!visible(e))return "hidden";
  if(clipped(r,viewport))return "viewport-clipped";
  const available={...viewport};
  let depth=0;
  for(let a=e.parentElement;a;a=a.parentElement){
    if(++depth>128)return "invalid-geometry";
    if(!visible(a))return "hidden";
    const s=getComputedStyle(a),q=a.getBoundingClientRect(),x=q.left+a.clientLeft,y=q.top+a.clientTop,
          b={left:x,top:y,right:x+a.clientWidth,bottom:y+a.clientHeight};
    if(!good(b))return "invalid-geometry";
    if(overflow(s.overflowX)){available.left=Math.max(available.left,b.left);available.right=Math.min(available.right,b.right);}
    if(overflow(s.overflowY)){available.top=Math.max(available.top,b.top);available.bottom=Math.min(available.bottom,b.bottom);}
  }
  if(!positive(available)||clipped(r,available))return "ancestor-clipped";
  const dx=Math.min(6,r.width/4),dy=Math.min(6,r.height/4);
  const points=[[r.left+dx,r.top+dy],[r.right-dx,r.top+dy],[r.left+dx,r.bottom-dy],[r.right-dx,r.bottom-dy],
                [(r.left+r.right)/2,(r.top+r.bottom)/2]];
  if(!points.every(([x,y])=>{const h=document.elementFromPoint(x,y);return !!h&&(h===e||e.contains(h));}))return "probe-covered";
  return "full-hit";
};
return {field:classify(field),paragraph:classify(paragraph)};
"""

def classify_owned_denial_geometry(parts,identifier):
    owner()
    value=driver.execute_script(DENY_CHAT_GEOMETRY_SCRIPT,*parts,identifier)
    typed=typed_deny_geometry(value)
    need(typed is not None)
    owner();return typed

def press(e):
    owner();need(e.is_enabled() and hit(e));e.click();owner()

def transcript():
    owner();value=driver.execute_script("""
      const state=JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state;
      const s=state?.currentSessionId;
      const t=JSON.parse(localStorage.getItem('manus-transcript-store') || '{}').state;
      // View is deliberately not persisted. Bind the actual current visible
      // workspace from its unique connected DOM and the stored selected session.
      const roots=document.querySelectorAll('.workspace-stage');
      const root=roots.length===1?roots[0]:null;
      let active=!!root&&root.isConnected&&!document.hidden;
      if(active){const box=root.getBoundingClientRect();active=box.width>0&&box.height>0;}
      for(let e=root;active&&e;e=e.parentElement){const c=getComputedStyle(e);
        if(e.hasAttribute('hidden')||e.getAttribute('aria-hidden')==='true'||e.hasAttribute('inert')||
           c.display==='none'||c.visibility!=='visible'||Number(c.opacity)<=0)active=false;
      }
      const unique=typeof s==='string'&&Array.isArray(state?.sessions)&&state.sessions.filter(x=>x?.id===s).length===1;
      return {session:s,session_unique:unique,view:active?'workspace':'other',msgs:t?.messagesBySession?.[s] || [],events:t?.eventsBySession?.[s] || []};
    """)
    owner();return value

def submit(task, stage):
    t = transcript()
    attempt.clear()
    attempt.update(stage=stage, started=time.monotonic(), msgs=len(t["msgs"]),
                   events=len(t["events"]), chats=chat_count())
    r["stage"]=stage
    save()
    box = visible("//textarea[@placeholder='Describe your next objective...']")
    owner();need(hit(box) and box.is_enabled());box.send_keys(task)
    owner();need(hit(box))
    if box.get_property("value") != task:
        raise RuntimeError("Composer did not contain the complete synthetic objective; not submitted")
    press(btn("Send objective"))
    return len(t["msgs"]), len(t["events"])

WORD_COUNT_FINAL = (
    r"\A(?:(?:the )?(?:word count|count|number of words|result|answer)\s*(?:is|:)\s*"
    r"|(?:the |this )?(?:given |provided |supplied )?(?:text|sentence|phrase|input)\s+(?:contains|has)\s+"
    r"|there (?:are|is)\s+|i counted\s+)?(?:exactly\s+)?(?:7|seven)"
    r"(?:\s+words?(?:\s+in\s+(?:total|(?:the |this )?(?:given |provided |supplied )?(?:text|sentence|phrase|input)))?)?[.!]?\Z"
)


def plain_count_reply(content):
    return " ".join(content.strip().replace("**", "").strip(chr(96)).split())


def count_reply_visible(content):
    owner();replies = driver.find_elements(By.CSS_SELECTOR, "[data-index] .prose")
    return bool(replies) and replies[-1].is_displayed() and " ".join(replies[-1].text.split()) == content


WORD_COUNT_DIAGNOSTIC = WORD_COUNT_FINAL.replace(
    "(?:7|seven)",
    r"(?P<count>[0-9]{1,8}|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)",
)


def word_count_reply_evidence(finals, rendered, fixture=None):
    # Diagnostics only. Do not return the reply, a snippet, or a discovered number.
    last = finals[-1] if finals else ""
    plain = plain_count_reply(last)
    shown = " ".join(rendered.split()) if rendered is not None else None
    case = {
        "latest_assistant_bubble_displayed": shown is not None,
        "final_matches_rendered_bubble": bool(plain and plain == shown),
        "expected_count_token_present": bool(re.search(r"\b(?:7|seven)\b", plain, re.I)),
        "echoed_count_fixture": bool(fixture and fixture in last),
    }
    if not plain:
        return {**case, "word_count_final_category": "no-nonempty-final"}
    if re.fullmatch(WORD_COUNT_FINAL, plain, re.I):
        return {**case, "word_count_final_category": "strict-expected-count"}

    candidate = re.sub(r"\A(?:final answer|answer)\s*:\s*", "", plain, count=1, flags=re.I)
    if len(candidate) >= 2 and candidate[0] in "\"'" and candidate[-1] == candidate[0]:
        candidate = candidate[1:-1].strip()
    parsed = re.fullmatch(WORD_COUNT_DIAGNOSTIC, candidate, re.I)
    if parsed:
        expected = parsed.group("count").lower() in ("7", "seven")
        return {**case, "word_count_final_category": (
            "expected-count-nonstrict-format" if expected else "different-unambiguous-count"
        )}
    try:
        obj = json.loads(candidate)
    except (TypeError, ValueError):
        obj = None
    if isinstance(obj, dict) and len(obj) == 1:
        name, value = next(iter(obj.items()))
        if name in ("count", "word_count", "words") and type(value) is int and value >= 0:
            return {**case, "word_count_final_category": (
                "expected-count-nonstrict-format" if value == 7 else "different-unambiguous-count"
            )}

    explicit = [
        m.group("count").lower()
        for segment in re.split(r"(?<=[.!?])\s+", candidate)
        if (m := re.fullmatch(WORD_COUNT_DIAGNOSTIC, segment, re.I))
    ]
    expected_claim = any(value in ("7", "seven") for value in explicit)
    other_claim = any(value not in ("7", "seven") for value in explicit)
    category = ("conflicting-count-claims" if expected_claim and other_claim else
                "expected-count-claim-in-longer-reply" if expected_claim else
                "different-count-claim-in-longer-reply" if other_claim else
                "unclassified-count-text")
    return {**case, "word_count_final_category": category}


def result(baseline, pattern, *, count_report=False):
    attempt["pattern"] = pattern
    attempt["count_report"] = count_report

    def find():
        snapshot = transcript()
        if count_report:
            events = snapshot["events"][baseline[1]:]
            if sum(event.get("type") == "tool_call" for event in events) > 1:
                raise RuntimeError("More than one actual tool proposal after approval")
            results = [event for event in events if event.get("type") == "tool_result"]
            if len(results) > 1 or any(not is_exact_word_count_result(event) for event in results):
                raise RuntimeError("Unexpected tool result after approved word-count input")
        for msg in snapshot["msgs"][baseline[0]:]:
            if msg["role"] != "assistant":
                continue
            answer = plain_count_reply(msg["content"]) if count_report else msg["content"]
            if re.search(pattern, answer, re.I):
                if count_report:
                    if count_reply_visible(answer):
                        return True
                elif count_reply_visible(" ".join(answer.strip().split())):
                    return True
        return False
    wait(find, 125)

def action(baseline, allow, expected_text, *, reject_unexpected_input=False, stop=False):
    if stop and (allow or reject_unexpected_input):raise RuntimeError("Invalid Stop fixture")
    if allow and reject_unexpected_input:
        raise RuntimeError("Alternate arguments can only be rejected, never approved")
    daily_deny=(not allow and not stop)
    attempt["expected_word_count_text"] = expected_text
    attempt["approval_dialog_observed"] = False
    attempt["approval_preview_observed"] = False
    attempt["approval_preview_matches_fixture"] = False
    attempt["approval_preview_matches_proposal"] = False
    attempt["approval_click_completed"] = False

    def first_matching_proposal():
        owner();dialogs = driver.find_elements(By.CSS_SELECTOR, '[role="dialog"][aria-modal="true"]')
        dialogs = [candidate for candidate in dialogs if candidate.is_displayed()]
        if daily_deny:deny_mark("deny-proposal",dialog="ambiguous" if len(dialogs)>1 else "unique" if dialogs else "not-yet")
        if len(dialogs) > 1:
            raise RuntimeError("Ambiguous approval dialogs; nothing was clicked")
        dialog = dialogs[0] if dialogs else None
        if dialog is not None:
            attempt["approval_dialog_observed"] = True
        events = transcript()["events"][baseline[1]:]
        if daily_deny:
            deny_mark("deny-proposal",pre_result_or_final="observed" if any(e.get("type") in {"tool_result","error","final_answer"} for e in events) else "none")
        if any(e.get("type") == "tool_result" for e in events):
            raise RuntimeError("A tool result or failure preceded the requested approval; no approval was clicked")
        if any(e.get("type") in ("error", "final_answer") for e in events):
            raise RuntimeError("Task ended before offering the required word-count approval")
        calls = [event for event in events if event.get("type") == "tool_call"]
        actual = word_count_input(calls[0]) if calls else None
        if daily_deny:
            deny_mark("deny-proposal",proposal_kind="not-yet" if not calls else "invalid-or-extra" if len(calls)!=1 or actual is None else "exact" if actual==expected_text else "alternate")
        if len(calls) > 1 or (calls and (actual is None or (actual != expected_text and not reject_unexpected_input))):
            raise RuntimeError("Unexpected tool or argument before approval; nothing was approved")
        if dialog is None or not calls:
            return None
        if (dialog.get_attribute("aria-labelledby") != "permission-required-title" or
            dialog.find_element(By.TAG_NAME, "strong").text != "Execute tool Utility.wordCount"):
            if daily_deny:deny_mark("deny-preview",dialog="wrong")
            raise RuntimeError("Unexpected approval dialog; nothing was approved")
        previews = dialog.find_elements(By.CSS_SELECTOR, 'pre[aria-label="Exact utility input"]')
        attempt["approval_preview_observed"] = len(previews) == 1 and previews[0].is_displayed() and hit(previews[0])
        if daily_deny:deny_mark("deny-preview",preview="full-hit" if attempt["approval_preview_observed"] else "not-full-hit")
        if not attempt["approval_preview_observed"]:
            raise RuntimeError("Missing visible exact utility input; nothing was approved")
        try:
            owner();need(hit(previews[0]))
            shown = json.loads(previews[0].text)
            owner();need(hit(previews[0]))
        except (TypeError, ValueError):
            shown = None
        attempt["approval_preview_matches_fixture"] = shown == {"text": expected_text}
        attempt["approval_preview_matches_proposal"] = shown == {"text": actual}
        if daily_deny:deny_mark("deny-preview",preview="matches-proposal" if attempt["approval_preview_matches_proposal"] else "mismatch")
        if not attempt["approval_preview_matches_proposal"]:
            raise RuntimeError("Visible utility input differs from the exact live proposal; nothing was approved")
        return dialog, actual

    dialog, actual = wait(first_matching_proposal, 125)
    if not allow:
        wait(lambda: chat_count() > attempt["chats"], 15)
        time.sleep(.5)
        attempt["completed_chats_before_denial"] = chat_count()
        attempt["chat_http_records_before_denial"] = chat_http_record_count()
        if daily_deny:deny_count_mark(before_completed=attempt["completed_chats_before_denial"],before_http=attempt["chat_http_records_before_denial"])
    label = "Stop task" if stop else ("Allow once" if allow else "Deny")
    owner();current,again=first_matching_proposal();need(current==dialog and again==actual)
    if daily_deny:deny_mark("deny-click",decision="ready")
    press(dialog.find_element(By.XPATH, f".//button[span[normalize-space(.)='{label}']]"))
    attempt["approval_click_completed"] = True
    if daily_deny:deny_mark("deny-click",decision="returned")
    return actual

def chat_count():
    # Ollama's own completed /api/chat access records; no direct requests to that route by this test.
    log=(private / "ollama.log").read_text(errors="replace")
    return len(re.findall(r'\|\s*200\s*\|[^\n]+\bPOST\s+"/api/chat"', log))

def chat_http_record_count():
    # Include failures as well as HTTP 200s; publish only aggregate counts.
    log=(private / "ollama.log").read_text(errors="replace")
    return len(re.findall(r'\|\s*[1-5][0-9][0-9]\s*\|[^\n]+\bPOST\s+"/api/chat"', log))


def is_exact_word_count_result(event):
    return (event.get("type") == "tool_result" and event.get("label") == "Result: Utility.wordCount"
            and event.get("success") is True and event.get("detail") == "7")


def word_count_input(event):
    if not event or event.get("label") != "Tool: Utility.wordCount":
        return None
    try:
        detail = json.loads(event.get("detail", ""))
    except (TypeError, ValueError):
        return None
    if not isinstance(detail, dict) or set(detail) != {"text"} or not isinstance(detail["text"], str):
        return None
    return detail["text"]


def word_count_evidence(events, approval_visible):
    exact = next((i for i, event in enumerate(events) if is_exact_word_count_result(event)), None)
    initial, later = None, None
    if exact is not None:
        initial = next((event for event in reversed(events[:exact]) if event.get("type") == "tool_call"), None)
        later = next((event for event in events[exact+1:] if event.get("type") == "tool_call"), None)
    first_input = word_count_input(initial)
    later_input = word_count_input(later)
    comparable = first_input is not None and later_input is not None
    return {
        "word_count_has_exact_result": exact is not None,
        "followup_proposal_after_exact_result": later is not None,
        "pending_followup_approval": later is not None and approval_visible,
        "followup_tool_is_word_count": bool(later and later.get("label") == "Tool: Utility.wordCount"),
        "followup_input_comparable": comparable,
        "followup_same_input": comparable and first_input == later_input,
    }


def word_count_phase_evidence(events, expected_text):
    calls = [event for event in events if event.get("type") == "tool_call"]
    results = [event for event in events if event.get("type") == "tool_result"]
    word_count_calls = [event for event in calls if event.get("label") == "Tool: Utility.wordCount"]
    word_count_results = [event for event in results if event.get("label") == "Result: Utility.wordCount"]
    declared_inputs = [word_count_input(event) for event in word_count_calls]
    successful = [event for event in word_count_results if event.get("success") is True]
    exact = sum(is_exact_word_count_result(event) for event in successful)
    other_numeric = sum(
        isinstance(event.get("detail"), str) and re.fullmatch(r"[0-9]+", event["detail"]) is not None
        and event["detail"] != "7" for event in successful
    )
    not_found = sum(
        event.get("success") is False and str(event.get("detail", "")).startswith('Error: Tool "')
        and '" not found. Available:' in str(event.get("detail", "")) for event in results
    )
    return {
        "initial_proposal_is_word_count": bool(calls and calls[0].get("label") == "Tool: Utility.wordCount"),
        "initial_proposal_schema_valid": bool(calls and word_count_input(calls[0]) is not None),
        "initial_proposal_matches_fixture": bool(calls and expected_text is not None and word_count_input(calls[0]) == expected_text),
        "word_count_proposals": len(word_count_calls),
        "other_tool_proposals": len(calls) - len(word_count_calls),
        "word_count_schema_valid_proposals": sum(value is not None for value in declared_inputs),
        "word_count_fixture_matches": sum(expected_text is not None and value == expected_text for value in declared_inputs),
        "word_count_failed_results": sum(event.get("success") is False for event in word_count_results),
        "word_count_exact_results": exact,
        "word_count_other_numeric_results": other_numeric,
        "word_count_non_numeric_successes": len(successful) - exact - other_numeric,
        "other_tool_results": len(results) - len(word_count_results),
        "tool_not_found_failures": not_found,
    }


def passed_word_count_trace(events, expected_text):
    steps = [event for event in events if event.get("type") in ("tool_call", "tool_result", "error", "final_answer")]
    return (len(steps) == 3 and steps[0].get("type") == "tool_call"
            and word_count_input(steps[0]) == expected_text
            and is_exact_word_count_result(steps[1])
            and steps[2].get("type") == "final_answer")


DENIED_TOOL_MESSAGE = "Permission not granted for Utility.wordCount. The tool did not run, and the task was stopped."


def passed_denied_word_count_trace(events, messages, actual_input):
    steps = [event for event in events if event.get("type") in ("tool_call", "tool_result", "error", "final_answer")]
    system = [message for message in messages if message.get("role") == "system" and message.get("source") == "diagnostic"]
    return (len(steps) == 3 and steps[0].get("type") == "tool_call"
            and word_count_input(steps[0]) == actual_input
            and steps[1].get("type") == "tool_result"
            and steps[1].get("label") == "Result: Utility.wordCount"
            and steps[1].get("success") is False
            and steps[1].get("detail") == "Error: Permission denied for Utility.wordCount"
            and steps[2].get("type") == "error"
            and steps[2].get("detail") == DENIED_TOOL_MESSAGE
            and not any(message.get("role") == "assistant" for message in messages)
            and len(system) == 1 and system[0].get("content") == DENIED_TOOL_MESSAGE)


# The separate latest-message path never mutates the direct phase or
# reuses an expired direct getter. All element/geometry tuples stay private.
NAV_CONTROL_SCRIPT=r"""
const row=arguments[0],id=arguments[1];
const refuse=(kind)=>({kind});
if(!row||!row.isConnected||row.ownerDocument!==document||row.getAttribute("data-message-id")!==id||
   !row.hasAttribute("data-index"))return refuse("identity-refused");
const roots=document.querySelectorAll(".workspace-stage"),strips=document.querySelectorAll('[data-latest-messages-controls="true"]');
if(document.querySelector('dialog[open],[role="dialog"],[role="alertdialog"]'))return refuse("dialog-present");
if(strips.length===0)return refuse("missing");
if(strips.length!==1||roots.length!==1)return refuse("ambiguous");
const feed=row.parentElement?.parentElement,stage=roots[0],strip=strips[0],buttons=strip.querySelectorAll("button");
if(buttons.length!==1)return refuse(buttons.length===0?"missing":"ambiguous");
const button=buttons[0];
if(!feed||!feed.isConnected||!stage.isConnected||!stage.contains(feed)||!strip.isConnected||
   feed.nextElementSibling!==strip||feed.parentElement!==strip.parentElement||button.parentElement!==strip||
   button.type!=="button"||button.disabled)return refuse("identity-refused");
return {kind:"bound",stage,feed,strip,button};
"""

NAV_STAMP_SCRIPT=r"""
const [stage,feed,strip,button]=arguments;
const refuse=kind=>({kind});
if(![stage,feed,strip,button].every(e=>e&&e.isConnected&&e.ownerDocument===document)||
   document.querySelectorAll(".workspace-stage").length!==1||document.querySelector(".workspace-stage")!==stage||
   document.querySelectorAll('[data-latest-messages-controls="true"]').length!==1||
   document.querySelector('[data-latest-messages-controls="true"]')!==strip||!stage.contains(feed)||
   feed.nextElementSibling!==strip||feed.parentElement!==strip.parentElement||button.parentElement!==strip||
   strip.querySelectorAll("button").length!==1||strip.querySelector("button")!==button||
   button.type!=="button"||button.disabled)return refuse("identity-refused");
if(document.querySelector('dialog[open],[role="dialog"],[role="alertdialog"]'))return refuse("dialog-present");
if(document.hidden||document.visibilityState!=="visible"||!document.hasFocus())return refuse("identity-refused");
const finite=n=>typeof n==="number"&&Number.isFinite(n)&&Math.abs(n)<=100000;
const vw=innerWidth,vh=innerHeight,vv=window.visualViewport;
if(!finite(vw)||!finite(vh)||vw<4||vh<4||vw>16384||vh>16384)return refuse("not-full-hit");
if(vv&&(![vv.width,vv.height,vv.offsetLeft,vv.offsetTop,vv.pageLeft,vv.pageTop,vv.scale].every(finite)||
   vv.width<4||vv.height<4||vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return refuse("not-full-hit");
const view=[vw,vh,outerWidth,outerHeight,scrollX,scrollY,vv?[vv.width,vv.height,vv.offsetLeft,vv.offsetTop,vv.pageLeft,vv.pageTop,vv.scale]:null];
if(!view.slice(0,6).every(finite))return refuse("not-full-hit");
const box=e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom];};
const good=r=>r.every(finite)&&r[2]>r[0]&&r[3]>r[1];
const visible=e=>{const s=getComputedStyle(e);return !e.hasAttribute("hidden")&&e.getAttribute("aria-hidden")!=="true"&&!e.hasAttribute("inert")&&
  s.display!=="none"&&s.visibility==="visible"&&Number.isFinite(Number(s.opacity))&&Number(s.opacity)>0;};
const overflow=x=>/^(auto|scroll|hidden|clip|overlay)$/.test(x);
const r=box(button),feedBox=box(feed);
if(!good(r)||!good(feedBox)||!visible(feed)||!visible(button)||!(/^(auto|scroll|overlay)$/.test(getComputedStyle(feed).overflowY)))return refuse("not-full-hit");
let l=0,t=0,right=vv?Math.min(vw,vv.width):vw,bottom=vv?Math.min(vh,vv.height):vh;
const chain=[];
let depth=0;
for(let e=button;e;e=e.parentElement){
  if(++depth>128||!visible(e))return refuse("not-full-hit");
  const q=box(e),metrics=[e.clientLeft,e.clientTop,e.clientWidth,e.clientHeight,e.scrollLeft,e.scrollTop];
  if(!good(q)||!metrics.every(finite))return refuse("not-full-hit");
  chain.push([e,q,metrics]);
  if(e===button)continue;
  const s=getComputedStyle(e),x=q[0]+e.clientLeft,y=q[1]+e.clientTop;
  if(overflow(s.overflowX)){l=Math.max(l,x);right=Math.min(right,x+e.clientWidth);}
  if(overflow(s.overflowY)){t=Math.max(t,y);bottom=Math.min(bottom,y+e.clientHeight);}
}
if(r[0]<l||r[1]<t||r[2]>right||r[3]>bottom)return refuse("not-full-hit");
const dx=Math.min(6,(r[2]-r[0])/4),dy=Math.min(6,(r[3]-r[1])/4);
const points=[[r[0]+dx,r[1]+dy],[r[2]-dx,r[1]+dy],[r[0]+dx,r[3]-dy],[r[2]-dx,r[3]-dy],[(r[0]+r[2])/2,(r[1]+r[3])/2]];
if(!points.every(([x,y])=>{const hit=document.elementFromPoint(x,y);return !!hit&&button.contains(hit);}))return refuse("not-full-hit");
// Compare only the fixed known label after the actual control is fully hit.
if(button.textContent!=="Go to latest messages")return refuse("identity-refused");
const feedMetrics=[feed.clientLeft,feed.clientTop,feed.clientWidth,feed.clientHeight,feed.scrollLeft],
      local=[feed.scrollTop,feed.scrollHeight,feed.clientHeight];
if(!feedMetrics.every(finite)||!local.every(finite)||local[0]<0||local[1]<local[2]||local[2]<=0)return refuse("not-full-hit");
if(![stage,feed,strip,button].every(e=>e.isConnected)||document.hidden||!document.hasFocus()||
   document.querySelector('dialog[open],[role="dialog"],[role="alertdialog"]'))return refuse("identity-refused");
// The only permitted movement is local feed Y. Do not return these private
// geometry/element stamps in any report or diagnostic exception.
return {kind:"full-hit",outer:[view,feedBox,feedMetrics,chain],local};
"""

def nav_mark(**values):
    previous=r["navigation_progress"]
    updated={**previous,**values}
    need(typed_navigation(updated,r.get("navigation_initial")) is not None)
    r["navigation_progress"]=updated;save()

def nav_row(identifier,expected_feed=None):
    owner()
    none={"field":"unobserved","paragraph":"unobserved"}
    if driver.find_elements(By.CSS_SELECTOR,'dialog[open],[role="dialog"],[role="alertdialog"]'):
        return "dialog-present",none,None
    rows=driver.find_elements(By.CSS_SELECTOR,'[data-message-id="'+identifier+'"]')
    if len(rows)!=1:return ("ambiguous" if rows else "not-mounted"),none,None
    row=rows[0]
    if row.get_dom_attribute("data-message-id")!=identifier or row.get_dom_attribute("data-index") is None:
        return "changed",none,None
    fields=row.find_elements(By.CSS_SELECTOR,'.prose')
    if len(fields)>1:return "ambiguous",none,None
    if not fields or not row.is_displayed() or not fields[0].is_displayed():return "mounted-hidden",none,None
    field=fields[0];children=field.find_elements(By.XPATH,"./*")
    if len(children)!=1 or children[0].tag_name!="p":return "ambiguous",none,None
    paragraph=children[0];parts=(row,field,paragraph)
    if expected_feed is not None:
        own=driver.execute_script("""const [row,feed]=arguments;
          return !!row&&!!feed&&row.isConnected&&feed.isConnected&&row.parentElement?.parentElement===feed;""",row,expected_feed)
        if own is not True:return "changed",none,None
    geometry=classify_owned_denial_geometry(parts,identifier)
    if geometry!={"field":"full-hit","paragraph":"full-hit"}:return "mounted-not-full-hit",geometry,parts
    if not paragraph.is_displayed() or not hit(field) or not hit(paragraph):return "boolean-contradiction",none,None
    return "full-hit",geometry,parts

# Separate one-shot passive current-row geometry. All numeric/element
# stamps stay within this synchronous read-only JS probe; only whitelisted
# categorical relationships return. Never used to grant a visible read.
PASSIVE_GEOMETRY_SCRIPT=r"""
const [row,field,paragraph,id]=arguments;
const refuse=sample=>({sample});
const finite=n=>typeof n==="number"&&Number.isFinite(n)&&Math.abs(n)<=100000;
const good=r=>r.every(finite)&&r[2]>r[0]&&r[3]>r[1];
const visible=e=>{const s=getComputedStyle(e);return !e.hasAttribute("hidden")&&e.getAttribute("aria-hidden")!=="true"&&!e.hasAttribute("inert")&&
  s.display!=="none"&&s.visibility==="visible"&&Number.isFinite(Number(s.opacity))&&Number(s.opacity)>0;};
const overflow=x=>/^(auto|scroll|hidden|clip|overlay)$/.test(x);
function bind(){
  if(![row,field,paragraph].every(e=>e&&e.isConnected&&e.ownerDocument===document)||
     typeof id!=="string"||!/^msg_[0-9]{1,20}_[a-z0-9]{1,6}$/.test(id))return null;
  const candidates=document.querySelectorAll('[data-message-id="'+id+'"]');
  if(candidates.length!==1||candidates[0]!==row||row.getAttribute("data-message-id")!==id||!row.hasAttribute("data-index")||
     row.querySelectorAll(".prose").length!==1||row.querySelector(".prose")!==field||
     field.children.length!==1||field.firstElementChild!==paragraph||paragraph.tagName!=="P"||paragraph.childNodes.length>64||
     !Array.from(paragraph.childNodes).every(n=>n.nodeType===Node.TEXT_NODE))return null;
  const stages=document.querySelectorAll(".workspace-stage"),roots=document.querySelectorAll("#root"),
        strips=document.querySelectorAll('[data-latest-messages-controls="true"]');
  if(stages.length!==1||roots.length!==1||strips.length!==1)return null;
  const stage=stages[0],root=roots[0],strip=strips[0],spacer=row.parentElement,feed=spacer?.parentElement;
  if(!feed||!spacer||!root.isConnected||!stage.isConnected||!feed.isConnected||!strip.isConnected||
     !root.contains(stage)||!stage.contains(feed)||spacer.parentElement!==feed||row.parentElement!==spacer||
     !feed.classList.contains("overflow-y-auto")||feed.nextElementSibling!==strip||
     strip.parentElement!==feed.parentElement||root.children.length>32)return null;
  const shells=Array.from(root.children).filter(e=>e.contains(stage));
  if(shells.length!==1)return null;
  const shell=shells[0];
  if(shell.parentElement!==root||!shell.classList.contains("h-screen")||!shell.classList.contains("w-screen")||
     ![root,shell,stage,feed,spacer,row,field,paragraph].every(e=>e.isConnected&&e.ownerDocument===document))return null;
  return [root,shell,stage,feed,spacer,row,field,paragraph,strip];
}
const isInactive=()=>document.hidden||document.visibilityState!=="visible"||!document.hasFocus();
const hasDialog=()=>!!document.querySelector('dialog[open],[role="dialog"],[role="alertdialog"]');
function snapshot(){
  const refs=bind();
  if(!refs)return refuse("identity-refused");
  if(isInactive())return refuse("inactive-document");
  if(hasDialog())return refuse("dialog-present");
  const [root,shell,stage,feed,spacer]=refs;
  const vw=innerWidth,vh=innerHeight,vv=window.visualViewport,doc=document.documentElement;
  if(![vw,vh,doc.clientWidth,doc.clientHeight,scrollX,scrollY].every(finite)||
     vw<4||vh<4||vw>16384||vh>16384||doc.clientWidth<=0||doc.clientHeight<=0)return refuse("viewport-unverified");
  if(vv&&(![vv.width,vv.height,vv.offsetLeft,vv.offsetTop,vv.pageLeft,vv.pageTop,vv.scale].every(finite)||
     vv.width<4||vv.height<4||vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return refuse("viewport-unverified");
  const view=[vw,vh,doc.clientWidth,doc.clientHeight,scrollX,scrollY,
              vv?[vv.width,vv.height,vv.offsetLeft,vv.offsetTop,vv.pageLeft,vv.pageTop,vv.scale]:null];
  const chain=[];
  let depth=0;
  for(let e=paragraph;e;e=e.parentElement){
    if(++depth>128)return refuse("invalid-geometry");
    if(!e.isConnected||e.ownerDocument!==document||!visible(e))return refuse("identity-refused");
    const r=e.getBoundingClientRect(),box=[r.left,r.top,r.right,r.bottom],
          m=[e.clientLeft,e.clientTop,e.clientWidth,e.clientHeight,e.scrollLeft,e.scrollTop];
    if(!good(box)||!m.every(finite)||m[2]<0||m[3]<0)return refuse("invalid-geometry");
    const client=[box[0]+m[0],box[1]+m[1],box[0]+m[0]+m[2],box[1]+m[1]+m[3]],s=getComputedStyle(e);
    if(!client.every(finite))return refuse("invalid-geometry");
    chain.push({e,box,client,m,overflowX:overflow(s.overflowX),overflowY:overflow(s.overflowY)});
  }
  if(![root,shell,stage,feed,spacer,row,field,paragraph].every(e=>chain.some(c=>c.e===e)))return refuse("identity-refused");
  if(!/^(auto|scroll|overlay)$/.test(getComputedStyle(feed).overflowY))return refuse("identity-refused");
  const local=[feed.scrollTop,feed.scrollHeight,feed.clientHeight];
  if(!local.every(finite)||local[2]<=0)return refuse("invalid-geometry");
  for(const e of [root,shell,stage,feed]){
    const c=chain.find(z=>z.e===e);
    if(!good(c.client))return refuse("invalid-geometry");
  }
  if(isInactive())return refuse("inactive-document");
  if(hasDialog())return refuse("dialog-present");
  const same=bind();
  if(!same||same.some((e,i)=>e!==refs[i]))return refuse("identity-refused");
  return {sample:"internal",refs,view,chain,local};
}
// Both measurements are synchronous within this sole JS observation, not
// a timer, movement, retry or a later result read.
const first=snapshot();
if(first.sample!=="internal")return refuse(first.sample);
const last=snapshot();
if(last.sample!=="internal")return refuse(last.sample);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
if(first.refs.some((e,i)=>e!==last.refs[i])||!equal(first.view,last.view)||!equal(first.local,last.local)||
   first.chain.length!==last.chain.length||first.chain.some((c,i)=>{
     const d=last.chain[i];return c.e!==d.e||!equal(c.box,d.box)||!equal(c.client,d.client)||!equal(c.m,d.m)||
       c.overflowX!==d.overflowX||c.overflowY!==d.overflowY;
   }))return refuse("unstable");
const [root,shell,stage,feed,spacer]=last.refs;
const [vw,vh,cw,ch,sx,sy,visual]=last.view;
const layout=[0,0,vw,vh],effective=[0,0,visual?Math.min(vw,visual[0]):vw,visual?Math.min(vh,visual[1]):vh];
const relation=(a,b)=>a===b?"equal":a<b?"smaller":"larger";
const axis=(r,b,a)=>{
  const start=r[a]<b[a],end=r[a+2]>b[a+2];
  return start?(end?"clipped-both":"clipped-start"):(end?"clipped-end":"inside");
};
const [top,scrollHeight,clientHeight]=last.local,max=scrollHeight-clientHeight,remainder=max-top;
const feedY=top<0||max<0||top>max?"inconsistent":max===0?"no-overflow":remainder===0?"exact-tail":
            remainder<=1?"within-existing-follow-threshold":"remaining-beyond-follow-threshold";
const out={sample:"verified",visual:visual?"verified":"unavailable",
  visual_x:visual?relation(visual[0],vw):"unavailable",visual_y:visual?relation(visual[1],vh):"unavailable",
  document_client_x:relation(cw,vw),document_client_y:relation(ch,vh),outer_scroll:sx===0&&sy===0?"origin":"offset",feed_y:feedY};
const c=e=>last.chain.find(z=>z.e===e),box=e=>c(e).box,client=e=>c(e).client;
const boxes={root:box(root),shell:box(shell),stage:box(stage),feed:client(feed),row:box(row),field:box(field),paragraph:box(paragraph)};
function relative(name,r,b){
  out[name+"_x"]=axis(r,b,0);out[name+"_y"]=axis(r,b,1);
}
for(const [name,r] of Object.entries(boxes)){
  relative(name+"_layout",r,layout);relative(name+"_effective",r,effective);
}
relative("shell_root",box(shell),client(root));relative("stage_shell",box(stage),client(shell));
relative("feed_stage",client(feed),client(stage));relative("row_feed",box(row),client(feed));
relative("field_feed",box(field),client(feed));relative("paragraph_feed",box(paragraph),client(feed));
relative("row_spacer",box(row),box(spacer));
const ancName=e=>e===feed?"feed":e===stage?"stage":e===shell?"shell":e===root?"root":
                 root.contains(e)?"other-owned-chain":"document-chain";
for(const [name,e] of [["field",field],["paragraph",paragraph]]){
  const at=last.chain.findIndex(z=>z.e===e);
  if(at<0)return refuse("identity-refused");
  for(const [i,suffix] of [[0,"x"],[1,"y"]]){
    const q=last.chain.slice(at+1).find(z=>(i===0?z.overflowX:z.overflowY)&&axis(box(e),z.client,i)!=="inside");
    out[name+"_first_clip_"+suffix]=q?ancName(q.e):"none";
  }
}
return out;
"""

def passive_current_geometry(parts,identifier,current_source,no_continuation,initial):
    # One historical local observation only. Never authorizes navigation
    # or a visible getter, and never consumes the suite wall deadline.
    def refuse(sample):
        return {k:sample if k=="sample" else "unobserved" for k in PASSIVE_FIELDS}
    try:
        if not current_source():return refuse("source-refused")
        if not no_continuation():return refuse("continuation-refused")
        owner();raw=driver.execute_script(PASSIVE_GEOMETRY_SCRIPT,*parts,identifier);owner()
        if not current_source():return refuse("source-refused")
        if not no_continuation():return refuse("continuation-refused")
        if type(raw) is dict and set(raw)=={"sample"} and raw["sample"] in PASSIVE_SAMPLE and raw["sample"] not in ("verified","unobserved","source-refused","continuation-refused","unavailable"):
            raw=refuse(raw["sample"])
        typed=typed_passive_geometry(raw,initial)
        return typed if typed is not None else refuse("unavailable")
    except TimeoutError:raise  # preserve the suite's original SIGALRM deadline
    except Exception:
        return refuse("unavailable")

def navigation_after_direct_clip(binding,identifier,last_parts):
    # This function is entered once and only by the original direct wait's
    # TimeoutException. Preserve the exact direct receipt (including no read).
    r["navigation_initial"]=dict(r["deny_progress"])
    initial=r["navigation_initial"]
    nav_mark(eligibility="other-refused")
    def refuse(eligibility="other-refused"):
        nav_mark(eligibility=eligibility)
    early={key:"unobserved" for key in NAV_EARLY_FIELDS}
    def record_early(outcome,exception="unobserved"):
        receipt={**early,"outcome":outcome,"exception":exception}
        need(typed_navigation_early(receipt,initial,r["navigation_progress"]) is not None)
        r["navigation_early"]=receipt;save()
    def no_continuation():
        counts=r["deny_counts"]
        return counts.get("before_completed")==4 and counts.get("before_http")==4 and counts.get("terminal_completed_delta")==0 and counts.get("terminal_http_delta")==0 and chat_count()==4 and chat_http_record_count()==4
    # Evaluate the same existing predicates in the same short-circuit order.
    # Capture only their already-observed bounded answers; no additional
    # transcript, geometry, hit, count, text or other app query is introduced.
    try:
        early["step"]="frozen-phase"
        if initial!=NAV_DIRECT_CLIP:
            early["frozen_phase"]="other";record_early("refused");return
        early["frozen_phase"]="exact"
        early["step"]="last-sample"
        if last_parts is None:
            early["last_sample"]="missing";record_early("refused");return
        early["last_sample"]="bound"
        early["step"]="terminal-binding"
        kind,current,frozen=binding()
        early["terminal_kind"]=kind if kind in ("exact","pending","invalid") else "invalid"
        if kind!="exact":
            refuse();record_early("refused");return
        early["step"]="current-id"
        if current!=identifier:
            early["current_id"]="changed";refuse();record_early("refused");return
        early["current_id"]="matches"
        early["step"]="latest-stored"
        if not frozen["msgs"]:
            early["latest_stored"]="missing";refuse();record_early("refused");return
        if frozen["msgs"][-1].get("id")!=identifier:
            early["latest_stored"]="not-latest";refuse();record_early("refused");return
        early["latest_stored"]="exact-latest"
        early["step"]="counts"
        if not no_continuation():
            early["counts"]="nonzero";refuse();record_early("refused");return
        early["counts"]="zero"
        def current_source():
            kind,current,now=binding()
            return kind=="exact" and current==identifier and now==frozen and now["msgs"][-1].get("id")==identifier
        early["step"]="passive-geometry"
        # R4 is direct-diagnostic only. Its historical first-clip sample
        # cannot be recycled as current navigation authority. No second
        # geometry query or click is permitted in this lane.
        early["passive_geometry"]="prior-passive-observation-not-current"
        refuse();record_early("refused");return
        early["step"]="row-rebind"
        row_kind,geometry,parts=nav_row(identifier)
        early["row_kind"]=row_kind
        early["field_geometry"],early["paragraph_geometry"]=geometry["field"],geometry["paragraph"]
        if row_kind=="full-hit":
            refuse("late-direct-available");record_early("late-direct-available");return
        if row_kind!="mounted-not-full-hit" or geometry!={"field":"viewport-clipped","paragraph":"viewport-clipped"}:
            refuse();record_early("refused");return
        early["step"]="same-last-refs"
        if parts!=last_parts:
            early["same_last_refs"]="changed";refuse();record_early("refused");return
        early["same_last_refs"]="matches"
        early["step"]="old-field-hit"
        if hit(parts[1]):
            early["old_field_hit"]="yes";refuse();record_early("refused");return
        early["old_field_hit"]="no"
        early["step"]="old-paragraph-hit"
        if hit(parts[2]):
            early["old_paragraph_hit"]="yes";refuse();record_early("refused");return
        early["old_paragraph_hit"]="no"
        early["step"]="source-recheck"
        if not current_source():
            early["source_recheck"]="refused";refuse();record_early("refused");return
        early["source_recheck"]="current"
        early["step"]="qualified"
        nav_mark(eligibility="exact-viewport-clip")
        record_early("qualified")
    except Exception as failure:
        # The old outer fail-closed catch still keeps the original direct
        # timeout. Never serialize exception messages, IDs or raw values.
        category=("webdriver-timeout" if isinstance(failure,TimeoutException) else
                  "webdriver-stale-element" if isinstance(failure,StaleElementReferenceException) else
                  "webdriver-no-element" if isinstance(failure,NoSuchElementException) else
                  "webdriver-other" if isinstance(failure,WebDriverException) else
                  "runtime-refused" if isinstance(failure,RuntimeError) else "other-exception")
        try:record_early("exception",category)
        except Exception:pass
        raise
    owner();control=driver.execute_script(NAV_CONTROL_SCRIPT,parts[0],identifier);owner()
    if not isinstance(control,dict) or control.get("kind")!="bound":
        why=control.get("kind") if isinstance(control,dict) else None
        nav_mark(button=why if why in ("missing","ambiguous","identity-refused","dialog-present") else "identity-refused");return
    if set(control)!={"kind","stage","feed","strip","button"}:nav_mark(button="identity-refused");return
    stage,feed,strip,button=(control[k] for k in ("stage","feed","strip","button"))
    def stamp():
        owner();s=driver.execute_script(NAV_STAMP_SCRIPT,stage,feed,strip,button);owner()
        if type(s) is not dict:return {"kind":"identity-refused"}
        if s.get("kind")!="full-hit":return s if set(s)=={"kind"} else {"kind":"identity-refused"}
        local=s.get("local")
        if set(s)!={"kind","outer","local"} or type(s["outer"]) is not list or len(s["outer"])!=4 or type(local) is not list or len(local)!=3 or any(type(n) not in (float,int) or not 0<=n<=100000 for n in local) or local[1]<local[2] or local[2]<=0:
            return {"kind":"identity-refused"}
        return s
    first=stamp()
    if first.get("kind")!="full-hit" or not button.is_enabled() or not hit(button):
        why=first.get("kind")
        nav_mark(button=why if why in ("identity-refused","dialog-present","not-full-hit") else "not-full-hit");return
    live_kind,live_geo,live_parts=nav_row(identifier,feed)
    if live_kind!="mounted-not-full-hit" or live_geo!=geometry or live_parts!=last_parts or hit(live_parts[1]) or hit(live_parts[2]):
        nav_mark(button="full-hit",pre_source="refused");return
    if not current_source():nav_mark(button="full-hit",pre_source="refused");return
    if not no_continuation():nav_mark(button="full-hit",pre_source="current",pre_counts="nonzero");return
    # Same exact current control and geometry, not a later remount or a
    # newly visible alternate direct result. No move or text getter yet.
    second=stamp()
    if second!=first or not hit(button) or not current_source() or not no_continuation():
        nav_mark(button="full-hit",pre_source="refused");return
    nav_mark(button="full-hit",pre_source="current",pre_counts="zero",action="ready")
    try:
        # A real WebDriver click on the already exposed exact product control.
        # No JS click, wheel, keyboard, test scroll or fallback.
        owner()
        if stamp()!=second or not hit(button) or not current_source() or not no_continuation():
            nav_mark(action="refused-before-click");return
        pre_kind,pre_geom,pre_parts=nav_row(identifier,feed)
        if pre_kind!="mounted-not-full-hit" or pre_geom!=geometry or pre_parts!=last_parts or hit(pre_parts[1]) or hit(pre_parts[2]) or stamp()!=second or not current_source() or not no_continuation():
            nav_mark(action="refused-before-click");return
    except Exception:
        nav_mark(action="refused-before-click");return
    try:
        button.click()
        owner();nav_mark(action="returned")
    except Exception:
        nav_mark(action="failed");return
    def stop_post(**values):
        nav_mark(**values)
        # Observed owner, outer viewport, dialog, control or identity loss
        # retires this one action forever. Only local measurement/mount
        # observations of the same feed may continue their bounded wait.
        raise RuntimeError("Latest navigation receipt retired")
    def observe_control(s):
        kind=s.get("kind")
        if kind!="full-hit":
            stop_post(post_source="current",post_control=kind if kind in ("identity-refused","dialog-present","not-full-hit") else "identity-refused",
                      outer="unobserved",motion="unobserved",post_row="changed",field_geometry="unobserved",paragraph_geometry="unobserved")
        if s.get("outer")!=second["outer"]:
            stop_post(post_source="current",post_control="full-hit",outer="changed",motion="unobserved",
                      post_row="changed",field_geometry="unobserved",paragraph_geometry="unobserved")
    def require_post_source():
        if not current_source():
            stop_post(post_source="refused",post_control="unobserved",outer="unobserved",motion="unobserved",
                      post_row="changed",field_geometry="unobserved",paragraph_geometry="unobserved")
    def post_readable():
        require_post_source()
        after=stamp();observe_control(after)
        motion="toward-tail" if after["local"][0]>second["local"][0] else "not-toward-tail"
        kind,geom,parts=nav_row(identifier,feed)
        confirm=stamp();require_post_source();observe_control(confirm)
        if not no_continuation():
            stop_post(post_source="current",post_control="full-hit",outer="stable",motion=motion,post_counts="nonzero",
                      post_row="changed",field_geometry="unobserved",paragraph_geometry="unobserved")
        if kind in ("changed","ambiguous","dialog-present","boolean-contradiction") or any(g in ("identity-refused","inactive-document","dialog-present","viewport-unverified","invalid-geometry") for g in geom.values()):
            stop_post(post_source="current",post_control="full-hit",outer="stable",motion=motion,
                      post_row=kind,field_geometry=geom["field"],paragraph_geometry=geom["paragraph"])
        if confirm["local"]!=after["local"]:
            # A moving local virtualizer is not an outer viewport change.
            # This row sample no longer binds the latest local geometry.
            nav_mark(post_source="current",post_control="full-hit",outer="stable",
                     motion="toward-tail" if confirm["local"][0]>second["local"][0] else "not-toward-tail",
                     post_row="changed",field_geometry="unobserved",paragraph_geometry="unobserved");return None
        counts="zero" if no_continuation() else "nonzero"
        nav_mark(post_source="current",post_control="full-hit",outer="stable",motion=motion,post_row=kind,
                 field_geometry=geom["field"],paragraph_geometry=geom["paragraph"],post_counts=counts)
        if counts!="zero":raise RuntimeError("Latest navigation model continuation refused")
        # Only the same visible owned exact stored denial can now bind fresh
        # virtual row references. A remount before this point is not a read.
        if motion!="toward-tail" or kind!="full-hit":return None
        return parts,confirm
    try:parts,_=wait(post_readable,25)
    except TimeoutException:return
    def exact_same_hit(parts):
        # Every immediate negative observation replaces the last post
        # category; it cannot be mistaken for a later successful read.
        current=post_readable()
        if current is None:return False
        if current[0]!=parts:
            nav_mark(post_row="changed",field_geometry="unobserved",paragraph_geometry="unobserved");return False
        if not hit(parts[1]) or not hit(parts[2]):
            nav_mark(post_row="boolean-contradiction",field_geometry="unobserved",paragraph_geometry="unobserved");return False
        geometry=classify_owned_denial_geometry(parts,identifier)
        if geometry!={"field":"full-hit","paragraph":"full-hit"}:
            nav_mark(post_row="mounted-not-full-hit",field_geometry=geometry["field"],paragraph_geometry=geometry["paragraph"]);return False
        outer=stamp()
        observe_control(outer)
        if outer["local"]!=current[1]["local"]:
            nav_mark(motion="toward-tail" if outer["local"][0]>second["local"][0] else "not-toward-tail",
                     post_row="changed",field_geometry="unobserved",paragraph_geometry="unobserved");return False
        if outer["local"][0]<=second["local"][0]:
            nav_mark(motion="not-toward-tail");return False
        require_post_source()
        if not no_continuation():
            nav_mark(post_counts="nonzero");return False
        return True
    if not exact_same_hit(parts):return
    nav_mark(read_gate="full-hit-current",rendered_read="armed")
    owner();rendered=parts[2].text
    nav_mark(rendered_read="returned")
    owner()
    if not exact_same_hit(parts):return
    if rendered!=DENIED_TOOL_MESSAGE:
        nav_mark(post_row="full-hit-mismatch",visible_exact="no");return
    nav_mark(post_row="full-hit-exact",visible_exact="yes")

def verify_denied_chat(baseline,expected_session,prompt,actual_input):
    # Read the current owned stored transcript only, and bind the sole exact
    # new diagnostic's existing row. The timeline's separate copy is normal.
    def binding():
        owner();state=transcript()
        result,identifier=denied_identity(state,baseline,expected_session,prompt,actual_input)
        if result=="exact":
            need(passed_denied_word_count_trace(state["events"][baseline[1]:],state["msgs"][baseline[0]:],actual_input))
        return result,identifier,state
    def terminal():
        result,identifier,_=binding()
        deny_mark("deny-terminal",terminal=result)
        if result=="invalid":raise RuntimeError("Exact current denial trace refused")
        return identifier if result=="exact" else None
    identifier=wait(terminal,45)
    need(observe_denial_counts("terminal") is True)
    r["direct_boundary"]={k:"unobserved" for k in DIRECT_BOUNDARY_FIELDS}
    r["direct_stale"]=dict(DIRECT_STALE_EMPTY)
    stale_frozen=None
    full_hit_seen=False
    direct_wait_deadline=None
    def stale_mark(**values):
        r["direct_stale"]={**r["direct_stale"],**values};save()
    def direct_mark(**values):
        r["direct_boundary"]={**r["direct_boundary"],**values}
    def direct_failed(boundary,kind,**values):
        direct_mark(failure_boundary=boundary,failure_kind=kind,**values)
    def direct_exception(boundary,failure,**values):
        # Preserve a nested-command or explicit boundary already classified.
        if r["direct_boundary"]["failure_boundary"]==boundary:return
        kind=("webdriver-timeout" if isinstance(failure,TimeoutException) else
              "webdriver-stale-element" if isinstance(failure,StaleElementReferenceException) else
              "webdriver-no-element" if isinstance(failure,NoSuchElementException) else
              "webdriver-other" if isinstance(failure,WebDriverException) else
              "wall-timeout" if isinstance(failure,TimeoutError) else
              "runtime-refused" if isinstance(failure,RuntimeError) else "other-exception")
        direct_failed(boundary,kind,**values)
    last_clipped=None
    first_clip_attempted=False
    def sample_first_clip(parts,frozen):
        nonlocal first_clip_attempted
        if first_clip_attempted or r["direct_boundary"]["wait"]!="entered":return
        first_clip_attempted=True
        initial=dict(r["deny_progress"])
        if initial!=NAV_DIRECT_CLIP:
            direct_mark(first_clip="ineligible");return
        r["direct_passive_initial"]=initial
        # Only this exact existing synthetic latest terminal, no additional
        # task or result. The one historical probe is never action authority.
        def current_source():
            result,current,now=binding()
            return result=="exact" and current==identifier and now==frozen and bool(now["msgs"]) and now["msgs"][-1].get("id")==identifier
        def no_continuation():
            counts=r["deny_counts"]
            return counts.get("before_completed")==4 and counts.get("before_http")==4 and counts.get("terminal_completed_delta")==0 and counts.get("terminal_http_delta")==0 and chat_count()==4 and chat_http_record_count()==4
        passive=passive_current_geometry(parts,identifier,current_source,no_continuation,initial)
        r["direct_passive_geometry"]=passive
        direct_mark(first_clip="verified" if passive["sample"]=="verified" else "refused")
        save()
    def sample_row_parts():
        nonlocal last_clipped,stale_frozen
        last_clipped=None
        owner();result,current,frozen=binding()
        if result!="exact" or current!=identifier or (stale_frozen is not None and frozen!=stale_frozen):
            deny_mark("deny-chat",chat_row="changed",field_geometry="unobserved",paragraph_geometry="unobserved");raise RuntimeError("Current denial message replaced")
        if driver.find_elements(By.CSS_SELECTOR,'dialog[open],[role="dialog"]'):
            deny_mark("deny-chat",chat_row="dialog-present",field_geometry="unobserved",paragraph_geometry="unobserved");return None
        rows=driver.find_elements(By.CSS_SELECTOR,'[data-message-id="'+identifier+'"]')
        if len(rows)>1:
            deny_mark("deny-chat",chat_row="ambiguous",field_geometry="unobserved",paragraph_geometry="unobserved");raise RuntimeError("Ambiguous exact denial row")
        if not rows:deny_mark("deny-chat",chat_row="not-mounted",field_geometry="unobserved",paragraph_geometry="unobserved");return None
        row=rows[0]
        try:return sample_owned_row(row,frozen)
        except StaleElementReferenceException:
            # A mounted candidate became stale before the waiter returned
            # any readable row. Never retain its references or promote its
            # historical geometry. Only the original bounded wait can
            # discard this failed sample; later stale references still fail.
            if r["direct_boundary"]["wait"]!="entered" or full_hit_seen:raise
            last_clipped=None
            seen=r["direct_stale"]["observed"]+1
            stale_mark(observed=seen,disposition="pending")
            deny_mark("deny-chat",chat_row="changed",field_geometry="unobserved",paragraph_geometry="unobserved")
            if seen>DIRECT_STALE_MAX_DISCARDS:
                stale_mark(disposition="limit-refused");raise
            def before_deadline():
                return direct_wait_deadline is not None and time.monotonic()<direct_wait_deadline
            if not before_deadline():
                stale_mark(disposition="deadline-refused");raise
            # Recheck the same exact current synthetic terminal source and
            # local completed/HTTP counts. No stale elements are passed to
            # this check. No read of rendered text, scroll, click or retry
            # here: the existing wait alone may request a fresh sample.
            try:
                owner();kind,current,now=binding()
                exact=(kind=="exact" and current==identifier and now==frozen and bool(now["msgs"]) and now["msgs"][-1].get("id")==identifier)
                if exact and before_deadline():
                    counts=r["deny_counts"]
                    zero=(counts.get("before_completed")==4 and counts.get("before_http")==4 and counts.get("terminal_completed_delta")==0 and counts.get("terminal_http_delta")==0 and chat_count()==4 and chat_http_record_count()==4)
                else:zero=False
            except BaseException:
                # Propagate the actual recheck failure, including the suite
                # wall deadline and nested WebDriver command timeouts.
                stale_mark(disposition="recheck-exception");raise
            if not exact:
                stale_mark(disposition="source-refused");raise
            if not before_deadline():
                stale_mark(disposition="deadline-refused");raise
            if not zero:
                stale_mark(disposition="continuation-refused");raise
            stale_frozen=frozen
            stale_mark(discarded=seen,disposition="discarded-current")
            return None
    def sample_owned_row(row,frozen):
        nonlocal last_clipped,full_hit_seen
        if row.get_dom_attribute("data-message-id")!=identifier or row.get_dom_attribute("data-index") is None:
            deny_mark("deny-chat",chat_row="changed",field_geometry="unobserved",paragraph_geometry="unobserved");raise RuntimeError("Exact message row identity changed")
        fields=row.find_elements(By.CSS_SELECTOR,'.prose')
        if len(fields)>1:
            deny_mark("deny-chat",chat_row="ambiguous",field_geometry="unobserved",paragraph_geometry="unobserved");raise RuntimeError("Ambiguous exact denial text field")
        if not fields or not row.is_displayed() or not fields[0].is_displayed():
            deny_mark("deny-chat",chat_row="mounted-hidden",field_geometry="unobserved",paragraph_geometry="unobserved");return None
        field=fields[0]
        children=field.find_elements(By.XPATH,"./*")
        if len(children)!=1 or children[0].tag_name!="p":
            deny_mark("deny-chat",chat_row="ambiguous",field_geometry="unobserved",paragraph_geometry="unobserved");raise RuntimeError("Expected sole ordinary diagnostic paragraph")
        paragraph=children[0]
        parts=(row,field,paragraph)
        geometry=classify_owned_denial_geometry(parts,identifier)
        if geometry["field"]!="full-hit" or geometry["paragraph"]!="full-hit":
            deny_mark("deny-chat",chat_row="mounted-not-full-hit",field_geometry=geometry["field"],paragraph_geometry=geometry["paragraph"])
            if geometry=={"field":"viewport-clipped","paragraph":"viewport-clipped"}:
                last_clipped=parts
                sample_first_clip(parts,frozen)
            return None
        # A full-hit geometry observation ends stale discard even before
        # the older independent hit checks have returned.
        full_hit_seen=True
        # Preserve the older full-hit boolean checks independently. A
        # contradictory later sample has no readable receipt.
        if not paragraph.is_displayed() or not hit(field) or not hit(paragraph):
            deny_mark("deny-chat",chat_row="boolean-contradiction",field_geometry="unobserved",paragraph_geometry="unobserved");return None
        deny_mark("deny-chat",chat_row="full-hit",field_geometry="full-hit",paragraph_geometry="full-hit")
        return parts
    def row_parts():
        # A nested WebDriver command timeout is not expiration of the
        # original direct row wait and must never authorize navigation.
        try:return sample_row_parts()
        except TimeoutException:
            d=r["direct_boundary"]
            if d["wait"]=="entered":
                direct_failed("direct-wait","nested-command-timeout",wait="nested-command-timeout")
            elif d["immediate_row"]=="entered":
                direct_failed("immediate-row","nested-command-timeout",immediate_row="exception")
            elif d["post_row"]=="entered":
                direct_failed("post-row","nested-command-timeout",post_row="exception")
            raise RuntimeError("Direct row sample unavailable") from None
    direct_mark(wait="entered")
    direct_wait_deadline=time.monotonic()+45
    try:
        parts=wait(row_parts,45)
    except TimeoutException:
        direct_failed("direct-wait","wait-expired",wait="expired")
        # Direct-only lane: this is a local typed refusal, not an early
        # navigation preflight. No app/owner/binding/count/geometry query,
        # no historical sample reused, and no action after timeout.
        try:
            r["navigation_initial"]=dict(r["deny_progress"])
            r["direct_only_navigation_refusal"]=("prior-passive-observation-not-current"
                if r["direct_boundary"]["first_clip"] in ("verified","refused") else "direct-only-no-current-passive-sample")
            nav_mark(eligibility="other-refused")
        except TimeoutError:raise  # never consume the original SIGALRM deadline
        except Exception:pass  # fail closed; keep the original direct timeout
        raise
    except BaseException as failure:
        direct_exception("direct-wait",failure,wait="exception")
        raise
    direct_mark(wait="returned")
    direct_mark(immediate_row="entered")
    try:current=row_parts()
    except BaseException as failure:
        direct_exception("immediate-row",failure,immediate_row="exception");raise
    if current is None:
        # row_parts already recorded its exact latest refused category.
        direct_failed("immediate-row","explicit-refused",immediate_row="ineligible")
        raise RuntimeError("Denial row ineligible before rendered receipt")
    if current!=parts:
        direct_failed("immediate-row","explicit-refused",immediate_row="different")
        deny_mark("deny-chat",chat_row="changed",field_geometry="unobserved",paragraph_geometry="unobserved");raise RuntimeError("Denial row changed before rendered receipt")
    direct_mark(immediate_row="same",old_hit="entered")
    try:
        if not hit(parts[1]) or not hit(parts[2]):
            direct_failed("old-hit","explicit-refused",old_hit="contradiction")
            deny_mark("deny-chat",chat_row="boolean-contradiction",field_geometry="unobserved",paragraph_geometry="unobserved");raise RuntimeError("Denial row old hit disagreed before rendered receipt")
    except BaseException as failure:
        direct_exception("old-hit",failure,old_hit="exception");raise
    direct_mark(old_hit="passed",strict_pre_read="entered")
    # Reconfirm strict same owned hit before the sole rendered getter.
    # A late clip/hit failure keeps the exact category, not an old success.
    try:pre_read=classify_owned_denial_geometry(parts,identifier)
    except BaseException as failure:
        direct_exception("strict-pre-read",failure,strict_pre_read="exception");raise
    if pre_read!={"field":"full-hit","paragraph":"full-hit"}:
        direct_failed("strict-pre-read","explicit-refused",strict_pre_read="ineligible")
        deny_mark("deny-chat",chat_row="mounted-not-full-hit",field_geometry=pre_read["field"],paragraph_geometry=pre_read["paragraph"])
        raise RuntimeError("Denial geometry became ineligible before rendered receipt")
    direct_mark(strict_pre_read="full-hit",getter="armed")
    deny_mark("deny-chat",rendered_read="armed")
    try:owner();rendered=parts[2].text
    except BaseException as failure:
        direct_exception("getter",failure,getter="exception");raise
    direct_mark(getter="returned")
    deny_mark("deny-chat",rendered_read="returned")
    direct_mark(post_row="entered")
    try:owner();after=row_parts()
    except BaseException as failure:
        direct_exception("post-row",failure,post_row="exception");raise
    if after is None:
        # The actual getter returned, but the last classified geometry
        # failed. Retain that category and never certify visible success.
        direct_failed("post-row","explicit-refused",post_row="ineligible")
        raise RuntimeError("Denial row ineligible after rendered receipt")
    if after!=parts:
        direct_failed("post-row","explicit-refused",post_row="different")
        deny_mark("deny-chat",chat_row="changed",field_geometry="unobserved",paragraph_geometry="unobserved");raise RuntimeError("Denial row changed after rendered receipt")
    direct_mark(post_row="same",post_validation="entered")
    try:
        if not hit(parts[1]) or not hit(parts[2]):
            direct_failed("post-validation","explicit-refused",post_validation="contradiction")
            deny_mark("deny-chat",chat_row="boolean-contradiction",field_geometry="unobserved",paragraph_geometry="unobserved");raise RuntimeError("Denial row old hit disagreed after rendered receipt")
        if rendered!=DENIED_TOOL_MESSAGE:
            direct_failed("post-validation","explicit-refused",post_validation="mismatch")
            deny_mark("deny-chat",chat_row="full-hit-mismatch");raise RuntimeError("Rendered denial differs from fixed message")
        result,latest,state=binding()
        if not (result=="exact" and latest==identifier and passed_denied_word_count_trace(state["events"][baseline[1]:],state["msgs"][baseline[0]:],actual_input)):
            direct_failed("post-validation","explicit-refused",post_validation="source-refused")
            need(False)
    except BaseException as failure:
        direct_exception("post-validation",failure,post_validation="exception");raise
    direct_mark(post_validation="passed")
    deny_mark("deny-chat",chat_row="full-hit-exact")
    r["navigation_initial"]=dict(r["deny_progress"])
    nav_mark(eligibility="direct-passed" if r["navigation_initial"]=={**DENY_PHASE_POSITIVE,"after_deny_http":"unobserved"} else "other-refused")
    return state

def failure_state():
    # Emit only fixed labels, counts and booleans. Do not include model replies,
    # error messages, task text, markup, endpoint values or raw service logs.
    if not attempt:
        return {}
    info={"stage":attempt["stage"],"elapsed_s":round(time.monotonic()-attempt["started"],1)}
    try:
        info["chat_200_since_submit"]=max(0,chat_count()-attempt["chats"])
        with (private/"ollama.log").open("rb") as src:
            src.seek(0,2); src.seek(max(0,src.tell()-65536))
            tail=src.read(65536).decode(errors="replace")
        info["provider_has_loaded_runner"]=bool(re.search(r"llama runner started|runner started in",tail,re.I))
        info["provider_has_chat_http_error"]=bool(re.search(r'\|\s*[45]\d\d\s*\|[^\n]+\bPOST\s+"/api/chat"',tail))
    except (OSError,ValueError):
        info["provider_diagnostics_unavailable"]=True
    if driver is not None:
        try:
            t=transcript()
            msgs=t["msgs"][attempt["msgs"]:]
            events=t["events"][attempt["events"]:]
            finals=[str(m.get("content","")) for m in msgs if m.get("role")=="assistant"]
            info.update(user_message_recorded=any(m.get("role")=="user" for m in msgs),
                        assistant_messages=len(finals),
                        event_counts={k:sum(e.get("type")==k for e in events)
                                      for k in ("status_change","final_answer","error","tool_call","tool_result")})
            pat=attempt.get("pattern")
            if pat is not None:
                if attempt.get("count_report"):
                    matches = [plain_count_reply(m) for m in finals]
                    matches = [m for m in matches if re.search(pat,m,re.I)]
                    info["matching_reply_in_visible_ui"] = any(count_reply_visible(m) for m in matches)
                else:
                    matches=[m.strip() for m in finals if re.search(pat,m,re.I)]
                    body=driver.find_element(By.TAG_NAME,"body").text
                    info["matching_reply_in_visible_ui"]=any(m in body for m in matches)
                info["expected_format_in_transcript"]=bool(matches)
            if attempt.get("count_report"):
                replies=driver.find_elements(By.CSS_SELECTOR, "[data-index] .prose")
                latest=replies[-1].text if replies and replies[-1].is_displayed() else None
                info.update(word_count_reply_evidence(finals,latest,attempt.get("expected_word_count_text")))
            if attempt["stage"] in ("allow-once", "deny"):
                owner();dialogs = driver.find_elements(By.CSS_SELECTOR, '[role="dialog"][aria-modal="true"]')
                info.update(word_count_evidence(events, any(dialog.is_displayed() for dialog in dialogs)))
                info.update(word_count_phase_evidence(events, attempt.get("expected_word_count_text")))
                for flag in ("approval_dialog_observed", "approval_preview_observed", "approval_preview_matches_fixture", "approval_preview_matches_proposal", "approval_click_completed"):
                    info[flag] = bool(attempt.get(flag))
            if attempt["stage"]=="direct-answer":
                info["expected_number_present_in_reply"]=any(
                    re.search(r"\b(?:42|forty[\s-]+two)\b",m,re.I) is not None for m in finals)
        except Exception:
            info["webview_diagnostics_unavailable"]=True
    return info

try:
    if {name for _,name in socket.if_nameindex()}!={"lo"}:raise RuntimeError("Only loopback networking allowed")
    need(pathlib.Path.home()==private/"home")
    def deadline(*_):raise TimeoutError("Daily suite wall deadline")
    signal.signal(signal.SIGALRM,deadline);signal.alarm(720)
    wm=server(["openbox","--sm-disable"],"openbox.log")
    for _ in range(80):
        info=subprocess.check_output(["xprop","-root","_NET_SUPPORTING_WM_CHECK"],text=True,timeout=5)
        if re.search(r"window id # 0x[1-9a-fA-F][0-9a-fA-F]*",info):break
        if wm.poll() is not None:raise RuntimeError("Owned window manager unavailable")
        time.sleep(.25)
    else:raise RuntimeError("Owned window manager deadline")
    ollama=server([str(w/"runtime/bin/ollama"),"serve"],"ollama.log")
    ready("Ollama",ollama,"/api/version",11434)
    origin="tauri://localhost"
    preflight=urllib.request.Request("http://127.0.0.1:11434/api/chat", method="OPTIONS",
        headers={"Origin":origin,"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"content-type"})
    with urllib.request.urlopen(preflight, timeout=4) as resp:
        if not 200 <= resp.status < 300 or resp.headers.get("Access-Control-Allow-Origin") != origin:
            raise RuntimeError("Local Ollama does not allow the packaged Linux origin")
    check("real Ollama server accepts exact Tauri origin preflight; no inference performed")
    tag=next((x for x in local("/api/tags")["models"] if x["name"]=="qwen2.5:1.5b" and x["digest"]==digest), None)
    if tag is None:
        raise RuntimeError("Exact installed model digest not found")
    r["provider"]={"ollama":local("/api/version")["version"], "model":tag["name"], "digest":digest}
    check("pinned real Qwen model loaded from a temporary local model store; no cloud provider")
    wd=server(["WebKitWebDriver", "--port=4445", "--host=127.0.0.1"], "webdriver.log")
    ready("WebKitWebDriver", wd, "/status", 4445)
    options=ArgOptions()
    # Exact mapping used by Tauri 2's Linux WebDriver adapter; no browser binary substituted.
    options.set_capability("webkitgtk:browserOptions", {"binary": str(binary), "args":[]})
    driver=webdriver.Remote(command_executor="http://127.0.0.1:4445", options=options)
    handle=driver.current_window_handle;session=driver.session_id
    pid,birth=wait(foreground,25);owner()
    r["owner_verified"]=True
    check("mapped native Manus window owned by the installed executable on isolated X display")
    press(btn("Skip Setup"));press(btn("Application settings"));press(btn("AI Models"));press(btn("Find Ollama models"))
    select=visible("//select[@aria-label='Choose a local Ollama model']")
    need(hit(select) and select.is_enabled());Select(select).select_by_visible_text("qwen2.5:1.5b");owner()
    style_element=visible("//select[@aria-label='Local response style']")
    need(hit(style_element) and style_element.is_enabled());style=Select(style_element);style.select_by_value("0");owner()
    wait(lambda: style.first_selected_option.get_attribute("value")=="0")
    r["selected_local_response_style"]="Repeatable (temperature 0)"
    visible("//*[normalize-space(text())='Ollama is reachable and lists model tag qwen2.5:1.5b. No inference was run; on-device execution was not verified.']")
    if chat_count()!=0:raise RuntimeError("Discovery triggered generation")
    check("keyless model discovery, selection, availability and explicit Repeatable style checked through native UI")
    press(btn("Back to workspace"))
    if suite == "core":
        direct=submit("/text What is six times seven? Answer with only the number.", "direct-answer")
        result(direct,r'^\s*42[.!]?\s*$')
        wait(lambda: chat_count()>=1)
        check("real local inference produced visible correct answer 42")
        suffix="Use exactly one Action and JSON Action Input first. Wait for the actual tool observation before the Final Answer."
        allow_text = "copper hummingbird flies over seven green hills."
        baseline=submit("Use Utility.wordCount on this text: " + allow_text + " " + suffix, "allow-once")
        action(baseline, True, allow_text)
        result(baseline, WORD_COUNT_FINAL, count_report=True)
        events=transcript()["events"][baseline[1]:]
        if not passed_word_count_trace(events, allow_text):
            raise RuntimeError("Expected one approved word-count call, exact result 7, and one subsequent final answer")
        wait(lambda: chat_count()>=3)
        check("one-time approval, exactly one real tool result 7, and visible model report of 7")
        deny_text = "silver fox crosses river."
        deny_prompt="Use Utility.wordCount to count the words in: " + deny_text + " " + suffix
        before_deny=transcript();deny_session=before_deny.get("session")
        need(before_deny.get("view")=="workspace" and before_deny.get("session_unique") is True and type(deny_session) is str and 1<=len(deny_session)<=128)
        r["deny_progress"]={k:"unobserved" for k in DENY_PHASE_FIELDS}
        r["deny_counts"]={k:None for k in DENY_COUNT_KEYS}
        r["navigation_progress"]={k:"unobserved" for k in NAV_FIELDS}
        r["navigation_progress"]["eligibility"]="not-run";save()
        denied=submit(deny_prompt,"deny")
        after_submit=transcript()
        need(denied==(len(before_deny["msgs"]),len(before_deny["events"])) and after_submit.get("session")==deny_session and after_submit.get("view")=="workspace" and after_submit.get("session_unique") is True)
        deny_mark("deny-proposal",submitted="yes")
        denied_input = action(denied, False, deny_text, reject_unexpected_input=True)
        denied_snapshot = verify_denied_chat(denied,deny_session,deny_prompt,denied_input)
        de = denied_snapshot["events"][denied[1]:]
        if not passed_denied_word_count_trace(de, denied_snapshot["msgs"][denied[0]:], denied_input):
            raise RuntimeError("Expected precisely one denied proposal, no success, and a visible truthful terminal denial")
        fidelity = denied_input == deny_text
        r["deny_evidence"] = {
            "case": "exact-fixture-denied" if fidelity else "unexpected-argument-denied",
            "input_fidelity": fidelity,
            "visible_input_matches_live_proposal": bool(attempt["approval_preview_matches_proposal"]),
            "deny_click_completed": bool(attempt["approval_click_completed"]),
            "successful_tool_results": sum(event.get("type") == "tool_result" and event.get("success") is True for event in de),
            "truthful_terminal_denial": True,
            "completed_chats_before_denial": attempt["completed_chats_before_denial"],
            "chat_http_records_before_denial": attempt["chat_http_records_before_denial"],
        }
        check("fresh exact-input prompt; denial prevented the result and stopped the task" if fidelity
              else "unexpected input rejected using Deny; no execution or final answer (input fidelity not verified)")
    elif suite=="cancel":
        stop_text="silver otter counts blue pebbles."
        prompt="Use Utility.wordCount to count the words in: "+stop_text+" Use exactly one Action and JSON Action Input first. Wait for the actual tool observation before the Final Answer."
        baseline=submit(prompt,"stop")
        actual=action(baseline,False,stop_text,stop=True);need(actual==stop_text)
        def stopped():
            owner()
            if any(e.is_displayed() for e in driver.find_elements(By.CSS_SELECTOR,'[role="dialog"][aria-modal="true"]')):return False
            current=transcript();events=current["events"][baseline[1]:];messages=current["msgs"][baseline[0]:]
            queue=driver.execute_script("""return JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks||[]""")
            owner();return cancel_trace(events,messages,queue,prompt,stop_text)
        wait(stopped,45)
        queue=visible("//*[@aria-label='Run details']//section[.//*[normalize-space(text())='Task Queue']]//*[normalize-space(text())='cancelled']")
        graph=visible("//*[@aria-label='Agent coordination']//*[@data-coordination-agent='@orchestrator']//*[normalize-space(text())='cancelled']")
        need(hit(queue) and hit(graph) and not driver.find_elements(By.CSS_SELECTOR,'[data-coordination-activity]'))
        need(stopped() and chat_count()==1 and chat_http_record_count()==1)
        r["cancel_evidence"]={"exact_proposal":True,"visible_preview":attempt["approval_preview_matches_fixture"],"stop_clicked":attempt["approval_click_completed"],
          "no_result_or_final":True,"queue_cancelled":True,"graph_cancelled":True,"no_coordination_activity":True}
        check("genuine one-proposal Stop task cancelled without tool execution or model continuation")
    else:
        from linux_qwen_team import run_team_smoke
        cases_path = private / "team-cases.json"
        team_ok = run_team_smoke(cases_path, r, driver, submit, transcript, chat_count, wait)
        team_result = json.loads(cases_path.read_text())
        r["cases"] = team_result["cases"]
        if not team_ok:
            r["team_case_failure_type"] = team_result.get("failure_type", "Unknown")
    r["stage"]="native-close"; save(); attempt.clear()
    owner();driver.quit();driver=None;cleanup_mark("driver_quit","yes")
    exit_status=owned_exit(pid,birth,15);cleanup_mark("owned_app_exit",exit_status)
    need(exit_status=="absent")
    r["completed_local_chat_requests"]=chat_count()
    r["completed_http_chat_records"]=chat_http_record_count()
    check("closing the isolated session terminated the native application")
    if suite == "core":
        after = r["completed_local_chat_requests"] - r["deny_evidence"]["completed_chats_before_denial"]
        records_after = chat_http_record_count() - r["deny_evidence"]["chat_http_records_before_denial"]
        r["deny_evidence"]["completed_local_chats_after_denial"] = after
        r["deny_evidence"]["chat_http_records_after_denial"] = records_after
        deny_count_mark(closed_completed_delta=after,closed_http_delta=records_after)
        deny_mark("deny-http",after_deny_http="yes" if after==0 and records_after==0 else "no")
        if after != 0 or records_after != 0:
            raise RuntimeError("Additional local model HTTP record after denial")
        check("no additional completed or failed local model HTTP request record after denial")
    if suite=="cancel" and (chat_count()!=1 or chat_http_record_count()!=1):raise RuntimeError("Extra model HTTP record after Stop")
    r["stage"]="native-close";r["status"]="passed" if team_ok else "failed"
except BaseException as e:
    r["status"]="failed"
    # No screens, prompts, application files, credentials or model payloads in the evidence artifact.
    r["failure_type"]=type(e).__name__
    r["failed_after"]=r["checks"][-1] if r["checks"] else "preparation"
    if attempt:
        r["runtime_diagnostics"]=failure_state()
        print("SANITIZED RUNTIME:",json.dumps(r["runtime_diagnostics"],sort_keys=True),flush=True)
    print("FAIL after:",r["failed_after"],type(e).__name__,flush=True)
    raise
finally:
    signal.alarm(0)
    if driver is not None:
        try:driver.quit();cleanup_mark("driver_quit","yes")
        except Exception:cleanup_mark("driver_quit","no")
    if pid is not None and r["cleanup_phase"]["owned_app_exit"]!="absent":
        cleanup_mark("owned_app_exit",owned_exit(pid,birth,15))
    services=True
    for p in reversed(processes):
        try:
            if p.poll() is None:
                p.terminate()
                try:p.wait(5)
                except subprocess.TimeoutExpired:p.kill();p.wait(5)
            services=services and p.poll() is not None
        except Exception:services=False
    cleanup_mark("services_stopped","yes" if services else "no")
    if r.get("deny_progress",{}).get("decision")=="returned" and services and r["cleanup_phase"]["owned_app_exit"]=="absent":
        # A failed visibility fixture can still report final aggregate HTTP
        # counts after the exact owned app/service have exited, without
        # transforming a partial denial into a pass.
        try:
            unchanged=observe_denial_counts("closed")
            if unchanged is not None:deny_mark(after_deny_http="yes" if unchanged else "no")
        except Exception:pass
    log_cleanup=True
    for h in logs:
        try:h.close()
        except Exception:log_cleanup=False
    cleanup_mark("logs_closed","yes" if log_cleanup else "no")
    phase=r["cleanup_phase"]
    clean=phase=={"driver_quit":"yes","owned_app_exit":"absent","services_stopped":"yes","logs_closed":"yes"}
    r["cleanup_verified"]=clean
    if not clean:r["status"]="failed";team_ok=False
    save()

if not team_ok:
    raise SystemExit(1)
