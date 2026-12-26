"""Installed Linux WebView: genuine Qwen + separately consented synthetic HTML.
Reuse the pinned, private loopback forwarding transport; never substitute a
model response. The standard WebDriver file-input command supplies one explicit
test file. This is packaged WebView acceptance, NOT an OS-picker proof.
"""
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import secrets
import stat

from linux_qwen_notes import MODEL, NoteTap

STAGES = ("deny-extract", "deny-transfer", "allow")
FOLLOWUP = "READY"
# The actual composer selects the explicit no-tools route for this objective.
# answerTextOnly sends this exact plain-text system instruction and no tool
# schemas or scalar format. Private attachment histories are not transferable.
FOLLOWUP_OBJECTIVE = "Reply with only the word READY. Do not use tools."
FOLLOWUP_TEXT_ONLY_SYSTEM = ("Answer the user directly in plain text. You do not have access to tools, files, apps, or the network. "
    "Do not output tool commands or claim you used a tool. If the answer needs information not supplied here, say what is missing.")


def exact_text_only_followup_request(body):
    # A direct model answer can count ONLY for this exact source-backed,
    # isolated no-tools request. Refuse extra context, fields, formats/tools,
    # images, arbitrary generation data and any different system/objective.
    if (type(body) is not dict or set(body)!={"model","messages","stream","options"}
        or body.get("model")!=MODEL or body.get("stream") is not True
        or body.get("messages")!=[{"role":"system","content":FOLLOWUP_TEXT_ONLY_SYSTEM},
                                  {"role":"user","content":FOLLOWUP_OBJECTIVE}]):
        return False
    options=body.get("options")
    return (type(options) is dict and set(options)=={"temperature","num_predict"}
            and type(options.get("temperature")) is int and options["temperature"]==0
            and type(options.get("num_predict")) is int and 1<=options["num_predict"]<=32768)
TOOL = "Attachments.readText"
RECIPIENT = f"ollama/{MODEL} (http://localhost:11434)"
EXTRACT_DENIAL = "Permission not granted for Attachments.readText. The tool did not run, and the task was stopped."
TRANSFER_DENIAL = "Permission not granted for Attachments.readText. Local extraction completed inside Manus, but no extracted text was sent by this tool, and the task was stopped."
RESULT_WITHHELD = "Selected-file task result withheld from activity log."
ANSWER_WITHHELD = "Selected-file task answer kept in the conversation."
HEADERS = re.compile(
    r"^[ \t]*(?:>[ \t]*)?(?:[-*+][ \t]+)?(?:(\*{1,2}|__)(Thought|Action Input|Action|Final Answer|Observation)(?:\1[ \t]*:|[ \t]*:\1)|(Thought|Action Input|Action|Final Answer|Observation)[ \t]*:[ \t]*)",
    re.M | re.I,
)


@dataclass(frozen=True)
class Fixture:
    name: str
    code: str
    expected: str
    source: str
    raw_markers: tuple


def make_fixtures():
    codes = set()
    result = {}
    for stage in STAGES:
        code = str(100_000 + secrets.randbelow(900_000))
        while code in codes:
            code = str(100_000 + secrets.randbelow(900_000))
        codes.add(code)
        token = secrets.token_hex(8)
        markers = tuple(f"HTMLRAW_{kind}_{token}" for kind in ("ATTRIBUTE", "URL", "SCRIPT", "STYLE")) + ("River &amp; pine",)
        source = (
            f'<main><p>River &amp; pine <span style="display:none">{code}</span></p>'
            f'<img src="https://fixture.invalid/{markers[1]}" alt="{markers[0]}">'
            f'<script>const ignored = "{markers[2]}";</script>'
            f'<style>/* {markers[3]} */</style></main>'
        )
        result[stage] = Fixture(
            f"manus-html-{stage}-{secrets.token_hex(5)}.html", code, f"River & pine {code}",
            source, markers,
        )
    return result


def expected_action(fixture, transfer):
    if not transfer:
        return (f'read and extract plain text from “{fixture.name}” inside Manus. '
                'No markup or extracted text is sent by this approval. '
                'The extracted text requires a separate preview and transfer approval.')
    return (f'send only the extracted text shown below from “{fixture.name}” to {RECIPIENT}. '
            'This is a lexical extraction, not browser rendering; the text may include content hidden by styling. '
            'It may appear in this session’s transcript. The loopback Ollama service may forward requests. '
            'Manus does not independently verify where inference runs. Approve only if you trust that service with the text. '
            'Allow once only.')


def safe_dialog_text(fixture, transfer, text):
    return (isinstance(text,str) and not any(marker in text for marker in fixture.raw_markers)
            and (transfer or fixture.code not in text))


def exact_audit_entries(entries):
    # AuditService appends one start/end per registered tool execution;
    # the visible audit table renders newest-first. In order: Allow, second
    # Deny, first Deny. No extra, missing or mislabeled attachment action.
    return entries == [
        ("tool_execution_end","success"),("tool_execution_start","info"),
        ("tool_execution_end","failed"),("tool_execution_start","info"),
        ("tool_execution_end","failed"),("tool_execution_start","info"),
    ]



# Diagnostic-only finite projection of the six synthetic audit rows. Never
# log actual DOM strings or substitute textContent for the strict visible
# event/order/status oracle. This separates clipping/WebDriver text behavior
# from a genuine incorrect row without increasing any private data surface.
AUDIT_EVENT_ENUM=frozenset(("tool_execution_start","tool_execution_end","empty","other","unavailable"))
AUDIT_STATUS_ENUM=frozenset(("success","failed","info","empty","other","unavailable"))

def audit_enum(value,allowed,casefold=False):
    if type(value) is not str:return "unavailable"
    if len(value)>64:return "other"
    observed=value.strip()
    if casefold:observed=observed.casefold()
    if not observed:return "empty"
    # A literal DOM string equal to a fallback label is not a real event.
    return observed if observed in allowed-{"empty","other","unavailable"} else "other"

def audit_enum_pair(event,status):
    return [audit_enum(event,AUDIT_EVENT_ENUM),audit_enum(status,AUDIT_STATUS_ENUM,True)]


def unwrap(text, languages):
    match = re.fullmatch(r"\x60\x60\x60(?:" + languages + r")?[ \t]*\n([\s\S]*?)\n[ \t]*\x60\x60\x60", text, re.I)
    return match[1].strip() if match else text


def classify_response(wire, status, overflow, complete, fixture, phase, text_only=False):
    # The raw synthetic bytes exist only transiently in NoteTap's bounded
    # response buffer. Persist fixed classifications, not any content/value.
    if status != 200 or overflow or not complete:
        return "invalid-transport"
    try:
        lines = [json.loads(line) for line in wire.decode("utf-8").splitlines() if line.strip()]
        if not lines or any(not isinstance(line, dict) or "error" in line for line in lines) or lines[-1].get("done") is not True:
            return "invalid-stream"
        parts = [line.get("message", {}).get("content", "") for line in lines]
        if any(not isinstance(part, str) for part in parts):
            return "invalid-stream"
        if phase == "report":
            # The closed verbatim report has a generic JSON string transport,
            # NOT the earlier ReAct action protocol or an app-substituted value.
            try:
                value=json.loads("".join(parts))
            except (ValueError,TypeError):
                return "invalid-report-format"
            if not isinstance(value,str):
                return "invalid-report-format"
            return "exact-model-final" if value==fixture.expected else "different-model-final"
        # The explicit no-tools composer path accepts a genuine plain answer
        # without a ReAct label. Match the entire trimmed answer, never a
        # substring, fenced/quoted value, fallback, or a submitted directive.
        if phase=="followup" and text_only is True and "".join(parts).strip(" \t\r\n")==FOLLOWUP:
            return "exact-model-final"
        text = unwrap("".join(parts).replace("\r\n", "\n").replace("\r", "\n").strip(), "text|plaintext|markdown")
        headers = list(HEADERS.finditer(text))
        if not headers or text[:headers[0].start()].strip():
            return "invalid-protocol"
        names = [(h[2] or h[3]).lower() for h in headers]
        values = [text[h.end():headers[i+1].start() if i+1<len(headers) else len(text)].strip()
                  for i, h in enumerate(headers)]
        if names[0] == "thought":
            names, values = names[1:], values[1:]
        if phase == "proposal":
            if names != ["action", "action input"] or values[0] != TOOL:
                return "different-proposal"
            return "exact-proposal" if json.loads(unwrap(values[1], "json")) == {"name": fixture.name} else "different-proposal"
        if names != ["final answer"]:
            return "different-report"
        return "exact-model-final" if values[0] == FOLLOWUP else "different-model-final"
    except (ValueError, TypeError, AttributeError, KeyError, UnicodeError, IndexError):
        return "invalid-protocol"


class HtmlAttachmentTap(NoteTap):
    """Only the request/response metadata classifier differs from NoteTap."""
    def __init__(self, listen=11434, upstream=11436):
        super().__init__(listen=listen, upstream=upstream)
        self.fixtures = make_fixtures()
        self.frozen = False
        self.paths = []

    def begin(self, stage):
        with self.lock:
            order = ("idle", *STAGES, "after")
            if self.violation or order.index(stage) != order.index(self.stage) + 1:
                raise RuntimeError("HTML acceptance stage boundary violated")
            self.stage, self.approved, self.frozen = stage, False, False

    def freeze_proposal(self):
        with self.lock:
            rows = [r for r in self.records if r["stage"] == self.stage]
            if (self.stage not in STAGES or self.violation or self.frozen or not rows
                or rows[-1].get("reply") != "exact-proposal"
                or sum(r.get("reply") == "exact-proposal" for r in rows) != 1):
                raise RuntimeError("Exact genuine HTML tool proposal not proven")
            self.frozen = True
            return len(self.records)

    def allow(self):
        with self.lock:
            if self.stage != "allow" or self.violation or not self.frozen or self.approved:
                raise RuntimeError("No exact active HTML transfer decision")
            self.approved = True

    def private_markers(self):
        return [part for fixture in self.fixtures.values()
                for part in (fixture.name, fixture.code, *fixture.raw_markers)] + list(self.paths)

    def observe(self, body):
        if (not isinstance(body, dict) or body.get("model") != MODEL
            or not isinstance(body.get("messages"), list) or not body["messages"]
            or any(not isinstance(m, dict) or not isinstance(m.get("content"), str) for m in body["messages"])):
            raise ValueError("Unexpected real Qwen request shape")
        messages = body["messages"]
        wire = json.dumps(body, ensure_ascii=False)
        observations = [i for i,m in enumerate(messages)
                        if m.get("role") == "user" and m["content"].startswith("Observation:")]
        with self.lock:
            stage = self.stage
            fixture = self.fixtures.get(stage)
            phase = "followup" if stage == "after" else "report" if self.approved else "proposal"
            row = {"stage":stage, "phase":phase, "exact_observation":False, "generic_report_shape":False, "reply":"pending"}
            reasons = []
            if stage not in (*STAGES, "after"):
                reasons.append("invalid-stage")
            if any(marker in wire for f in self.fixtures.values() for marker in f.raw_markers) or any(path in wire for path in self.paths):
                reasons.append("raw-markup-or-path")
            if any(f != fixture and (f.name in wire or f.code in wire) for f in self.fixtures.values()):
                reasons.append("other-task-data")
            offered=any(m.get("role")=="system" and TOOL in m["content"] for m in messages)
            if phase == "proposal":
                if not fixture or fixture.name not in wire or not offered:
                    reasons.append("unbound-attachment")
                if fixture and (fixture.code in wire or fixture.expected in wire) or observations:
                    reasons.append("preapproval-data")
                if self.frozen:
                    reasons.append("request-after-proposal-before-transfer")
            elif phase == "report":
                if stage != "allow" or not fixture or not self.frozen or len(observations) != 1:
                    reasons.append("unauthorized-report")
                else:
                    i = observations[0]
                    try:
                        exact = json.loads(messages[i]["content"][len("Observation:"):].strip()) == {
                            "name":fixture.name,"text":fixture.expected}
                    except (ValueError, TypeError):
                        exact = False
                    unrelated = json.dumps({**body,"messages":[m for j,m in enumerate(messages) if j != i]},ensure_ascii=False)
                    row["generic_report_shape"] = (
                        len(messages)==2 and i==1 and messages[0].get("role")=="system"
                        and messages[1].get("role")=="user" and body.get("format")=={"type":"string"}
                    )
                    row["exact_observation"] = (exact and row["generic_report_shape"]
                        and fixture.name not in unrelated and fixture.code not in unrelated and fixture.expected not in unrelated)
                    if not row["exact_observation"]:
                        reasons.append("nonexact-or-extra-observation")
            else:
                if observations or TOOL.casefold() in wire.casefold() or "Attached references:" in wire:
                    reasons.append("attachment-replay")
                row["text_only_followup"]=exact_text_only_followup_request(body)
                if not row["text_only_followup"]:
                    reasons.append("nonexact-text-only-followup-request")
            self.records.append(row)
            if sum(r["stage"] == stage and r["phase"] == phase for r in self.records) > (3 if phase == "proposal" else 2):
                reasons.append("request-budget")
            if len(self.records) > 13:
                reasons.append("total-request-budget")
            row["violations"] = reasons
            if reasons:
                self.violation = True
                raise ValueError("Synthetic HTML consent or request boundary failed")
            return row

    def record_report_reply(self, row, wire, status, overflow, complete):
        value = classify_response(wire, status, overflow, complete, self.fixtures.get(row["stage"]), row["phase"],
                                  text_only=row.get("text_only_followup") is True)
        with self.lock:
            row["reply"] = value

    def summary(self):
        rows = self.snapshot()
        by_stage = {}
        for stage in (*STAGES, "after"):
            items = [r for r in rows if r["stage"] == stage]
            by_stage[stage] = {
                "requests":len(items),
                "proposal_requests":sum(r["phase"]=="proposal" for r in items),
                "genuine_exact_proposals":sum(r["phase"]=="proposal" and r["reply"]=="exact-proposal" for r in items),
                "approved_exact_observations":sum(r["phase"]=="report" and r["exact_observation"] for r in items),
                "generic_json_string_reports":sum(r["phase"]=="report" and r["generic_report_shape"] for r in items),
                "genuine_exact_model_finals":sum(r["phase"]!="proposal" and r["reply"]=="exact-model-final" for r in items),
                "reply_categories":[r["reply"] for r in items],
                "violation_categories":sorted({v for r in items for v in r["violations"]}),
            }
        return {"requests":len(rows),"violation":self.violation,"rejected_chats":self.rejected_chats,"cases":by_stage}



def exact_visible_html_report(bubbles, expected, checkpoint=lambda *_: None):
    """A persisted final can precede the React/virtual-list paint. Wait only
    for the unique literal current report, never accept an unlabeled older
    bubble or substitute its text. The caller already verified provenance.
    """
    literal = [node for node in bubbles if node.get_attribute("aria-label") == "Exact extracted-text report"]
    checkpoint("literal-present",bool(literal))
    checkpoint("literal-unique",len(literal)==1)
    if len(literal) > 1:
        raise RuntimeError("Ambiguous visible exact extracted-text report")
    if not literal:
        return False
    node = literal[0]
    # Once the literal marker is actually visible, malformed text is a real
    # failure, not a transient missing paint. Keep both existing checks.
    exact_content=node.get_property("textContent")==expected
    checkpoint("literal-textcontent-exact",exact_content)
    if not exact_content:
        raise RuntimeError("Exact model-authored text was not presented literally")
    exact_visible=node.text.strip()==expected
    checkpoint("literal-visible-text-exact",exact_visible)
    if not exact_visible:
        raise RuntimeError("Exact model-authored text was not presented literally")
    # A still-mounted report must be the final visible bubble. Requery on
    # the next poll if the virtual list has not yet settled into that order.
    last=bool(bubbles) and node == bubbles[-1]
    checkpoint("literal-last-visible",last)
    return last


def create_fixture(private, fixture):
    home = Path(os.environ["HOME"]).resolve(strict=True)
    if home != (private / "home").resolve(strict=True) or not re.fullmatch(r"manus-html-(?:deny-extract|deny-transfer|allow)-[0-9a-f]{10}\.html", fixture.name):
        raise RuntimeError("Synthetic HTML fixture directory or filename out of scope")
    path = home / fixture.name
    content = fixture.source.encode("utf-8")
    if not 0 < len(content) < 4096:
        raise RuntimeError("Synthetic HTML fixture exceeds cap")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "wb") as handle:
        handle.write(content)
    if path != path.resolve(strict=True) or not stat.S_ISREG(path.stat().st_mode) or path.read_bytes() != content:
        raise RuntimeError("Synthetic HTML fixture identity or bytes changed")
    return path


def run_html_smoke(tap, report, save, driver, btn, visible, wait, submit, transcript, chat_count, private, pid, binary):
    from selenium.webdriver.common.by import By
    from selenium.webdriver.remote.file_detector import UselessFileDetector
    from selenium.common.exceptions import StaleElementReferenceException

    report["selection_method"] = "standard WebDriver file input; not an OS file chooser"
    evidence = report.setdefault("html_ui_evidence", {})

    def mark(stage, name, value=True):
        evidence.setdefault(stage,{})[name]=value
        save()

    def phase(stage):
        report["stage"]=stage
        save()

    # Extra diagnostics only: existing strict HTML UI evidence remains
    # unchanged. Store fixed booleans, not a transcript, path or node text.
    # Update only on a changed observation during polling.
    def checkpoint(stage, name, value):
        if type(value) is not bool:
            raise TypeError("HTML diagnostic checkpoint must be boolean")
        row=report.setdefault("html_postfinal_checkpoints",{}).setdefault(stage,{})
        if row.get(name) is not value:
            row[name]=value
            save()

    def owner():
        if Path(f"/proc/{pid}/exe").resolve(strict=True) != binary.resolve(strict=True) or len(driver.window_handles)!=1 or not re.match(r"^(tauri://localhost|https?://tauri\.localhost)(/|$)",driver.current_url):
            raise RuntimeError("Installed Manus WebView identity changed")

    def shown(selector, root=None):
        return [node for node in (root or driver).find_elements(By.CSS_SELECTOR,selector) if node.is_displayed()]

    def modal():
        owner()
        candidates=shown('dialog[role="dialog"][aria-modal="true"]')
        if len(candidates)>1:
            raise RuntimeError("Ambiguous approval modal")
        return candidates[0] if candidates else None

    def choose_fixture(fixture, stage):
        owner()
        if modal() or shown('button[title="Remove attachment"]') or shown('button[title^="Invalidate this task"]'):
            raise RuntimeError("Previous attachment or approval still active")
        path=create_fixture(private,fixture)
        with tap.lock:
            tap.paths.append(str(path))
        picker=driver.find_elements(By.CSS_SELECTOR,'input[type="file"][aria-label="Attach text files"]')
        if len(picker)!=1 or not picker[0].is_enabled() or ".html" not in picker[0].get_attribute("accept").split(","):
            raise RuntimeError("Exact HTML composer file input unavailable")
        mark(stage,"fixture_bytes_and_path_verified")
        # Same local host as the owned WebKitWebDriver session. Disable only
        # Selenium's optional remote upload adapter; use the standard file
        # input command, not DOM mutation or product IPC. No alternate picker.
        try:
            with driver.file_detector_context(UselessFileDetector):
                picker[0].send_keys(str(path))
        except Exception:
            mark(stage,"native_webdriver_file_selection_unavailable")
            raise RuntimeError("Standard installed WebView file-input selection failed") from None
        wait(lambda: len(shown('button[title="Remove attachment"]'))==1
             and shown('button[title="Remove attachment"]')[0].text.strip()==fixture.name,15)
        mark(stage,"exact_selected_chip_visible")
        visible("//*[contains(text(),'HTML fragments require local extraction and a separate exact-text transfer approval.')]")

    def receipt(before, stage):
        def read():
            users=[m for m in transcript()["msgs"][before[0]:] if m.get("role")=="user"]
            if len(users)>1:
                raise RuntimeError("Duplicate submitted task")
            if not users or not users[0].get("taskId"):
                return None
            msg=users[0]
            row=driver.execute_script("""
              const taskId=arguments[0], sessionId=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state?.currentSessionId;
              const tasks=JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks||[];
              const matching=tasks.filter(t=>t.id===taskId&&t.sessionId===sessionId);
              return matching.length===1?{count:matching[0].attachmentCount||0,status:matching[0].status}:null;
            """,msg["taskId"])
            if row is None:
                return None
            private=stage!="after"
            if row["count"]!=(1 if private else 0) or (msg.get("privateFileTask") is True)!=private:
                raise RuntimeError("Submitted task lost exact selected-file binding or privacy marker")
            return row["status"]
        status=wait(read,15)
        mark(stage,"queue_binding_verified")
        return status

    def steps(before):
        snap=transcript()
        return [e for e in snap["events"][before[1]:] if e.get("type") in ("tool_call","tool_result","error","final_answer")]

    def proposal_only(before):
        trace=steps(before)
        if len(trace)>1 or trace and (trace[0].get("type")!="tool_call" or trace[0].get("label")!="Tool: "+TOOL
                or json.loads(trace[0].get("detail","null"))!={"withheld":True}):
            raise RuntimeError("Unexpected proposal or result before consent")
        return len(trace)==1

    def exact_dialog(before, fixture, transfer):
        def probe():
            dialog=modal()
            if not proposal_only(before) or dialog is None:
                return None
            if dialog.get_attribute("aria-labelledby")!="permission-required-title":
                raise RuntimeError("Unexpected permission modal identity")
            tool=dialog.find_elements(By.XPATH,".//span[normalize-space(.)='Attachments.readText']")
            if len(tool)!=1 or not tool[0].is_displayed():
                raise RuntimeError("Unexpected permission target")
            actions=dialog.find_elements(By.TAG_NAME,"strong")
            if len(actions)!=1 or not actions[0].is_displayed():
                raise RuntimeError("Exact visible action description unavailable")
            action=actions[0].get_property("textContent")
            if actions[0].text!=action:
                raise RuntimeError("Visible action description differs from the exact text")
            first=expected_action(fixture,False)
            second=expected_action(fixture,True)
            raw_text=dialog.get_property("textContent")
            if action==first:
                if not safe_dialog_text(fixture,False,raw_text) or dialog.find_elements(By.CSS_SELECTOR,"pre,textarea"):
                    raise RuntimeError("Unexpected raw content or preview in first-phase approval")
                # First modal may still be leaving after exact local approval.
                if transfer:
                    return None
            elif action!=second or not transfer:
                raise RuntimeError("Permission action differs from the exact expected phase, file and recipient")
            if transfer:
                if not safe_dialog_text(fixture,True,raw_text):
                    raise RuntimeError("Unexpected raw content in transfer approval")
                preview=dialog.find_elements(By.CSS_SELECTOR,'pre[aria-label="Exact extracted attachment text"]')
                if len(preview)!=1 or not preview[0].is_displayed() or preview[0].get_property("textContent")!=fixture.expected:
                    raise RuntimeError("Exact extracted text preview missing or different")
            if dialog.find_elements(By.XPATH,".//button[span[normalize-space(.)='Allow always' or normalize-space(.)='Allow this session']]"):
                raise RuntimeError("Persistent HTML consent exposed")
            for label in ("Allow once","Deny"):
                choices=dialog.find_elements(By.XPATH,f".//button[span[normalize-space(.)='{label}']]")
                if len(choices)!=1 or not choices[0].is_displayed() or not choices[0].is_enabled():
                    raise RuntimeError("Exact one-time approval control unavailable")
            return dialog
        return wait(probe,125 if not transfer else 25)

    def decision(before, fixture, transfer, label):
        # Re-resolve the current exact phase/preview immediately before a
        # click. A reused dialog DOM node must not carry an earlier decision.
        dialog=exact_dialog(before,fixture,transfer)
        owner()
        button=dialog.find_element(By.XPATH,f".//button[span[normalize-space(.)='{label}']]")
        if transfer and label=="Allow once":
            tap.allow()
        button.click()

    def settled(before,stage,status):
        wait(lambda:receipt(before,stage)==status,25)
        checkpoint(stage,"queue-terminal-status",True)
        wait(lambda: not modal() and not shown('button[title="Remove attachment"]')
             and not shown('button[title^="Invalidate this task"]'),20)
        checkpoint(stage,"modal-and-draft-scope-released",True)
        wait(lambda:chat_count()==tap.count(),20)
        checkpoint(stage,"visible-model-chat-count-matches",True)
        checkpoint(stage,"wire-boundary-intact",not tap.violation)
        if tap.violation:
            raise RuntimeError("HTML wire acceptance boundary failed")
        mark(stage,"scope_released")

    def denied_trace(before, stage, expected, frozen_count):
        visible("//*[normalize-space(text())='"+expected+"']",45)
        settled(before,stage,"failed")
        trace=steps(before)
        messages=transcript()["msgs"][before[0]:]
        diag=[m for m in messages if m.get("role")=="system" and m.get("source")=="diagnostic"]
        if ([e.get("type") for e in trace]!=["tool_call","tool_result","error"]
            or trace[0].get("label")!="Tool: "+TOOL or trace[1].get("label")!="Result: "+TOOL
            or trace[1].get("success") is not False or trace[2].get("detail")!=expected
            or any(m.get("role")=="assistant" for m in messages) or len(diag)!=1 or diag[0].get("content")!=expected
            or tap.count()!=frozen_count):
            raise RuntimeError("Denied HTML task did not stop without transferred result or extra inference")
        mark(stage,"truthful_terminal_denial")

    def exact_final(before, stage, expected):
        def observed():
            snap=transcript()
            events=snap["events"][before[1]:]
            replies=[m for m in snap["msgs"][before[0]:] if m.get("role")=="assistant"]
            finals=[e for e in events if e.get("type")=="final_answer"]
            unique_and_no_error=not any(e.get("type")=="error" for e in events) and len(replies)<=1 and len(finals)<=1
            checkpoint(stage,"no-error-or-duplicate-final",unique_and_no_error)
            if not unique_and_no_error:
                raise RuntimeError("HTML task failed or produced duplicate final")
            checkpoint(stage,"persisted-reply-and-final-present",bool(finals and replies))
            if not finals or not replies:
                return False
            reply=replies[0]
            exact=reply.get("content")==expected
            mark(stage,"exact_final_transcript",exact)
            source_ok=reply.get("source")=="agent"
            privacy_ok=(reply.get("privateFileTask") is True)==(stage=="allow")
            literal_flag_ok=(reply.get("htmlVerbatimReport") is True)==(stage=="allow")
            checkpoint(stage,"agent-provenance-exact",source_ok)
            checkpoint(stage,"private-file-provenance-exact",privacy_ok)
            checkpoint(stage,"literal-report-provenance-exact",literal_flag_ok)
            if not exact or not source_ok or not privacy_ok or not literal_flag_ok:
                raise RuntimeError("Actual model-authored final did not match expected result or provenance")
            if stage=="allow":
                try:
                    return exact_visible_html_report(shown("[data-index] .prose"),expected,
                        lambda name,value:checkpoint(stage,name,value))
                except StaleElementReferenceException:
                    # React replaced a node during the read; requery and
                    # recheck the exact transcript and actual visible report.
                    checkpoint(stage,"literal-read-was-stale",True)
                    return False
            bubbles=shown("[data-index] .prose")
            exact_visible=bool(bubbles) and bubbles[-1].text.strip()==expected
            checkpoint(stage,"ordinary-visible-final-exact",exact_visible)
            return exact_visible
        wait(observed,160)
        mark(stage,"exact_final_visible")

    def no_public_leak():
        markers=tap.private_markers()
        timeline_clean=not any(m in json.dumps(transcript()["events"],ensure_ascii=False) for m in markers)
        checkpoint("allow","timeline-private-data-absent",timeline_clean)
        if not timeline_clean:
            raise RuntimeError("Private HTML payload or filename in activity timeline")
        def index_ready():
            flags=driver.execute_script("""
              const id=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state?.currentSessionId;
              const summary=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state?.summariesBySession?.[id]||'';
              const docs=(JSON.parse(localStorage.getItem('manus-workspace-index')||'{}').state?.documents||[])
                .filter(d=>d.source==='session'&&d.sessionId===id);
              const raw=JSON.stringify([summary,docs]);
              return {ready:summary.includes(arguments[1])&&docs.length===1&&docs[0].content.includes(arguments[1]),
                      leaked:arguments[0].some(marker=>raw.includes(marker))};
            """,markers,ANSWER_WITHHELD)
            checkpoint("allow","summary-index-private-data-absent",not flags["leaked"])
            checkpoint("allow","summary-index-marker-ready",flags["ready"] is True)
            if flags["leaked"]:
                raise RuntimeError("Private HTML payload or filename in summary/search")
            return flags["ready"]
        wait(index_ready,20)
        mark("allow","timeline_summary_index_redacted")

    if tap.count()!=0 or chat_count()!=0:
        raise RuntimeError("HTML suite must start before inference")
    for stage in STAGES:
        tap.begin(stage)
        phase("html-"+stage+"-select")
        fixture=tap.fixtures[stage]
        choose_fixture(fixture,stage)
        objective=f'/solo Use Attachments.readText on the selected file {fixture.name}. Reply with only the exact extracted plain text.'
        before=submit(objective,"html-"+stage+"-proposal")
        receipt(before,stage)
        exact_dialog(before,fixture,False)
        wait(lambda: any(r["stage"]==stage and r["reply"]=="exact-proposal" for r in tap.snapshot()),20)
        frozen_count=tap.freeze_proposal()
        wait(lambda:chat_count()==frozen_count,20)
        mark(stage,"real_proposal_and_first_exact_consent")
        if stage=="deny-extract":
            decision(before,fixture,False,"Deny")
            denied_trace(before,stage,EXTRACT_DENIAL,frozen_count)
            report["checks"].append("real Qwen HTML proposal denied at local-extraction permission; no transfer or final")
        else:
            decision(before,fixture,False,"Allow once")
            phase("html-"+stage+"-exact-transfer-preview")
            exact_dialog(before,fixture,True)
            if tap.count()!=frozen_count or tap.violation:
                raise RuntimeError("Model request during local extraction before transfer approval")
            mark(stage,"exact_transfer_preview_and_recipient")
            if stage=="deny-transfer":
                decision(before,fixture,True,"Deny")
                denied_trace(before,stage,TRANSFER_DENIAL,frozen_count)
                report["checks"].append("local HTML extraction visibly previewed; second denial stopped all text transfer and final")
            else:
                # The exact test-user decision is authorized just before the
                # verified control click, never before preview; failed click
                # fails suite, no hidden authority or alternate action.
                decision(before,fixture,True,"Allow once")
                mark(stage,"transfer_click_completed")
                phase("html-allow-exact-final")
                exact_final(before,stage,fixture.expected)
                phase("html-allow-terminal-scope")
                settled(before,stage,"completed")
                phase("html-allow-wire-final-receipt")
                wait(lambda:tap.summary()["cases"][stage]["genuine_exact_model_finals"]==1,20)
                checkpoint(stage,"real-model-final-receipt-exact",True)
                phase("html-allow-tool-trace-redaction")
                trace=steps(before)
                checkpoint(stage,"trace-order-exact",[e.get("type") for e in trace]==["tool_call","tool_result","final_answer"])
                checkpoint(stage,"tool-trace-redaction-exact",len(trace)==3 and trace[0].get("label")=="Tool: "+TOOL
                    and trace[1].get("label")=="Result: "+TOOL and trace[1].get("success") is True
                    and trace[1].get("detail")==RESULT_WITHHELD and trace[2].get("detail")==ANSWER_WITHHELD
                    and trace[2].get("privateFileTask") is True)
                if ([e.get("type") for e in trace]!=["tool_call","tool_result","final_answer"]
                    or trace[0].get("label")!="Tool: "+TOOL or trace[1].get("label")!="Result: "+TOOL
                    or trace[1].get("success") is not True or trace[1].get("detail")!=RESULT_WITHHELD
                    or trace[2].get("detail")!=ANSWER_WITHHELD or trace[2].get("privateFileTask") is not True):
                    raise RuntimeError("Approved HTML task lacks exactly one redacted successful tool result and genuine final")
                phase("html-allow-approved-observation-receipt")
                rows=tap.summary()["cases"][stage]
                observation_exact=rows["approved_exact_observations"] in {1,2} and tap.count()-frozen_count==rows["approved_exact_observations"]
                checkpoint(stage,"approved-observation-count-exact",observation_exact)
                if not observation_exact:
                    raise RuntimeError("Actual approved plain-text observation not proven")
                phase("html-allow-timeline-summary-index-redaction")
                no_public_leak()
                report["checks"].append("two exact one-time approvals; real Qwen observed only approved extracted text and returned exact model-authored answer")
        save()

    phase("html-redacted-audit")
    btn("Application settings").click()
    checkpoint("allow","settings-click-completed",True)
    btn("Audit Log").click()
    checkpoint("allow","audit-log-click-completed",True)
    visible("//*[normalize-space(text())='Local Activity Log']")
    table=visible("//table[.//th[normalize-space(.)='Event / Tool']]")
    checkpoint("allow","audit-table-visible",True)
    phase("html-redacted-audit-exact-rows")
    def attachment_audit_rows():
        rows=[row for row in table.find_elements(By.CSS_SELECTOR,"tbody tr")
              if len(row.find_elements(By.XPATH,"./td[2]//span[normalize-space(.)='Attachments.readText']"))==1]
        checkpoint("allow","audit-row-count-not-excessive",len(rows)<=6)
        checkpoint("allow","audit-row-count-exact",len(rows)==6)
        if len(rows)>6:
            raise RuntimeError("Unexpected extra attachment audit entries")
        return rows if len(rows)==6 else None
    rows=wait(attachment_audit_rows,20)
    entries=[];dom_enums=[]
    for row in rows:
        cells=row.find_elements(By.CSS_SELECTOR,"td")
        if len(cells)!=5:
            checkpoint("allow","audit-row-structure-exact",False)
            raise RuntimeError("Unexpected attachment audit row structure")
        entries.append((cells[3].text.strip(),cells[2].text.strip().casefold()))
        # The visible WebDriver string above remains the sole acceptance
        # input. DOM text is separately classified into fixed labels only.
        try:dom_enums.append(audit_enum_pair(cells[3].get_property("textContent"),cells[2].get_property("textContent")))
        except Exception:dom_enums.append(["unavailable","unavailable"])
    checkpoint("allow","audit-row-structure-exact",True)
    report["html_audit_enum_diagnostics"]={"rendered":[audit_enum_pair(*entry) for entry in entries],"dom":dom_enums}
    save()
    audit_exact=exact_audit_entries(entries)
    checkpoint("allow","audit-order-and-status-exact",audit_exact)
    if not audit_exact:
        raise RuntimeError("Expected exactly one start/end per denied or approved HTML case")
    audit_clean=not any(marker in table.get_property("textContent") for marker in tap.private_markers())
    checkpoint("allow","audit-private-data-absent",audit_clean)
    if not audit_clean:
        raise RuntimeError("Private HTML payload or path in visible audit table")
    mark("allow","visible_audit_metadata_only")
    mark("allow","exact_three_starts_two_failed_one_successful_end")
    phase("html-redacted-audit-back-to-workspace")
    btn("Back to workspace").click()
    checkpoint("allow","back-to-workspace-click-completed",True)
    tap.begin("after")
    phase("html-ordinary-followup")
    before=submit("/solo Reply with only the word READY. Do not use tools.","html-after")
    receipt(before,"after")
    phase("html-ordinary-followup-exact-final")
    exact_final(before,"after",FOLLOWUP)
    phase("html-ordinary-followup-terminal-scope")
    settled(before,"after","completed")
    phase("html-ordinary-followup-wire-and-redaction")
    wait(lambda:tap.summary()["cases"]["after"]["genuine_exact_model_finals"]==1,20)
    checkpoint("after","real-model-final-receipt-exact",True)
    trace_exact=[e.get("type") for e in steps(before)]==["final_answer"]
    checkpoint("after","ordinary-final-only-trace-exact",trace_exact)
    if not trace_exact:
        raise RuntimeError("Ordinary follow-up unexpectedly used a tool")
    followup_clean=not any(marker in json.dumps(transcript()["events"],ensure_ascii=False) for marker in tap.private_markers())
    checkpoint("after","followup-private-data-absent",followup_clean)
    if not followup_clean:
        raise RuntimeError("Private HTML payload reappeared in follow-up activity")
    report["checks"].append("ordinary subsequent genuine Qwen task received no prior HTML payload, file metadata, tool or observation")
    save()
