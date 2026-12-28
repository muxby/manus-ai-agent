"""Installed Linux real local Qwen independent utility input review; explicit exact one-time UI consent only."""
import json
import os
from pathlib import Path
import re
import signal
import stat
import socket
import subprocess
import sys
import time
import urllib.request

from utility_input_qwen_fixture import (
    CASES,CASE_NAMES,DIGEST,MODEL,MODEL_ENDPOINT,OLLAMA,UtilityTap,objective,prompt,strict_json,identical,STAGES,FLAGS,CASE_FLAGS,DIAGNOSTIC_CASE_FLAGS,ROUTE_NAMES,task_title,split_queue_run_events,factual_result,ADVISORY_LABEL,
)
def xp(value):return json.dumps(value,ensure_ascii=False)

def require(condition):
    if not condition:raise RuntimeError("native reviewed utility input acceptance refused")

def private_json(path,value):
    path.write_text(json.dumps(value,sort_keys=True,separators=(",",":"))+"\n",encoding="utf-8")

def chat_counts(log):
    require(log.is_file() and 0<log.stat().st_size<=8*1024*1024)
    text=log.read_text(errors="replace")
    return (len(re.findall(r'\|\s*200\s*\|[^\n]+\bPOST\s+"/api/chat"',text)),
            len(re.findall(r'\|\s*[1-5][0-9][0-9]\s*\|[^\n]+\bPOST\s+"/api/chat"',text)))

def main():
    from selenium import webdriver
    from selenium.webdriver.common.by import By
    from selenium.webdriver.common.keys import Keys
    from selenium.webdriver.common.action_chains import ActionChains
    from selenium.webdriver.common.options import ArgOptions
    from selenium.webdriver.support.select import Select
    if len(sys.argv)!=6:return 1
    w,binary,report_path=map(Path,sys.argv[1:4])
    digest=sys.argv[4];private=Path(sys.argv[5])
    r=json.loads(report_path.read_text())
    r.update(status="running",stage="prepare",flags={},counts={},cases={},session_routes={})
    processes=[];logs=[];driver=None;pid=None;tap=None;success=False
    def save():private_json(report_path,r)
    def stage(name):
        require(name in STAGES);r["stage"]=name;save()
    def flag(name):
        require(name in FLAGS);r["flags"][name]=True;save()
    def server(args,name,env=None):
        path=private/name;handle=path.open("xb");logs.append(handle)
        proc=subprocess.Popen(args,stdout=handle,stderr=subprocess.STDOUT,env=env)
        processes.append(proc);return proc
    def local(path,port):
        with urllib.request.urlopen(f"http://127.0.0.1:{port}"+path,timeout=4) as response:
            data=response.read(1048577);require(len(data)<=1048576)
            return strict_json(data)
    def ready(proc,path,port):
        for _ in range(100):
            require(proc.poll() is None)
            try:return local(path,port)
            except OSError:time.sleep(.25)
        raise RuntimeError("readiness deadline")
    def wait(predicate,seconds=20):
        deadline=time.monotonic()+seconds
        while time.monotonic()<deadline:
            found=predicate()
            if found:return found
            time.sleep(.25)
        raise RuntimeError("GUI deadline")
    def nodes(by,selector,root=None):
        return [n for n in (root or driver).find_elements(by,selector) if n.is_displayed()]
    def visible(by,selector,root=None,seconds=25):
        def exact():
            found=nodes(by,selector,root)
            require(len(found)<=1)
            return found[0] if found else None
        return wait(exact,seconds)
    def button(label,root=None):
        return visible(By.XPATH,".//button[normalize-space(.)="+json.dumps(label)+" or @aria-label="+json.dumps(label)+"]" if root else
                       "//button[normalize-space(.)="+json.dumps(label)+" or @aria-label="+json.dumps(label)+"]",root)
    def owner():
        require(pid is not None and Path(f"/proc/{pid}/exe").resolve(strict=True)==binary.resolve(strict=True) and
                len(driver.window_handles)==1 and re.match(r"^tauri://localhost(/|$)",driver.current_url) is not None)
    def click(element):
        owner();require(wait(lambda:element.is_enabled() and element.is_displayed(),15));owner();element.click()
    def input_value(element,text):
        require(element.is_enabled() and element.is_displayed())
        click(element);owner();element.send_keys(Keys.CONTROL,"a");element.send_keys(text)
        require(element.get_property("value")==text)
    def exact_text(element):
        value=element.get_property("textContent");require(type(value) is str and len(value)<=65536);return value
    def idle_model(setup=2):
        require(tap.snapshot()=={"setup_get":setup,"cases":[],"model_posts":0,"model_completed":0,"unexpected_model":0,"pending":False})
        require(chat_counts(private/"ollama.log")== (0,0))
    def timeout(_sig,_frame):raise RuntimeError("native reviewed utility input deadline")
    signal.signal(signal.SIGALRM,timeout);signal.alarm(600)
    try:
        require(digest==DIGEST and private.resolve()==(w/"utility-input-qwen").resolve())
        require(binary.resolve()==Path("/usr/bin/manus-tauri").resolve())
        stage("runtime-isolation")
        require({name for _,name in socket.if_nameindex()}=={"lo"})
        flag("loopback_only")
        stage("pinned-local-model")
        ollama=server([str(w/"runtime/bin/ollama"),"serve"],"ollama.log",
                      env={**os.environ,"OLLAMA_HOST":"127.0.0.1:11436"})
        require(ready(ollama,"/api/version",11436).get("version")==OLLAMA)
        catalog=local("/api/tags",11436)
        tags=[item for item in catalog.get("models",[]) if item.get("name")==MODEL and item.get("digest")==DIGEST]
        require(len(tags)==1 and len(catalog.get("models",[]))==1)
        r["provider"]={"ollama":OLLAMA,"model":MODEL,"digest":DIGEST};flag("pinned_model_verified")
        tap=UtilityTap();tap.serve()
        stage("native-window")
        wd=server(["WebKitWebDriver","--port=4445","--host=127.0.0.1"],"webdriver.log")
        ready(wd,"/status",4445)
        options=ArgOptions()
        options.set_capability("webkitgtk:browserOptions",{"binary":str(binary),"args":[]})
        profile_launch_ms=int(time.time()*1000)
        driver=webdriver.Remote(command_executor="http://127.0.0.1:4445",options=options)
        require(len(driver.window_handles)==1 and re.match(r"^tauri://localhost(/|$)",driver.current_url) is not None)
        mapped=subprocess.check_output(["xwininfo","-root","-tree"],text=True)
        matches=re.findall(r'(0x[0-9a-fA-F]+) "Manus Agent"',mapped)
        require(len(matches)==1)
        owner_text=subprocess.check_output(["xprop","-id",matches[0],"_NET_WM_PID"],text=True)
        pid=int(owner_text.rsplit("=",1)[-1].strip())
        require(Path(f"/proc/{pid}/exe").resolve()==binary.resolve())
        flag("native_owned_window")
        # Guide-specific diagnostic uses the normal settings route already
        # proven on older installed Linux six-suite acceptance, not a retry
        # or proof of the failed welcome model wizard. No fallback route.
        stage("settings-route-skip")
        skip=button("Skip Setup");require(skip.is_enabled());flag("skip_setup_visible")
        click(skip);flag("skip_setup_clicked")
        visible(By.XPATH,"//textarea[@placeholder='Describe your next objective...']");flag("workspace_visible_after_skip")
        idle_model(0)
        stage("settings-route-open")
        click(button("Application settings"));flag("application_settings_clicked")
        click(button("AI Models"))
        visible(By.XPATH,"//h2[normalize-space(.)='AI Models']");flag("models_settings_visible")
        # A truly fresh profile starts cloud-primary without keys and with no
        # local provider binding. Do not allow a hidden local catalog probe
        # on settings entry or silently infer an endpoint.
        settings=driver.execute_script("""
            const v=JSON.parse(localStorage.getItem('ai-agent-settings')||'{}').state||{};
            return {provider:v.modelConfig?.provider,localBound:!!v.providerAccessPoints?.ollama};
        """)
        require(settings=={"provider":"anthropic","localBound":False});idle_model(0)
        stage("settings-route-endpoint")
        click(button("Manage Endpoints"));flag("manage_endpoints_clicked")
        visible(By.XPATH,"//h2[normalize-space(.)='API Keys & Access Points']");flag("endpoint_settings_visible")
        endpoint=visible(By.CSS_SELECTOR,'input#provider-endpoint-ollama[aria-label="Ollama Local API access point"]')
        flag("endpoint_field_visible");require(endpoint.is_enabled());flag("endpoint_field_enabled")
        input_value(endpoint,MODEL_ENDPOINT);flag("endpoint_entry_exact")
        click(button("Save Ollama Local access point"));flag("endpoint_save_clicked")
        visible(By.XPATH,"//*[@role='status' and normalize-space(.)='Saved access point.']");flag("endpoint_save_visible_exact")
        bound=driver.execute_script("return JSON.parse(localStorage.getItem('ai-agent-settings')||'{}').state?.providerAccessPoints?.ollama")
        require(bound==MODEL_ENDPOINT);idle_model(0);flag("saved_loopback_passive")
        stage("settings-route-discover")
        click(button("AI Models"));visible(By.XPATH,"//h2[normalize-space(.)='AI Models']");flag("models_settings_returned")
        visible(By.XPATH,"//span[normalize-space(.)="+xp("Access point: "+MODEL_ENDPOINT)+"]");flag("local_access_point_visible_exact")
        scan=button("Find Ollama models");require(scan.is_enabled());flag("discovery_control_visible_enabled")
        tap.arm_setup();click(scan);flag("discovery_click_returned")
        wait(lambda:tap.snapshot()["setup_get"]==1,15);flag("first_catalog_admitted")
        stage("settings-route-select")
        model=visible(By.CSS_SELECTOR,"select[aria-label='Choose a local Ollama model']")
        require(wait(lambda:model.is_enabled() and len([option for option in Select(model).options if option.text==MODEL and option.is_enabled()])==1,15))
        flag("exact_local_option_visible")
        # Exactly one new selected-tag availability GET is expected from
        # the normal settings effect. Arm the precise second GET before the
        # real selection: no probe after changing only the response style.
        tap.arm_setup();owner();Select(model).select_by_visible_text(MODEL);flag("local_option_selection_returned")
        require(Select(model).first_selected_option.get_attribute("value")==MODEL);flag("local_option_selected_exact")
        stage("settings-route-availability")
        wait(lambda:tap.snapshot()["setup_get"]==2,15);flag("second_catalog_admitted")
        status="Ollama is reachable and lists model tag qwen2.5:1.5b. No inference was run; on-device execution was not verified."
        visible(By.XPATH,"//*[@role='status' and normalize-space(.)="+xp(status)+"]");flag("availability_status_visible_exact")
        style=Select(visible(By.CSS_SELECTOR,"select[aria-label='Local response style']"))
        owner();style.select_by_value("0");require(wait(lambda:style.first_selected_option.get_attribute("value")=="0"))
        idle_model();flag("local_repeatable_style")
        stage("settings-route-workspace")
        click(button("Back to workspace"));visible(By.XPATH,"//textarea[@placeholder='Describe your next objective...']")
        flag("workspace_returned")
        saved=driver.execute_script("""
          const v=JSON.parse(localStorage.getItem('ai-agent-settings')||'{}').state||{};
          return {provider:v.modelConfig?.provider,model:v.modelConfig?.model,point:v.providerAccessPoints?.ollama,
                  legacy:v.modelConfig?.baseUrl,max:v.modelConfig?.maxTokens,temperature:v.modelConfig?.temperature,
                  skip:v.onboarding_complete};
        """)
        require(saved=={"provider":"ollama","model":MODEL,"point":MODEL_ENDPOINT,"legacy":MODEL_ENDPOINT,"max":4096,"temperature":0,"skip":True})
        idle_model();flag("saved_primary")
        def current():
            # Private fixture profile only. These are read-only product
            # stores and real UI transcripts. No state seeding or event injection.
            owner()
            return driver.execute_script("""
                const a=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state||{};
                const t=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state||{};
                const q=JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state||{};
                const s=a.currentSessionId??null;
                const sessions=a.sessions||[],allTasks=q.tasks||[];
                const mm=t.messagesBySession||{},ee=t.eventsBySession||{},m=mm[s]||[],e=ee[s]||[],tasks=allTasks.filter(x=>x.sessionId===s);
                if(!Array.isArray(sessions)||!Array.isArray(allTasks)||sessions.length>3||allTasks.length>3||m.length>12||e.length>80||tasks.length>2)return null;
                const arrays=[...Object.values(mm),...Object.values(ee)];
                if(arrays.length>12||arrays.some(x=>!Array.isArray(x)||x.length>100))return null;
                const ownerIds=sessions.map(x=>x.id);
                if(new Set(ownerIds).size!==ownerIds.length||allTasks.some(x=>!ownerIds.includes(x.sessionId))||
                   Object.entries(mm).some(([id,x])=>x.length&&!ownerIds.includes(id))||Object.entries(ee).some(([id,x])=>x.length&&!ownerIds.includes(id)))return null;
                return {session:s,sessions:sessions.map(x=>({id:x.id,title:x.title,status:x.status,timestamp:x.timestamp})),
                        totals:[allTasks.length,Object.values(mm).reduce((n,x)=>n+x.length,0),Object.values(ee).reduce((n,x)=>n+x.length,0)],
                        messages:m,events:e,tasks};
            """)
        def no_dialog():
            return not driver.find_elements(By.CSS_SELECTOR,'[role="dialog"][aria-modal="true"][open]')
        def get_task(state,case,allow_queued=False):
            require(type(state) is dict)
            msgs=state["messages"];tasks=state["tasks"]
            if not msgs or not tasks:return None
            users=[m for m in msgs if m.get("role")=="user"]
            require(len(users)==len(tasks)==1 and users[0].get("source")=="composer" and users[0].get("content")==prompt(case))
            t=tasks[0]
            require(type(t.get("id")) is str and t["id"] and users[0].get("taskId")==t["id"] and t.get("sessionId")==state["session"])
            require(not t.get("attachmentCount") and not t.get("requiresLocalNote") and t.get("title")==task_title(case))
            require(re.fullmatch(r"task_[1-9][0-9]{12}_[0-9a-z]{1,6}",t["id"]) is not None and type(t.get("createdAt")) is int)
            # A newly queued exact task can still be waiting for normal
            # dispatch; don't misclassify its pre-start attempts=0 as failure.
            if t.get("status")=="queued" and t.get("attempts")==0:return t if allow_queued else None
            require(t.get("attempts")==1)
            return t
        def only(events,kind):
            return [e for e in events if e.get("type")==kind]
        def exact_action(event,case):
            try:
                return event.get("label")=="Tool: "+case[2] and identical(strict_json(event["detail"].encode()),{"text":case[3]})
            except Exception:return False
        def matching_orch(events,case,terminal=False):
            # Distinguish the pre-input helper from the later panel reviewer.
            seen=[(e.get("label"),e.get("detail")) for e in only(events,"orchestrator_event")]
            base=[("Orchestrator: sub_agent_spawned","Suggesting arguments for the named utility; no tool access"),
                  ("Orchestrator: sub_agent_completed","Input suggestion received; primary agreement and approval still required")]
            provider=("Orchestrator: task_delegated","Using ollama/qwen2.5:1.5b")
            if seen.count(provider)!=1:return False
            seen=[v for v in seen if v!=provider]
            if terminal and case[1]=="panel" and case[5]:
                base += [("Orchestrator: sub_agent_spawned","Consider another approach and the tradeoffs. Give a short independent assessment."),
                         ("Orchestrator: sub_agent_completed","Review received: alternative"),
                         ("Orchestrator: synthesis_started","Combining independent reviews"),
                         ("Orchestrator: synthesis_complete","Review complete")]
            return seen==base
        def generated_id(session,issued_ms):
            return (type(session) is str and re.fullmatch(r"session_[1-9][0-9]{12}",session) is not None and
                    issued_ms<=int(session.split("_",1)[1])<=int(time.time()*1000)+50)
        def generated_owner(state,issued_ms,expected_ids,blank):
            if type(state) is not dict:return None
            sid=state["session"]
            if not generated_id(sid,issued_ms):return None
            ids=[x["id"] for x in state["sessions"]]
            if len(ids)!=len(expected_ids)+1 or set(ids)!=set(expected_ids)|{sid} or sid in expected_ids:return None
            matches=[x for x in state["sessions"] if x["id"]==sid]
            if len(matches)!=1:return None
            row=matches[0]
            if type(row.get("title")) is not str or not row["title"] or type(row.get("timestamp")) is not int:return None
            if blank and (row["title"]!="New Session" or row.get("status")!="idle" or state["messages"] or state["events"] or state["tasks"]):return None
            return row
        def sidebar_selected(sid):
            require(type(sid) is str and re.fullmatch(r"session_[1-9][0-9]{12}",sid) is not None)
            items=driver.find_elements(By.CSS_SELECTOR,'[data-session-id="'+sid+'"]')
            require(len(items)<=1)
            return bool(items and items[0].is_displayed() and "border-accent-purple" in items[0].get_attribute("class").split())
        seen_sessions=[];total_expected=0;prior_totals=[0,0,0]
        for index,case in enumerate(CASES):
            stage("session-preflight")
            flags={};r["cases"][case[0]]=flags;save()
            def cf(name):
                require(name in CASE_FLAGS or name in DIAGNOSTIC_CASE_FLAGS);flags[name]=True;save()
            state=current();require(type(state) is dict and state["totals"]==prior_totals)
            require(tap.snapshot()["model_posts"]==total_expected and chat_counts(private/"ollama.log")== (total_expected,total_expected) and no_dialog())
            if index==0:
                # Same genuine fresh-profile composer-submit path used by the
                # prior installed six-suite tests. Never fabricate a session.
                require(not state["messages"] and not state["events"] and not state["tasks"])
                if state["session"] is None:
                    require(not state["sessions"]);route="initial-empty-unselected";initial_sid=None
                    cf("initial_null_owner")
                else:
                    owner_row=generated_owner(state,profile_launch_ms,[],True)
                    require(owner_row is not None and sidebar_selected(state["session"]))
                    route="initial-empty-generated";initial_sid=state["session"];cf("initial_generated_owner")
                issued_ms=profile_launch_ms
            else:
                require(state["session"]==seen_sessions[-1] and set(x["id"] for x in state["sessions"])==set(seen_sessions)
                        and all(x.get("status")=="completed" for x in state["sessions"]))
                route="native-blank-shortcut";stage("blank-session-shortcut")
                # Real selected native workspace and normal configured default
                # Ctrl+N blank-session command (not templates or DOM injection).
                composer=visible(By.XPATH,"//textarea[@placeholder='Describe your next objective...']")
                require(composer.get_property("value")=="" and not driver.find_elements(By.XPATH,"//h2[normalize-space(.)='Session Templates']"))
                click(composer);issued_ms=int(time.time()*1000);cf("shortcut_started")
                owner();ActionChains(driver).key_down(Keys.CONTROL).send_keys("n").key_up(Keys.CONTROL).perform();cf("shortcut_returned")
                def new():
                    s=current()
                    if not s or not generated_owner(s,issued_ms,seen_sessions,True):return None
                    if s["totals"]!=prior_totals or not sidebar_selected(s["session"]):return None
                    require(not driver.find_elements(By.XPATH,"//h2[normalize-space(.)='Session Templates']"))
                    return s["session"]
                initial_sid=wait(new,15);cf("blank_owner_preflight")
            require(route in ROUTE_NAMES);r["session_routes"][case[0]]=route;save()
            cf("session_inventory_preflight")
            stage("draft-entry")
            composer=visible(By.XPATH,"//textarea[@placeholder='Describe your next objective...']")
            require(composer.get_property("value")=="");cf("empty_draft")
            # Standard actual typing; exact draft validated before any permit.
            input_value(composer,prompt(case));cf("draft_entered")
            require(composer.get_property("value")==prompt(case) and current()["session"]==initial_sid and current()["totals"]==prior_totals)
            require(tap.snapshot()["model_posts"]==total_expected and chat_counts(private/"ollama.log")== (total_expected,total_expected));cf("draft_exact")
            stage("submit");tap.begin(case);cf("submit_started")
            if initial_sid is None:issued_ms=int(time.time()*1000)
            click(button("Send objective"));cf("submitted_once")
            stage("bind-generated-owner")
            # The actual product enqueues and writes its user record before
            # invoking the model availability probe. Relay withholds this
            # genuine task catalog response and all POSTs until this owner
            # has been independently observed. Timeout fails closed.
            def bind_generated():
                s=current()
                if not s or not generated_owner(s,issued_ms,seen_sessions,False):return None
                if initial_sid is not None and s["session"]!=initial_sid:raise RuntimeError("generated owner substituted")
                if s["totals"][:2]!=[prior_totals[0]+1,prior_totals[1]+1]:return None
                if any(e.get("type") in {"tool_call","tool_result","error","final_answer"} for e in s["events"]):raise RuntimeError("premature tool or terminal")
                if not get_task(s,case,allow_queued=True) or not sidebar_selected(s["session"]):return None
                return s["session"]
            session=wait(bind_generated,3.5);seen_sessions.append(session);cf("fresh_session");cf("generated_owner_bound");cf("sidebar_selected")
            require(tap.snapshot()["model_posts"]==total_expected and tap.snapshot()["unexpected_model"]==0 and chat_counts(private/"ollama.log")== (total_expected,total_expected))
            tap.confirm_owner(case);cf("owner_confirmed_before_model")
            stage("await-independent-proposals")
            def wait_permission():
                s=current();require(s["session"]==session)
                t=get_task(s,case)
                es=s["events"];calls=only(es,"tool_call")
                result=only(es,"tool_result");terminal=only(es,"error")+only(es,"final_answer")
                dialogs=nodes(By.CSS_SELECTOR,'dialog[open][aria-labelledby="permission-required-title"]')
                if terminal:
                    # Wrong genuine model proposals remain a failed
                    # agreement test, but can independently establish that
                    # the actual app failed closed before any permission/tool.
                    errors=only(es,"error")
                    if len(errors)==1 and not only(es,"final_answer"):
                        message=errors[0].get("detail")
                        if message=="No usable utility input review was received. No tool ran. Clarify the input or submit with /solo.":
                            cf("helper_unusable_terminal")
                        elif message=="The primary and input reviewer did not agree on the exact utility input. No tool ran. Clarify the input or submit with /solo.":
                            cf("primary_disagreement_terminal")
                        else:cf("other_preapproval_terminal")
                    else:cf("other_preapproval_terminal")
                    if not calls and not result and not dialogs and not only(es,"final_answer"):
                        cf("no_tool_or_final_on_preapproval_terminal")
                        if t and t.get("status")=="failed":cf("preapproval_terminal_queue_failed")
                    raise RuntimeError("preapproval terminal; no UI consent")
                require(len(calls)<=1 and len(dialogs)<=1 and not result)
                if calls:require(exact_action(calls[0],case))
                ts=tap.snapshot()
                require(ts["unexpected_model"]==0 and ts["model_posts"]<=total_expected+2)
                if not dialogs or not calls or not t:return None
                require(tap.snapshot()["cases"][index]["replies"]==["exact","exact"] and tap.snapshot()["cases"][index]["completed"]==2)
                split=split_queue_run_events(es,t,session,case)
                require(split is not None and matching_orch(split[0],case))
                return dialogs[0],s,split[1]
            dialog,state,pending_count=wait(wait_permission,200)
            preapproval_events=list(state["events"])
            cf("user_and_queue_exact");cf("input_reviewer_completed");cf("two_actual_model_replies_exact")
            cf("tool_call_exact_before_consent");cf("no_result_or_extra_call");cf("queue_notices_exact");cf("one_dispatch_receipt")
            require(chat_counts(private/"ollama.log")== (total_expected+2,total_expected+2))
            stage("permission-preview")
            require(dialog.get_attribute("aria-modal")=="true" and dialog.get_attribute("aria-labelledby")=="permission-required-title")
            require(exact_text(visible(By.ID,"permission-required-title",dialog))=="Permission Required")
            require(exact_text(visible(By.TAG_NAME,"strong",dialog))=="Execute tool "+case[2])
            preview=visible(By.CSS_SELECTOR,'pre[aria-label="Exact utility input"]',dialog)
            require(identical(strict_json(exact_text(preview).encode()),{"text":case[3]}));cf("permission_preview_exact")
            require(not dialog.find_elements(By.XPATH,".//button[starts-with(normalize-space(.),'Allow always') or starts-with(normalize-space(.),'Allow this session')]"))
            allow=visible(By.XPATH,".//button[starts-with(normalize-space(.),'Allow once')]",dialog)
            deny=visible(By.XPATH,".//button[starts-with(normalize-space(.),'Deny')]",dialog)
            require(allow.is_enabled() and deny.is_enabled() and not only(current()["events"],"tool_result"));cf("once_only_ui")
            stage("allow-once" if case[5] else "deny")
            # Arm exact post-consent request only immediately before the
            # reviewed trusted UI click. A failed click never certifies.
            tap.choose(case,case[5]);click(allow if case[5] else deny);cf("choice_returned")
            stage("terminal")
            denial="Permission not granted for "+case[2]+". The tool did not run, and the task was stopped."
            def final_state():
                s=current();require(s["session"]==session);t=get_task(s,case);es=s["events"]
                results=only(es,"tool_result")
                require(len(only(es,"tool_call"))==1 and len(results)<=1)
                if results and "actual_tool_result_event" not in flags:
                    # Preserve an exact accepted actual result receipt even
                    # if downstream real advisory or visible final later fails.
                    require(t and s["events"][:len(preapproval_events)]==preapproval_events)
                    partial=split_queue_run_events(es,t,session,case)
                    require(partial is not None and partial[1]==pending_count)
                    accepted=partial[0];calls=only(accepted,"tool_call");found=only(accepted,"tool_result")
                    require(len(calls)==len(found)==1 and exact_action(calls[0],case)
                            and accepted.index(calls[0])<accepted.index(found[0]) and found[0]["label"]=="Result: "+case[2])
                    require(found[0]["success"] is case[5] and found[0]["detail"]==(case[4] if case[5] else "Error: Permission denied for "+case[2]))
                    cf("actual_tool_result_event")
                ts=tap.snapshot();require(ts["unexpected_model"]==0 and ts["model_posts"]<=total_expected+case[6])
                if not t or t.get("status") not in {"completed","failed","cancelled"}:return None
                if case[5]:
                    require(t["status"]=="completed" and not only(es,"error"))
                else:require(t["status"]=="failed" and t.get("error")==denial)
                return s
            state=wait(final_state,300);task=get_task(state,case);messages=state["messages"]
            split=split_queue_run_events(state["events"],task,session,case)
            require(split is not None and split[1]==pending_count and state["events"][:len(preapproval_events)]==preapproval_events)
            events=split[0]
            require(tap.finished_current());total_expected+=case[6]
            actions=[e for e in events if e.get("type") in ("tool_call","tool_result","error","final_answer")]
            require(len(actions)==3 and actions[0]["type"]=="tool_call" and exact_action(actions[0],case) and actions[1]["type"]=="tool_result" and actions[1]["label"]=="Result: "+case[2])
            if case[5]:
                # Actual accepted registry result must be independently exact.
                # The fixed factual label is application-owned, not an AI
                # report from a third model response.
                require(actions[1]["success"] is True and actions[1]["detail"]==case[4] and actions[2]["type"]=="final_answer")
                result=factual_result(case)
                if case[1]=="panel":
                    advisory=tap.advisory(case);require(type(advisory) is str and advisory)
                    result+="\n\n"+ADVISORY_LABEL+advisory
                    later=[events.index(e) for e in events if e.get("type")=="orchestrator_event" and e.get("detail") in
                           {"Consider another approach and the tradeoffs. Give a short independent assessment.","Review received: alternative","Combining independent reviews","Review complete"}]
                    require(len(later)==4 and events.index(actions[1])<later[0]<later[1]<later[2]<later[3]<events.index(actions[2]))
                assistant=[m for m in messages if m.get("role")=="assistant"]
                require(len(assistant)==1 and len(messages)==2 and assistant[0].get("source")=="agent" and assistant[0].get("taskId")==task["id"]
                        and assistant[0].get("content")==actions[2].get("detail")==result)
                terminal=assistant[0]
            else:
                require(actions[1]["success"] is False and actions[1]["detail"]=="Error: Permission denied for "+case[2] and actions[2]["type"]=="error" and actions[2]["detail"]==denial)
                diagnostic=[m for m in messages if m.get("role")=="system" and m.get("source")=="diagnostic"]
                require(len(diagnostic)==1 and len(messages)==2 and diagnostic[0].get("content")==denial and not [m for m in messages if m.get("role")=="assistant"])
                terminal=diagnostic[0]
            require(matching_orch(events,case,True));cf("closed_utility_terminal_contract");cf("terminal_event_exact");cf("queue_terminal")
            cf("same_run_binding")
            require(tap.snapshot()["model_posts"]==tap.snapshot()["model_completed"]==total_expected and chat_counts(private/"ollama.log")== (total_expected,total_expected))
            cf("exact_chat_count")
            require(no_dialog());cf("no_extra_actions")
            stage("visible-receipt")
            # Exact recorded raw result and matching mounted current message.
            # No DOM writes or synthetic graph, no scroll-setting or replay.
            ident=terminal.get("id");require(type(ident) is str and 0<len(ident)<=200)
            def hit_visible(focus):
                owner()
                return driver.execute_script("""
                    const [e]=arguments;if(!e.isConnected||document.hidden||!document.hasFocus())return false;
                    const r=e.getBoundingClientRect();
                    let left=Math.max(0,r.left),top=Math.max(0,r.top),right=Math.min(innerWidth,r.right),bottom=Math.min(innerHeight,r.bottom);
                    for(let p=e.parentElement;p;p=p.parentElement){const s=getComputedStyle(p),b=p.getBoundingClientRect();
                      if(/auto|scroll|hidden|clip/.test(s.overflowX)){left=Math.max(left,b.left);right=Math.min(right,b.right);}
                      if(/auto|scroll|hidden|clip/.test(s.overflowY)){top=Math.max(top,b.top);bottom=Math.min(bottom,b.bottom);}
                    }
                    if(!(right>left&&bottom>top))return false;
                    const hit=document.elementFromPoint(left+(right-left)/2,top+Math.min(5,(bottom-top)/2));
                    return !!hit&&(hit===e||e.contains(hit));
                """,focus) is True
            def prefix_visible(focus,row,literal,whole=False):
                # Measure every rendered rectangle of only the fixed known
                # prefix, including wrapped labels. A local DOM Range is
                # read-only; it does not change browser selection or app data.
                require(type(literal) is str and 0<len(literal)<=128 and type(whole) is bool)
                require(current()==state and sidebar_selected(session) and no_dialog())
                owner()
                exact=driver.execute_script("""
                    const [p,row,prefix,id,whole]=arguments;
                    if(!p.isConnected||!row.isConnected||document.hidden||!document.hasFocus()||p.tagName!=="P"||
                       !row.contains(p)||p.closest('[data-index][data-message-id]')!==row||
                       row.getAttribute('data-message-id')!==id||typeof prefix!=="string"||prefix.length<1||prefix.length>128||typeof whole!=="boolean")return false;
                    const rows=document.querySelectorAll('[data-index][data-message-id]');if(rows.length>200)return false;
                    const matches=Array.from(rows).filter(e=>e.getAttribute('data-message-id')===id);
                    if(matches.length!==1||matches[0]!==row)return false;
                    const vv=window.visualViewport;
                    if(!vv||vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0)return false;
                    let left=0,top=0,right=Math.min(innerWidth,vv.width),bottom=Math.min(innerHeight,vv.height);
                    if(!(right>left&&bottom>top))return false;
                    for(let e=p;e;e=e.parentElement){
                      const style=getComputedStyle(e),b=e.getBoundingClientRect(),l=b.left+e.clientLeft,t=b.top+e.clientTop;
                      if(style.display==="none"||style.visibility!=="visible"||Number(style.opacity)<=0)return false;
                      if(/^(auto|scroll|hidden|clip|overlay)$/.test(style.overflowX)){left=Math.max(left,l);right=Math.min(right,l+e.clientWidth);}
                      if(/^(auto|scroll|hidden|clip|overlay)$/.test(style.overflowY)){top=Math.max(top,t);bottom=Math.min(bottom,t+e.clientHeight);}
                    }
                    if(!(right>left&&bottom>top))return false;
                    const walker=document.createTreeWalker(p,NodeFilter.SHOW_TEXT);
                    let consumed=0,visits=0,rects=0;
                    while(consumed<prefix.length){
                      const n=walker.nextNode();if(!n||++visits>64||!n.isConnected)return false;
                      const take=Math.min(prefix.length-consumed,n.length);
                      if(take===0)continue;
                      if(whole&&consumed+take===prefix.length&&n.length!==take)return false;
                      let nl=left,nt=top,nr=right,nb=bottom;
                      for(let e=n.parentElement;e&&e!==p;e=e.parentElement){
                        const style=getComputedStyle(e),b=e.getBoundingClientRect(),l=b.left+e.clientLeft,t=b.top+e.clientTop;
                        if(style.display==="none"||style.visibility!=="visible"||Number(style.opacity)<=0)return false;
                        if(/^(auto|scroll|hidden|clip|overlay)$/.test(style.overflowX)){nl=Math.max(nl,l);nr=Math.min(nr,l+e.clientWidth);}
                        if(/^(auto|scroll|hidden|clip|overlay)$/.test(style.overflowY)){nt=Math.max(nt,t);nb=Math.min(nb,t+e.clientHeight);}
                      }
                      const range=document.createRange();
                      range.setStart(n,0);range.setEnd(n,take);
                      const chunks=range.getClientRects();
                      if(chunks.length<1||rects+chunks.length>16)return false;
                      for(const b of chunks){
                        if(![b.left,b.right,b.top,b.bottom].every(Number.isFinite)||!(b.width>0&&b.height>0)||
                           b.left<nl||b.right>nr||b.top<nt||b.bottom>nb)return false;
                        const hit=document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2);
                        if(!hit||(hit!==n.parentElement&&!n.parentElement.contains(hit))||!p.contains(hit))return false;
                        rects++;
                      }
                      // Only compare the fixed text slice after proving all
                      // of its rendered geometry visible, never hidden text.
                      if(n.substringData(0,take)!==prefix.slice(consumed,consumed+take))return false;
                      consumed+=take;
                    }
                    if(whole){let n;while((n=walker.nextNode())){if(++visits>64||n.length!==0)return false;}}
                    return rects>0&&p.isConnected&&row.isConnected&&p.closest('[data-index][data-message-id]')===row;
                """,focus,row,literal,ident,whole) is True
                owner();require(current()==state and sidebar_selected(session) and no_dialog() and row.get_attribute("data-message-id")==ident)
                return exact
            def rendered():
                require(current()==state and sidebar_selected(session) and no_dialog())
                all_rows=driver.find_elements(By.CSS_SELECTOR,'[data-index][data-message-id]')
                require(len(all_rows)<=200)
                matches=[row for row in all_rows if row.get_attribute("data-message-id")==ident]
                require(len(matches)<=1)
                if not matches or not matches[0].is_displayed():return None
                row=matches[0]
                if case[5]:
                    prose=nodes(By.CSS_SELECTOR,".prose",row)
                    if not prose:return None
                    require(len(prose)==1)
                    paras=prose[0].find_elements(By.XPATH,"./p")
                    fact=factual_result(case)
                    if not paras or not paras[0].is_displayed() or not prefix_visible(paras[0],row,fact,True):return None
                    if case[1]=="review":
                        if len(paras)!=1 or prose[0].find_elements(By.XPATH,'./*')!=paras:return None
                    else:
                        # Verify separate actual rendered factual and advisory
                        # paragraphs in the same current terminal message.
                        if len(paras)<2 or not paras[1].is_displayed() or not prefix_visible(paras[1],row,ADVISORY_LABEL.rstrip()):return None
                        cf("separate_advisory_visible")
                    cf("actual_fact_visible")
                    return row
                if denial not in row.text:return None
                return row if hit_visible(row) else None
            wait(rendered,30);cf("visible_terminal_receipt")
            graph=visible(By.CSS_SELECTOR,'[role="region"][aria-label="Agent coordination"]')
            expected_nodes={"@orchestrator":"completed" if case[5] else "failed","utility-input-reviewer":"completed"}
            if case[5] and case[1]=="panel":expected_nodes["alternative"]="completed"
            def exact_graph():
                owner();require(current()["session"]==session)
                agents=graph.find_elements(By.CSS_SELECTOR,"[data-coordination-agent]")
                require(len(agents)<=4)
                names=[node.get_attribute("data-coordination-agent") for node in agents]
                if sorted(names)!=sorted(expected_nodes):return False
                for node,name in zip(agents,names):
                    if not node.is_displayed():return False
                    texts=node.find_elements(By.TAG_NAME,"text")
                    labels=[t for t in texts if exact_text(t)==name]
                    statuses=[t for t in texts if exact_text(t)==expected_nodes[name]]
                    if len(labels)!=1 or len(statuses)!=1 or not labels[0].is_displayed() or not statuses[0].is_displayed():return False
                    if driver.execute_script("""
                        const [g,...nodes]=arguments;if(!g.isConnected||document.hidden)return false;
                        const box=g.getBoundingClientRect();
                        return nodes.every(n=>{if(!n.isConnected||!g.contains(n))return false;
                          const b=n.getBoundingClientRect();return b.width>0&&b.height>0&&b.left>=Math.max(0,box.left)-1&&b.top>=Math.max(0,box.top)-1&&b.right<=Math.min(innerWidth,box.right)+1&&b.bottom<=Math.min(innerHeight,box.bottom)+1;});
                    """,graph,labels[0],statuses[0]) is not True:return False
                return True
            wait(exact_graph,20);cf("coordination_visible")
            require(set(CASE_FLAGS)<=set(flags) and set(flags)<=set(CASE_FLAGS)|set(DIAGNOSTIC_CASE_FLAGS))
            # Seal this case before opening another. No extra task allowed.
            time.sleep(.5);require(current()==state and tap.snapshot()["model_posts"]==total_expected and no_dialog())
            prior_totals=state["totals"]
        require(total_expected==8 and len(seen_sessions)==3);flag("all_cases_exact")
        stage("native-close")
        driver.quit();driver=None
        wait(lambda:not Path(f"/proc/{pid}").exists(),15)
        require(chat_counts(private/"ollama.log")== (8,8))
        success=True
    except BaseException:
        success=False
    finally:
        signal.alarm(0)
        clean=True
        if driver is not None:
            try:driver.quit()
            except Exception:clean=False
        if pid is not None:clean=clean and not Path(f"/proc/{pid}").exists()
        if tap is not None:
            try:clean=tap.close() and clean
            except Exception:clean=False
            r["counts"]=tap.snapshot()
        try:
            completed,total=chat_counts(private/"ollama.log")
            r["counts"].update({"ollama_completed_chats":completed,"ollama_chat_http_records":total})
        except Exception:clean=False
        for proc in reversed(processes):
            try:
                if proc.poll() is None:
                    proc.terminate()
                    try:proc.wait(5)
                    except subprocess.TimeoutExpired:proc.kill();proc.wait(5)
                clean=clean and proc.poll() is not None
            except Exception:clean=False
        for handle in logs:
            try:handle.close()
            except Exception:clean=False
        if clean and success:flag("cleanup_verified")
        success=success and clean and set(r["flags"])==set(FLAGS) and r["counts"].get("unexpected_model")==0
        if success:stage("complete")
        r["status"]="passed" if success else "failed";save()
    return 0 if success else 1

if __name__=="__main__":sys.exit(main())
