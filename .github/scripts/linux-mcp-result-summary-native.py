"""Installed Linux: one separately approved synthetic MCP call, then one
explicit reviewed genuine local Qwen result interpretation. Diagnostic only.
No OS input, storage writes by harness, real records, or raw evidence."""
import json
import os
from pathlib import Path
import re
import signal
import socket
import subprocess
import sys
import time
import urllib.request

from mcp_result_summary_fixture import (
    ARGS,CALL,DRAFT,DIGEST,FLAGS,LABEL,MCP_ENDPOINT,MODEL,MODEL_ENDPOINT,QUESTION,RESULT_TEXT,SUMMARY_ANSWER,OLLAMA,RESULT,STAGES,
    ScalarMcp,SummaryTap,expected_model_body,identical,strict_json,
)
FIXED_KEYS=("manus-transcript-store","manus-task-queue-store","manus-approval-store",
            "manus-composer-draft-v2:new","manus-local-mcp-v1")

def require(condition):
    if not condition:raise RuntimeError("native MCP acceptance refused")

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
    r.update(status="running",stage="prepare",flags={},counts={})
    processes=[];logs=[];driver=None;pid=None;tap=None;mcp=None;success=False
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
    def click(element):
        require(wait(lambda:element.is_enabled() and element.is_displayed(),15));element.click()
    def input_value(element,text):
        require(element.is_enabled() and element.is_displayed())
        element.click();element.send_keys(Keys.CONTROL,"a");element.send_keys(text)
        require(element.get_property("value")==text)
    def exact_text(element):
        value=element.get_property("textContent");require(type(value) is str and len(value)<=65536);return value
    def snapshot():
        # Only these fixed, fixture-owned keys in the disposable profile. No
        # credential state, arbitrary file or raw state transfer/diagnostic.
        return driver.execute_script("return arguments[0].map(k=>localStorage.getItem(k));",list(FIXED_KEYS))
    def unchanged(before):
        require(snapshot()==before)
    def idle_model(setup=2):
        require(tap.snapshot()=={"setup_get":setup,"summary_get":0,"model_posts":0,"model_http_200":0,
                                "model_reply_exact":False,"unexpected_model":0})
        require(chat_counts(private/"ollama.log")== (0,0))
    def mcp_discovery_only():
        require(mcp.snapshot()=={"mcp_discovery_posts":3,"mcp_manual_posts":0,"tool_calls":0,
                                "distinct_sessions":False,"exact_call":False,"unexpected_mcp":0})
    def timeout(_sig,_frame):raise RuntimeError("native MCP wall deadline")
    signal.signal(signal.SIGALRM,timeout);signal.alarm(300)
    try:
        require(digest==DIGEST and private.resolve()==(w/"mcp-result-summary").resolve())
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
        tap=SummaryTap();tap.serve();mcp=ScalarMcp();mcp.serve()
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
        owner=subprocess.check_output(["xprop","-id",matches[0],"_NET_WM_PID"],text=True)
        pid=int(owner.rsplit("=",1)[-1].strip())
        require(Path(f"/proc/{pid}/exe").resolve()==binary.resolve())
        flag("native_owned_window")
        stage("onboarding")
        click(button("Get Started"))
        click(visible(By.XPATH,"//button[@aria-pressed and .//div[normalize-space(.)='Ollama (Local)']]"))
        input_value(visible(By.ID,"wizard-access-point"),MODEL_ENDPOINT)
        tap.arm_setup();click(button("Find Ollama models"))
        model=visible(By.CSS_SELECTOR,"select[aria-label='Choose a local Ollama model']")
        require(wait(lambda:model.is_enabled() and len([option for option in Select(model).options if option.text==MODEL and option.is_enabled()])==1,15))
        Select(model).select_by_visible_text(MODEL)
        require(Select(model).first_selected_option.get_attribute("value")==MODEL)
        tap.arm_setup();click(button("Continue"))
        visible(By.XPATH,"//h2[normalize-space(.)='Permissions']")
        click(button("Continue"))
        require(visible(By.XPATH,"//textarea[@placeholder='Describe a task...']").get_property("value")=="")
        click(button("Review setup"));click(button("Open workspace"))
        visible(By.XPATH,"//textarea[@placeholder='Describe your next objective...']")
        saved=driver.execute_script("""
          const v=JSON.parse(localStorage.getItem('ai-agent-settings')||'{}').state||{};
          return {provider:v.modelConfig?.provider,model:v.modelConfig?.model,point:v.providerAccessPoints?.ollama,
                  legacy:v.modelConfig?.baseUrl,max:v.modelConfig?.maxTokens};
        """)
        require(saved=={"provider":"ollama","model":MODEL,"point":MODEL_ENDPOINT,"legacy":MODEL_ENDPOINT,"max":4096})
        idle_model();flag("saved_primary")
        stage("draft")
        input_value(visible(By.XPATH,"//textarea[@placeholder='Describe your next objective...']"),DRAFT)
        require(wait(lambda:snapshot()[3]==DRAFT));flag("draft_initial")
        click(button("Application settings"));click(button("MCP Servers"))
        stage("save-endpoint")
        require(mcp.snapshot()["mcp_discovery_posts"]==0)
        click(button("Add MCP endpoint"))
        input_value(visible(By.ID,"local-mcp-name"),LABEL)
        input_value(visible(By.ID,"local-mcp-endpoint"),MCP_ENDPOINT)
        click(button("Save MCP endpoint"))
        wait(lambda: snapshot()[4] is not None)
        before=snapshot()
        inventory=strict_json(before[4].encode())
        require(identical(inventory,[{"name":LABEL,"endpoint":MCP_ENDPOINT}]))
        require(mcp.snapshot()=={"mcp_discovery_posts":0,"mcp_manual_posts":0,"tool_calls":0,
                               "distinct_sessions":False,"exact_call":False,"unexpected_mcp":0})
        idle_model();flag("endpoint_save_passive")
        stage("discover-one-tool")
        mcp.arm_discovery();click(button("Test and discover "+LABEL))
        visible(By.XPATH,"//*[@role='status' and normalize-space(.)='Discovery succeeded: 1 tool(s) shown.']")
        mcp_discovery_only();click(button("Prepare manual call"))
        panel=visible(By.CSS_SELECTOR,"[role='group'][aria-label='Manual local MCP tool']")
        summary_selector="[role='group'][aria-label='Local AI result summary']"
        args=visible(By.XPATH,".//label[contains(normalize-space(.),'Tool arguments (JSON)')]//textarea",panel)
        require(args.get_property("value")=="{}");flag("one_tool_discovered")
        require(not nodes(By.CSS_SELECTOR,summary_selector,panel));flag("no_summary_before_result")
        stage("validate-manual")
        args_json=json.dumps(ARGS,separators=(",",":"))
        input_value(args,args_json)
        # This is a manually entered literal argument, not an AI suggestion.
        click(button("Validate and preview call",panel))
        preview=visible(By.CSS_SELECTOR,"pre[aria-label='Exact MCP call parameters']",panel)
        require(identical(strict_json(exact_text(preview).encode()),CALL) and ("Exact call to "+MCP_ENDPOINT) in panel.text)
        flag("manual_preview_exact")
        run=button("Run approved call once",panel)
        require(not run.is_enabled() and not nodes(By.CSS_SELECTOR,summary_selector,panel))
        mcp_discovery_only();idle_model();flag("run_disabled_before_trust")
        stage("trust-manual")
        check=visible(By.XPATH,".//label[contains(normalize-space(.),'I trust this local server and approve these exact arguments for one call.')]//input[@type='checkbox']",panel)
        require(not check.is_selected());click(check);require(wait(lambda:check.is_selected() and run.is_enabled(),15))
        mcp_discovery_only();idle_model();unchanged(before);flag("trust_does_not_call")
        stage("run-manual")
        mcp.arm_manual();click(run);flag("explicit_run")
        stage("actual-result")
        actual=visible(By.CSS_SELECTOR,"pre[aria-label='Actual MCP tool result']",panel)
        actual_raw=exact_text(actual)
        require(identical(strict_json(actual_raw.encode()),RESULT))
        visible(By.XPATH,".//*[@role='status' and normalize-space(.)='Server returned a tool result.']",panel)
        def completed_mcp():
            require(mcp.snapshot()=={"mcp_discovery_posts":3,"mcp_manual_posts":4,"tool_calls":1,
                                "distinct_sessions":True,"exact_call":True,"unexpected_mcp":0})
        completed_mcp();flag("actual_result_exact")
        summary=visible(By.CSS_SELECTOR,summary_selector,panel)
        require(not nodes(By.XPATH,".//button[normalize-space(.)='Run approved call once']",panel))
        idle_model();unchanged(before);flag("no_model_before_summary")
        stage("review-summary")
        question=visible(By.XPATH,".//label[contains(normalize-space(.),'Question about this result')]//textarea",summary)
        require(question.get_property("value")=="")
        review_button=button("Review result summary request",summary)
        require(not review_button.is_enabled())
        input_value(question,QUESTION)
        click(button("Review result summary request",summary))
        body_selector="pre[aria-label='Exact local result summary request body']"
        def read_current_review():
            body_node=visible(By.CSS_SELECTOR,body_selector,summary)
            reviewed=exact_text(body_node).encode("utf-8")
            source=exact_text(visible(By.CSS_SELECTOR,"pre[aria-label='Reviewed server result text']",summary))
            query=exact_text(visible(By.CSS_SELECTOR,"pre[aria-label='Reviewed result question']",summary))
            require(identical(strict_json(source.encode()),RESULT_TEXT) and identical(strict_json(query.encode()),QUESTION))
            require(expected_model_body(reviewed) and MODEL_ENDPOINT+"/api/chat" in summary.text and MODEL_ENDPOINT+"/api/tags" in summary.text)
            require(exact_text(actual)==actual_raw and args.get_property("value")==args_json)
            return reviewed
        reviewed=read_current_review()
        idle_model();completed_mcp();unchanged(before);flag("summary_review_exact")
        stage("decline-summary")
        click(button("Do not send result summary",summary))
        wait(lambda:not nodes(By.CSS_SELECTOR,body_selector,summary))
        visible(By.XPATH,".//*[@role='status' and normalize-space(.)='Review declined. No model request was sent.']",summary)
        idle_model();completed_mcp();unchanged(before)
        require(exact_text(actual)==actual_raw and args.get_property("value")==args_json)
        flag("declined_no_model_request")
        click(button("Review result summary request",summary))
        require(read_current_review()==reviewed)
        stage("confirmed-summary")
        tap.arm_summary(reviewed);click(button("Send reviewed result to Ollama once",summary));flag("explicit_summary_confirmed")
        stage("summary-answer")
        answer_selector="pre[aria-label='Local AI result answer']"
        answer=visible(By.CSS_SELECTOR,answer_selector,summary,seconds=65)
        def completed_summary():
            require(tap.snapshot()=={"setup_get":2,"summary_get":1,"model_posts":1,"model_http_200":1,"model_reply_exact":True,"unexpected_model":0})
            wait(lambda:chat_counts(private/"ollama.log")== (1,1),10)
        completed_summary();flag("genuine_reply_exact")
        require(exact_text(answer)==SUMMARY_ANSWER["answer"] and not answer.find_elements(By.CSS_SELECTOR,"img,a"))
        flag("summary_ui_exact")
        require("Unverified local AI answer (plain text)" in summary.text and "Not a verified server result." in summary.text)
        require(exact_text(actual)==actual_raw and args.get_property("value")==args_json and
                not nodes(By.XPATH,".//button[normalize-space(.)='Run approved call once']",panel))
        flag("summary_separate_original_unchanged")
        completed_mcp();flag("no_new_mcp")
        require(snapshot()[4]==before[4]);flag("selected_inventory_unchanged")
        unchanged(before);flag("no_draft_queue_transcript_approval_change")
        stage("discard-answer")
        click(button("Discard result answer",summary))
        wait(lambda:not nodes(By.CSS_SELECTOR,answer_selector,summary))
        require(exact_text(actual)==actual_raw and args.get_property("value")==args_json)
        completed_mcp();completed_summary();unchanged(before);flag("answer_discarded")
        stage("retire-panel")
        click(button("Close manual call",panel))
        wait(lambda:not nodes(By.CSS_SELECTOR,"[role='group'][aria-label='Manual local MCP tool']"))
        require(not nodes(By.CSS_SELECTOR,summary_selector))
        click(button("Back to workspace"))
        require(visible(By.XPATH,"//textarea[@placeholder='Describe your next objective...']").get_property("value")==DRAFT)
        completed_mcp();completed_summary();unchanged(before);flag("review_retired")
        stage("native-close")
        driver.quit();driver=None
        wait(lambda:not Path(f"/proc/{pid}").exists(),15)
        r["counts"]={**tap.snapshot(),**mcp.snapshot(),"ollama_completed_chats":chat_counts(private/"ollama.log")[0],
                     "ollama_chat_http_records":chat_counts(private/"ollama.log")[1]}
        require(r["counts"]["ollama_completed_chats"]==r["counts"]["ollama_chat_http_records"]==1)
        success=True
    except BaseException:
        success=False
    finally:
        signal.alarm(0)
        clean=True
        if driver is not None:
            try:driver.quit()
            except Exception:clean=False
        if pid is not None:
            clean=clean and not Path(f"/proc/{pid}").exists()
        if tap is not None:
            try:clean=tap.close() and clean
            except Exception:clean=False
        if mcp is not None:
            try:clean=mcp.close() and clean
            except Exception:clean=False
        if tap is not None:r["counts"].update(tap.snapshot())
        if mcp is not None:r["counts"].update(mcp.snapshot())
        try:
            n,all_n=chat_counts(private/"ollama.log")
            r["counts"].update(ollama_completed_chats=n,ollama_chat_http_records=all_n)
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
        success=success and clean and set(r["flags"])==set(FLAGS) and r["counts"].get("unexpected_model")==r["counts"].get("unexpected_mcp")==0
        if success:stage("complete")
        r["status"]="passed" if success else "failed";save()
    return 0 if success else 1

if __name__=="__main__":sys.exit(main())
