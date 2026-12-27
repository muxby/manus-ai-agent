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
    CASES,CASE_NAMES,DIGEST,MODEL,MODEL_ENDPOINT,OLLAMA,UtilityTap,objective,prompt,strict_json,identical,STAGES,FLAGS,CASE_FLAGS,DIAGNOSTIC_CASE_FLAGS,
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
    from selenium.webdriver.common.options import ArgOptions
    from selenium.webdriver.support.select import Select
    if len(sys.argv)!=6:return 1
    w,binary,report_path=map(Path,sys.argv[1:4])
    digest=sys.argv[4];private=Path(sys.argv[5])
    r=json.loads(report_path.read_text())
    r.update(status="running",stage="prepare",flags={},counts={},cases={})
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
                const m=t.messagesBySession?.[s]||[],e=t.eventsBySession?.[s]||[],tasks=(q.tasks||[]).filter(x=>x.sessionId===s);
                if(m.length>12||e.length>80||tasks.length>2)return null;
                return {session:s,messages:m,events:e,tasks};
            """)
        def no_dialog():
            return not driver.find_elements(By.CSS_SELECTOR,'[role="dialog"][aria-modal="true"][open]')
        def get_task(state,case):
            require(type(state) is dict)
            msgs=state["messages"];tasks=state["tasks"]
            if not msgs or not tasks:return None
            users=[m for m in msgs if m.get("role")=="user"]
            require(len(users)==len(tasks)==1 and users[0].get("source")=="composer" and users[0].get("content")==prompt(case))
            t=tasks[0]
            require(type(t.get("id")) is str and t["id"] and users[0].get("taskId")==t["id"] and t.get("sessionId")==state["session"])
            require(not t.get("attachmentCount") and not t.get("requiresLocalNote"))
            # A newly queued exact task can still be waiting for normal
            # dispatch; don't misclassify its pre-start attempts=0 as failure.
            if t.get("status")=="queued" and t.get("attempts")==0:return None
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
        def binds_run(state):
            try:
                if not state["events"]:return False
                ids=[strict_json(e["id"].removeprefix("run_event:").encode()) for e in state["events"]]
                return (all(e.get("sessionId")==state["session"] and e["id"].startswith("run_event:") for e in state["events"]) and
                    all(type(x) is list and len(x)==2 and type(x[0]) is str and x[0] and type(x[1]) is int and x[1]>=0 for x in ids)
                    and len({x[0] for x in ids})==1 and all(a[1]<b[1] for a,b in zip(ids,ids[1:])))
            except Exception:return False
        seen_sessions=[];total_expected=0
        for index,case in enumerate(CASES):
            stage("new-session")
            flags={};r["cases"][case[0]]=flags;save()
            def cf(name):
                require(name in CASE_FLAGS or name in DIAGNOSTIC_CASE_FLAGS);flags[name]=True;save()
            state=current();require(type(state) is dict)
            old_session=state["session"]
            # Fresh per-case session and exact draft formed through real UI
            # template controls already present in product, not store mutation.
            click(button("New Session"));visible(By.XPATH,"//h2[normalize-space(.)='Session Templates']")
            click(button("Or start with a custom prompt"))
            input_value(visible(By.XPATH,"//textarea[@placeholder='Describe what you want to accomplish...']"),prompt(case))
            click(button("Start Session"))
            def new():
                s=current()
                if not s or s["session"] is None or s["session"]==old_session:return None
                require(s["session"] not in seen_sessions and not s["messages"] and not s["events"] and not s["tasks"])
                return s["session"]
            session=wait(new,15);seen_sessions.append(session);cf("fresh_session")
            composer=visible(By.XPATH,"//textarea[@placeholder='Describe your next objective...']")
            require(wait(lambda:composer.get_property("value")==prompt(case),15))
            require(tap.snapshot()["model_posts"]==total_expected and chat_counts(private/"ollama.log")== (total_expected,total_expected))
            cf("draft_exact")
            stage("submit");tap.begin(case);click(button("Send objective"));cf("submitted_once")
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
                require(matching_orch(es,case))
                return dialogs[0],s
            dialog,state=wait(wait_permission,200)
            cf("user_and_queue_exact");cf("input_reviewer_completed");cf("two_actual_model_replies_exact")
            cf("tool_call_exact_before_consent");cf("no_result_or_extra_call")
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
                require(len(only(es,"tool_call"))==1 and len(only(es,"tool_result"))<=1)
                ts=tap.snapshot();require(ts["unexpected_model"]==0 and ts["model_posts"]<=total_expected+case[6])
                if not t or t.get("status") not in {"completed","failed","cancelled"}:return None
                if case[5]:
                    require(t["status"]=="completed" and not only(es,"error"))
                else:require(t["status"]=="failed" and t.get("error")==denial)
                return s
            state=wait(final_state,300);task=get_task(state,case);events=state["events"];messages=state["messages"]
            require(tap.finished_current());total_expected+=case[6]
            actions=[e for e in events if e.get("type") in ("tool_call","tool_result","error","final_answer")]
            require(len(actions)==3 and actions[0]["type"]=="tool_call" and exact_action(actions[0],case) and actions[1]["type"]=="tool_result" and actions[1]["label"]=="Result: "+case[2])
            if case[5]:
                result=case[4]
                require(actions[1]["success"] is True and actions[1]["detail"]==result and actions[2]["type"]=="final_answer")
                if case[1]=="panel":
                    advisory=tap.advisory(case);require(type(advisory) is str and advisory)
                    result+="\n\nReview (no further tools used): "+advisory
                assistant=[m for m in messages if m.get("role")=="assistant"]
                require(len(assistant)==1 and len(messages)==2 and assistant[0].get("source")=="agent" and assistant[0].get("taskId")==task["id"]
                        and assistant[0].get("content")==actions[2].get("detail")==result)
                terminal=assistant[0]
            else:
                require(actions[1]["success"] is False and actions[1]["detail"]=="Error: Permission denied for "+case[2] and actions[2]["type"]=="error" and actions[2]["detail"]==denial)
                diagnostic=[m for m in messages if m.get("role")=="system" and m.get("source")=="diagnostic"]
                require(len(diagnostic)==1 and len(messages)==2 and diagnostic[0].get("content")==denial and not [m for m in messages if m.get("role")=="assistant"])
                terminal=diagnostic[0]
            require(matching_orch(events,case,True));cf("terminal_event_exact");cf("queue_terminal")
            require(binds_run(state));cf("same_run_binding")
            require(tap.snapshot()["model_posts"]==tap.snapshot()["model_completed"]==total_expected and chat_counts(private/"ollama.log")== (total_expected,total_expected))
            cf("exact_chat_count")
            require(no_dialog());cf("no_extra_actions")
            stage("visible-receipt")
            # Exact recorded raw result and matching mounted current message.
            # No DOM writes or synthetic graph, no scroll-setting or replay.
            ident=terminal.get("id");require(type(ident) is str and 0<len(ident)<=200)
            def rendered():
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
                    text=prose[0].text
                    if not (text.strip()==case[4] if case[1]=="review" else text.strip().startswith(case[4]+"\n") and "Review (no further tools used):" in text):return None
                    focus=prose[0]
                else:
                    if denial not in row.text:return None
                    focus=row
                return focus if driver.execute_script("""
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
                """,focus) is True else None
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
            require(set(flags)==set(CASE_FLAGS))
            # Seal this case before opening another. No extra task allowed.
            time.sleep(.5);require(current()==state and tap.snapshot()["model_posts"]==total_expected and no_dialog())
        require(total_expected==10 and len(seen_sessions)==3);flag("all_cases_exact")
        stage("native-close")
        driver.quit();driver=None
        wait(lambda:not Path(f"/proc/{pid}").exists(),15)
        require(chat_counts(private/"ollama.log")== (10,10))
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
