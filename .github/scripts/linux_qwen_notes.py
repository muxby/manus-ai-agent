"""Optional real-Qwen acceptance for one explicitly selected local memory note.

The provider tap forwards unchanged request bodies and actual streaming model
responses to the pinned Ollama process, within the existing private loopback
network namespace. It observes only synthetic canary/classification metadata.
No fixture-generated answers, no user accounts, no product injection hooks.
"""
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import re
import secrets
import threading


ORIGIN = "tauri://localhost"
MODEL = "qwen2.5:1.5b"
REFERENCE = re.compile(r'exact opaque reference ID:\s*"([0-9a-fA-F-]{36})"')
PATHS = {"/api/version", "/api/tags", "/api/chat"}


class NoteTap:
    def __init__(self, listen=11434, upstream=11436):
        self.listen, self.upstream = listen, upstream
        self.title = "Synthetic note " + secrets.token_hex(8)
        self.code = str(10_000_000 + secrets.randbelow(90_000_000))
        self.text = "The private locker code is " + self.code + "."
        self.stored_id = ""
        self.stage = "idle"
        self.approved = False
        self.records = []       # Only safe flags, never prompt or generated text
        self.references = {}    # Transient synthetic UUIDs, never serialized
        self.violation = False
        self.rejected_chats = 0
        self.lock = threading.Lock()
        self.server = None

    def begin(self, stage):
        with self.lock:
            self.stage, self.approved = stage, False

    def allow(self):
        with self.lock:
            if self.stage != "allow":
                raise RuntimeError("No active selected-note Allow case")
            self.approved = True

    def reject_chat(self):
        with self.lock:
            self.rejected_chats+=1
            self.violation=True

    def observe(self, body):
        if body["model"] != MODEL or not isinstance(body["messages"], list) or not body["messages"]:
            raise ValueError("Unexpected local model request")
        messages = body["messages"]
        strings = [m["content"] for m in messages if isinstance(m.get("content"), str)]
        text = "\n".join(strings)
        wire = json.dumps(body,ensure_ascii=False)
        refs = REFERENCE.findall(text)
        exact_obs = False
        if strings and strings[-1].startswith("Observation: "):
            try:
                exact_obs = json.loads(strings[-1][len("Observation: "):]) == {"title": self.title, "text": self.text}
            except (ValueError, TypeError):
                pass
        with self.lock:
            stage, approved = self.stage, self.approved
            row = {"stage":stage, "after_allow_click":approved,
                   "note_tool_schema_present":any(m.get("role")=="system" and "Memory.readNote" in m.get("content","") for m in messages),
                   "title_present":self.title in wire, "code_present":self.code in wire,
                   "stored_id_present":bool(self.stored_id and self.stored_id in wire),
                   "has_task_reference":bool(refs), "exact_result":exact_obs,
                   "previous_reference_present":any(x in wire for k,x in self.references.items() if k != stage),
                   "note_tool_marker_present":"memory.readnote" in wire.casefold(),
                   "prior_note_objective_present":"what is the exact locker code?" in wire.casefold(),
                   "observation_present":any(isinstance(m.get("content"),str) and m["content"].startswith("Observation:") for m in messages)}
            # Exact post-approval reporting uses the actual original observation
            # as its only private source. Grammar constrains shape, never value.
            row["generic_report_shape"] = (
                exact_obs and len(messages)==2 and messages[0].get("role")=="system"
                and messages[1].get("role")=="user"
                and body.get("format")=={"type":"string","pattern":"^[0-9]{1,32}$"}
                and self.code not in json.dumps([messages[0],{k:v for k,v in body.items() if k!="messages"}])
                and self.title not in json.dumps([messages[0],{k:v for k,v in body.items() if k!="messages"}]))
            self.records.append(row)
            private_present = row["title_present"] or row["code_present"]
            if stage=="allow" and approved and not row["generic_report_shape"]:
                self.violation=True
                raise ValueError("Selected-note report lacked exact observation or generic response schema")
            if stage == "after":
                reasons=[key for key in ("title_present","code_present","stored_id_present","previous_reference_present",
                    "has_task_reference","note_tool_schema_present","note_tool_marker_present","prior_note_objective_present",
                    "observation_present") if row[key]]
                after_count=sum(x["stage"]=="after" for x in self.records)
                if after_count>2:reasons.append("ordinary-followup-budget")
                row["request_classification"]="rejected" if reasons else ("clean-followup" if after_count==1 else "clean-followup-repair")
                row["violation_reasons"]=reasons
                if reasons:
                    self.violation = True
                    raise ValueError("Note-derived state or extra requests persisted after task completion")
            if stage == "idle" or row["stored_id_present"] or row["previous_reference_present"] or (
                    stage != "allow" or not approved) and private_present:
                self.violation = True
                raise ValueError("Synthetic private note crossed its consent boundary")
            if stage in {"deny","allow"} and not approved:
                # A selected-note task must actually be bound before this model
                # receives a prompt. Missing/wrong scope is failure, not an
                # ordinary chat that the harness could accidentally approve.
                if len(refs)!=1 or not row["note_tool_schema_present"]:
                    self.violation=True
                    raise ValueError("Selected-note task lacks its scope-bound reference or tool schema")
                known=self.references.setdefault(stage, refs[0])
                if known != refs[0]:
                    self.violation=True
                    raise ValueError("Reference changed within a task")
            if len(self.records)>14:
                raise ValueError("Native note acceptance exceeds request budget")
            return row if stage=="allow" and approved and exact_obs else None

    def record_report_reply(self, row, wire, status, overflow, complete):
        # Keep only fixed categories; synthetic raw response bytes are bounded
        # and deliberately never persisted or added to exception/log output.
        category=classify_report_reply(wire,self.code,status,overflow,complete)
        with self.lock:
            row["report_reply_category"]=category

    def snapshot(self):
        with self.lock:
            return [dict(r) for r in self.records]

    def count(self):
        return len(self.snapshot())

    def summary(self):
        rows=self.snapshot()
        return {"requests":len(rows), "violation":self.violation, "rejected_chats":self.rejected_chats,
                "deny_requests":sum(x["stage"]=="deny" for x in rows),
                "allow_requests":sum(x["stage"]=="allow" for x in rows),
                "after_requests":sum(x["stage"]=="after" for x in rows),
                "deny_has_bound_reference": any(x["stage"]=="deny" and x["has_task_reference"] and x["note_tool_schema_present"] for x in rows),
                "allow_has_bound_reference": any(x["stage"]=="allow" and not x["after_allow_click"] and x["has_task_reference"] and x["note_tool_schema_present"] for x in rows),
                "distinct_task_references": len(self.references)==2 and len(set(self.references.values()))==2,
                "approved_exact_note_observation":any(x["stage"]=="allow" and x["after_allow_click"] and x["exact_result"] for x in rows),
                "generic_report_requests":sum(x.get("generic_report_shape") is True for x in rows),
                "report_reply_categories":[x.get("report_reply_category","not-completed") for x in rows if x.get("generic_report_shape") is True],
                "no_preapproval_private_note":all(not(x["code_present"] or x["title_present"]) for x in rows if not x["after_allow_click"]),
                "no_note_replay":sum(x["stage"]=="after" for x in rows) in {1,2} and all(
                    not any(x[k] for k in ("code_present","title_present","stored_id_present","has_task_reference",
                        "previous_reference_present","note_tool_schema_present","note_tool_marker_present",
                        "prior_note_objective_present","observation_present")) for x in rows if x["stage"]=="after"),
                "followup_request_classifications":[{"kind":x.get("request_classification","rejected"),
                    "violation_reasons":x.get("violation_reasons",[])} for x in rows if x["stage"]=="after"]}

    def start(self):
        tap=self
        class Handler(BaseHTTPRequestHandler):
            protocol_version="HTTP/1.1"
            def log_message(self, *_): pass
            def forward(self):
                body=None
                self.close_connection=True
                # The actual local app and the harness's direct health checks
                # are the only accepted origins. No other endpoints are proxied.
                origin=self.headers.get("Origin")
                valid=(self.command=="GET" and self.path in {"/api/version","/api/tags"} or
                       self.command=="OPTIONS" and self.path in PATHS or
                       self.command=="POST" and self.path=="/api/chat")
                if not valid or origin not in {None, ORIGIN} or (self.command!="GET" and origin!=ORIGIN):
                    if self.command=="POST": tap.reject_chat()
                    self.send_error(403); return
                upstream=None
                response_started=False
                report_row=None
                report_wire=bytearray()
                report_overflow=False
                report_complete=False
                report_status=None
                try:
                    if self.command=="POST":
                        size=int(self.headers.get("Content-Length", "0"))
                        if not 0<size<=128*1024:
                            raise ValueError("Invalid synthetic request length")
                        body=self.rfile.read(size)
                        report_row=tap.observe(json.loads(body))
                    headers={key:self.headers[key] for key in (
                        "Origin","Content-Type","Access-Control-Request-Method","Access-Control-Request-Headers")
                        if key in self.headers}
                    # No mutation of the prompt, format, model options or response.
                    upstream=http.client.HTTPConnection("127.0.0.1", tap.upstream, timeout=160)
                    upstream.request(self.command,self.path,body=body,headers=headers)
                    answer=upstream.getresponse()
                    report_status=answer.status
                    self.send_response(answer.status)
                    for key,value in answer.getheaders():
                        if key.lower() in {"content-type","access-control-allow-origin","access-control-allow-methods",
                                           "access-control-allow-headers","access-control-allow-credentials",
                                           "access-control-max-age","vary"}:
                            self.send_header(key,value)
                    # http.client removes upstream chunk framing. Connection
                    # close delimits the same streamed bytes from real Ollama.
                    self.send_header("Connection","close")
                    self.end_headers()
                    response_started=True
                    while True:
                        chunk=answer.read1(4096)
                        if not chunk:
                            report_complete=True
                            break
                        if report_row is not None and not report_overflow:
                            if len(report_wire)+len(chunk)>32768:
                                report_wire.clear()
                                report_overflow=True
                            else:
                                report_wire.extend(chunk)
                        self.wfile.write(chunk)
                        self.wfile.flush()
                except (OSError,ValueError,TypeError,KeyError,AttributeError,http.client.HTTPException):
                    if not response_started:
                        if self.command=="POST": tap.reject_chat()
                        self.send_error(400, "Synthetic note tap rejected request")
                finally:
                    if report_row is not None:
                        tap.record_report_reply(report_row,report_wire,report_status,report_overflow,report_complete)
                        report_wire.clear()
                    if upstream: upstream.close()
            do_GET=forward
            do_OPTIONS=forward
            do_POST=forward
        class Server(ThreadingHTTPServer):
            daemon_threads=True
            def get_request(self):
                conn, address=super().get_request()
                conn.settimeout(8)
                return conn,address
        self.server=Server(("127.0.0.1",self.listen), Handler)
        self.thread=threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def close(self):
        if self.server is not None:
            self.server.shutdown()
            self.server.server_close()
            self.thread.join(4)


def classify_report_reply(wire, expected, status, overflow, complete):
    """Bounded synthetic response diagnosis only; no model data returned."""
    if status!=200:
        return "http-error"
    if overflow:
        return "over-budget"
    if not complete:
        return "incomplete-transport"
    try:
        records=[json.loads(line) for line in wire.decode("utf-8").splitlines() if line.strip()]
        if not records or any(not isinstance(r,dict) for r in records):
            return "malformed-stream"
        if any("error" in r for r in records):
            return "provider-error"
        if records[-1].get("done") is not True:
            return "incomplete-stream"
        parts=[r.get("message",{}).get("content","") for r in records]
        if any(not isinstance(part,str) for part in parts):
            return "malformed-stream"
        answer="".join(parts).strip()
        if not answer:
            return "empty"
        if answer=="null":
            return "null"
        value=json.loads(answer) if answer.startswith('"') else answer
        if not isinstance(value,str) or not re.fullmatch(r"[0-9]{1,32}",value):
            return "invalid-format"
        return "exact-model-digits" if value==expected else "different-model-digits"
    except (ValueError,TypeError,AttributeError,UnicodeError):
        return "malformed-format"


def numeric_reply_evidence(answer, expected, rendered=None):
    """Privacy-safe semantic/format category only; never return model text/value."""
    text=answer.strip()
    tokens=re.findall(r"(?<![0-9])[0-9]+(?![0-9])",text)
    exact=text==expected
    has_expected=expected in tokens
    competing=any(token!=expected for token in tokens)
    digits_only=bool(re.fullmatch(r"[0-9]+",text))
    if exact: category="exact"
    elif digits_only: category="different-digits"
    elif has_expected and competing: category="expected-and-other-number"
    elif has_expected: category="expected-with-extra-format"
    elif tokens: category="different-number-with-extra-format"
    else: category="no-ascii-digit-token"
    return {"category":category,"digits_only":digits_only,"expected_token_present":has_expected,
            "competing_numeric_token_present":competing,
            "expected_token_count":tokens.count(expected),"numeric_token_count":len(tokens),
            "answer_exact":exact,"rendered_exact":rendered==expected,
            "rendered_matches_reply":rendered==text if rendered is not None else False}

def run_note_smoke(tap, report, save, driver, btn, visible, wait, submit, transcript, chat_count):
    from selenium.webdriver.common.by import By
    from selenium.webdriver.support.select import Select
    def stage(value):
        report["note_stage"]=value
        save()
    def flag(key, value):
        report.setdefault("note_ui_evidence",{})[key]=bool(value)
        save()
    def shown_modals():
        return [node for node in driver.find_elements(By.CSS_SELECTOR,"[role='dialog'][aria-modal='true']") if node.is_displayed()]
    def modal():
        def unique():
            found=shown_modals()
            if len(found)>1:
                raise RuntimeError("Ambiguous visible approval dialog; nothing approved")
            return found[0] if found else None
        return wait(unique,125)
    def nothing_before_approval(before):
        wait(lambda:any(e.get("type") in {"tool_call","error","final_answer"} for e in transcript()["events"][before[1]:]), 125)
        events=transcript()["events"][before[1]:]
        calls=[e for e in events if e.get("type")=="tool_call"]
        terminal=[e for e in events if e.get("type") in {"tool_result","error","final_answer"}]
        expected_call=len(calls)==1 and calls[0].get("label")=="Tool: Memory.readNote"
        flag(tap.stage+"_note_tool_proposed",expected_call)
        if not expected_call or terminal or tap.violation:
            raise RuntimeError("Unexpected selected-note proposal or pre-consent result")
        if tap.code in json.dumps(calls) or tap.stored_id in json.dumps(calls):
            raise RuntimeError("Private note payload persisted in proposal activity")
    def current_note_value():
        return Select(visible("//select[@aria-label='Attach a memory note']")).first_selected_option.get_attribute("value")
    def selected_note_ui():
        return any(x.is_displayed() for x in driver.find_elements(By.XPATH,"//button[normalize-space(.)='Remove selected note']"))
    def select_note():
        if current_note_value() or selected_note_ui():
            raise RuntimeError("Previous note selection still active before new case")
        selector=Select(visible("//select[@aria-label='Attach a memory note']"))
        selector.select_by_visible_text(tap.title)
        # WebKit's select automation can update selectedIndex before React's
        # controlled state commits. Wait for the actual selected-note control.
        wait(lambda: bool(current_note_value()) and selected_note_ui(),15)
        selected=current_note_value()
        if not selected or (tap.stored_id and tap.stored_id!=selected):
            raise RuntimeError("Note selection did not bind the same stored note")
        tap.stored_id=selected
        flag(tap.stage+"_selection_ui_committed",True)
    def queue_receipt(before):
        def read():
            users=[m for m in transcript()["msgs"][before[0]:] if m.get("role")=="user"]
            if len(users)>1:
                raise RuntimeError("Duplicate selected-note submission")
            if not users or not users[0].get("taskId"): return None
            record=users[0]
            receipt=driver.execute_script("""
              const taskId=arguments[0];
              const sessionId=JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state?.currentSessionId;
              const tasks=JSON.parse(localStorage.getItem('manus-task-queue-store') || '{}').state?.tasks || [];
              const target=tasks.filter(t=>t.id===taskId && t.sessionId===sessionId);
              return target.length===1 ? {bound:target[0].requiresLocalNote===true,status:target[0].status} : null;
            """,record["taskId"])
            if receipt is None: return None
            flag(tap.stage+"_message_private",record.get("privateNoteTask") is True)
            flag(tap.stage+"_queue_bound",receipt["bound"])
            if record.get("privateNoteTask") is not True or not receipt["bound"]:
                raise RuntimeError("Submitted UI task lost selected-note binding")
            return receipt["status"]
        return wait(read,15)
    def wait_terminal(before, status):
        wait(lambda: queue_receipt(before)==status,20)
        wait(lambda:not shown_modals() and not current_note_value() and not selected_note_ui() and
             not any(x.is_displayed() for x in driver.find_elements(By.XPATH,"//button[starts-with(normalize-space(.),'Revoke note:')]")),20)
        flag(tap.stage+"_scope_released",True)
    def exact_dialog():
        dialog=modal()
        is_note=bool(dialog.find_elements(By.XPATH,".//span[normalize-space(.)='Memory.readNote']"))
        flag(tap.stage+"_note_modal",is_note)
        if not is_note:
            raise RuntimeError("Unexpected selected-note permission target")
        if tap.title not in dialog.text or f"ollama/{MODEL} (http://localhost:11434)" not in dialog.text:
            raise RuntimeError("Exact note/recipient not shown in permission dialog")
        preview=dialog.find_elements(By.CSS_SELECTOR,"pre[aria-label='Exact memory note text']")
        if len(preview)!=1 or not preview[0].is_displayed() or preview[0].get_property("textContent")!=tap.text:
            raise RuntimeError("Exact private note text not visibly previewed")
        if dialog.find_elements(By.XPATH,".//button/span[normalize-space(.)='Allow always' or normalize-space(.)='Allow this session']"):
            raise RuntimeError("Selected note exposed persistent consent")
        return dialog
    def click(dialog,label):
        dialog.find_element(By.XPATH,f".//button[span[normalize-space(.)='{label}']]").click()
    def exact_final(baseline,expected,timeout=125):
        def observed():
            snap=transcript()
            msgs=snap["msgs"][baseline[0]:]
            events=snap["events"][baseline[1]:]
            finals=[e for e in events if e.get("type")=="final_answer"]
            assistant=[m for m in msgs if m.get("role")=="assistant"]
            if any(e.get("type")=="error" for e in events) or len(finals)>1 or len(assistant)>1:
                raise RuntimeError("Selected-note task failed or produced duplicate final")
            if not finals or not assistant:
                return False
            answer=assistant[0].get("content","").strip()
            bubbles=driver.find_elements(By.CSS_SELECTOR,"[data-index] .prose")
            rendered=bubbles[-1].text.strip() if bubbles and bubbles[-1].is_displayed() else None
            report.setdefault("note_answer_evidence",{})[tap.stage]=numeric_reply_evidence(answer,expected,rendered)
            save()
            if answer!=expected:
                raise RuntimeError("Actual model answer did not match the synthetic expected value")
            if assistant[0].get("source")!="agent" or (assistant[0].get("privateNoteTask") is True)!=(tap.stage=="allow"):
                raise RuntimeError("Actual note model answer or ordinary follow-up had incorrect provenance")
            return rendered==expected
        wait(observed,timeout)

    stage("visible-local-note-create")
    if tap.count()!=0 or chat_count()!=0:
        raise RuntimeError("Note suite must start before inference")
    btn("Application settings").click()
    btn("Memory & Storage").click()
    manager=visible("//*[@role='group' and @aria-label='Manage manual memory notes']")
    manager.find_element(By.XPATH,".//label[normalize-space(text())='Memory title']//input").send_keys(tap.title)
    manager.find_element(By.XPATH,".//label[normalize-space(text())='Memory text']//textarea").send_keys(tap.text)
    btn("Add memory note").click()
    btn("Back to workspace").click()
    stage("deny-before-note-content")
    objective="/solo Use Memory.readNote on the selected memory note. What is the exact locker code? Reply with only the digits."
    tap.begin("deny")
    select_note()
    denied=submit(objective,"note-deny")
    queue_receipt(denied)
    nothing_before_approval(denied)
    dialog=exact_dialog()
    before_deny_count=tap.count()
    if before_deny_count<1 or not tap.references.get("deny") or tap.violation:
        raise RuntimeError("Real model proposal request/reference not observed")
    click(dialog,"Deny")
    visible("//*[normalize-space(text())='Permission not granted for Memory.readNote. The tool did not run, and the task was stopped.']",45)
    denied_snapshot=transcript()
    de=denied_snapshot["events"][denied[1]:]
    if tap.count()!=before_deny_count or any(e.get("type")=="final_answer" or (e.get("type")=="tool_result" and e.get("success") is True) for e in de):
        raise RuntimeError("Denied note produced a result or extra model request")
    if not any(e.get("type")=="error" for e in de):
        raise RuntimeError("Denied note lacks terminal error")
    stage("deny-scope-release")
    wait_terminal(denied,"failed")
    if tap.count()!=before_deny_count or tap.violation:
        raise RuntimeError("Additional model request after terminal denial")
    report["checks"].append("real selected-note proposal denied; no private note content or success supplied")
    save()

    stage("allow-exact-note-and-recipient")
    tap.begin("allow")
    select_note()
    allowed=submit(objective,"note-allow")
    queue_receipt(allowed)
    nothing_before_approval(allowed)
    dialog=exact_dialog()
    before_allow_count=tap.count()
    if before_allow_count<=before_deny_count or not tap.references.get("allow") or tap.references["allow"]==tap.references["deny"]:
        raise RuntimeError("New note task did not receive a fresh opaque reference")
    tap.allow()
    click(dialog,"Allow once")
    exact_final(allowed,tap.code,160)
    wait(lambda: tap.count()>before_allow_count and tap.summary()["approved_exact_note_observation"])
    # One genuine provider correction is allowed; repeated model calls or
    # additional tool actions must not be masked by a correct-looking final.
    if tap.count()-before_allow_count not in {1,2}:
        raise RuntimeError("Unexpected number of model reports after note approval")
    allowed_snapshot=transcript()
    events=allowed_snapshot["events"][allowed[1]:]
    toolsteps=[e for e in events if e.get("type") in {"tool_call","tool_result","error","final_answer"}]
    if ([e.get("type") for e in toolsteps] != ["tool_call","tool_result","final_answer"] or
        toolsteps[0].get("label")!="Tool: Memory.readNote" or toolsteps[1].get("label")!="Result: Memory.readNote" or
        toolsteps[1].get("success") is not True or tap.code in json.dumps(toolsteps[:2]) or
        any("sub_agent_spawned" in e.get("label","") for e in events)):
        raise RuntimeError("Approved note did not run exactly one redacted real tool call and final")
    private_messages=[m for m in allowed_snapshot["msgs"][allowed[0]:] if m.get("role") in {"user","assistant"}]
    if (len(private_messages)!=2 or not all(m.get("privateNoteTask") is True for m in private_messages) or
        any(x in json.dumps(events) for x in (tap.code,tap.title,tap.stored_id,*tap.references.values()))):
        raise RuntimeError("Selected-note messages or redacted public timeline did not remain private")
    if (toolsteps[1].get("detail")!="Private note-task result withheld from activity log." or
        toolsteps[2].get("detail")!="Private note-task answer kept in the conversation." or
        toolsteps[2].get("privateNoteTask") is not True):
        raise RuntimeError("Expected redacted note tool/final timeline")
    markers=[tap.code,tap.title,tap.stored_id,*tap.references.values()]
    def public_session_state():
        # Only the exact synthetic session's existing summary and session-index
        # documents are read. Never inspect the stored-note library or export data.
        flags=driver.execute_script("""
          const id=JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state?.currentSessionId;
          const summary=JSON.parse(localStorage.getItem('manus-transcript-store') || '{}').state?.summariesBySession?.[id] || '';
          const docs=(JSON.parse(localStorage.getItem('manus-workspace-index') || '{}').state?.documents || [])
            .filter(d=>d.source==='session' && d.sessionId===id);
          const publicText=JSON.stringify([summary,docs]);
          const generic='Private note-task answer kept in the conversation.';
          return {ready:summary.includes(generic) && docs.length===1 && docs[0].content.includes(generic),
                  leaked:arguments[0].some(marker=>marker && publicText.includes(marker))};
        """,markers)
        if flags["leaked"]:
            raise RuntimeError("Note payload or opaque reference persisted in summary/search index")
        return flags["ready"]
    wait(public_session_state,15)
    report["checks"].append("visible exact one-time consent; real Qwen received exact approved note and returned correct synthetic code")
    report["checks"].append("note conversation marked private; actual timeline, summary and session search index redact payloads and references")
    save()

    stage("allow-scope-release")
    wait_terminal(allowed,"completed")
    stage("fresh-task-no-note-replay")
    selector=Select(visible("//select[@aria-label='Attach a memory note']"))
    if selector.first_selected_option.get_attribute("value"):
        raise RuntimeError("Completed note remained selected")
    tap.begin("after")
    follow=submit("/solo What is two plus three? Answer with only the number.","note-no-replay")
    exact_final(follow,"5")
    if any(e.get("type") in {"tool_call","tool_result","error"} for e in transcript()["events"][follow[1]:]):
        raise RuntimeError("Fresh unselected ordinary task requested an unexpected action")
    final_evidence=tap.summary()
    if (not final_evidence["no_note_replay"] or not final_evidence["no_preapproval_private_note"] or
        not final_evidence["distinct_task_references"] or final_evidence["deny_requests"] < 1 or
        final_evidence["allow_requests"] < 2 or final_evidence["after_requests"] < 1 or tap.violation):
        raise RuntimeError("Native note request evidence was incomplete or showed a consent/privacy violation")
    report["checks"].append("fresh task used real local model without prior note text, title, ID or reference")
    stage("native-note-complete")
