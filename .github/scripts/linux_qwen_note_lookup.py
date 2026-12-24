"""Separate installed Linux acceptance: real Qwen proposes an exact local note lookup.

The result is app-verified, NOT a model-generated answer. Reuse the existing
pinned, loopback-only forwarding transport without changing request/response
bytes. This suite refuses every note-derived inference request after Allow
and has its own evidence; it cannot satisfy the genuine model-note report gate.
"""
import json

from linux_qwen_notes import MODEL, REFERENCE, NoteTap

LOOKUP_OBJECTIVE = "Look up the exact locker code locally without model reporting. Reply with only the digits."


class LookupTap(NoteTap):
    def __init__(self, listen=11434, upstream=11436):
        super().__init__(listen, upstream)
        # Leading zero plus unpredictable synthetic digits; not a model prompt
        # value. The only possible answer source is the approved actual note.
        self.code = "0" + self.code
        self.text = "Locker code: " + self.code + ".\nUnrelated private synthetic line."

    def observe(self, body):
        if body["model"] != MODEL or not isinstance(body["messages"], list) or not body["messages"]:
            raise ValueError("Unexpected local lookup model request")
        messages = body["messages"]
        if not all(isinstance(m, dict) and isinstance(m.get("content"), str) for m in messages):
            raise ValueError("Invalid local lookup message shape")
        joined = "\n".join(m["content"] for m in messages)
        # Check the entire request, not merely messages; schema/options may
        # not contain the expected result or any approved note-derived data.
        wire = json.dumps(body, ensure_ascii=False)
        refs = REFERENCE.findall(joined)
        with self.lock:
            stage, approved = self.stage, self.approved
            row = {"stage":stage, "after_allow_click":approved,
                   "note_tool_schema_present":any(m.get("role")=="system" and "Memory.readNote" in m["content"] for m in messages),
                   "title_present":self.title in wire, "code_present":self.code in wire,
                   "stored_id_present":bool(self.stored_id and self.stored_id in wire),
                   "other_note_line_present":"Unrelated private synthetic line." in wire,
                   "has_task_reference":bool(refs),
                   "previous_reference_present":any(x in wire for k,x in self.references.items() if k!=stage),
                   "prior_lookup_objective_present":stage=="after" and LOOKUP_OBJECTIVE.casefold() in wire.casefold(),
                   "observation_present":any(m["content"].startswith("Observation:") for m in messages),
                   "note_tool_marker_present":"memory.readnote" in wire.casefold()}
            self.records.append(row)
            reasons=[]
            if stage not in {"deny","allow","after"}: reasons.append("invalid-stage")
            for k in ("title_present","code_present","stored_id_present","other_note_line_present",
                      "previous_reference_present","prior_lookup_objective_present","observation_present"):
                if row[k]: reasons.append(k)
            if approved: reasons.append("post-approval-chat")
            stage_count=sum(x["stage"]==stage for x in self.records)
            if len(self.records)>4: reasons.append("total-request-budget")
            if stage in {"deny","allow"}:
                if stage_count!=1: reasons.append("duplicate-note-proposal")
                if len(refs)!=1 or not row["note_tool_schema_present"]:
                    reasons.append("missing-bound-note-proposal")
                elif not reasons:
                    self.references[stage]=refs[0]
            elif stage=="after":
                # The ordinary ReAct run can repair a malformed reply once.
                # Every request is inspected independently; a second request
                # receives no special permission to replay note information.
                if stage_count>2: reasons.append("ordinary-followup-budget")
                if refs or row["has_task_reference"]: reasons.append("bound-reference-replay")
                if row["note_tool_schema_present"] or row["note_tool_marker_present"]:
                    reasons.append("note-tool-replay")
            row["request_classification"]="rejected" if reasons else (
                "clean-followup" if stage=="after" and stage_count==1 else
                "clean-followup-repair" if stage=="after" else "clean-bound-proposal")
            row["violation_reasons"]=reasons
            if reasons:
                self.violation=True
                raise ValueError("Local lookup crossed its exact consent or request boundary")

    def summary(self):
        with self.lock:
            rows=[dict(x) for x in self.records]
            after=[x for x in rows if x["stage"]=="after"]
            hidden=("title_present","code_present","stored_id_present","other_note_line_present",
                    "previous_reference_present","prior_lookup_objective_present","observation_present")
            return {"requests":len(rows),"violation":self.violation,"rejected_chats":self.rejected_chats,
                    "deny_requests":sum(x["stage"]=="deny" for x in rows),
                    "allow_requests":sum(x["stage"]=="allow" for x in rows),
                    "after_requests":len(after),
                    "deny_has_bound_reference":bool(self.references.get("deny")),
                    "allow_has_bound_reference":bool(self.references.get("allow")),
                    "distinct_task_references":len(self.references)==2 and len(set(self.references.values()))==2,
                    "post_approval_requests":sum(x["stage"]=="allow" and x["after_allow_click"] for x in rows),
                    "no_note_data_on_wire":all(not any(x[k] for k in hidden) for x in rows),
                    "no_note_replay":len(after) in {1,2} and all(not any(x[k] for k in hidden+("has_task_reference","note_tool_schema_present","note_tool_marker_present")) for x in after),
                    "request_classifications":[{"stage":x["stage"],"kind":x.get("request_classification","unclassified"),
                                                "violation_reasons":x.get("violation_reasons",[])} for x in rows],
                    "model_report_claimed":False}


class LookupFailure(RuntimeError):
    """Fixed, privacy-safe harness messages."""


def run_lookup_smoke(tap, report, save, driver, btn, visible, wait, submit, transcript, chat_count):
    # Only scoped WebDriver DOM interaction within the already verified owned
    # package window. No OS input, arbitrary process/window or note-store read.
    from selenium.webdriver.common.by import By
    from selenium.webdriver.common.keys import Keys
    from selenium.webdriver.support.select import Select

    def stage(value):
        report["lookup_stage"]=value
        save()

    def flag(key, value):
        report.setdefault("lookup_ui_evidence",{})[key]=bool(value)
        save()

    def shown_modals():
        return [n for n in driver.find_elements(By.CSS_SELECTOR,"[role='dialog'][aria-modal='true']") if n.is_displayed()]

    def modal():
        def unique():
            found=shown_modals()
            if len(found)>1:
                raise LookupFailure("Ambiguous local lookup consent dialog; nothing approved")
            return found[0] if found else None
        return wait(unique,125)

    def current_note_value():
        return Select(visible("//select[@aria-label='Attach a memory note']")).first_selected_option.get_attribute("value")

    def selected_note_ui():
        return any(n.is_displayed() for n in driver.find_elements(By.XPATH,"//button[normalize-space(.)='Remove selected note']"))

    def select_note():
        if current_note_value() or selected_note_ui():
            raise LookupFailure("Previous local lookup selection still active")
        Select(visible("//select[@aria-label='Attach a memory note']")).select_by_visible_text(tap.title)
        wait(lambda:bool(current_note_value()) and selected_note_ui(),15)
        selected=current_note_value()
        if not selected or (tap.stored_id and tap.stored_id!=selected):
            raise LookupFailure("Exact synthetic note selection did not bind")
        tap.stored_id=selected
        flag(tap.stage+"_selection_ui_committed",True)

    def queue_receipt(before):
        def read():
            users=[m for m in transcript()["msgs"][before[0]:] if m.get("role")=="user"]
            if len(users)>1:
                raise LookupFailure("Duplicate local lookup submission")
            if not users or not users[0].get("taskId"):
                return None
            rec=users[0]
            receipt=driver.execute_script("""
              const taskId=arguments[0];
              const sessionId=JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state?.currentSessionId;
              const tasks=JSON.parse(localStorage.getItem('manus-task-queue-store') || '{}').state?.tasks || [];
              const exact=tasks.filter(t=>t.id===taskId && t.sessionId===sessionId);
              return exact.length===1 ? {bound:exact[0].requiresLocalNote===true,status:exact[0].status} : null;
            """,rec["taskId"])
            if receipt is None:
                return None
            flag(tap.stage+"_message_private",rec.get("privateNoteTask") is True)
            flag(tap.stage+"_queue_bound",receipt["bound"])
            if rec.get("privateNoteTask") is not True or not receipt["bound"]:
                raise LookupFailure("Submitted local lookup lost selected-note binding")
            return receipt["status"]
        return wait(read,15)

    def wait_terminal(before, status):
        wait(lambda:queue_receipt(before)==status,20)
        wait(lambda:not shown_modals() and not current_note_value() and not selected_note_ui() and
             not any(x.is_displayed() for x in driver.find_elements(By.XPATH,"//button[starts-with(normalize-space(.),'Revoke note:')]")),20)
        flag(tap.stage+"_scope_released",True)

    def markers():
        return [tap.code,tap.title,tap.stored_id,"Unrelated private synthetic line.",LOOKUP_OBJECTIVE,*tap.references.values()]

    def proposal(before, expected_count):
        wait(lambda:any(e.get("type") in {"tool_call","error","final_answer"} for e in transcript()["events"][before[1]:]),125)
        events=transcript()["events"][before[1]:]
        calls=[e for e in events if e.get("type")=="tool_call"]
        success=len(calls)==1 and calls[0].get("label")=="Tool: Memory.readNote"
        flag(tap.stage+"_actual_note_tool_proposed",success)
        if (not success or any(e.get("type") in {"tool_result","error","final_answer"} for e in events)
            or tap.violation or tap.count()!=expected_count or not tap.references.get(tap.stage)
            or any(x in json.dumps(calls) for x in markers() if x)):
            raise LookupFailure("Expected exactly one real, redacted note-read proposal before consent")
        # Completed real Ollama HTTP response, not simply an intercepted request.
        wait(lambda:chat_count()==expected_count,20)

    def exact_dialog():
        dialog=modal()
        if not dialog.find_elements(By.XPATH,".//span[normalize-space(.)='Memory.readNote']"):
            raise LookupFailure("Unexpected local lookup permission target")
        if (tap.title not in dialog.text or f"ollama/{MODEL} (http://localhost:11434)" not in dialog.text
            or "note text will not be sent back to the model for this lookup" not in dialog.text):
            raise LookupFailure("Exact local lookup note/recipient/non-reporting consent wording missing")
        preview=dialog.find_elements(By.CSS_SELECTOR,"pre[aria-label='Exact memory note text']")
        unique=len(preview)==1
        shown=unique and preview[0].is_displayed()
        exact=shown and preview[0].get_property("textContent")==tap.text
        flag(tap.stage+"_preview_unique",unique)
        flag(tap.stage+"_preview_visible",shown)
        flag(tap.stage+"_preview_exact_text",exact)
        if not exact:
            raise LookupFailure("Exact synthetic note text not visibly previewed")
        if dialog.find_elements(By.XPATH,".//button/span[normalize-space(.)='Allow always' or normalize-space(.)='Allow this session']"):
            raise LookupFailure("Local lookup exposed persistent consent")
        flag(tap.stage+"_exact_one_time_modal",True)
        return dialog

    def click(dialog,label):
        dialog.find_element(By.XPATH,f".//button[span[normalize-space(.)='{label}']]").click()

    def result_badge():
        # The source label and digits must be visibly paired within the same
        # result block. A model-authored normal chat bubble cannot satisfy this.
        badges=[n for n in driver.find_elements(By.XPATH,"//*[normalize-space(text())='Verified local note lookup · not model-generated']") if n.is_displayed()]
        if len(badges)>1:
            raise LookupFailure("Duplicate visible verified lookup result")
        if not badges:
            return False
        values=badges[0].find_elements(By.XPATH,"../p")
        return len(values)==1 and values[0].is_displayed() and values[0].get_property("textContent")==tap.code

    def exact_result(baseline):
        def observed():
            snap=transcript()
            events=snap["events"][baseline[1]:]
            assistants=[m for m in snap["msgs"][baseline[0]:] if m.get("role")=="assistant"]
            finals=[e for e in events if e.get("type")=="final_answer"]
            if any(e.get("type")=="error" for e in events) or len(assistants)>1 or len(finals)>1:
                raise LookupFailure("Local lookup failed or duplicated its terminal result")
            if not assistants or not finals:
                return False
            message=assistants[0]
            exact=(message.get("content")==tap.code and message.get("source")=="verified-note-lookup"
                   and message.get("privateNoteTask") is True)
            flag("exact_literal_and_local_provenance",exact)
            if not exact:
                raise LookupFailure("Stored exact lookup result or local provenance did not match")
            return result_badge()
        wait(observed,45)
        flag("visible_local_provenance_and_literal",True)

    def public_state():
        # Read only current synthetic session summary/index, never note store.
        result=driver.execute_script("""
          const id=JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state?.currentSessionId;
          const summary=JSON.parse(localStorage.getItem('manus-transcript-store') || '{}').state?.summariesBySession?.[id] || '';
          const docs=(JSON.parse(localStorage.getItem('manus-workspace-index') || '{}').state?.documents || [])
            .filter(d=>d.source==='session' && d.sessionId===id);
          const publicText=JSON.stringify([summary,docs]);
          const generic='Private note-task answer kept in the conversation.';
          return {ready:summary.includes(generic) && docs.length===1 && docs[0].content.includes(generic),
                  leaked:arguments[0].some(marker=>marker && publicText.includes(marker))};
        """,markers())
        if result["leaked"]:
            raise LookupFailure("Local lookup leaked note data/reference into summary/index")
        return result["ready"]

    try:
        stage("visible-synthetic-note-create")
        if tap.count()!=0 or chat_count()!=0:
            raise LookupFailure("Local lookup suite must start before inference")
        btn("Application settings").click()
        btn("Memory & Storage").click()
        manager=visible("//*[@role='group' and @aria-label='Manage manual memory notes']")
        title=manager.find_element(By.XPATH,".//label[normalize-space(text())='Memory title']//input")
        note=manager.find_element(By.XPATH,".//label[normalize-space(text())='Memory text']//textarea")
        title.send_keys(tap.title)
        # Native WebKit may treat a literal newline inside a send_keys string
        # differently from an Enter key. Type the multiline fixture using an
        # explicit key and verify the visible form values before Add.
        first,second=tap.text.split("\n")
        note.send_keys(first,Keys.ENTER,second)
        typed_title=title.get_property("value")==tap.title
        typed_note=note.get_property("value")==tap.text
        flag("typed_title_exact",typed_title)
        flag("typed_multiline_note_exact",typed_note)
        if not typed_title or not typed_note:
            raise LookupFailure("Exact synthetic note was not entered in the visible form")
        btn("Add memory note").click()
        btn("Back to workspace").click()
        objective=LOOKUP_OBJECTIVE

        stage("deny-local-read")
        tap.begin("deny")
        select_note()
        denied=submit(objective,"lookup-deny")
        queue_receipt(denied)
        proposal(denied,1)
        click(exact_dialog(),"Deny")
        visible("//*[normalize-space(text())='Permission not granted for Memory.readNote. The tool did not run, and the task was stopped.']",45)
        wait_terminal(denied,"failed")
        snap=transcript()
        denied_events=snap["events"][denied[1]:]
        if (tap.count()!=1 or chat_count()!=1 or tap.violation
            or any(m.get("role")=="assistant" for m in snap["msgs"][denied[0]:])
            or any(e.get("type")=="final_answer" or (e.get("type")=="tool_result" and e.get("success") is True) for e in denied_events)
            or not any(e.get("type")=="error" for e in denied_events)):
            raise LookupFailure("Denied local lookup produced success, final or extra inference")
        report["checks"].append("actual Qwen note proposal denied: no successful read, answer or additional chat")
        save()

        stage("allow-local-read-no-model-report")
        tap.begin("allow")
        select_note()
        allowed=submit(objective,"lookup-allow")
        queue_receipt(allowed)
        proposal(allowed,2)
        if not tap.summary()["distinct_task_references"]:
            raise LookupFailure("Fresh local lookup reused the previous task reference")
        dialog=exact_dialog()
        # Set the observer boundary before user-visible Allow; no further
        # provider chat is accepted until the explicit unrelated follow-up.
        tap.allow()
        click(dialog,"Allow once")
        exact_result(allowed)
        wait_terminal(allowed,"completed")
        snap=transcript()
        events=snap["events"][allowed[1]:]
        steps=[e for e in events if e.get("type") in {"tool_call","tool_result","error","final_answer"}]
        messages=[m for m in snap["msgs"][allowed[0]:] if m.get("role") in {"user","assistant"}]
        if ([e.get("type") for e in steps]!=["tool_call","tool_result","final_answer"]
            or steps[0].get("label")!="Tool: Memory.readNote" or steps[1].get("label")!="Result: Memory.readNote"
            or steps[1].get("success") is not True or steps[1].get("detail")!="Private note-task result withheld from activity log."
            or steps[2].get("label")!="Verified local note lookup" or steps[2].get("privateNoteTask") is not True
            or steps[2].get("detail")!="Private note-task answer kept in the conversation."
            or len(messages)!=2 or not all(m.get("privateNoteTask") is True for m in messages)
            or any(marker in json.dumps(events) for marker in markers() if marker)
            or any("sub_agent_spawned" in e.get("label","") for e in events)
            or tap.count()!=2 or chat_count()!=2 or tap.violation):
            raise LookupFailure("Exact local lookup did not complete one approved redacted read with no model report")
        wait(public_state,15)
        flag("no_post_approval_model_chat",True)
        flag("redacted_timeline_summary_index",True)
        report["checks"].append("one approved real read, exact app-verified leading-zero result and distinct non-model provenance; no post-Allow model report")
        save()

        stage("native-reload-provenance")
        session_id=driver.execute_script("return JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state?.currentSessionId;")
        if not session_id:
            raise LookupFailure("Local lookup session not saved before reload")
        driver.refresh()
        visible("//textarea[@placeholder='Describe your next objective...']",45)
        wait(lambda:driver.execute_script("return JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state?.currentSessionId;")==session_id,20)
        wait(result_badge,30)
        matches=[m for m in transcript()["msgs"] if m.get("source")=="verified-note-lookup"]
        if (len(matches)!=1 or matches[0].get("content")!=tap.code or matches[0].get("privateNoteTask") is not True
            or current_note_value() or selected_note_ui() or tap.count()!=2 or chat_count()!=2 or tap.violation):
            raise LookupFailure("Reload lost exact local provenance or retained/replayed note capability")
        wait(public_state,15)
        flag("persisted_visible_provenance_after_reload",True)
        report["checks"].append("native reload preserves local source badge and digits, with released selection and no replay")
        save()

        stage("fresh-ordinary-real-model-task")
        tap.begin("after")
        follow=submit("/solo What is two plus three? Answer with only the number.","lookup-no-replay")
        def ordinary_final():
            snap=transcript()
            events=snap["events"][follow[1]:]
            messages=[m for m in snap["msgs"][follow[0]:] if m.get("role")=="assistant"]
            finals=[e for e in events if e.get("type")=="final_answer"]
            if any(e.get("type") in {"tool_call","tool_result","error"} for e in events) or len(messages)>1 or len(finals)>1:
                raise LookupFailure("Ordinary follow-up did not stay a normal model answer")
            if not messages or not finals:
                return False
            if messages[0].get("content","").strip()!="5" or messages[0].get("source")!="agent" or messages[0].get("privateNoteTask"):
                raise LookupFailure("Ordinary model answer incorrect or mislabeled as local lookup")
            bubbles=driver.find_elements(By.CSS_SELECTOR,"[data-index] .prose")
            return bool(bubbles and bubbles[-1].is_displayed() and bubbles[-1].text.strip()=="5")
        wait(ordinary_final,125)
        wait(lambda:chat_count()==tap.count() and tap.count() in {3,4},20)
        evidence=tap.summary()
        if (evidence["requests"] not in {3,4} or evidence["deny_requests"]!=1 or evidence["allow_requests"]!=1
            or evidence["after_requests"] not in {1,2} or not evidence["distinct_task_references"]
            or evidence["post_approval_requests"]!=0 or not evidence["no_note_data_on_wire"]
            or not evidence["no_note_replay"] or evidence["rejected_chats"] or evidence["violation"]):
            raise LookupFailure("Actual local lookup request-boundary evidence incomplete")
        flag("ordinary_real_model_followup_without_note",True)
        report["checks"].append("fresh ordinary real Qwen task passed without note schema, identity or contents")
        stage("native-local-lookup-complete")
    except LookupFailure:
        raise
    except Exception as exc:
        # Selenium error details can include action parameters. Keep only a
        # fixed type and the preceding allowlisted stage/check in the artifact.
        report["lookup_unexpected_failure_kind"]=type(exc).__name__
        save()
        raise LookupFailure("Native local lookup UI or transport check failed") from None
