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

from daily_qwen_evidence import cancel_trace
from selenium import webdriver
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
r.update(status="running", method="packaged Tauri + WebKitGTK; real local Ollama; private Xvfb/DBus and loopback-only network")
processes, logs, driver = [], [], None
attempt = {}
pid=None; birth=None; handle=None; session=None

def save():
    report_path.write_text(json.dumps(r, indent=2) + "\n")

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

def press(e):
    owner();need(e.is_enabled() and hit(e));e.click();owner()

def transcript():
    owner();value=driver.execute_script("""
      const s=JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state?.currentSessionId;
      const t=JSON.parse(localStorage.getItem('manus-transcript-store') || '{}').state;
      return {msgs:t?.messagesBySession?.[s] || [],events:t?.eventsBySession?.[s] || []};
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
    attempt["expected_word_count_text"] = expected_text
    attempt["approval_dialog_observed"] = False
    attempt["approval_preview_observed"] = False
    attempt["approval_preview_matches_fixture"] = False
    attempt["approval_preview_matches_proposal"] = False
    attempt["approval_click_completed"] = False

    def first_matching_proposal():
        owner();dialogs = driver.find_elements(By.CSS_SELECTOR, '[role="dialog"][aria-modal="true"]')
        dialogs = [candidate for candidate in dialogs if candidate.is_displayed()]
        if len(dialogs) > 1:
            raise RuntimeError("Ambiguous approval dialogs; nothing was clicked")
        dialog = dialogs[0] if dialogs else None
        if dialog is not None:
            attempt["approval_dialog_observed"] = True
        events = transcript()["events"][baseline[1]:]
        if any(e.get("type") == "tool_result" for e in events):
            raise RuntimeError("A tool result or failure preceded the requested approval; no approval was clicked")
        if any(e.get("type") in ("error", "final_answer") for e in events):
            raise RuntimeError("Task ended before offering the required word-count approval")
        calls = [event for event in events if event.get("type") == "tool_call"]
        actual = word_count_input(calls[0]) if calls else None
        if len(calls) > 1 or (calls and (actual is None or (actual != expected_text and not reject_unexpected_input))):
            raise RuntimeError("Unexpected tool or argument before approval; nothing was approved")
        if dialog is None or not calls:
            return None
        if (dialog.get_attribute("aria-labelledby") != "permission-required-title" or
            dialog.find_element(By.TAG_NAME, "strong").text != "Execute tool Utility.wordCount"):
            raise RuntimeError("Unexpected approval dialog; nothing was approved")
        previews = dialog.find_elements(By.CSS_SELECTOR, 'pre[aria-label="Exact utility input"]')
        attempt["approval_preview_observed"] = len(previews) == 1 and previews[0].is_displayed() and hit(previews[0])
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
        if not attempt["approval_preview_matches_proposal"]:
            raise RuntimeError("Visible utility input differs from the exact live proposal; nothing was approved")
        return dialog, actual

    dialog, actual = wait(first_matching_proposal, 125)
    if not allow:
        wait(lambda: chat_count() > attempt["chats"], 15)
        time.sleep(.5)
        attempt["completed_chats_before_denial"] = chat_count()
        attempt["chat_http_records_before_denial"] = chat_http_record_count()
    label = "Stop task" if stop else ("Allow once" if allow else "Deny")
    owner();current,again=first_matching_proposal();need(current==dialog and again==actual)
    press(dialog.find_element(By.XPATH, f".//button[span[normalize-space(.)='{label}']]"))
    attempt["approval_click_completed"] = True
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
        denied=submit("Use Utility.wordCount to count the words in: " + deny_text + " " + suffix, "deny")
        denied_input = action(denied, False, deny_text, reject_unexpected_input=True)
        visible("//*[normalize-space(text())='%s']" % DENIED_TOOL_MESSAGE,45)
        denied_snapshot = transcript()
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
    owner();driver.quit(); driver=None
    wait(lambda:not pathlib.Path(f"/proc/{pid}").exists(),15)
    r["completed_local_chat_requests"]=chat_count()
    r["completed_http_chat_records"]=chat_http_record_count()
    check("closing the isolated session terminated the native application")
    if suite == "core":
        after = r["completed_local_chat_requests"] - r["deny_evidence"]["completed_chats_before_denial"]
        records_after = chat_http_record_count() - r["deny_evidence"]["chat_http_records_before_denial"]
        r["deny_evidence"]["completed_local_chats_after_denial"] = after
        r["deny_evidence"]["chat_http_records_after_denial"] = records_after
        if after != 0 or records_after != 0:
            raise RuntimeError("Additional local model HTTP record after denial")
        check("no additional completed or failed local model HTTP request record after denial")
    if suite=="cancel" and (chat_count()!=1 or chat_http_record_count()!=1):raise RuntimeError("Extra model HTTP record after Stop")
    r["status"]="passed" if team_ok else "failed"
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
    signal.alarm(0);clean=True
    if driver is not None:
        try:driver.quit()
        except Exception:clean=False
    if pid is not None:clean=clean and not pathlib.Path(f"/proc/{pid}").exists()
    for p in reversed(processes):
        try:
            if p.poll() is None:
                p.terminate()
                try:p.wait(5)
                except subprocess.TimeoutExpired:p.kill();p.wait(5)
            clean=clean and p.poll() is not None
        except Exception:clean=False
    for h in logs:
        try:h.close()
        except Exception:clean=False
    r["cleanup_verified"]=clean
    if not clean:r["status"]="failed";team_ok=False
    save()

if not team_ok:
    raise SystemExit(1)
