"""Daily genuine local-Qwen subset; typed-only public receipt, no arbitrary data."""
import hashlib,json,os,re,stat,subprocess,sys
from pathlib import Path
from public_daily_qwen_scope import verify_environment,verified_source

MODEL={"ollama":"0.11.10","model":"qwen2.5:1.5b","digest":"65ec06548149b04c096a120e4a6da9d4017ea809c91734ea5631e89f96ddc57b"}
SUITES={"core":4,"team":8,"cancel":1}
STAGES={"prepare","install","provider-download","model-download","isolated-native-runtime","starting-Ollama","starting-WebKitWebDriver",
        "direct-answer","allow-once","deny","deny-proposal","deny-preview","deny-click","deny-terminal","deny-chat","deny-http",
        "team-solo","team-review","team-panel","stop","native-close"}
CANCEL_KEYS={"exact_proposal","visible_preview","stop_clicked","no_result_or_final","queue_cancelled","graph_cancelled","no_coordination_activity"}
TEAM_FLAGS=("correct_input","text_only","no_tools_or_errors","expected_review_order","correct_answer","assistant_bubble_displayed","answer_visible")

DENIAL_MESSAGE="Permission not granted for Utility.wordCount. The tool did not run, and the task was stopped."
DENY_GEOMETRY=("unobserved","identity-refused","inactive-document","dialog-present","hidden","zero-area","invalid-geometry",
               "viewport-unverified","viewport-clipped","ancestor-clipped","probe-covered","full-hit")
DENY_PHASE_FIELDS={
    "submitted":("unobserved","yes"),
    "proposal_kind":("unobserved","not-yet","exact","alternate","invalid-or-extra"),
    "dialog":("unobserved","not-yet","unique","ambiguous","wrong"),
    "pre_result_or_final":("unobserved","none","observed"),
    "preview":("unobserved","not-full-hit","full-hit","matches-proposal","mismatch"),
    "decision":("unobserved","ready","returned"),
    "terminal":("unobserved","pending","exact","invalid"),
    "chat_row":("unobserved","dialog-present","not-mounted","ambiguous","mounted-hidden","mounted-not-full-hit","full-hit","full-hit-exact","full-hit-mismatch","changed","boolean-contradiction"),
    "field_geometry":DENY_GEOMETRY,"paragraph_geometry":DENY_GEOMETRY,
    "rendered_read":("unobserved","armed","returned"),
    "after_deny_http":("unobserved","yes","no"),
}
DENY_PHASE_POSITIVE={"submitted":"yes","proposal_kind":"exact","dialog":"unique","pre_result_or_final":"none",
    "preview":"matches-proposal","decision":"returned","terminal":"exact","chat_row":"full-hit-exact",
    "field_geometry":"full-hit","paragraph_geometry":"full-hit","rendered_read":"returned","after_deny_http":"yes"}
DENY_COUNT_KEYS={"before_completed","before_http","terminal_completed_delta","terminal_http_delta","closed_completed_delta","closed_http_delta"}
DENY_COUNTS_POSITIVE={"before_completed":4,"before_http":4,"terminal_completed_delta":0,"terminal_http_delta":0,"closed_completed_delta":0,"closed_http_delta":0}
CLEANUP_FIELDS={"driver_quit":("unobserved","yes","no"),"owned_app_exit":("unobserved","absent","different-birth","unverified"),
                "services_stopped":("unobserved","yes","no"),"logs_closed":("unobserved","yes","no")}

def typed_enum_receipt(v,allowed):
    if type(v) is not dict or set(v)!=set(allowed):return None
    if any(type(v[k]) is not str or v[k] not in options for k,options in allowed.items()):return None
    return dict(v)

def typed_deny_phase(v):
    typed=typed_enum_receipt(v,DENY_PHASE_FIELDS)
    if typed is None:return None
    geometry=(typed["field_geometry"],typed["paragraph_geometry"])
    if typed["chat_row"] in {"full-hit","full-hit-exact","full-hit-mismatch"} and geometry!=("full-hit","full-hit"):return None
    if typed["chat_row"]=="mounted-not-full-hit" and ("unobserved" in geometry or geometry==("full-hit","full-hit")):return None
    if typed["chat_row"] in {"unobserved","dialog-present","not-mounted","ambiguous","changed","boolean-contradiction","mounted-hidden"} and geometry!=("unobserved","unobserved"):return None
    if typed["chat_row"] in {"full-hit-exact","full-hit-mismatch"} and typed["rendered_read"]!="returned":return None
    return typed

def typed_deny_geometry(v):
    return typed_enum_receipt(v,{"field":DENY_GEOMETRY[1:],"paragraph":DENY_GEOMETRY[1:]})
def typed_cleanup(v):return typed_enum_receipt(v,CLEANUP_FIELDS)
def typed_deny_counts(v):
    if type(v) is not dict or set(v)!=DENY_COUNT_KEYS:return None
    if any(n is not None and (type(n) is not int or not 0<=n<=32) for n in v.values()):return None
    return dict(v)

def positive_cleanup(v):
    x=typed_cleanup(v)
    return x is not None and x=={"driver_quit":"yes","owned_app_exit":"absent","services_stopped":"yes","logs_closed":"yes"}

NAV_FIELDS={
    "eligibility":("not-run","direct-passed","exact-viewport-clip","other-refused","late-direct-available"),
    "button":("unobserved","missing","ambiguous","identity-refused","dialog-present","not-full-hit","full-hit"),
    "action":("unobserved","ready","returned","failed","refused-before-click"),
    "pre_source":("unobserved","current","refused"),
    "pre_counts":("unobserved","zero","nonzero"),
    "post_source":("unobserved","current","refused"),
    "post_control":("unobserved","full-hit","identity-refused","dialog-present","not-full-hit"),
    "outer":("unobserved","stable","changed"),
    "motion":("unobserved","toward-tail","not-toward-tail"),
    "post_row":DENY_PHASE_FIELDS["chat_row"],
    "field_geometry":DENY_GEOMETRY,"paragraph_geometry":DENY_GEOMETRY,
    "read_gate":("unobserved","full-hit-current"),
    "rendered_read":DENY_PHASE_FIELDS["rendered_read"],
    "visible_exact":("unobserved","yes","no"),
    "post_counts":("unobserved","zero","nonzero"),
}
NAV_DIRECT_CLIP={**DENY_PHASE_POSITIVE,"chat_row":"mounted-not-full-hit","field_geometry":"viewport-clipped",
                 "paragraph_geometry":"viewport-clipped","rendered_read":"unobserved","after_deny_http":"unobserved"}
NAV_POSITIVE={"eligibility":"exact-viewport-clip","button":"full-hit","action":"returned",
              "pre_source":"current","pre_counts":"zero","post_source":"current","post_control":"full-hit","outer":"stable","motion":"toward-tail",
              "post_row":"full-hit-exact","field_geometry":"full-hit","paragraph_geometry":"full-hit",
              "read_gate":"full-hit-current","rendered_read":"returned","visible_exact":"yes","post_counts":"zero"}

def typed_navigation(v,initial):
    n=typed_enum_receipt(v,NAV_FIELDS)
    if n is None:return None
    direct=typed_deny_phase(initial)
    eligibility=n["eligibility"]
    if eligibility=="not-run":
        if initial is not None:return None
    elif eligibility=="direct-passed":
        if direct is None or direct!={**DENY_PHASE_POSITIVE,"after_deny_http":"unobserved"}:return None
    elif eligibility in {"exact-viewport-clip","late-direct-available"}:
        if direct!=NAV_DIRECT_CLIP:return None
    elif direct is None:return None
    if eligibility!="exact-viewport-clip":
        if any(n[k]!="unobserved" for k in NAV_FIELDS if k!="eligibility"):return None
        return n
    # A returned or failed user action must have been authorized by the
    # immutable exact direct clip and current visible control. Later failure
    # can change separate post fields, never these preconditions.
    action=n["action"]
    if action!="unobserved" and (n["button"]!="full-hit" or n["pre_source"]!="current" or n["pre_counts"]!="zero"):return None
    if action=="unobserved" and any(n[k]!="unobserved" for k in ("post_source","post_control","outer","motion","post_row","field_geometry","paragraph_geometry","read_gate","rendered_read","visible_exact","post_counts")):return None
    if action!="returned" and any(n[k]!="unobserved" for k in ("post_source","post_control","outer","motion","post_row","field_geometry","paragraph_geometry","read_gate","rendered_read","visible_exact","post_counts")):return None
    if typed_deny_phase({**NAV_DIRECT_CLIP,"chat_row":n["post_row"],"field_geometry":n["field_geometry"],
                         "paragraph_geometry":n["paragraph_geometry"],"rendered_read":n["rendered_read"]}) is None:return None
    if n["rendered_read"]!="unobserved" and (action!="returned" or n["read_gate"]!="full-hit-current" or "unobserved" in (n["post_source"],n["post_row"],n["post_counts"])):return None
    if n["rendered_read"]=="unobserved" and n["read_gate"]!="unobserved":return None
    if n["visible_exact"]=="yes" and n!=NAV_POSITIVE:return None
    if n["visible_exact"]=="no" and n!={**NAV_POSITIVE,"post_row":"full-hit-mismatch","visible_exact":"no"}:return None
    if n["post_row"]=="full-hit-exact" and n["visible_exact"]!="yes":return None
    if n["post_row"]=="full-hit-mismatch" and n["visible_exact"]!="no":return None
    return n

DIRECT_BOUNDARY_FIELDS={
    "wait":("unobserved","entered","returned","expired","nested-command-timeout","exception"),
    "immediate_row":("unobserved","entered","same","ineligible","different","exception"),
    "old_hit":("unobserved","entered","passed","contradiction","exception"),
    "strict_pre_read":("unobserved","entered","full-hit","ineligible","exception"),
    "getter":("unobserved","armed","returned","exception"),
    "post_row":("unobserved","entered","same","ineligible","different","exception"),
    "post_validation":("unobserved","entered","passed","contradiction","mismatch","source-refused","exception"),
    "failure_boundary":("unobserved","direct-wait","immediate-row","old-hit","strict-pre-read","getter","post-row","post-validation"),
    "failure_kind":("unobserved","wait-expired","nested-command-timeout","webdriver-timeout","webdriver-stale-element","webdriver-no-element","webdriver-other","wall-timeout","runtime-refused","explicit-refused","other-exception"),
    "first_clip":("unobserved","ineligible","verified","refused"),
}

def typed_direct_boundary(value):
    d=typed_enum_receipt(value,DIRECT_BOUNDARY_FIELDS)
    if d is None:return None
    ordered=(("wait","returned"),("immediate_row","same"),("old_hit","passed"),("strict_pre_read","full-hit"),
             ("getter","returned"),("post_row","same"),("post_validation","passed"))
    for i,(key,positive) in enumerate(ordered):
        if d[key]!=positive and any(d[later]!="unobserved" for later,_ in ordered[i+1:]):return None
    # Terminal projection only: a started wait/recheck or armed getter
    # without a terminal result is not a classified failure or success.
    if any(d[k] in ("entered","armed") for k,_ in ordered):return None
    exceptions={"webdriver-timeout","webdriver-stale-element","webdriver-no-element","webdriver-other","wall-timeout","runtime-refused","other-exception"}
    outcomes={
        "wait":("direct-wait",{"expired":{"wait-expired"},"nested-command-timeout":{"nested-command-timeout"},"exception":exceptions}),
        "immediate_row":("immediate-row",{"ineligible":{"explicit-refused"},"different":{"explicit-refused"},"exception":exceptions|{"nested-command-timeout"}}),
        "old_hit":("old-hit",{"contradiction":{"explicit-refused"},"exception":exceptions}),
        "strict_pre_read":("strict-pre-read",{"ineligible":{"explicit-refused"},"exception":exceptions}),
        "getter":("getter",{"exception":exceptions}),
        "post_row":("post-row",{"ineligible":{"explicit-refused"},"different":{"explicit-refused"},"exception":exceptions|{"nested-command-timeout"}}),
        "post_validation":("post-validation",{"contradiction":{"explicit-refused"},"mismatch":{"explicit-refused"},"source-refused":{"explicit-refused"},"exception":exceptions}),
    }
    negatives=[k for k,_ in ordered if d[k] in outcomes[k][1]]
    if negatives:
        if len(negatives)!=1:return None
        key=negatives[0];boundary,kinds=outcomes[key]
        if d["failure_boundary"]!=boundary or d["failure_kind"] not in kinds[d[key]]:return None
    else:
        if d["failure_boundary"]!="unobserved" or d["failure_kind"]!="unobserved" or any(d[k]!=positive for k,positive in ordered):return None
    if d["first_clip"]!="unobserved" and d["wait"]=="unobserved":return None
    return d

DIRECT_STALE_MAX_DISCARDS=16
DIRECT_STALE_EMPTY={"observed":0,"discarded":0,"disposition":"none"}
DIRECT_STALE_REFUSALS=("limit-refused","deadline-refused","source-refused","continuation-refused","recheck-exception")

def typed_direct_stale(value,boundary):
    d=typed_direct_boundary(boundary)
    if d is None or type(value) is not dict or set(value)!=set(DIRECT_STALE_EMPTY):return None
    seen,discarded,disposition=value["observed"],value["discarded"],value["disposition"]
    if type(seen) is not int or type(discarded) is not int or type(disposition) is not str or not 0<=discarded<=DIRECT_STALE_MAX_DISCARDS or not 0<=seen<=DIRECT_STALE_MAX_DISCARDS+1:return None
    if seen==0:return dict(value) if value==DIRECT_STALE_EMPTY else None
    if disposition=="discarded-current":
        return dict(value) if seen==discarded and seen<=DIRECT_STALE_MAX_DISCARDS else None
    if disposition not in DIRECT_STALE_REFUSALS or seen!=discarded+1 or d["failure_boundary"]!="direct-wait":return None
    if disposition=="limit-refused":
        if seen!=DIRECT_STALE_MAX_DISCARDS+1:return None
    elif seen>DIRECT_STALE_MAX_DISCARDS:return None
    if disposition=="recheck-exception":
        if d["wait"] not in ("exception","nested-command-timeout"):return None
    elif d["wait"]!="exception" or d["failure_kind"]!="webdriver-stale-element":return None
    return dict(value)

def typed_direct_only_navigation_refusal(reason,boundary,initial,navigation):
    d=typed_direct_boundary(boundary)
    nav=typed_navigation(navigation,initial)
    if d is None or nav is None or d["wait"]!="expired" or nav["eligibility"]!="other-refused":return None
    expected="prior-passive-observation-not-current" if d["first_clip"] in ("verified","refused") else "direct-only-no-current-passive-sample"
    return reason if type(reason) is str and reason==expected else None

PASSIVE_BOXES=("root","shell","stage","feed","row","field","paragraph")
PASSIVE_RELATIVE=("shell_root","stage_shell","feed_stage","row_feed","field_feed","paragraph_feed","row_spacer")
PASSIVE_AXIS=("unobserved","inside","clipped-start","clipped-end","clipped-both")
PASSIVE_SAMPLE=("unobserved","verified","identity-refused","inactive-document","dialog-present","invalid-geometry",
                "viewport-unverified","unstable","source-refused","continuation-refused","unavailable")
PASSIVE_ANCESTOR=("unobserved","none","feed","stage","shell","root","other-owned-chain","document-chain")
PASSIVE_FIELDS={
    "sample":PASSIVE_SAMPLE,
    "visual":("unobserved","unavailable","verified"),
    "visual_x":("unobserved","unavailable","equal","smaller","larger"),
    "visual_y":("unobserved","unavailable","equal","smaller","larger"),
    "document_client_x":("unobserved","equal","smaller","larger"),
    "document_client_y":("unobserved","equal","smaller","larger"),
    "outer_scroll":("unobserved","origin","offset"),
    "feed_y":("unobserved","no-overflow","exact-tail","within-existing-follow-threshold","remaining-beyond-follow-threshold","inconsistent"),
    **{f"{box}_{region}_{axis}":PASSIVE_AXIS for box in PASSIVE_BOXES for region in ("layout","effective") for axis in ("x","y")},
    **{f"{box}_{axis}":PASSIVE_AXIS for box in PASSIVE_RELATIVE for axis in ("x","y")},
    **{f"{box}_first_clip_{axis}":PASSIVE_ANCESTOR for box in ("field","paragraph") for axis in ("x","y")},
}

def typed_passive_geometry(value,initial):
    p=typed_enum_receipt(value,PASSIVE_FIELDS)
    if p is None or typed_deny_phase(initial)!=NAV_DIRECT_CLIP:return None
    if p["sample"]!="verified":
        return p if all(p[k]=="unobserved" for k in PASSIVE_FIELDS if k!="sample") else None
    if any(v=="unobserved" for v in p.values()):return None
    if p["visual"]=="unavailable":
        if p["visual_x"]!="unavailable" or p["visual_y"]!="unavailable":return None
    elif p["visual"]!="verified" or "unavailable" in (p["visual_x"],p["visual_y"]):return None
    bit={"inside":(False,False),"clipped-start":(True,False),"clipped-end":(False,True),"clipped-both":(True,True)}
    for box in PASSIVE_BOXES:
        for axis in ("x","y"):
            layout=p[f"{box}_layout_{axis}"];effective=p[f"{box}_effective_{axis}"]
            # Effective viewport is conservative min(layout, visual) with
            # exact zero origin. Start clipping cannot change; end clipping
            # may only be added when the visual extent is smaller.
            if p[f"visual_{axis}"]!="smaller":
                if layout!=effective:return None
            elif bit[layout][0]!=bit[effective][0] or (bit[layout][1] and not bit[effective][1]):return None
    for box in ("field","paragraph"):
        for axis in ("x","y"):
            if p[f"{box}_first_clip_{axis}"]=="feed" and p[f"{box}_feed_{axis}"]=="inside":return None
    return p

NAV_EARLY_STEPS=(
    ("frozen-phase",{"frozen_phase":"exact"}),
    ("last-sample",{"last_sample":"bound"}),
    ("terminal-binding",{"terminal_kind":"exact"}),
    ("current-id",{"current_id":"matches"}),
    ("latest-stored",{"latest_stored":"exact-latest"}),
    ("counts",{"counts":"zero"}),
    ("passive-geometry",{"passive_geometry":"verified-current"}),
    ("row-rebind",{"row_kind":"mounted-not-full-hit","field_geometry":"viewport-clipped","paragraph_geometry":"viewport-clipped"}),
    ("same-last-refs",{"same_last_refs":"matches"}),
    ("old-field-hit",{"old_field_hit":"no"}),
    ("old-paragraph-hit",{"old_paragraph_hit":"no"}),
    ("source-recheck",{"source_recheck":"current"}),
    ("qualified",{}),
)
NAV_EARLY_FIELDS={
    "step":tuple(stage for stage,_ in NAV_EARLY_STEPS),
    "outcome":("refused","late-direct-available","exception","qualified"),
    "frozen_phase":("unobserved","exact","other"),
    "last_sample":("unobserved","bound","missing"),
    "terminal_kind":("unobserved","exact","pending","invalid"),
    "current_id":("unobserved","matches","changed"),
    "latest_stored":("unobserved","exact-latest","missing","not-latest"),
    "counts":("unobserved","zero","nonzero"),
    "passive_geometry":("unobserved","verified-current","refused","prior-passive-observation-not-current"),
    "row_kind":("unobserved","dialog-present","not-mounted","ambiguous","mounted-hidden","mounted-not-full-hit","full-hit","changed","boolean-contradiction"),
    "field_geometry":DENY_GEOMETRY,"paragraph_geometry":DENY_GEOMETRY,
    "same_last_refs":("unobserved","matches","changed"),
    "old_field_hit":("unobserved","yes","no"),
    "old_paragraph_hit":("unobserved","yes","no"),
    "source_recheck":("unobserved","current","refused"),
    "exception":("unobserved","webdriver-timeout","webdriver-stale-element","webdriver-no-element","webdriver-other","runtime-refused","other-exception"),
}
NAV_EARLY_POSITIVE={"step":"qualified","outcome":"qualified","exception":"unobserved",
    **{key:value for _,group in NAV_EARLY_STEPS for key,value in group.items()}}

def typed_navigation_early(value,initial,navigation):
    n=typed_enum_receipt(value,NAV_EARLY_FIELDS)
    direct=typed_deny_phase(initial)
    nav=typed_navigation(navigation,initial)
    if n is None or direct is None or nav is None:return None
    if n["frozen_phase"]!="unobserved" and (n["frozen_phase"]=="exact")!=(direct==NAV_DIRECT_CLIP):return None
    if typed_deny_phase({**NAV_DIRECT_CLIP,"chat_row":n["row_kind"],"field_geometry":n["field_geometry"],
                         "paragraph_geometry":n["paragraph_geometry"]}) is None:return None
    at=next(i for i,(stage,_) in enumerate(NAV_EARLY_STEPS) if stage==n["step"])
    current=NAV_EARLY_STEPS[at][1]
    for i,(_,group) in enumerate(NAV_EARLY_STEPS):
        if i<at and any(n[k]!=v for k,v in group.items()):return None
        if i>at and any(n[k]!="unobserved" for k in group):return None
    outcome=n["outcome"]
    if outcome=="qualified":
        return n if n==NAV_EARLY_POSITIVE and nav["eligibility"]=="exact-viewport-clip" else None
    if outcome=="late-direct-available":
        return n if n["step"]=="row-rebind" and n["row_kind"]=="full-hit" and n["field_geometry"]==n["paragraph_geometry"]=="full-hit" and n["exception"]=="unobserved" and nav["eligibility"]=="late-direct-available" else None
    if nav["eligibility"]!="other-refused":return None
    if outcome=="exception":
        return n if n["exception"]!="unobserved" and n["step"]!="qualified" else None
    if n["exception"]!="unobserved" or not current:return None
    # A normal refusal names the exact observed negative at this stage.
    # Row geometry may be unobserved if the row itself was absent/refused;
    # otherwise the shared strict typed category must be present.
    if n["step"]=="row-rebind":
        if n["row_kind"] in ("unobserved","full-hit"):return None
    elif any(n[k]=="unobserved" for k in current):return None
    return n if any(n[k]!=v for k,v in current.items()) else None

def verified_navigation(v,source,pkg,exe):
    # R4 direct-diagnostic records cannot certify a navigation action.
    if type(v) is dict and v.get("direct_boundary") is not None:return False
    if type(v) is not dict or v.get("source_commit")!=source or v.get("deb_sha256")!=pkg or v.get("installed_exe_sha256")!=exe or v.get("provider")!=MODEL or v.get("selected_local_response_style")!="Repeatable (temperature 0)" or not all_true(v,("owner_verified","cleanup_verified")) or not positive_cleanup(v.get("cleanup_phase")):return False
    # This receipt is deliberately positive only for a failed initial direct
    # result, never a way to turn that core suite or aggregate into a pass.
    if v.get("status")!="failed" or v.get("stage")!="deny-chat" or v.get("failure_type")!="TimeoutException":return False
    if typed_deny_phase(v.get("deny_progress"))!={**NAV_DIRECT_CLIP,"after_deny_http":"yes"} or typed_deny_counts(v.get("deny_counts"))!=DENY_COUNTS_POSITIVE:return False
    direct=typed_deny_phase(v.get("navigation_initial"))
    if direct!=NAV_DIRECT_CLIP or typed_navigation(v.get("navigation_progress"),direct)!=NAV_POSITIVE:return False
    if typed_navigation_early(v.get("navigation_early"),direct,v.get("navigation_progress"))!=NAV_EARLY_POSITIVE:return False
    passive=typed_passive_geometry(v.get("passive_geometry"),direct)
    if passive is None or passive["sample"]!="verified":return False
    checks=v.get("checks")
    return type(checks) is list and {"real local inference produced visible correct answer 42","one-time approval, exactly one real tool result 7, and visible model report of 7"}.issubset(checks)

def denied_identity(snapshot,baseline,session,prompt,actual_input):
    """Private read-only pure binding; only a bounded opaque message ID on exact trace.
    IDs and actual synthetic/model text never enter public projection."""
    bad=("invalid",None);pending=("pending",None)
    if type(snapshot) is not dict or snapshot.get("session")!=session or snapshot.get("session_unique") is not True or snapshot.get("view")!="workspace" or type(session) is not str or not 1<=len(session)<=128:return bad
    if type(baseline) not in (tuple,list) or len(baseline)!=2 or any(type(n) is not int or n<0 for n in baseline):return bad
    msgs=snapshot.get("msgs");events=snapshot.get("events")
    if any(type(xs) is not list or len(xs)>300 or any(type(x) is not dict for x in xs) for xs in (msgs,events)):return bad
    if len(msgs)<baseline[0] or len(events)<baseline[1]:return bad
    delta_m=msgs[baseline[0]:];delta_e=events[baseline[1]:]
    users=[m for m in delta_m if m.get("role")=="user"]
    systems=[m for m in delta_m if m.get("role")=="system" and m.get("source")=="diagnostic"]
    if len(users)>1 or len(systems)>1 or any(m.get("role")=="assistant" for m in delta_m):return bad
    if users and (users[0].get("content")!=prompt or type(users[0].get("taskId")) is not str or not users[0]["taskId"]):return bad
    if systems and systems[0].get("content")!=DENIAL_MESSAGE:return bad
    relevant=[e for e in delta_e if e.get("type") in {"tool_call","tool_result","error","final_answer"}]
    if len(relevant)>3 or any(e.get("sessionId")!=session for e in relevant):return bad
    if relevant:
        a=relevant[0]
        if a.get("type")!="tool_call" or a.get("label")!="Tool: Utility.wordCount":return bad
        try:
            detail=a.get("detail")
            if type(detail) is not str or len(detail)>8192:return bad
            args=strict_json(detail.encode("utf8"))
        except (TypeError,ValueError,UnicodeError):return bad
        if args!={"text":actual_input}:return bad
    if len(relevant)>=2:
        b=relevant[1]
        if b.get("type")!="tool_result" or b.get("label")!="Result: Utility.wordCount" or b.get("success") is not False or b.get("detail")!="Error: Permission denied for Utility.wordCount":return bad
    if len(relevant)==3:
        c=relevant[2]
        if c.get("type")!="error" or c.get("detail")!=DENIAL_MESSAGE:return bad
    if len(relevant)!=3 or len(users)!=1 or len(systems)!=1:return pending
    identifier=systems[0].get("id")
    if type(identifier) is not str or re.fullmatch(r"msg_[0-9]{1,20}_[a-z0-9]{1,6}",identifier) is None or sum(m.get("id")==identifier for m in msgs)!=1:return bad
    return ("exact",identifier)

def all_true(row,names):return type(row) is dict and all(row.get(k) is True for k in names)
def count(v,n):return type(v) is int and v==n
def sha(v,n):return type(v) is str and re.fullmatch(r"[0-9a-f]{"+str(n)+"}",v) is not None
def cancel_trace(events,messages,queue,prompt,text):
    if any(type(x) is not list or len(x)>200 or any(type(y) is not dict for y in x) for x in (events,messages,queue)):return False
    user=[m for m in messages if m.get("role")=="user"]
    relevant=[e for e in events if e.get("type") in {"tool_call","tool_result","final_answer","error"}]
    if len(user)!=1 or user[0].get("content")!=prompt or not isinstance(user[0].get("taskId"),str) or not user[0]["taskId"] or any(m.get("role")=="assistant" for m in messages):return False
    if len(queue)!=1 or queue[0].get("id")!=user[0]["taskId"] or queue[0].get("status")!="cancelled" or not count(queue[0].get("attempts"),1):return False
    if len(relevant)!=2:return False
    a,b=relevant
    if a.get("type")!="tool_call" or a.get("label")!="Tool: Utility.wordCount" or b.get("type")!="error" or b.get("detail")!="Agent was aborted by user.":return False
    try:args=json.loads(a.get("detail",""))
    except (TypeError,ValueError):return False
    sid=queue[0].get("sessionId")
    return type(sid) is str and bool(sid) and a.get("sessionId")==b.get("sessionId")==sid and args=={"text":text}

def valid_suite(kind,v,source,pkg,exe):
    if type(v) is not dict or v.get("source_commit")!=source or v.get("status")!="passed" or v.get("stage")!="native-close" or v.get("deb_sha256")!=pkg or v.get("installed_exe_sha256")!=exe or v.get("provider")!=MODEL or v.get("selected_local_response_style")!="Repeatable (temperature 0)" or not all_true(v,("owner_verified","cleanup_verified")) or not count(v.get("completed_local_chat_requests"),SUITES[kind]) or not count(v.get("completed_http_chat_records"),SUITES[kind]):return False
    checks=v.get("checks")
    if type(checks) is not list or "closing the isolated session terminated the native application" not in checks or not positive_cleanup(v.get("cleanup_phase")):return False
    if kind=="core":
        d=v.get("deny_evidence")
        boundary=typed_direct_boundary(v.get("direct_boundary"))
        stale=typed_direct_stale(v.get("direct_stale"),boundary)
        return (boundary is not None and boundary["post_validation"]=="passed" and stale is not None and
                stale["disposition"] in ("none","discarded-current") and
                typed_deny_phase(v.get("deny_progress"))==DENY_PHASE_POSITIVE and typed_deny_counts(v.get("deny_counts"))==DENY_COUNTS_POSITIVE and
                all_true(d,("input_fidelity","visible_input_matches_live_proposal","deny_click_completed","truthful_terminal_denial")) and
                all(count(d.get(k),0) for k in ("successful_tool_results","completed_local_chats_after_denial","chat_http_records_after_denial")) and
                {"real local inference produced visible correct answer 42","one-time approval, exactly one real tool result 7, and visible model report of 7"}.issubset(checks))
    if kind=="cancel":
        d=v.get("cancel_evidence")
        return type(d) is dict and set(d)==CANCEL_KEYS and all_true(d,CANCEL_KEYS)
    cases=v.get("cases")
    return type(cases) is list and len(cases)==3 and all(type(row) is dict and row.get("case")==name and row.get("status")=="passed" and count(row.get("observed_chats"),chats) and count(row.get("observed_helper_completions"),helpers) and all_true(row,TEAM_FLAGS) for row,name,chats,helpers in zip(cases,("solo","review","panel"),(1,3,4),(0,1,2)))

def project_suite(kind,v,source,pkg,exe):
    out={"passed":False}
    if type(v) is not dict:return out
    stage=v.get("stage")
    if type(stage) is str and stage in STAGES:out["stage"]=stage
    for k in ("completed_local_chat_requests","completed_http_chat_records"):
        n=v.get(k)
        if type(n) is int and 0<=n<=32:out[k]=n
    for k in ("owner_verified","cleanup_verified"):
        if type(v.get(k)) is bool:out[k]=v[k]
    cleanup=typed_cleanup(v.get("cleanup_phase"))
    if cleanup is not None:out["cleanup_phase"]=cleanup
    if kind=="core":
        denial=typed_deny_phase(v.get("deny_progress"))
        if denial is not None:out["deny_progress"]=denial
        counts=typed_deny_counts(v.get("deny_counts"))
        if counts is not None:out["deny_counts"]=counts
        direct=typed_deny_phase(v.get("navigation_initial"))
        navigation=typed_navigation(v.get("navigation_progress"),v.get("navigation_initial"))
        if navigation is not None:
            out["navigation"]=navigation
            if direct is not None:out["navigation_initial"]=direct
        early=typed_navigation_early(v.get("navigation_early"),v.get("navigation_initial"),v.get("navigation_progress"))
        if early is not None:out["navigation_early"]=early
        passive=typed_passive_geometry(v.get("passive_geometry"),v.get("navigation_initial"))
        if early is not None and passive is not None and (
                (early["passive_geometry"]=="verified-current" and passive["sample"]=="verified") or
                (early["passive_geometry"]=="refused" and passive["sample"] not in ("verified","unobserved"))):
            out["passive_geometry"]=passive
        boundary=typed_direct_boundary(v.get("direct_boundary"))
        if boundary is not None:
            out["direct_boundary"]=boundary
            stale=typed_direct_stale(v.get("direct_stale"),boundary)
            if stale is not None:out["direct_stale"]=stale
            refusal=typed_direct_only_navigation_refusal(v.get("direct_only_navigation_refusal"),boundary,
                v.get("navigation_initial"),v.get("navigation_progress"))
            if refusal is not None:out["direct_only_navigation_refusal"]=refusal
            historical=typed_passive_geometry(v.get("direct_passive_geometry"),v.get("direct_passive_initial"))
            if historical is not None and ((boundary["first_clip"]=="verified" and historical["sample"]=="verified") or
                (boundary["first_clip"]=="refused" and historical["sample"] not in ("verified","unobserved"))):
                out["direct_passive_initial"]=typed_deny_phase(v.get("direct_passive_initial"))
                out["direct_passive_geometry"]=historical
        out["navigation_verified"]=verified_navigation(v,source,pkg,exe)
        seen=v.get("checks")
        if type(seen) is list:
            out["direct_verified"]="real local inference produced visible correct answer 42" in seen
            out["approved_verified"]="one-time approval, exactly one real tool result 7, and visible model report of 7" in seen
    if kind=="cancel" and type(v.get("cancel_evidence")) is dict:
        out["cancel"]={k:x for k,x in v["cancel_evidence"].items() if k in CANCEL_KEYS and type(x) is bool}
    if kind=="team" and type(v.get("cases")) is list:
        out["cases"]=[]
        for row in v["cases"][:3]:
            if type(row) is not dict or row.get("case") not in {"solo","review","panel"}:continue
            m={"case":row["case"]}
            for k in ("observed_chats","observed_helper_completions"):
                if type(row.get(k)) is int and 0<=row[k]<=32:m[k]=row[k]
            m.update({k:row[k] for k in TEAM_FLAGS if type(row.get(k)) is bool});out["cases"].append(m)
    if kind=="core" and type(v.get("deny_evidence")) is dict:
        out["deny"]={k:x for k,x in v["deny_evidence"].items() if k in {"input_fidelity","visible_input_matches_live_proposal","deny_click_completed","truthful_terminal_denial"} and type(x) is bool}
    try:out["passed"]=valid_suite(kind,v,source,pkg,exe)
    except (TypeError,ValueError,KeyError,AttributeError):pass
    return out

def strict_json(raw):
    def reject(pairs):
        out={}
        for k,v in pairs:
            if k in out:raise ValueError("duplicate key")
            out[k]=v
        return out
    def constant(_):raise ValueError("nonfinite")
    return json.loads(raw.decode("utf8"),object_pairs_hook=reject,parse_constant=constant)

def read_file(p,limit):
    s=p.lstat()
    if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or not 0<s.st_size<=limit:raise ValueError("local receipt")
    return p.read_bytes()
def file_hash(p):
    s=p.lstat()
    if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or not 0<s.st_size<=256*1024*1024:raise ValueError("local package")
    h=hashlib.sha256()
    with p.open("rb") as f:
        def stamp():return (os.fstat(f.fileno()).st_dev,os.fstat(f.fileno()).st_ino,os.fstat(f.fileno()).st_size)
        if stamp()!=(s.st_dev,s.st_ino,s.st_size):raise ValueError("package identity")
        for block in iter(lambda:f.read(1024*1024),b""):h.update(block)
        if stamp()!=(s.st_dev,s.st_ino,s.st_size):raise ValueError("package identity")
    return h.hexdigest()

def main():
    result={"suite":"daily-genuine-local-qwen-core-team-stop","passed":False,"selected_native_workspace_read":"not-run-native-folder-chooser-unverified","six_suite_acceptance":False}
    try:
        if len(sys.argv)!=2:raise ValueError("exit")
        code=int(sys.argv[1]);source=subprocess.check_output(["git","rev-parse","HEAD"],text=True,stderr=subprocess.DEVNULL).strip()
        if not sha(source,40):raise ValueError("source")
        event=strict_json(read_file(Path(os.environ["GITHUB_EVENT_PATH"]),2_000_000))
        if not verify_environment(event,source,os.environ) or not verified_source():raise ValueError("scope")
        root=Path("native-artifacts");packs=list(root.glob("*.deb"));stamp=root/"source-commit.txt"
        if root.is_symlink() or len(packs)!=1 or set(root.iterdir())!={packs[0],stamp} or read_file(stamp,41)!=(source+"\n").encode():raise ValueError("package")
        pkg=file_hash(packs[0]);exe=file_hash(Path("/usr/bin/manus-tauri"))
        if exe!=file_hash(Path(os.environ["RUNNER_TEMP"])/"manus-deb/usr/bin/manus-tauri"):raise ValueError("installed identity")
        directory=Path("native-smoke-evidence");files={kind:directory/f"linux-daily-qwen-{kind}.json" for kind in SUITES}
        if directory.is_symlink() or set(directory.iterdir())!=set(files.values()):raise ValueError("receipt inventory")
        outcomes={}
        for kind,p in files.items():
            try:outcomes[kind]=project_suite(kind,strict_json(read_file(p,65536)),source,pkg,exe)
            except Exception:outcomes[kind]={"passed":False}
        result.update(source_commit=source,package_sha256=pkg,installed_executable_sha256=exe,models=outcomes,
                      passed=code==0 and all(x["passed"] is True for x in outcomes.values()))
    except Exception:pass
    print("ARTIFACT_FREE_DAILY_QWEN",json.dumps(result,sort_keys=True,separators=(",",":")))
    return 0 if result["passed"] else 1
if __name__=="__main__":sys.exit(main())
