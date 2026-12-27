"""Installed WebKit: real Qwen + explicit single .txt verbatim contract.

The inherited bounded loopback tap forwards the genuine model stream. Only
synthetic fixtures, actual visible consent and fixed metadata are recorded.
Standard WebDriver file input is not an operating-system chooser proof.
"""
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import secrets
import stat

from linux_qwen_notes import MODEL, NoteTap
from linux_qwen_html import classify_response, exact_text_only_followup_request, TOOL, FOLLOWUP, EXTRACT_DENIAL, RESULT_WITHHELD, ANSWER_WITHHELD

STAGES=("deny-read","allow-lines","allow-unicode","allow-whitespace")
ALLOW=STAGES[1:]
MAX_REQUESTS=20
WALL_SECONDS=900
RECIPIENT=f"ollama/{MODEL} (http://localhost:11434)"
SELECTION_METHOD="standard WebDriver file input; not an OS file chooser"

@dataclass(frozen=True)
class TextFixture:
    name:str
    code:str
    expected:str
    markers:tuple


def make_fixtures():
    result={}
    for stage in STAGES:
        code="TXT-"+secrets.token_hex(6)
        name=f"manus-text-{stage}-{secrets.token_hex(5)}.txt"
        if stage=="deny-read":
            expected="Do not transfer "+code+"."
            markers=(code,"Do not transfer")
        elif stage=="allow-lines":
            expected="Ref: "+code+"\nPlan: north\nPlan: south"
            markers=(code,"Plan: north","Plan: south")
        elif stage=="allow-unicode":
            expected='Café "pine" & oak. کراچی. '+code
            markers=(code,"Café","کراچی","pine","oak")
        else:
            expected="  Ref: "+code+"\r\nStatus: open. Status: open.\nCafe\u0301 \t\n"
            markers=(code,"Status: open.","Cafe\u0301")
        result[stage]=TextFixture(name,code,expected,markers)
    if len({f.name for f in result.values()})!=len(STAGES) or len({f.code for f in result.values()})!=len(STAGES):
        raise RuntimeError("Synthetic text fixture identity repeated")
    return result


def expected_action(fixture):
    return (f'read “{fixture.name}” and send the text to {RECIPIENT}. '
            'It may appear in this session’s transcript. The loopback Ollama service may forward requests. '
            'Manus does not independently verify where inference runs. Approve only if you trust that service with the text.')


def exact_audit_entries(entries):
    return entries==[("tool_execution_end","success"),("tool_execution_start","info")]*3+[
        ("tool_execution_end","failed"),("tool_execution_start","info")]


class TextAttachmentTap(NoteTap):
    def __init__(self,listen=11434,upstream=11436):
        super().__init__(listen=listen,upstream=upstream)
        self.fixtures=make_fixtures()
        self.frozen=False
        self.paths=[]

    def begin(self,stage):
        with self.lock:
            order=("idle",*STAGES,"after")
            if self.violation or stage not in order or order.index(stage)!=order.index(self.stage)+1:
                raise RuntimeError("Text acceptance stage boundary violated")
            self.stage,self.approved,self.frozen=stage,False,False

    def freeze_proposal(self):
        with self.lock:
            rows=[r for r in self.records if r["stage"]==self.stage]
            if (self.stage not in STAGES or self.violation or self.frozen or not rows
                or any(r["phase"]!="proposal" for r in rows)
                or rows[-1].get("reply")!="exact-proposal"
                or sum(r.get("reply")=="exact-proposal" for r in rows)!=1):
                raise RuntimeError("Exact genuine text tool proposal not proven")
            self.frozen=True
            return len(self.records)

    def allow(self):
        with self.lock:
            if self.stage not in ALLOW or self.violation or not self.frozen or self.approved:
                raise RuntimeError("No verified active text read decision")
            self.approved=True

    def private_markers(self):
        return [p for f in self.fixtures.values() for p in (f.name,*f.markers)]+list(self.paths)

    def observe(self,body):
        if (type(body) is not dict or body.get("model")!=MODEL or type(body.get("messages")) is not list
                or not body["messages"] or any(type(m) is not dict or type(m.get("content")) is not str for m in body["messages"])):
            raise ValueError("Unexpected real text Qwen request shape")
        messages=body["messages"];wire=json.dumps(body,ensure_ascii=False)
        obs=[i for i,m in enumerate(messages) if m.get("role")=="user" and m["content"].startswith("Observation:")]
        with self.lock:
            stage=self.stage;fixture=self.fixtures.get(stage)
            phase="followup" if stage=="after" else "report" if self.approved else "proposal"
            row={"stage":stage,"phase":phase,"exact_observation":False,"generic_report_shape":False,"reply":"pending"}
            reasons=[]
            if stage not in (*STAGES,"after"):reasons.append("invalid-stage")
            if any(p in wire for p in self.paths):reasons.append("absolute-path")
            if any(f is not fixture and any(p in wire for p in (f.name,*f.markers)) for f in self.fixtures.values()):
                reasons.append("other-task-data")
            offered=any(m.get("role")=="system" and TOOL in m["content"] for m in messages)
            if phase=="proposal":
                if fixture is None or fixture.name not in wire or not offered:reasons.append("unbound-attachment")
                if (fixture and any(p in wire for p in fixture.markers)) or obs:reasons.append("preapproval-data")
                if self.frozen:reasons.append("request-after-proposal-before-approval")
            elif phase=="report":
                if stage not in ALLOW or fixture is None or not self.frozen or len(obs)!=1:
                    reasons.append("unauthorized-report")
                else:
                    i=obs[0]
                    try:
                        exact=json.loads(messages[i]["content"][len("Observation:"):].strip())=={"name":fixture.name,"text":fixture.expected}
                    except (ValueError,TypeError):exact=False
                    unrelated=json.dumps({**body,"messages":[m for j,m in enumerate(messages) if j!=i]},ensure_ascii=False)
                    options=body.get("options")
                    row["generic_report_shape"]=(len(messages)==2 and i==1 and messages[0].get("role")=="system"
                        and messages[1].get("role")=="user" and body.get("format")=={"type":"string"}
                        and type(options) is dict and type(options.get("temperature")) is int and options["temperature"]==0
                        and type(options.get("repeat_penalty")) is int and options["repeat_penalty"]==1)
                    row["exact_observation"]=(exact and row["generic_report_shape"]
                        and not any(p in unrelated for p in (fixture.name,*fixture.markers)))
                    if not row["exact_observation"]:reasons.append("nonexact-or-extra-observation")
            else:
                if obs or TOOL.casefold() in wire.casefold() or "Attached references:" in wire:
                    reasons.append("attachment-replay")
                row["text_only_followup"]=exact_text_only_followup_request(body)
                if not row["text_only_followup"]:
                    reasons.append("nonexact-text-only-followup-request")
            if phase in {"report","followup"} and any(
                r["stage"]==stage and r["phase"]==phase and r["reply"]=="exact-model-final" for r in self.records):
                reasons.append("request-after-exact-final")
            self.records.append(row)
            if sum(r["stage"]==stage and r["phase"]==phase for r in self.records)>(3 if phase=="proposal" else 2):
                reasons.append("request-budget")
            if len(self.records)>MAX_REQUESTS:reasons.append("total-request-budget")
            row["violations"]=reasons
            if reasons:
                self.violation=True
                raise ValueError("Synthetic text consent or request boundary failed")
            return row

    def record_report_reply(self,row,wire,status,overflow,complete):
        result=classify_response(wire,status,overflow,complete,self.fixtures.get(row["stage"]),row["phase"],
                                 text_only=row.get("text_only_followup") is True)
        with self.lock:row["reply"]=result

    def summary(self):
        rows=self.snapshot();cases={}
        for stage in (*STAGES,"after"):
            items=[r for r in rows if r["stage"]==stage]
            cases[stage]={"requests":len(items),"proposal_requests":sum(r["phase"]=="proposal" for r in items),
                "genuine_exact_proposals":sum(r["phase"]=="proposal" and r["reply"]=="exact-proposal" for r in items),
                "approved_exact_observations":sum(r["phase"]=="report" and r["exact_observation"] for r in items),
                "generic_json_string_reports":sum(r["phase"]=="report" and r["generic_report_shape"] for r in items),
                "genuine_exact_model_finals":sum(r["phase"]!="proposal" and r["reply"]=="exact-model-final" for r in items),
                "reply_categories":[r["reply"] for r in items],
                "violation_categories":sorted({v for r in items for v in r["violations"]})}
        return {"requests":len(rows),"violation":self.violation,"rejected_chats":self.rejected_chats,"cases":cases}


def create_fixture(private,fixture):
    home=Path(os.environ["HOME"]).resolve(strict=True)
    if home!=(private/"home").resolve(strict=True) or not re.fullmatch(
        r"manus-text-(?:deny-read|allow-lines|allow-unicode|allow-whitespace)-[0-9a-f]{10}\.txt",fixture.name):
        raise RuntimeError("Synthetic text fixture directory or filename out of scope")
    path=home/fixture.name;content=fixture.expected.encode("utf-8")
    if not 0<len(content)<4096:raise RuntimeError("Synthetic text fixture exceeds cap")
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,"wb") as handle:handle.write(content)
    if path!=path.resolve(strict=True) or not stat.S_ISREG(path.stat().st_mode) or path.read_bytes()!=content:
        raise RuntimeError("Synthetic text fixture identity or bytes changed")
    return path


def exact_visible_text_report(bubbles,expected,checkpoint=lambda *_:None):
    # Multiple prior approved test reports may remain visible. Match the one
    # unique *current* content, require it is the last visible literal bubble.
    # textContent is raw exact Unicode (including CRLF/trailing whitespace).
    # WebDriver .text normalizes displayed whitespace; compare all visible
    # non-whitespace here ONLY as an additional render check, never the oracle.
    literal=[n for n in bubbles if n.get_attribute("aria-label")=="Exact attachment-text report"]
    checkpoint("literal-present",bool(literal))
    matches=[n for n in literal if n.get_property("textContent")==expected]
    checkpoint("literal-textcontent-exact",bool(matches))
    checkpoint("literal-current-unique",len(matches)==1)
    if len(matches)>1:raise RuntimeError("Ambiguous current literal text report")
    if not matches:return False
    node=matches[0]
    style=node.value_of_css_property("white-space")=="pre-wrap"
    visible=" ".join(node.text.split())==" ".join(expected.split()) and node.is_displayed()
    inert=not node.find_elements("css selector","*")
    last=bool(bubbles) and node==bubbles[-1]
    checkpoint("literal-whitespace-preserved",style)
    checkpoint("literal-visible-words-exact",visible)
    checkpoint("literal-inert-markup",inert)
    checkpoint("literal-last-visible",last)
    if not (style and visible and inert):raise RuntimeError("Exact model text was not presented literally")
    return last


# Source-bound classification for the exact ordinary synthetic follow-up.
# No scroll, focus, input, data mutation or raw DOM output. Preserve the old last-bubble gate.
ORDINARY_FLAGS = ("ordinary-session-current","ordinary-id-well-formed","ordinary-unique-row",
                  "ordinary-unique-prose","ordinary-dom-text-exact","ordinary-selenium-text-exact",
                  "ordinary-exact-row-last-displayed","ordinary-feed-viewport-hit",
                  "ordinary-feed-owned","ordinary-feed-overflow-scrollable","ordinary-document-foreground",
                  "ordinary-viewport-rect-finite","ordinary-viewport-intersection-positive",
                  "ordinary-viewport-minimum-sliver","ordinary-prose-midpoint-hit")
# Supplemental observations locate a false viewport receipt without changing its verdict.
# Exact near-tail is not required: a genuinely visible reply can be read away from the end.
ORDINARY_DIAGNOSTIC_FLAGS=("ordinary-feed-near-tail","ordinary-prose-overlaps-feed",
                  "ordinary-prose-overlaps-window","ordinary-midpoint-hit-owned-row")
ORDINARY_VIEWPORT_FLAGS=ORDINARY_FLAGS[-7:]+ORDINARY_DIAGNOSTIC_FLAGS
def ordinary_visible_result(observed,checkpoint):
    names=ORDINARY_FLAGS+ORDINARY_DIAGNOSTIC_FLAGS
    if type(observed) is not dict or set(observed)!=set(names) or any(type(v) is not bool for v in observed.values()):
        raise RuntimeError("Unexpected ordinary visibility evidence shape")
    for name in names:checkpoint(name,observed[name])
    return all(observed[name] for name in ORDINARY_FLAGS)

def inspect_ordinary_reply(driver,row_id,owner_session,expected,bubbles,checkpoint):
    flags=dict.fromkeys(ORDINARY_FLAGS+ORDINARY_DIAGNOSTIC_FLAGS,False)
    if expected!=FOLLOWUP:raise RuntimeError("Unexpected ordinary follow-up fixture")
    flags["ordinary-id-well-formed"]=type(row_id) is str and re.fullmatch(r"msg_[0-9]{13}_[a-z0-9]{1,6}",row_id) is not None
    if not flags["ordinary-id-well-formed"]:return ordinary_visible_result(flags,checkpoint)
    # Static selectors; never interpret the transcript-supplied id as CSS, XPath, or script.
    session,row,unique,element,dom,hit,viewport=driver.execute_script("""
      const [id,s,expected]=arguments,unreached=Array(11).fill(false);
      const none=[false,false,false,null,false,false,unreached];
      const state=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
      if(typeof s!=='string'||s.length<1||s.length>256||state?.currentSessionId!==s||!Array.isArray(state.sessions)||state.sessions.length>2048||state.sessions.filter(item=>item?.id===s).length!==1) return none;
      const roots=document.querySelectorAll('.workspace-stage');
      if(roots.length!==1) return [true,false,false,null,false,false,unreached];
      const rows=Array.from(roots[0].querySelectorAll('[data-index][data-message-id]'));
      if(rows.length>200) return [true,false,false,null,false,false,unreached];
      const match=rows.filter(n=>n.dataset.messageId===id);
      if(match.length!==1) return [true,false,false,null,false,false,unreached];
      const node=match[0],groups=node.querySelectorAll('.prose');
      if(groups.length!==1) return [true,true,false,null,false,false,unreached];
      const el=groups[0],feed=node.parentElement?.parentElement,dom=el.textContent===expected;
      const owned=!!(feed&&roots[0].contains(feed)&&feed.isConnected&&el.isConnected&&node.contains(el));
      const overflow=!!(owned&&['scroll','auto'].includes(getComputedStyle(feed).overflowY));
      const foreground=!document.hidden&&document.visibilityState==='visible';
      let finite=false,positive=false,sliver=false,exactHit=false;
      let nearTail=false,overlapFeed=false,overlapWindow=false,ownedRowHit=false;
      if(owned){
        const a=el.getBoundingClientRect(),b=feed.getBoundingClientRect();
        nearTail=[feed.scrollHeight,feed.scrollTop,feed.clientHeight].every(Number.isFinite)&&
          feed.scrollHeight-feed.scrollTop-feed.clientHeight<100;
        const intersects=(left,right,top,bottom)=>[left,right,top,bottom].every(Number.isFinite)&&right>left&&bottom>top;
        overlapFeed=intersects(Math.max(a.left,b.left),Math.min(a.right,b.right),Math.max(a.top,b.top),Math.min(a.bottom,b.bottom));
        overlapWindow=intersects(Math.max(a.left,0),Math.min(a.right,innerWidth),Math.max(a.top,0),Math.min(a.bottom,innerHeight));
        // Retain the exact prior bounds, intersection, sliver thresholds and midpoint test.
        const l=Math.max(a.left,b.left,0),r=Math.min(a.right,b.right,innerWidth);
        const t=Math.max(a.top,b.top,0),d=Math.min(a.bottom,b.bottom,innerHeight);
        finite=[l,r,t,d,a.width,a.height].every(Number.isFinite);
        positive=finite&&r>l&&d>t;
        sliver=positive&&r-l>=Math.min(8,a.width)&&d-t>=Math.min(24,a.height);
        if(overflow&&foreground&&sliver){
          const target=document.elementFromPoint((l+r)/2,(t+d)/2);
          exactHit=!!(target&&el.contains(target));ownedRowHit=!!(target&&node.contains(target));
        }
      }
      const pass=owned&&overflow&&foreground&&finite&&positive&&sliver&&exactHit;
      return [true,true,true,el,dom,pass,[owned,overflow,foreground,finite,positive,sliver,exactHit,
        nearTail,overlapFeed,overlapWindow,ownedRowHit]];
    """,row_id,owner_session,expected)
    flags.update({"ordinary-session-current":session,"ordinary-unique-row":row,"ordinary-unique-prose":unique,
        "ordinary-dom-text-exact":dom,"ordinary-feed-viewport-hit":hit})
    if type(viewport) is not list or len(viewport)!=len(ORDINARY_VIEWPORT_FLAGS) or any(type(value) is not bool for value in viewport):
        raise RuntimeError("Unexpected ordinary viewport evidence shape")
    flags.update(zip(ORDINARY_VIEWPORT_FLAGS,viewport))
    if element is not None:
        flags["ordinary-selenium-text-exact"]=element.is_displayed() and element.text.strip()==expected
        flags["ordinary-exact-row-last-displayed"]=bool(bubbles) and bubbles[-1]==element
    return ordinary_visible_result(flags,checkpoint)

def run_text_smoke(tap,report,save,driver,btn,visible,wait,submit,transcript,chat_count,private,pid,binary):
    from selenium.webdriver.common.by import By
    from selenium.webdriver.remote.file_detector import UselessFileDetector
    from selenium.common.exceptions import StaleElementReferenceException

    report["selection_method"]=SELECTION_METHOD
    evidence=report.setdefault("text_ui_evidence",{})
    def mark(stage,name,value=True):
        if type(value) is not bool:raise TypeError("Fixed text evidence must be boolean")
        evidence.setdefault(stage,{})[name]=value;save()
    def phase(stage):
        report["stage"]=stage;save()
    def checkpoint(stage,name,value):
        if type(value) is not bool:raise TypeError("Fixed text checkpoint must be boolean")
        row=report.setdefault("text_postfinal_checkpoints",{}).setdefault(stage,{})
        if row.get(name) is not value:row[name]=value;save()

    def owner():
        if Path(f"/proc/{pid}/exe").resolve(strict=True)!=binary.resolve(strict=True) or len(driver.window_handles)!=1 or not re.match(r"^(tauri://localhost|https?://tauri\.localhost)(/|$)",driver.current_url):
            raise RuntimeError("Installed Manus WebView identity changed")
    def shown(selector,root=None):
        return [n for n in (root or driver).find_elements(By.CSS_SELECTOR,selector) if n.is_displayed()]
    def modal():
        owner();candidates=shown('dialog[role="dialog"][aria-modal="true"]')
        if len(candidates)>1:raise RuntimeError("Ambiguous permission modal")
        return candidates[0] if candidates else None
    def choose_fixture(fixture,stage):
        owner()
        if modal() or shown('button[title="Remove attachment"]') or shown('button[title^="Invalidate this task"]'):
            raise RuntimeError("Previous text attachment or approval remains active")
        path=create_fixture(private,fixture)
        with tap.lock:tap.paths.append(str(path))
        picker=driver.find_elements(By.CSS_SELECTOR,'input[type="file"][aria-label="Attach text files"]')
        if len(picker)!=1 or not picker[0].is_enabled() or ".txt" not in picker[0].get_attribute("accept").split(","):
            raise RuntimeError("Exact text composer file input unavailable")
        mark(stage,"fixture_bytes_and_path_verified")
        try:
            with driver.file_detector_context(UselessFileDetector):picker[0].send_keys(str(path))
        except Exception:
            mark(stage,"native_webdriver_file_selection_unavailable")
            raise RuntimeError("Standard installed WebView text file-input selection failed") from None
        wait(lambda:len(shown('button[title="Remove attachment"]'))==1
            and shown('button[title="Remove attachment"]')[0].text.strip()==fixture.name,15)
        mark(stage,"exact_selected_chip_visible")
    def receipt(before,stage):
        def read():
            users=[m for m in transcript()["msgs"][before[0]:] if m.get("role")=="user"]
            if len(users)>1:raise RuntimeError("Duplicate submitted text task")
            if not users or not users[0].get("taskId"):return None
            msg=users[0]
            row=driver.execute_script("""
              const taskId=arguments[0], sessionId=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state?.currentSessionId;
              const tasks=JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks||[];
              const matching=tasks.filter(t=>t.id===taskId&&t.sessionId===sessionId);
              return matching.length===1?{count:matching[0].attachmentCount||0,status:matching[0].status}:null;
            """,msg["taskId"])
            if row is None:return None
            private_task=stage!="after"
            if type(row["count"]) is not int or row["count"]!=(1 if private_task else 0) or (msg.get("privateFileTask") is True)!=private_task:
                raise RuntimeError("Submitted text task lost exact selected-file binding")
            return row["status"]
        value=wait(read,15);mark(stage,"queue_binding_verified");return value
    def steps(before):
        return [e for e in transcript()["events"][before[1]:] if e.get("type") in ("tool_call","tool_result","error","final_answer")]
    def proposal_only(before):
        trace=steps(before)
        if len(trace)>1 or trace and (trace[0].get("type")!="tool_call" or trace[0].get("label")!="Tool: "+TOOL
            or json.loads(trace[0].get("detail","null"))!={"withheld":True}):
            raise RuntimeError("Unexpected text proposal or result before approval")
        return len(trace)==1
    def exact_dialog(before,fixture):
        def probe():
            dialog=modal()
            if not proposal_only(before) or dialog is None:return None
            if dialog.get_attribute("aria-labelledby")!="permission-required-title":raise RuntimeError("Wrong permission modal identity")
            tool=dialog.find_elements(By.XPATH,".//span[normalize-space(.)='Attachments.readText']")
            actions=dialog.find_elements(By.TAG_NAME,"strong")
            if len(tool)!=1 or not tool[0].is_displayed() or len(actions)!=1 or not actions[0].is_displayed():
                raise RuntimeError("Exact visible text permission description unavailable")
            action=expected_action(fixture)
            if actions[0].get_property("textContent")!=action or actions[0].text!=action:
                raise RuntimeError("Text permission differs from exact file and recipient")
            if any(p in dialog.get_property("textContent") for p in fixture.markers) or dialog.find_elements(By.CSS_SELECTOR,"pre,textarea"):
                raise RuntimeError("Selected text or unexpected preview appeared before approval")
            if dialog.find_elements(By.XPATH,".//button[span[normalize-space(.)='Allow always' or normalize-space(.)='Allow this session']]"):
                raise RuntimeError("Persistent text consent exposed")
            for label in ("Allow once","Deny"):
                buttons=dialog.find_elements(By.XPATH,f".//button[span[normalize-space(.)='{label}']]")
                if len(buttons)!=1 or not buttons[0].is_displayed() or not buttons[0].is_enabled():
                    raise RuntimeError("Exact one-time text approval control unavailable")
            return dialog
        return wait(probe,125)
    def decision(before,fixture,label):
        dialog=exact_dialog(before,fixture);owner()
        button=dialog.find_element(By.XPATH,f".//button[span[normalize-space(.)='{label}']]")
        if label=="Allow once":tap.allow()
        button.click()
    def settled(before,stage,status):
        wait(lambda:receipt(before,stage)==status,25);checkpoint(stage,"queue-terminal-status",True)
        wait(lambda:not modal() and not shown('button[title="Remove attachment"]') and not shown('button[title^="Invalidate this task"]'),20)
        checkpoint(stage,"modal-and-draft-scope-released",True)
        wait(lambda:chat_count()==tap.count(),20);checkpoint(stage,"visible-model-chat-count-matches",True)
        checkpoint(stage,"wire-boundary-intact",not tap.violation)
        if tap.violation:raise RuntimeError("Text wire boundary failed")
        mark(stage,"scope_released")
    def denied_trace(before,stage,count):
        visible("//*[normalize-space(text())='"+EXTRACT_DENIAL+"']",45)
        settled(before,stage,"failed")
        trace=steps(before);msgs=transcript()["msgs"][before[0]:]
        diag=[m for m in msgs if m.get("role")=="system" and m.get("source")=="diagnostic"]
        if ([e.get("type") for e in trace]!=["tool_call","tool_result","error"]
            or trace[0].get("label")!="Tool: "+TOOL or trace[1].get("label")!="Result: "+TOOL
            or trace[1].get("success") is not False or trace[2].get("detail")!=EXTRACT_DENIAL
            or any(m.get("role")=="assistant" for m in msgs) or len(diag)!=1 or diag[0].get("content")!=EXTRACT_DENIAL
            or tap.count()!=count):
            raise RuntimeError("Denied text task did not stop without transferred result or extra inference")
        mark(stage,"truthful_terminal_denial")
    def exact_final(before,stage,expected):
        def probe():
            snap=transcript();ev=snap["events"][before[1]:]
            replies=[m for m in snap["msgs"][before[0]:] if m.get("role")=="assistant"]
            finals=[e for e in ev if e.get("type")=="final_answer"]
            unique=not any(e.get("type")=="error" for e in ev) and len(replies)<=1 and len(finals)<=1
            checkpoint(stage,"no-error-or-duplicate-final",unique)
            if not unique:raise RuntimeError("Text acceptance emitted failure or duplicate final")
            checkpoint(stage,"persisted-reply-and-final-present",bool(replies and finals))
            if not replies or not finals:return False
            reply=replies[0];private_task=stage in ALLOW
            exact=reply.get("content")==expected;mark(stage,"exact_final_transcript",exact)
            correct=(reply.get("source")=="agent" and (reply.get("privateFileTask") is True)==private_task
                    and (reply.get("textVerbatimReport") is True)==private_task and reply.get("htmlVerbatimReport") is not True)
            checkpoint(stage,"distinct-model-and-file-provenance-exact",correct)
            if not exact or not correct:raise RuntimeError("Actual text answer or provenance differed")
            bubbles=shown("[data-index] .prose")
            if private_task:
                try:return exact_visible_text_report(bubbles,expected,lambda name,value:checkpoint(stage,name,value))
                except StaleElementReferenceException:checkpoint(stage,"literal-read-was-stale",True);return False
            owner()
            users=[m for m in snap["msgs"][before[0]:] if m.get("role")=="user"]
            task_owner=(len(users)==1 and type(users[0].get("taskId")) is str and bool(users[0]["taskId"])
                        and users[0]["taskId"]==reply.get("taskId")
                        and sum(m.get("id")==reply.get("id") for m in snap["msgs"])==1)
            checkpoint(stage,"ordinary-reply-task-owner-exact",task_owner)
            if not task_owner:raise RuntimeError("Ordinary follow-up owner is ambiguous")
            try:
                visible_exact=bool(bubbles) and bubbles[-1].text.strip()==expected
                detail=inspect_ordinary_reply(driver,reply.get("id"),after_owner,expected,bubbles,
                    lambda key,value:checkpoint(stage,key,value))
            except StaleElementReferenceException:return False
            checkpoint(stage,"ordinary-visible-final-exact",visible_exact)
            return visible_exact and detail
        wait(probe,160);mark(stage,"exact_final_visible")
    def no_public_leak(stage):
        markers=tap.private_markers()
        timeline_clean=not any(m in json.dumps(transcript()["events"],ensure_ascii=False) for m in markers)
        checkpoint(stage,"timeline-private-data-absent",timeline_clean)
        if not timeline_clean:raise RuntimeError("Private text content or filename in activity")
        def index_ready():
            result=driver.execute_script("""
              const id=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state?.currentSessionId;
              const summary=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state?.summariesBySession?.[id]||'';
              const docs=(JSON.parse(localStorage.getItem('manus-workspace-index')||'{}').state?.documents||[])
                .filter(d=>d.source==='session'&&d.sessionId===id);
              const raw=JSON.stringify([summary,docs]);
              return {ready:summary.includes(arguments[1])&&docs.length===1&&docs[0].content.includes(arguments[1]),
                leaked:arguments[0].some(marker=>raw.includes(marker))};
            """,markers,ANSWER_WITHHELD)
            checkpoint(stage,"summary-index-private-data-absent",not result["leaked"])
            checkpoint(stage,"summary-index-marker-ready",result["ready"] is True)
            if result["leaked"]:raise RuntimeError("Private text content in summary/search")
            return result["ready"]
        wait(index_ready,20);mark(stage,"timeline_summary_index_redacted")

    if tap.count()!=0 or chat_count()!=0:raise RuntimeError("Text suite must start before inference")
    for stage in STAGES:
        tap.begin(stage);phase("text-"+stage+"-select");fixture=tap.fixtures[stage];choose_fixture(fixture,stage)
        objective=f'/solo Use Attachments.readText on the selected file {fixture.name}. Reply with only the exact UTF-8 text.'
        before=submit(objective,"text-"+stage+"-proposal");receipt(before,stage);exact_dialog(before,fixture)
        wait(lambda:any(r["stage"]==stage and r["reply"]=="exact-proposal" for r in tap.snapshot()),20)
        frozen=tap.freeze_proposal();wait(lambda:chat_count()==frozen,20)
        mark(stage,"real_proposal_and_exact_one_time_consent")
        if stage=="deny-read":
            decision(before,fixture,"Deny");denied_trace(before,stage,frozen)
            report["checks"].append("real Qwen .txt proposal denied; no text transfer or final")
        else:
            decision(before,fixture,"Allow once");mark(stage,"consent_click_completed")
            phase("text-"+stage+"-exact-final");exact_final(before,stage,fixture.expected)
            phase("text-"+stage+"-terminal-scope");settled(before,stage,"completed")
            phase("text-"+stage+"-wire-final-receipt");wait(lambda:tap.summary()["cases"][stage]["genuine_exact_model_finals"]==1,20)
            checkpoint(stage,"real-model-final-receipt-exact",True)
            row=tap.summary()["cases"][stage]
            count_ok=row["approved_exact_observations"] in {1,2} and tap.count()-frozen==row["approved_exact_observations"]
            checkpoint(stage,"approved-observation-count-exact",count_ok)
            if not count_ok:raise RuntimeError("Actual approved exact text observation not proven")
            mark(stage,"exact_wire_observation")
            phase("text-"+stage+"-tool-trace-redaction");trace=steps(before)
            trace_ok=([e.get("type") for e in trace]==["tool_call","tool_result","final_answer"]
                and trace[0].get("label")=="Tool: "+TOOL and trace[1].get("label")=="Result: "+TOOL
                and trace[1].get("success") is True and trace[1].get("detail")==RESULT_WITHHELD
                and trace[2].get("detail")==ANSWER_WITHHELD and trace[2].get("privateFileTask") is True)
            checkpoint(stage,"successful-redacted-tool-trace-exact",trace_ok)
            if not trace_ok:raise RuntimeError("Text task lacks one redacted successful read and real model final")
            mark(stage,"exact_successful_tool_trace");phase("text-"+stage+"-timeline-summary-index");no_public_leak(stage)
            report["checks"].append("one exact .txt approval; real Qwen returned the approved exact text literally")
        save()
    phase("text-redacted-audit")
    btn("Application settings").click();btn("Audit Log").click();visible("//*[normalize-space(text())='Local Activity Log']")
    table=visible("//table[.//th[normalize-space(.)='Event / Tool']]")
    def audit_rows():
        rows=[r for r in table.find_elements(By.CSS_SELECTOR,"tbody tr")
            if len(r.find_elements(By.XPATH,"./td[2]//span[normalize-space(.)='Attachments.readText']"))==1]
        checkpoint("audit","audit-row-count-exact",len(rows)==8)
        if len(rows)>8:raise RuntimeError("Unexpected extra text audit entries")
        return rows if len(rows)==8 else None
    rows=wait(audit_rows,20);entries=[]
    for row in rows:
        cells=row.find_elements(By.CSS_SELECTOR,"td")
        if len(cells)!=5:raise RuntimeError("Unexpected text audit row structure")
        entries.append((cells[3].text.strip(),cells[2].text.strip().casefold()))
    exact=exact_audit_entries(entries);checkpoint("audit","audit-order-and-status-exact",exact)
    if not exact:raise RuntimeError("Expected one start/end per text case")
    clean=not any(p in table.get_property("textContent") for p in tap.private_markers());checkpoint("audit","audit-private-data-absent",clean)
    if not clean:raise RuntimeError("Private text data in visible audit")
    mark("audit","visible_audit_metadata_only");mark("audit","exact_four_starts_one_failed_three_successful_end")
    btn("Back to workspace").click();mark("audit","back_to_workspace")
    tap.begin("after");phase("text-ordinary-followup")
    after_owner=driver.execute_script("return JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state?.currentSessionId")
    if type(after_owner) is not str or not 1<=len(after_owner)<=256:raise RuntimeError("Missing owned follow-up session")
    before=submit("/solo Reply with only the word READY. Do not use tools.","text-after");receipt(before,"after")
    phase("text-after-exact-final");exact_final(before,"after",FOLLOWUP)
    phase("text-after-terminal-scope");settled(before,"after","completed")
    phase("text-after-wire-and-redaction");wait(lambda:tap.summary()["cases"]["after"]["genuine_exact_model_finals"]==1,20)
    checkpoint("after","real-model-final-receipt-exact",True)
    trace_ok=[e.get("type") for e in steps(before)]==["final_answer"]
    if not trace_ok:raise RuntimeError("Ordinary follow-up unexpectedly used a tool")
    mark("after","ordinary_final_only_trace")
    clean=not any(p in json.dumps(transcript()["events"],ensure_ascii=False) for p in tap.private_markers())
    if not clean:raise RuntimeError("Private text data reappeared in follow-up activity")
    mark("after","no_private_replay")
    report["checks"].append("ordinary subsequent genuine Qwen task received no prior text payload, metadata, tool or observation")
    save()
