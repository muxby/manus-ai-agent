"""Optional installed-Linux Qwen reviewer acceptance; never approve an action."""
import json
import re
import time

ORCH = "Orchestrator: "
REVIEWS = {
    "reviewer": "Check the draft for mistakes and omissions. Give a short independent assessment.",
    "alternative": "Consider another approach and the tradeoffs. Give a short independent assessment.",
}
CASES = (
    ("solo", "/solo /text What is the opposite of left? Reply with one word.",
     r"(?:the opposite of left is )?right[.!]?", ()),
    ("review", "/review /text Mixing blue and yellow paint makes which color? Reply with one word.",
     r"(?:(?:mixing )?blue and yellow(?: paint)? (?:make|makes|gives|produce|produces) )?green[.!]?", ("reviewer",)),
    ("panel", "/panel /text Which number is largest: 12, 19, or 15? Reply with the number.",
     r"(?:(?:the )?(?:largest|greatest) number is )?(?:19|nineteen)(?: is the (?:largest|greatest)(?: number)?)?[.!]?",
     ("reviewer", "alternative")),
)


EXPECTED_TOKEN = {"solo":r"\bright\b", "review":r"\bgreen\b", "panel":r"\b(?:19|nineteen)\b"}


def expected_events(roles):
    series = [(ORCH+"task_delegated", "Using ollama/qwen2.5:1.5b")]
    for role in roles:
        series += [(ORCH+"sub_agent_spawned", REVIEWS[role]),
                   (ORCH+"sub_agent_completed", "Review received: "+role)]
    if roles:
        series += [(ORCH+"synthesis_started", "Combining independent reviews"),
                   (ORCH+"synthesis_complete", "Review complete")]
    return series


def run_team_smoke(output, meta, driver, submit, transcript, chat_count, wait):
    report = {
        "source_commit": meta["source_commit"], "provider": meta["provider"],
        "installed_exe_sha256": meta["installed_exe_sha256"],
        "method": "fresh isolated installed Linux app using same package and pinned loopback Ollama model as core acceptance",
        "status": "running", "cases": [],
    }

    def save():
        output.write_text(json.dumps(report, indent=2)+"\n")

    try:
        save()
        if chat_count() != 0:
            raise RuntimeError("The independent team suite must start with no inference history")
        for stage, prompt, answer_pattern, roles in CASES:
            case = {"case": stage, "expected_helpers": len(roles),
                    "expected_chats": 1+len(roles)+bool(roles), "status": "started"}
            report["cases"].append(case)
            save()
            chat_baseline = chat_count()
            msg_baseline, event_baseline = submit(prompt, "team-"+stage)
            before = time.monotonic()

            def finished():
                t = transcript()
                events = t["events"][event_baseline:]
                msgs = t["msgs"][msg_baseline:]
                assistant = [m for m in msgs if m.get("role") == "assistant"]
                users = [m for m in msgs if m.get("role") == "user"]
                finals = [e for e in events if e.get("type") == "final_answer"]
                orch = [e for e in events if e.get("label", "").startswith(ORCH)]
                observations = [(e["label"], e.get("detail")) for e in orch]
                dialogs = driver.find_elements("css selector", '[role=dialog][aria-modal=true]')
                bad_event = any(e.get("type") in ("error", "tool_call", "tool_result", "breakpoint_hit") for e in events)
                case.update(observed_chats=chat_count()-chat_baseline,
                            observed_helper_completions=sum(e["label"] == ORCH+"sub_agent_completed" for e in orch),
                            correct_input=(len(users)==1 and users[0].get("content")==prompt),
                            text_only=any(e.get("type")=="status_change" and
                                          e.get("detail")=="Text only; tools disabled" for e in events),
                            no_tools_or_errors=not bad_event and not any(x.is_displayed() for x in dialogs),
                            terminal_count=len(finals), assistant_count=len(assistant),
                            expected_review_order=observations==expected_events(roles),
                            elapsed_s=round(time.monotonic()-before,1))
                if not case["no_tools_or_errors"]:
                    raise RuntimeError("unexpected tool or error")
                if any(e["label"]==ORCH+"sub_agent_failed" for e in orch):
                    raise RuntimeError("reviewer or synthesis failed")
                if (case["observed_chats"]>case["expected_chats"] or len(assistant)>1 or
                        len(finals)>1 or len(users)>1):
                    raise RuntimeError("extra generation or duplicate transcript")
                if not assistant or not finals or case["observed_chats"]<case["expected_chats"]:
                    return False
                if (not case["correct_input"] or not case["expected_review_order"] or not case["text_only"] or
                        not users[0].get("taskId") or users[0]["taskId"]!=assistant[0].get("taskId") or
                        finals[0].get("detail")!=assistant[0].get("content") or events[-1]!=finals[0]):
                    raise RuntimeError("task attribution or review order incorrect")
                content = assistant[0].get("content", "").strip()
                answer = " ".join(content.replace("**", "").strip(chr(96)).split())
                # Token presence is not a semantic or exact-format pass.
                case["expected_token_present"] = bool(re.search(EXPECTED_TOKEN[stage], answer, re.I))
                case["correct_answer"] = bool(re.fullmatch(answer_pattern, answer, re.I))
                rendered = driver.find_elements("css selector", '[data-index] .prose')
                case["assistant_bubble_displayed"] = bool(rendered) and rendered[-1].is_displayed()
                case["answer_visible"] = (case["assistant_bubble_displayed"] and " ".join(rendered[-1].text.split()) == answer)
                if not case["answer_visible"]:
                    return False
                if not case["correct_answer"]:
                    raise RuntimeError("unexpected answer")
                return True

            wait(finished, 150)
            case["status"] = "passed"
            save()
            print("PASS: native Qwen team", stage, flush=True)
        report["status"] = "passed"
        return True
    except Exception as exc:
        report.update(status="failed", failure_type=type(exc).__name__)
        if report["cases"]:
            report["cases"][-1]["status"] = "failed"
        print("FAIL: native Qwen team", type(exc).__name__, flush=True)
        return False
    finally:
        save()
