"""Artifact-free lane: validate local native receipts, emit only fixed metadata.

Never prints a receipt, a subprocess error, filename, path, model response,
fixture value, credential, or other arbitrary field. No network or uploads.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from public_attachment_verbatim_scope import verify_environment, verified_source

MODEL={"ollama":"0.11.10","model":"qwen2.5:1.5b","digest":"65ec06548149b04c096a120e4a6da9d4017ea809c91734ea5631e89f96ddc57b"}
QWEN={"core":"linux-qwen.json","team":"linux-qwen-team.json","notes":"linux-qwen-notes.json",
      "lookup":"linux-qwen-note-lookup.json","html":"linux-qwen-html.json","text":"linux-qwen-text.json"}
SINGLE={"workflow":"linux-native-manual-workflow.json","windows-startup":"windows-startup.json","vault":"windows-vault.json","mac-package":"macos-package.json"}
WINDOWS_CHECKS=("installed exact packaged release executable","fresh first-run screen in installed Manus WebView2",
    "all three OS caption targets visible on screen while first-run wizard is open",
    "native minimize, maximize and restore system commands changed the installed window state before Skip Setup",
    "keyless Skip Setup -> Settings -> AI Models -> visible Ollama discovery",
    "real empty-host Ollama discovery failure reported without key",
    "Manage Endpoints opens working editor and saves local access point without key","native Close exited installed process")
VAULT_CHECKS=("credential-slot-was-empty","network-blocked-before-app-launch",
    "settings-saved-exact-synthetic-value-in-windows-credential-manager","fresh-process-found-saved-key-but-did-not-reveal-it",
    "settings-delete-removed-real-os-entry","fresh-process-and-os-both-confirmed-key-absent")
WORKFLOW={"manual_workflow_runs":4,"verified_visible_approval_actions":{"allow_once":11,"deny":1,"stop":1},
          "exact_word_counts_verified":[6,9],"denied_no_final":True,"stopped_no_final":True,
          "inert_preset_and_saved_reload":True,"no_chat_transcript_activity":True,"model_or_provider_configured_for_suite":False}
WORKFLOW_CHECKS=(
    'private Xvfb/DBus accessibility and loopback-only network',
    'exact installed executable owns the foreground native Manus view',
    'opened installed manual local workflow without configuring a model',
    'visible import and preset save preserved inert diagram only, never ran or changed draft',
    'explicit preset insertion copied visible bounded steps without saving, running or carrying input',
    'third operation denial after two approvals exposed no partial or final result',
    'fresh rerun required consent; Stop did not grant the pending copy or publish output',
    'fresh four independently approved operations returned exact six-word result',
    'saved copied graph reopened after renderer reload without input, output, approval or autorun',
    'different input produced exact nine-word result with four fresh approvals and no chat transcript activity',
    'closing WebDriver terminated the installed Manus process',
)

HTML_CASES=("deny-extract","deny-transfer","allow","after")
HTML_REPLY_CATEGORIES={"exact-proposal","different-proposal","exact-model-final","different-model-final",
                       "invalid-report-format","invalid-transport","invalid-stream","invalid-protocol","different-report","pending"}


NOTE_UI={prefix+"_"+flag for prefix in ("deny","allow") for flag in (
    "message_private","note_modal","note_tool_proposed","queue_bound","scope_released","selection_ui_committed")}
LOOKUP_UI=({prefix+"_"+flag for prefix in ("deny","allow") for flag in (
    "actual_note_tool_proposed","exact_one_time_modal","message_private","preview_exact_text","preview_unique",
    "preview_visible","queue_bound","scope_released","selection_ui_committed")} |
    {"exact_literal_and_local_provenance","no_post_approval_model_chat","ordinary_real_model_followup_without_note",
     "persisted_visible_provenance_after_reload","redacted_timeline_summary_index","typed_multiline_note_exact",
     "typed_title_exact","visible_local_provenance_and_literal"})
HTML_ATTACHED_UI={"fixture_bytes_and_path_verified","exact_selected_chip_visible","queue_binding_verified",
                  "real_proposal_and_first_exact_consent","scope_released"}
HTML_UI={"deny-extract":HTML_ATTACHED_UI|{"truthful_terminal_denial"},
    "deny-transfer":HTML_ATTACHED_UI|{"truthful_terminal_denial","exact_transfer_preview_and_recipient"},
    "allow":HTML_ATTACHED_UI|{"exact_transfer_preview_and_recipient","transfer_click_completed","exact_final_transcript",
        "exact_final_visible","timeline_summary_index_redacted","visible_audit_metadata_only","exact_three_starts_two_failed_one_successful_end"},
    "after":{"queue_binding_verified","scope_released","exact_final_transcript","exact_final_visible"}}
HTML_ROW_KEYS={"requests","proposal_requests","genuine_exact_proposals","approved_exact_observations",
               "generic_json_string_reports","genuine_exact_model_finals","reply_categories","violation_categories"}

# Failure evidence is a second, diagnostic-only projection. The allowlists
# below are fixed by the exact native harness source; never print arbitrary
# stage strings, exception messages, payloads or unrecognized keys/values.
HTML_STAGE_ALLOWLIST={"prepare","event-guard","waiting-for-pinned-native-preflight","install","provider-download","model-download",
    "isolated-native-runtime","starting-Ollama","starting-WebKitWebDriver","native-close",
    "html-deny-extract-select","html-deny-extract-proposal","html-deny-transfer-select","html-deny-transfer-proposal",
    "html-deny-transfer-exact-transfer-preview","html-allow-select","html-allow-proposal","html-allow-exact-transfer-preview",
    "html-allow-exact-final","html-allow-terminal-scope","html-allow-wire-final-receipt","html-allow-tool-trace-redaction",
    "html-allow-approved-observation-receipt","html-allow-timeline-summary-index-redaction","html-redacted-audit",
    "html-redacted-audit-exact-rows","html-redacted-audit-back-to-workspace","html-ordinary-followup","html-after",
    "html-ordinary-followup-exact-final","html-ordinary-followup-terminal-scope","html-ordinary-followup-wire-and-redaction"}
HTML_STATUS_ALLOWLIST={"incomplete","not-run","running","passed","failed"}
HTML_FAILURE_ALLOWLIST={"RuntimeError","TimeoutException","ValueError","TypeError","AssertionError","JSONDecodeError",
    "NoSuchElementException","StaleElementReferenceException","WebDriverException","ElementClickInterceptedException",
    "ElementNotInteractableException","InvalidSessionIdException","TimeoutError","OSError","SystemExit"}
HTML_SETTLE_CHECKPOINTS={"queue-terminal-status","modal-and-draft-scope-released","visible-model-chat-count-matches","wire-boundary-intact"}
HTML_FINAL_CHECKPOINTS=HTML_SETTLE_CHECKPOINTS|{"no-error-or-duplicate-final","persisted-reply-and-final-present",
    "agent-provenance-exact","private-file-provenance-exact","literal-report-provenance-exact","real-model-final-receipt-exact"}
HTML_POSTFINAL_CHECKPOINTS={"deny-extract":HTML_SETTLE_CHECKPOINTS,"deny-transfer":HTML_SETTLE_CHECKPOINTS,
    "allow":HTML_FINAL_CHECKPOINTS|{"literal-present","literal-unique","literal-textcontent-exact","literal-visible-text-exact",
        "literal-last-visible","literal-read-was-stale","trace-order-exact","tool-trace-redaction-exact","approved-observation-count-exact",
        "timeline-private-data-absent","summary-index-private-data-absent","summary-index-marker-ready","settings-click-completed",
        "audit-log-click-completed","audit-table-visible","audit-row-count-not-excessive","audit-row-count-exact","audit-row-structure-exact",
        "audit-order-and-status-exact","audit-private-data-absent","back-to-workspace-click-completed"},
    "after":HTML_FINAL_CHECKPOINTS|{"ordinary-visible-final-exact","ordinary-final-only-trace-exact","followup-private-data-absent"}}


def finite_label(value, allowed):
    return value if type(value) is str and value in allowed else "unclassified"


def project_boolean_checkpoints(value, wanted):
    # Missing, False, and invalid are distinct. Only keys from static sets may
    # leave the runner; unknown names are collapsed to a boolean shape flag.
    row=value if type(value) is dict else {}
    result={"true":[],"false":[],"missing":[],"invalid":[]}
    for key in sorted(wanted):
        group=("missing" if key not in row else "true" if row[key] is True else "false" if row[key] is False else "invalid")
        result[group].append(key)
    result["unexpected_shape"]=type(value) is not dict or bool(set(row)-set(wanted))
    return result



# Six pairs of fixed audit enum labels are the only additional diagnostic
# data allowed across the public runner boundary. Malformed values collapse
# completely; never echo a raw DOM string or relax valid_html().
AUDIT_EVENT_ENUM=frozenset(("tool_execution_start","tool_execution_end","empty","other","unavailable"))
AUDIT_STATUS_ENUM=frozenset(("success","failed","info","empty","other","unavailable"))

def project_html_audit_enums(value):
    valid=type(value) is dict and set(value)=={"rendered","dom"}
    if valid:
        for rows in value.values():
            if not (type(rows) is list and len(rows)==6 and all(type(pair) is list and len(pair)==2 and
                type(pair[0]) is str and pair[0] in AUDIT_EVENT_ENUM and type(pair[1]) is str and pair[1] in AUDIT_STATUS_ENUM for pair in rows)):
                valid=False
                break
    if not valid:return {"present":value is not None,"shape_valid":False}
    return {"present":True,"shape_valid":True,"rendered":value["rendered"],"dom":value["dom"]}


def project_html_diagnostics(receipt):
    ui=receipt.get("html_ui_evidence",{});diag=receipt.get("html_postfinal_checkpoints",{})
    ui=ui if type(ui) is dict else {};diag=diag if type(diag) is dict else {}
    return {"stage":finite_label(receipt.get("stage"),HTML_STAGE_ALLOWLIST),
        "status":finite_label(receipt.get("status"),HTML_STATUS_ALLOWLIST),
        "failure_type":finite_label(receipt.get("failure_type"),HTML_FAILURE_ALLOWLIST),
        "ui":{stage:project_boolean_checkpoints(ui.get(stage,{}),HTML_UI[stage]|({"native_webdriver_file_selection_unavailable"} if stage!="after" else set()))
               for stage in HTML_CASES},
        "postfinal":{stage:project_boolean_checkpoints(diag.get(stage,{}),HTML_POSTFINAL_CHECKPOINTS[stage]) for stage in HTML_CASES},
        "unexpected_case":bool(set(ui)-set(HTML_CASES) or set(diag)-set(HTML_CASES)),
        "audit_enums":project_html_audit_enums(receipt.get("html_audit_enum_diagnostics"))}


# Note failures were previously reduced to a single false bit. Publish only
# fixed stage/consent/answer-format categories and bounded counts; the original
# valid_notes() oracle remains authoritative and never consumes diagnostics.
NOTE_STAGE_ALLOWLIST={"visible-local-note-create","deny-before-note-content","deny-scope-release",
    "allow-exact-note-and-recipient","allow-scope-release","fresh-task-no-note-replay","native-note-complete"}
NOTE_OUTER_STAGE_ALLOWLIST={"prepare","event-guard","waiting-for-pinned-native-preflight","install","provider-download",
    "model-download","isolated-native-runtime","starting-Ollama","starting-WebKitWebDriver","native-close",
    "note-deny","note-allow","note-no-replay"}
NOTE_COUNT_KEYS={"requests","deny_requests","allow_requests","after_requests","rejected_chats","generic_report_requests"}
NOTE_WIRE_FLAGS={"violation","deny_has_bound_reference","allow_has_bound_reference","distinct_task_references",
    "approved_exact_note_observation","no_preapproval_private_note","no_note_replay"}
NOTE_REPORT_REPLY_CATEGORIES={"http-error","over-budget","incomplete-transport","malformed-stream","provider-error",
    "incomplete-stream","empty","null","invalid-format","exact-model-digits","different-model-digits","malformed-format","not-completed"}
NOTE_FOLLOWUP_CATEGORIES={"rejected","clean-followup","clean-followup-repair"}
NOTE_FOLLOWUP_REASONS={"title_present","code_present","stored_id_present","previous_reference_present","has_task_reference",
    "note_tool_schema_present","note_tool_marker_present","prior_note_objective_present","observation_present","ordinary-followup-budget"}
NOTE_ANSWER_CATEGORIES={"exact","different-digits","expected-and-other-number","expected-with-extra-format",
    "different-number-with-extra-format","no-ascii-digit-token"}
NOTE_ANSWER_FLAGS={"digits_only","expected_token_present","competing_numeric_token_present",
    "answer_exact","rendered_exact","rendered_matches_reply"}
NOTE_ANSWER_COUNT_KEYS={"expected_token_count","numeric_token_count"}


def project_note_diagnostics(receipt):
    wire=receipt.get("note_request_evidence",{}); answers=receipt.get("note_answer_evidence",{})
    wire_shape=type(wire) is dict; answer_shape=type(answers) is dict
    wire=wire if wire_shape else {}; answers=answers if answer_shape else {}
    wire_out={"counts":{k:wire[k] for k in sorted(NOTE_COUNT_KEYS) if integer(wire.get(k))},
        "flags":project_boolean_checkpoints({k:wire[k] for k in NOTE_WIRE_FLAGS if k in wire},NOTE_WIRE_FLAGS),
        "unexpected_shape":not wire_shape or bool(set(wire)-NOTE_COUNT_KEYS-NOTE_WIRE_FLAGS-{"report_reply_categories","followup_request_classifications"})}
    replies=wire.get("report_reply_categories")
    if type(replies) is list and len(replies)<=2 and all(type(x) is str and x in NOTE_REPORT_REPLY_CATEGORIES for x in replies):
        wire_out["report_replies"]=replies
    follow=wire.get("followup_request_classifications")
    if (type(follow) is list and len(follow)<=2 and all(type(x) is dict and set(x)=={"kind","violation_reasons"}
        and type(x["kind"]) is str and x["kind"] in NOTE_FOLLOWUP_CATEGORIES
        and type(x["violation_reasons"]) is list and len(x["violation_reasons"])<=len(NOTE_FOLLOWUP_REASONS)
        and all(type(y) is str and y in NOTE_FOLLOWUP_REASONS for y in x["violation_reasons"]) for x in follow)):
        wire_out["followup"]=follow
    safe_answers={}
    for label in ("allow","after"):
        row=answers.get(label,{})
        row_shape=type(row) is dict
        row=row if row_shape else {}
        safe_answers[label]={"category":finite_label(row.get("category"),NOTE_ANSWER_CATEGORIES),
            "counts":{k:row[k] for k in sorted(NOTE_ANSWER_COUNT_KEYS) if integer(row.get(k))},
            "flags":project_boolean_checkpoints({k:row[k] for k in NOTE_ANSWER_FLAGS if k in row},NOTE_ANSWER_FLAGS),
            "unexpected_shape":not row_shape or bool(set(row)-NOTE_ANSWER_FLAGS-NOTE_ANSWER_COUNT_KEYS-{"category"})}
    return {"stage":finite_label(receipt.get("note_stage"),NOTE_STAGE_ALLOWLIST),
        "outer_stage":finite_label(receipt.get("stage"),NOTE_OUTER_STAGE_ALLOWLIST),
        "status":finite_label(receipt.get("status"),HTML_STATUS_ALLOWLIST),
        "failure_type":finite_label(receipt.get("failure_type"),HTML_FAILURE_ALLOWLIST),
        "ui":project_boolean_checkpoints(receipt.get("note_ui_evidence",{}),NOTE_UI),
        "wire":wire_out,"answers":safe_answers,
        "unexpected_answer_case":not answer_shape or bool(set(answers)-{"allow","after"})}


def exact_true(value, keys):
    return type(value) is dict and set(value)==set(keys) and all(v is True for v in value.values())


def exact_typed_equal(value, expected):
    # Python treats True as 1 and 1.0 as 1. Native evidence must not.
    if type(value) is not type(expected):return False
    if type(expected) is dict:
        return set(value)==set(expected) and all(exact_typed_equal(value[k],v) for k,v in expected.items())
    if type(expected) is list:
        return len(value)==len(expected) and all(exact_typed_equal(a,b) for a,b in zip(value,expected))
    return value==expected


def request_totals(value, receipt, deny, allow, after):
    fields=("deny_requests","allow_requests","after_requests")
    return (all(integer(value.get(field),limits) for field,limits in zip(fields,(deny,allow,after)))
            and integer(value.get("requests")) and value["requests"]==sum(value[k] for k in fields)
            and integer(receipt.get("completed_local_chat_requests"),{value["requests"]}))


def integer(value, allowed=None):
    return type(value) is int and 0<=value<=32 and (allowed is None or value in allowed)


def all_true(value, keys):
    return type(value) is dict and all(value.get(k) is True for k in keys)


def sha_ok(value):
    return type(value) is str and re.fullmatch(r"[0-9a-fA-F]{64}",value) is not None


def checked_hash(path):
    if path.is_symlink() or not stat.S_ISREG(path.stat().st_mode) or path.stat().st_size>256*1024*1024:
        raise ValueError("invalid package")
    digest=hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda:stream.read(1024*1024),b""):digest.update(block)
    return digest.hexdigest()


def read_json(path, limit=131072):
    if path.is_symlink() or not stat.S_ISREG(path.stat().st_mode) or path.stat().st_size>limit:
        raise ValueError("invalid receipt")
    def unique_pairs(items):
        result={}
        for key,value in items:
            if key in result:raise ValueError("duplicate field")
            result[key]=value
        return result
    def reject_constant(_):raise ValueError("non-JSON constant")
    value=json.loads(path.read_text(encoding="utf-8-sig"),object_pairs_hook=unique_pairs,parse_constant=reject_constant)
    if type(value) is not dict:raise ValueError("invalid receipt")
    return value


def exact_model_base(value, source, package, executable):
    return (value.get("source_commit")==source and value.get("status")=="passed" and value.get("stage")=="native-close"
            and value.get("deb_sha256")==package and value.get("installed_exe_sha256")==executable
            and value.get("provider")==MODEL and value.get("selected_local_response_style")=="Repeatable (temperature 0)"
            and integer(value.get("completed_local_chat_requests")) and value["completed_local_chat_requests"]>0
            and "closing the isolated session terminated the native application" in value.get("checks",[]))


def valid_core(v):
    deny=v.get("deny_evidence",{})
    return (all_true(deny,("input_fidelity","visible_input_matches_live_proposal","deny_click_completed","truthful_terminal_denial"))
            and all(integer(deny.get(k),{0}) for k in ("successful_tool_results","completed_local_chats_after_denial","chat_http_records_after_denial"))
            and {"real local inference produced visible correct answer 42","one-time approval, exactly one real tool result 7, and visible model report of 7"}.issubset(v.get("checks",[])))


def valid_team(v):
    c=v.get("cases")
    if type(c) is not list or len(c)!=3:return False
    return all(type(row) is dict and row.get("case")==name and row.get("status")=="passed"
        and integer(row.get("observed_chats"),{chats}) and integer(row.get("observed_helper_completions"),{helpers})
        and all_true(row,("correct_input","text_only","no_tools_or_errors","expected_review_order","correct_answer","assistant_bubble_displayed","answer_visible"))
        for row,name,chats,helpers in zip(c,("solo","review","panel"),(1,3,4),(0,1,2)))


def valid_notes(v):
    e=v.get("note_request_evidence",{});a=v.get("note_answer_evidence",{});u=v.get("note_ui_evidence",{})
    return (v.get("note_stage")=="native-note-complete" and exact_true(u,NOTE_UI)
            and e.get("violation") is False and integer(e.get("rejected_chats"),{0})
            and all_true(e,("deny_has_bound_reference","allow_has_bound_reference","distinct_task_references","approved_exact_note_observation","no_preapproval_private_note","no_note_replay"))
            and request_totals(e,v,range(1,15),range(2,15),range(1,15)) and e["requests"]<=14 and integer(e.get("generic_report_requests"),{1,2})
            and all(all_true(a.get(k,{}),("answer_exact","rendered_exact","rendered_matches_reply")) for k in ("allow","after")))


def valid_lookup(v):
    e=v.get("local_lookup_request_evidence",{});u=v.get("lookup_ui_evidence",{})
    return (v.get("lookup_stage")=="native-local-lookup-complete" and v.get("result_kind")=="app-verified-local-lookup-not-model-report"
            and exact_true(u,LOOKUP_UI)
            and e.get("violation") is False and e.get("model_report_claimed") is False
            and integer(e.get("rejected_chats"),{0}) and integer(e.get("post_approval_requests"),{0})
            and request_totals(e,v,{1},{1},{1,2})
            and all_true(e,("deny_has_bound_reference","allow_has_bound_reference","distinct_task_references","no_note_data_on_wire","no_note_replay")))


def valid_html(v):
    e=v.get("html_attachment_request_evidence",{});u=v.get("html_ui_evidence",{}); c=e.get("cases",{})
    if type(c) is not dict or set(c)!=set(HTML_CASES) or type(u) is not dict or set(u)!=set(HTML_CASES):return False
    if not all(exact_true(u[k],HTML_UI[k]) for k in HTML_CASES):return False
    for k in HTML_CASES:
        row=c[k]
        if type(row) is not dict or set(row)!=HTML_ROW_KEYS:return False
        if not all(integer(row.get(field)) for field in HTML_ROW_KEYS-{"reply_categories","violation_categories"}):return False
        cats=row.get("reply_categories")
        if (type(cats) is not list or len(cats)!=row["requests"] or len(cats)>13
                or any(type(cat) is not str or cat not in HTML_REPLY_CATEGORIES-{"pending"} for cat in cats)
                or not exact_typed_equal(row.get("violation_categories"),[])
                or cats.count("exact-proposal")!=row["genuine_exact_proposals"]
                or cats.count("exact-model-final")!=row["genuine_exact_model_finals"]):return False
        proposal=k!="after"
        if proposal:
            if row["proposal_requests"] not in {1,2,3} or row["genuine_exact_proposals"]!=1:return False
        elif row["proposal_requests"] or row["genuine_exact_proposals"]:return False
        expected_reports=row["approved_exact_observations"]
        if k=="allow":
            if expected_reports not in {1,2} or row["generic_json_string_reports"]!=expected_reports or row["genuine_exact_model_finals"]!=1:return False
            if row["requests"]!=row["proposal_requests"]+expected_reports:return False
        elif k=="after":
            if row["requests"] not in {1,2} or expected_reports or row["generic_json_string_reports"] or row["genuine_exact_model_finals"]!=1:return False
        elif (expected_reports or row["generic_json_string_reports"] or row["genuine_exact_model_finals"] or
              row["requests"]!=row["proposal_requests"]):return False
    return (v.get("selection_method")=="standard WebDriver file input; not an OS file chooser"
            and e.get("violation") is False and integer(e.get("rejected_chats"),{0})
            and integer(e.get("requests")) and e["requests"]<=13
            and e["requests"]==sum(row["requests"] for row in c.values())
            and integer(v.get("completed_local_chat_requests"),{e["requests"]}))


# Exact text policy is additive. Keep the previously reviewed strict HTML
# validator/diagnostics unchanged and require all six model receipts.
TEXT_CASES=("deny-read","allow-lines","allow-unicode","allow-whitespace","after")
TEXT_ALLOW=TEXT_CASES[1:4]
TEXT_MAX_REQUESTS=20
TEXT_ATTACHED_UI={"fixture_bytes_and_path_verified","exact_selected_chip_visible","queue_binding_verified",
                  "real_proposal_and_exact_one_time_consent","scope_released"}
TEXT_SUCCESS_UI=TEXT_ATTACHED_UI|{"consent_click_completed","exact_final_transcript","exact_final_visible",
                    "exact_wire_observation","exact_successful_tool_trace","timeline_summary_index_redacted"}
TEXT_UI={**{stage:TEXT_SUCCESS_UI for stage in TEXT_ALLOW},
        "deny-read":TEXT_ATTACHED_UI|{"truthful_terminal_denial"},
        "audit":{"visible_audit_metadata_only","exact_four_starts_one_failed_three_successful_end","back_to_workspace"},
        "after":{"queue_binding_verified","scope_released","exact_final_transcript","exact_final_visible",
                 "ordinary_final_only_trace","no_private_replay"}}
TEXT_FINAL_CHECKPOINTS=HTML_SETTLE_CHECKPOINTS|{"no-error-or-duplicate-final","persisted-reply-and-final-present",
            "distinct-model-and-file-provenance-exact","real-model-final-receipt-exact"}
TEXT_LITERAL_CHECKPOINTS={"literal-present","literal-textcontent-exact","literal-current-unique",
            "literal-whitespace-preserved","literal-visible-words-exact","literal-inert-markup","literal-last-visible"}
TEXT_SUCCESS_CHECKPOINTS=TEXT_FINAL_CHECKPOINTS|TEXT_LITERAL_CHECKPOINTS|{"approved-observation-count-exact",
            "successful-redacted-tool-trace-exact","timeline-private-data-absent","summary-index-private-data-absent",
            "summary-index-marker-ready"}
TEXT_REQUIRED_CHECKPOINTS={**{stage:TEXT_SUCCESS_CHECKPOINTS for stage in TEXT_ALLOW},
            "deny-read":HTML_SETTLE_CHECKPOINTS,
            "audit":{"audit-row-count-exact","audit-order-and-status-exact","audit-private-data-absent"},
            "after":TEXT_FINAL_CHECKPOINTS|{"ordinary-visible-final-exact","ordinary-reply-task-owner-exact","ordinary-session-current","ordinary-id-well-formed","ordinary-unique-row","ordinary-unique-prose","ordinary-dom-text-exact","ordinary-selenium-text-exact","ordinary-exact-row-last-displayed","ordinary-feed-viewport-hit","ordinary-feed-owned","ordinary-feed-overflow-scrollable","ordinary-document-foreground","ordinary-viewport-rect-finite","ordinary-viewport-intersection-positive","ordinary-viewport-minimum-sliver","ordinary-prose-midpoint-hit"}}
TEXT_ORDINARY_DIAGNOSTICS={"ordinary-feed-near-tail","ordinary-prose-overlaps-feed","ordinary-prose-overlaps-window","ordinary-midpoint-hit-owned-row"}
TEXT_ALLOWED_CHECKPOINTS={stage:flags|({"literal-read-was-stale"} if stage in TEXT_ALLOW else
                                      TEXT_ORDINARY_DIAGNOSTICS if stage=="after" else set())
            for stage,flags in TEXT_REQUIRED_CHECKPOINTS.items()}
TEXT_STAGE_ALLOWLIST={"prepare","event-guard","waiting-for-pinned-native-preflight","install","provider-download",
    "model-download","isolated-native-runtime","starting-Ollama","starting-WebKitWebDriver","native-close",
    "text-redacted-audit","text-ordinary-followup","text-after","text-after-exact-final","text-after-terminal-scope",
    "text-after-wire-and-redaction"}|{f"text-{stage}-{suffix}" for stage in TEXT_CASES[:4] for suffix in ("select","proposal")}|{
        f"text-{stage}-{suffix}" for stage in TEXT_ALLOW for suffix in ("exact-final","terminal-scope","wire-final-receipt",
            "tool-trace-redaction","timeline-summary-index")}
PROPOSAL_RETRY_CATEGORIES={"different-proposal","invalid-transport","invalid-stream","invalid-protocol"}
REPORT_RETRY_CATEGORIES={"different-model-final","invalid-report-format","invalid-transport","invalid-stream"}
AFTER_RETRY_CATEGORIES={"different-report","different-model-final","invalid-protocol","invalid-transport","invalid-stream"}


def valid_text(v):
    e=v.get("text_attachment_request_evidence",{});u=v.get("text_ui_evidence",{});checks=v.get("text_postfinal_checkpoints",{})
    if type(e) is not dict or set(e)!={"requests","violation","rejected_chats","cases"}:return False
    c=e["cases"]
    if type(c) is not dict or set(c)!=set(TEXT_CASES) or type(u) is not dict or set(u)!=set(TEXT_UI):return False
    if not all(exact_true(u[k],TEXT_UI[k]) for k in TEXT_UI):return False
    if type(checks) is not dict or set(checks)!=set(TEXT_REQUIRED_CHECKPOINTS):return False
    for stage,flags in TEXT_REQUIRED_CHECKPOINTS.items():
        row=checks[stage]
        if type(row) is not dict or not flags<=set(row)<=TEXT_ALLOWED_CHECKPOINTS[stage] or any(type(x) is not bool for x in row.values()) or not all(row[f] is True for f in flags):return False
    for stage in TEXT_CASES:
        row=c[stage]
        if type(row) is not dict or set(row)!=HTML_ROW_KEYS:return False
        if not all(integer(row.get(key)) for key in HTML_ROW_KEYS-{"reply_categories","violation_categories"}):return False
        cats=row["reply_categories"]
        if (type(cats) is not list or len(cats)!=row["requests"] or len(cats)>TEXT_MAX_REQUESTS
            or any(type(x) is not str or x not in HTML_REPLY_CATEGORIES-{"pending"} for x in cats)
            or not exact_typed_equal(row["violation_categories"],[])
            or cats.count("exact-proposal")!=row["genuine_exact_proposals"]
            or cats.count("exact-model-final")!=row["genuine_exact_model_finals"]):return False
        p=row["proposal_requests"];q=row["approved_exact_observations"]
        if stage=="after":
            if p or row["genuine_exact_proposals"] or q or row["generic_json_string_reports"] or row["genuine_exact_model_finals"]!=1 or len(cats) not in {1,2} or cats[-1]!="exact-model-final" or any(x not in AFTER_RETRY_CATEGORIES for x in cats[:-1]):return False
            continue
        if p not in {1,2,3} or row["genuine_exact_proposals"]!=1 or len(cats)<p or cats[p-1]!="exact-proposal" or any(x not in PROPOSAL_RETRY_CATEGORIES for x in cats[:p-1]):return False
        if stage in TEXT_ALLOW:
            if q not in {1,2} or row["generic_json_string_reports"]!=q or row["genuine_exact_model_finals"]!=1 or len(cats)!=p+q or cats[-1]!="exact-model-final" or any(x not in REPORT_RETRY_CATEGORIES for x in cats[p:-1]):return False
        elif q or row["generic_json_string_reports"] or row["genuine_exact_model_finals"] or len(cats)!=p:return False
    return (v.get("selection_method")=="standard WebDriver file input; not an OS file chooser"
        and exact_typed_equal(v.get("text_acceptance_limits"),{"wall_seconds":900,"admitted_chat_requests":20})
        and e["violation"] is False and integer(e["rejected_chats"],{0})
        and integer(e["requests"]) and e["requests"]<=TEXT_MAX_REQUESTS
        and e["requests"]==sum(row["requests"] for row in c.values())
        and integer(v.get("completed_local_chat_requests"),{e["requests"]}))


def project_text_diagnostics(receipt):
    u=receipt.get("text_ui_evidence",{});c=receipt.get("text_postfinal_checkpoints",{})
    u=u if type(u) is dict else {};c=c if type(c) is dict else {}
    return {"stage":finite_label(receipt.get("stage"),TEXT_STAGE_ALLOWLIST),
            "status":finite_label(receipt.get("status"),HTML_STATUS_ALLOWLIST),
            "failure_type":finite_label(receipt.get("failure_type"),HTML_FAILURE_ALLOWLIST),
            "ui":{stage:project_boolean_checkpoints(u.get(stage,{}),flags|({"native_webdriver_file_selection_unavailable"} if stage in TEXT_CASES[:4] else set()))
                  for stage,flags in TEXT_UI.items()},
            "postfinal":{stage:project_boolean_checkpoints(c.get(stage,{}),flags)
                  for stage,flags in TEXT_ALLOWED_CHECKPOINTS.items()}}


VALIDATORS={"core":valid_core,"team":valid_team,"notes":valid_notes,"lookup":valid_lookup,"html":valid_html,"text":valid_text}


def projected_model(kind,v,source,package,exe):
    # No arbitrary value from a receipt enters the public log; validators can
    # inspect it locally, but only fixed statuses and whitelisted counts leave.
    projected={"passed":False}
    try: projected["passed"]=exact_model_base(v,source,package,exe) and VALIDATORS[kind](v)
    except Exception: pass
    if integer(v.get("completed_local_chat_requests")):projected["completed_chats"]=v["completed_local_chat_requests"]
    if kind=="notes":
        projected["diagnostics"]=project_note_diagnostics(v)
    if kind=="html":
        projected["diagnostics"]=project_html_diagnostics(v)
        current=v.get("html_attachment_request_evidence",{});cases=current.get("cases",{}) if type(current) is dict else {}
        if type(cases) is dict:
            checked={}
            for label in HTML_CASES:
                row=cases.get(label)
                if type(row) is not dict:continue
                summary={k:row[k] for k in ("genuine_exact_proposals","approved_exact_observations","generic_json_string_reports","genuine_exact_model_finals") if integer(row.get(k))}
                cats=row.get("reply_categories")
                if type(cats) is list and len(cats)<=13 and all(type(c) is str and c in HTML_REPLY_CATEGORIES for c in cats):summary["reply_categories"]=cats
                checked[label]=summary
            projected["cases"]=checked
    if kind=="text":
        projected["diagnostics"]=project_text_diagnostics(v)
        current=v.get("text_attachment_request_evidence",{});cases=current.get("cases",{}) if type(current) is dict else {}
        if type(cases) is dict:
            out={}
            for stage in TEXT_CASES:
                r=cases.get(stage)
                if type(r) is not dict:continue
                row={k:r[k] for k in ("genuine_exact_proposals","approved_exact_observations","generic_json_string_reports","genuine_exact_model_finals") if integer(r.get(k))}
                cats=r.get("reply_categories")
                if type(cats) is list and len(cats)<=TEXT_MAX_REQUESTS and all(type(k) is str and k in HTML_REPLY_CATEGORIES for k in cats):row["reply_categories"]=cats
                out[stage]=row
            projected["cases"]=out
    return projected


def one_package(directory, pattern):
    if directory.is_symlink():raise ValueError("package directory")
    matches=list(directory.glob(pattern));
    if len(matches)!=1:raise ValueError("package count")
    return matches[0]


def package_path(kind,source):
    if kind=="vault":return one_package(Path("src-tauri/target/release/bundle/nsis"),"*.exe")
    stamp=Path("native-artifacts/source-commit.txt")
    if stamp.is_symlink() or stamp.stat().st_size!=41 or stamp.read_text(encoding="ascii").strip()!=source:raise ValueError("source stamp")
    pattern="*.deb" if kind in {"qwen","workflow"} else "*.exe" if kind=="windows-startup" else "Manus-macos-arm64.zip"
    return one_package(Path("native-artifacts"),pattern)


def linux_executable_hash():
    actual=checked_hash(Path("/usr/bin/manus-tauri"));pristine=checked_hash(Path(os.environ["RUNNER_TEMP"])/"manus-deb/usr/bin/manus-tauri")
    if actual!=pristine:raise ValueError("installed identity")
    return actual


def valid_single(kind,v,source,package,exe):
    if v.get("source_commit")!=source or v.get("status")!="passed":return False
    if kind=="workflow":
        return (v.get("stage")=="complete" and v.get("deb_sha256")==package and v.get("installed_exe_sha256")==exe
                and v.get("method")=="installed native GTK WebView; explicit local text workflow; no model or provider fixture"
                and exact_typed_equal(v.get("manual_workflow"),WORKFLOW) and exact_typed_equal(v.get("checks"),list(WORKFLOW_CHECKS)))
    if kind=="windows-startup":
        return (v.get("installer_sha256", "").lower()==package and integer(v.get("installer_exit_code"),{0})
                and sha_ok(v.get("installed_executable_sha256")) and v.get("installed_executable_sha256")==v.get("expected_nsis_executable_sha256")
                and sha_ok(v.get("standalone_executable_sha256")) and v.get("passed")==list(WINDOWS_CHECKS)
                and all(all_true(v.get("caption_targets",{}).get(name,{}),("Found",)) for name in ("Minimize","Maximize","Restore","Close","Close after setup")))
    if kind=="vault":return v.get("checks")==list(VAULT_CHECKS) and v.get("cleanup")=="slot-absent" and v.get("failed_at") is None
    if kind=="mac-package":
        return (v.get("stage")=="complete" and v.get("archive_sha256")==package and sha_ok(v.get("executable_sha256"))
                and v.get("architecture")=="arm64" and v.get("bundle_identity_verified") is True
                and v.get("configured_minimum")==v.get("plist_minimum")==v.get("macho_minimum")=="11.0.0"
                and v.get("runtime_launch_verified") is False and v.get("notarization_verified") is False)
    return False


def main():
    parser=argparse.ArgumentParser();parser.add_argument("kind",choices=("qwen",*SINGLE));parser.add_argument("exit_code",type=int);args=parser.parse_args()
    summary={"suite":args.kind,"passed":False}
    try:
        source=subprocess.check_output(["git","rev-parse","HEAD"],text=True,stderr=subprocess.DEVNULL).strip()
        event=read_json(Path(os.environ["GITHUB_EVENT_PATH"]),2_000_000)
        if not verify_environment(event,source,os.environ) or not verified_source():raise ValueError("scope")
        summary["source_commit"]=source
        package=checked_hash(package_path(args.kind,source));summary["package_sha256"]=package
        exe=linux_executable_hash() if args.kind in {"qwen","workflow"} else None
        if exe:summary["installed_executable_sha256"]=exe
        directory=Path("native-smoke-evidence")
        if directory.is_symlink():raise ValueError("evidence directory")
        if args.kind=="qwen":
            outcomes={}
            for kind,filename in QWEN.items():
                try:outcomes[kind]=projected_model(kind,read_json(directory/filename),source,package,exe)
                except Exception:outcomes[kind]={"passed":False}
            summary["models"]=outcomes
            summary["passed"]=args.exit_code==0 and all(v["passed"] is True for v in outcomes.values())
        else:
            v=read_json(directory/SINGLE[args.kind]);summary["passed"]=args.exit_code==0 and valid_single(args.kind,v,source,package,exe)
            if summary["passed"] and args.kind=="windows-startup":summary["installed_executable_sha256"]=v["installed_executable_sha256"].lower()
            if summary["passed"] and args.kind=="mac-package":summary["mac_executable_sha256"]=v["executable_sha256"].lower();summary["runtime_launch_verified"]=False
            if summary["passed"] and args.kind=="workflow":summary["manual_runs"]=4;summary["word_counts"]=[6,9]
            if summary["passed"] and args.kind=="vault":summary["synthetic_slot_absent"]=True
    except Exception:
        summary["passed"]=False
    print("ARTIFACT_FREE_NATIVE",json.dumps(summary,sort_keys=True,separators=(",",":")))
    return 0 if summary["passed"] else 1

if __name__=="__main__":sys.exit(main())
