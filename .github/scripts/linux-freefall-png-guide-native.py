"""Actual installed Linux selected static PNG guide with one reviewed genuine
local Qwen inference, trusted chosen-image UI, and pre-POST cancellation.
Artifact-free diagnostic only. No capture, agent, desktop actions or media transfer."""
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

from freefall_png_guide_fixture import (
    BG,FIRST,SECOND,DRAFT,DIGEST,FLAGS,MODEL,MODEL_ENDPOINT,OBJECTIVE,GUIDE_ANSWER,OLLAMA,STAGES,
    GuideTap,expected_model_body,strict_json,png_bytes,valid_fixture,PICKER_FIELDS,picker_status,driver_error,picker_state_consistent,picker_retirement_consistent,
)
FIXED_KEYS=("manus-transcript-store","manus-task-queue-store","manus-approval-store",
            "manus-composer-draft-v2:new","manus-local-mcp-v1","ai-agent-settings")
def xp(value):return json.dumps(value,ensure_ascii=False)

def require(condition):
    if not condition:raise RuntimeError("native selected PNG guide acceptance refused")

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
    from selenium.webdriver.common.actions.action_builder import ActionBuilder
    from selenium.webdriver.remote.file_detector import UselessFileDetector
    from selenium.webdriver.common.options import ArgOptions
    from selenium.webdriver.support.select import Select
    if len(sys.argv)!=6:return 1
    w,binary,report_path=map(Path,sys.argv[1:4])
    digest=sys.argv[4];private=Path(sys.argv[5])
    r=json.loads(report_path.read_text())
    r.update(status="running",stage="prepare",flags={},counts={},picker_observations={})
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
    def snapshot():
        # Only these fixed, fixture-owned keys in the disposable profile. No
        # credential state, arbitrary file or raw state transfer/diagnostic.
        return driver.execute_script("return [arguments[0].map(k=>localStorage.getItem(k)),JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state?.currentSessionId??null];",list(FIXED_KEYS))
    def unchanged(before):
        require(snapshot()==before)
    def idle_model(setup=2):
        require(tap.snapshot()=={"setup_get":setup,"guide_get":0,"model_posts":0,"model_http_200":0,
                                "model_reply_exact":False,"unexpected_model":0,"cancel_get":0,
                                "cancel_catalog_genuine":False,"cancelled_prepost":False,"cancel_post":0})
        require(chat_counts(private/"ollama.log")== (0,0))
    def timeout(_sig,_frame):raise RuntimeError("native selected PNG guide wall deadline")
    signal.signal(signal.SIGALRM,timeout);signal.alarm(360)
    try:
        require(digest==DIGEST and private.resolve()==(w/"freefall-png-guide").resolve())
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
        tap=GuideTap();tap.serve()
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
        stage("draft")
        input_value(visible(By.XPATH,"//textarea[@placeholder='Describe your next objective...']"),DRAFT)
        require(wait(lambda:driver.execute_script("return localStorage.getItem('manus-composer-draft-v2:new')")==DRAFT))
        before=snapshot();flag("draft_initial")
        fixture=(private/"synthetic-guide.png").resolve();require(fixture.parent==private.resolve() and not fixture.exists())
        png=png_bytes()
        with fixture.open("xb") as handle:handle.write(png)
        def fixture_intact():
            info=fixture.lstat()
            return stat.S_ISREG(info.st_mode) and info.st_nlink==1 and info.st_size==len(png) and fixture.read_bytes()==png and valid_fixture(png)
        require(fixture_intact());flag("fixture_bytes_exact")
        stage("png-dialog")
        click(button("PNG review"))
        dialog=visible(By.CSS_SELECTOR,'dialog[open][aria-labelledby="selected-png-review-heading"]')
        require(exact_text(visible(By.ID,"selected-png-review-heading",dialog))=="Selected PNG review")
        choose=button("Choose one PNG file",dialog)
        if not choose.is_enabled():
            stage("png-decoder-unavailable")
            require("Bounded local PNG review is unavailable" in dialog.text)
            raise RuntimeError("native local PNG decoder unavailable")
        flag("png_supported")
        canvas_selector='canvas[role="img"][aria-label="Local selected PNG image"]'
        guide_selector='section[data-freefall-guide][aria-label="Selected image guide"]'
        assist_selector='[role="group"][aria-label="Local AI guide suggestion"]'
        request_selector='pre[aria-label="Exact AI guide request"]'
        proposal_selector='pre[aria-label="Reviewed AI guide proposal"]'
        overlay_selector='svg[data-testid="freefall-guide-overlay"]'
        picker_selector='input[type="file"][aria-label="Select one PNG file"]'
        picker_ids=[]
        def no_overlay():
            # Even if an overlay is clipped/offscreen, an attached stale
            # overlay is evidence of premature plan activity, not invisible success.
            require(not dialog.find_elements(By.CSS_SELECTOR,overlay_selector))
        def no_review_result():
            require(not dialog.find_elements(By.CSS_SELECTOR,request_selector+","+proposal_selector))
        def static_boundary():
            owner();require(snapshot()==before)
            require(not driver.find_elements(By.CSS_SELECTOR,'dialog[open][aria-labelledby="window-preview-heading"]'))
            require(not dialog.find_elements(By.CSS_SELECTOR,'textarea[aria-label="Recognized selected PNG text"],textarea[aria-label="FreeAPI image analysis result"]'))
            require(fixture_intact())
        def select_png():
            stage("png-picker-unverified")
            label="initial" if not r["picker_observations"] else "replacement"
            require(label not in r["picker_observations"] and len(r["picker_observations"])<2)
            observations={};r["picker_observations"][label]=observations;save()
            def record(field,value):
                require(field in PICKER_FIELDS and type(value) is str and value in PICKER_FIELDS[field])
                if observations.get(field)!=value:observations[field]=value;save()
            def count_label(items):return "zero" if len(items)==0 else "one" if len(items)==1 else "multiple"
            def current_dialog():
                owner()
                ds=driver.find_elements(By.CSS_SELECTOR,'dialog[open][aria-labelledby="selected-png-review-heading"]')
                found="absent" if not ds else "ambiguous" if len(ds)!=1 else "exact" if ds[0].id==dialog.id else "replaced"
                record("dialog_state",found)
                return found=="exact"
            def status_code():
                if not current_dialog():return "dialog-retired"
                statuses=dialog.find_elements(By.CSS_SELECTOR,'[role="status"][aria-label="PNG review status"]')
                if not statuses:return "status-absent"
                if len(statuses)!=1:return "status-ambiguous"
                return picker_status(exact_text(statuses[0]))
            def inspect_input(scope,local_input):
                require(scope in {"post","disposal"})
                # The exact current dialog and input are the only allowed
                # inspection. Missing input after a trusted event is retirement,
                # never a file read. Any observed contradiction aborts before
                # another poll could accidentally turn it into a pass.
                if not current_dialog():
                    record(scope+"_count","retired");record(scope+"_identity","retired")
                    record(scope+"_file_state","retired-unread");record(scope+"_status","dialog-retired")
                    raise RuntimeError("PNG review retired before closed picker observation")
                inputs=dialog.find_elements(By.CSS_SELECTOR,picker_selector)
                count=count_label(inputs);identity=("absent" if not inputs else "ambiguous" if len(inputs)!=1
                        else "same" if inputs[0].id==local_input.id else "replaced")
                record(scope+"_count",count);record(scope+"_identity",identity)
                if identity=="absent":
                    state="retired-unread"
                elif identity!="same":
                    state="replaced-unread"
                else:
                    state=driver.execute_script("""
                      const [d,i,expectedName,expectedSize]=arguments;
                      if(!d.open||!d.isConnected||!d.contains(i)||!i.isConnected||document.hidden||
                         !i.hidden||i.type!=='file'||i.accept!=='image/png,.png'||i.multiple)return 'unavailable';
                      const files=i.files;if(!files)return 'unavailable';
                      if(files.length===0)return 'empty';if(files.length!==1)return 'multiple';
                      const file=files.item(0);
                      if(!file)return 'unavailable';
                      return file.name===expectedName&&file.size===expectedSize&&!file.webkitRelativePath&&
                        ['','application/octet-stream','image/png'].includes(file.type)?'one-exact-metadata':'one-other-metadata';
                    """,dialog,local_input,fixture.name,len(png))
                record(scope+"_file_state",state)
                # Record all observed typed values first, then refuse a wrong
                # count/identity, mismatched/unavailable metadata or a terminal
                # refused/contradictory status. No subsequent attempt.
                status=status_code();record(scope+"_status",status)
                require(picker_state_consistent(count,identity,state,status))
                if scope=="disposal":require(picker_retirement_consistent(observations.get("post_count"),count))
                return count=="zero"
            try:
                owner()
                caps=driver.capabilities;cap=caps.get("strictFileInteractability")
                record("strict_interactability","strict" if cap is True else "not-strict" if cap is False else "unreported" if "strictFileInteractability" not in caps else "unexpected")
                require(current_dialog())
                old_inputs=dialog.find_elements(By.CSS_SELECTOR,picker_selector)
                record("initial_count",count_label(old_inputs));require(not old_inputs)
                stage("png-picker-click");record("choose_click","started")
                try:click(button("Choose one PNG file",dialog))
                except Exception as error:
                    record("choose_error",driver_error(error));raise
                record("choose_click","returned")
                status=status_code();record("status_after_click",status);require(status in {"idle","choosing"})
                stage("png-picker-input")
                def exact_input():
                    if not current_dialog():
                        record("input_count","retired");raise RuntimeError("PNG review retired during picker")
                    items=dialog.find_elements(By.CSS_SELECTOR,picker_selector)
                    record("input_count",count_label(items));require(len(items)<=1)
                    return items[0] if items else None
                local_input=wait(exact_input,6)
                stage("png-picker-preflight")
                fresh=local_input.id not in picker_ids;enabled=local_input.is_enabled()
                record("input_fresh","yes" if fresh else "no");record("input_enabled","yes" if enabled else "no")
                record("input_visible","webdriver-visible" if local_input.is_displayed() else "webdriver-hidden")
                require(fresh and enabled and fixture_intact())
                data=driver.execute_script("""
                  const [d,i]=arguments;
                  const owned=d.open&&d.isConnected&&d.contains(i)&&i.isConnected;
                  const foreground=!document.hidden;
                  if(!owned)return ['no','unreached','unreached',foreground?'yes':'no','unreached'];
                  const hidden=!!i.hidden,shape=i.type==='file'&&i.accept==='image/png,.png'&&!i.multiple;
                  const fileState=!hidden||!shape||!foreground?'unreached':!i.files?'unavailable':i.files.length===0?'empty':'nonempty';
                  return ['yes',hidden?'yes':'no',shape?'exact':'refused',foreground?'yes':'no',fileState];
                """,dialog,local_input)
                require(type(data) is list and len(data)==5)
                for key,value in zip(("pre_owned","pre_hidden","pre_shape","foreground","pre_file_state"),data):record(key,value)
                require(data==["yes","yes","exact","yes","empty"])
                picker_ids.append(local_input.id)
                # Same real local WebDriver file-upload action, EXACT input
                # only. No JS setter/change event, input modifications or
                # OS dialog automation. Exactly one attempt.
                stage("png-picker-send-keys");owner();record("send_keys","started")
                try:
                    with driver.file_detector_context(UselessFileDetector):
                        local_input.send_keys(str(fixture))
                except Exception as error:
                    record("send_keys_error",driver_error(error));raise
                record("send_keys","returned")
                stage("png-picker-postselect")
                inspect_input("post",local_input)
                def disposed():
                    absent=inspect_input("disposal",local_input)
                    record("input_detached","yes" if absent else "no")
                    return absent
                wait(disposed,8)
                stage("png-picker-decode")
                def visible_image():
                    if not current_dialog():
                        record("canvas_count","retired");raise RuntimeError("PNG review retired before decoded image")
                    remaining=dialog.find_elements(By.CSS_SELECTOR,picker_selector)
                    record("decoder_input_count",count_label(remaining));require(not remaining)
                    status=status_code();record("decode_status",status);require(status in {"choosing","preparing","ready"})
                    canvases=dialog.find_elements(By.CSS_SELECTOR,canvas_selector)
                    record("canvas_count",count_label(canvases));require(len(canvases)<=1)
                    return canvases[0] if canvases and canvases[0].is_displayed() else None
                image=wait(visible_image,20)
                status=visible(By.CSS_SELECTOR,'[role="status"][aria-label="PNG review status"]',dialog)
                record("decode_status",picker_status(exact_text(status)))
                require(exact_text(status)=="Selected PNG ready. Nothing was sent to your chat, model or an external service.")
                stage("png-selected")
                # Validate all local reviewed RGBA pixels against the known
                # privately generated RGB fixture. Only a boolean leaves the
                # page. Presence or send-keys alone is not image proof.
                exact=driver.execute_script("""
                  const [d,c]=arguments; if(!d.open||!d.contains(c)||!c.isConnected||c.width!==320||c.height!==180)return false;
                  const x=c.getContext('2d');if(!x)return false;
                  const samples=[[0,0,28,35,42],[159,90,28,35,42],[319,179,28,35,42],[80,58,40,185,135],[240,122,225,145,55]];
                  if(!samples.every(([i,j,r,g,b])=>{const z=x.getImageData(i,j,1,1).data;return z.length===4&&z[0]===r&&z[1]===g&&z[2]===b&&z[3]===255;}))return false;
                  const z=x.getImageData(0,0,320,180).data;
                  if(z.length!==320*180*4)return false;
                  for(let j=0;j<180;j++)for(let i=0;i<320;i++){
                    const off=(j*320+i)*4;
                    const first=i>=32&&i<=128&&j>=22&&j<=94,second=i>=192&&i<=288&&j>=86&&j<=158;
                    const [r,g,b]=first?[40,185,135]:second?[225,145,55]:[28,35,42];
                    if(z[off]!==r||z[off+1]!==g||z[off+2]!==b||z[off+3]!==255)return false;
                  }
                  return true;
                """,dialog,image)
                require(type(exact) is bool);record("pixel_proof","exact" if exact else "refused");require(exact)
                require("original 320 × 180 px · local reviewed image 320 × 180 px" in dialog.text)
                guide=visible(By.CSS_SELECTOR,guide_selector,dialog)
                require(button("Open selected image guide",guide).is_enabled())
                static_boundary();no_overlay();no_review_result()
                return image,guide
            except Exception as error:
                record("observation_error",driver_error(error));raise
        image,guide=select_png()
        # Product accepts selected image only after exact trusted, one-shot
        # picker event. Standard WebDriver selection is not an OS picker proof.
        flag("genuine_selected_png");flag("local_pixels_exact")
        require(not dialog.find_elements(By.CSS_SELECTOR,'[aria-label="Local snapshot of the chosen window"]'))
        flag("static_image_scope");idle_model()
        def point_at(image,cx,cy):
            owner()
            # Legitimate WebDriver pointer move brings only this exact app
            # canvas into view. Before any click, read the current geometry,
            # prove center is on the actual canvas, and derive integer coordinate.
            ActionChains(driver).move_to_element(image).perform()
            args=driver.execute_script("""
              const [d,c,px,py]=arguments;
              if(!d.open||!d.contains(c)||!c.isConnected||document.hidden||c.width!==320||c.height!==180)return null;
              const r=c.getBoundingClientRect(),s=getComputedStyle(c);
              if(![r.left,r.top,r.width,r.height].every(Number.isFinite)||r.width<=0||r.height<=0||
                 s.transform!=='none'||s.paddingLeft!=='0px'||s.paddingTop!=='0px'||s.borderLeftWidth!=='0px'||s.borderTopWidth!=='0px')return null;
              const x=Math.round(r.left+(px+.5)*r.width/320),y=Math.round(r.top+(py+.5)*r.height/180);
              if(x<r.left||x>=r.right||y<r.top||y>=r.bottom||x<0||y<0||x>=innerWidth||y>=innerHeight||document.elementFromPoint(x,y)!==c)return null;
              return [x,y,Math.floor((x-r.left)/r.width*320),Math.floor((y-r.top)/r.height*180)];
            """,dialog,image,cx,cy)
            require(type(args) is list and len(args)==4 and all(type(z) is int for z in args))
            x,y,p,q=args
            require(0<=p<320 and 0<=q<180 and abs(p-cx)<=2 and abs(q-cy)<=2)
            owner()
            require(driver.execute_script("return arguments[0].isConnected&&document.elementFromPoint(arguments[1],arguments[2])===arguments[0]&&!document.hidden",image,x,y) is True)
            actions=ActionBuilder(driver);actions.pointer_action.move_to_location(x,y);actions.pointer_action.click();actions.perform()
            expected=f"Selected image point: {p}, {q} · local image pixels only"
            visible(By.XPATH,".//p[normalize-space(.)="+xp(expected)+"]",dialog)
            static_boundary();return (p,q)
        def prepare(image,guide,count_flags=False):
            click(button("Open selected image guide",guide))
            click(button("Open local AI guide suggestion",guide))
            assist=visible(By.CSS_SELECTOR,assist_selector,guide)
            coords=[]
            for index,(x,y,label,stage_name,flag_name) in enumerate([(80,58,"First","named-first","first_point_exact"),(240,122,"Second","named-second","second_point_exact")],1):
                if count_flags:stage(stage_name)
                point=point_at(image,x,y);coords.append(point)
                inp=visible(By.XPATH,".//label[contains(normalize-space(.),'Guide target label')]/input",assist)
                input_value(inp,label);click(button("Save named point",assist))
                visible(By.XPATH,".//span[normalize-space(.)="+xp(f"#{index} {label} at {point[0]}, {point[1]}")+"]",assist)
                require(inp.get_property("value")=="")
                static_boundary();no_overlay();no_review_result()
                if count_flags:flag(flag_name)
            require(coords[0]!=coords[1])
            input_value(visible(By.XPATH,".//label[contains(normalize-space(.),'Guide objective')]/textarea",assist),OBJECTIVE)
            click(button("Review AI guide request",assist))
            return assist,coords
        def current_review(assist):
            reviewed=exact_text(visible(By.CSS_SELECTOR,request_selector,assist)).encode("utf-8")
            require(expected_model_body(reviewed))
            require(MODEL_ENDPOINT+"/api/chat" in assist.text and MODEL_ENDPOINT+"/api/tags" in assist.text)
            require(not assist.find_elements(By.CSS_SELECTOR,proposal_selector))
            static_boundary();no_overlay()
            return reviewed
        assist,coords=prepare(image,guide,True);stage("review");reviewed=current_review(assist)
        idle_model();flag("review_body_label_only")
        stage("discard");click(button("Discard request",assist));no_review_result();static_boundary();no_overlay();idle_model()
        flag("discard_no_model")
        click(button("Review AI guide request",assist));require(current_review(assist)==reviewed)
        stage("confirm");tap.arm_guide(reviewed);click(button("Send reviewed guide once",assist));flag("explicit_confirm")
        stage("real-qwen")
        answer=visible(By.CSS_SELECTOR,proposal_selector,assist,seconds=65)
        def completed(cancel=False):
            want={"setup_get":2,"guide_get":1,"model_posts":1,"model_http_200":1,
                  "model_reply_exact":True,"unexpected_model":0,"cancel_get":int(cancel),
                  "cancel_catalog_genuine":cancel,"cancelled_prepost":cancel,"cancel_post":0}
            require(tap.snapshot()==want)
            wait(lambda:chat_counts(private/"ollama.log")==(1,1),10)
        completed();flag("genuine_qwen_reply_exact")
        stage("proposal")
        require(exact_text(answer)==GUIDE_ANSWER["guide"] and not answer.find_elements(By.CSS_SELECTOR,"img,a,button"))
        require("Untrusted suggestion, validated against your reviewed target IDs" in assist.text)
        no_overlay();static_boundary();require(not guide.find_elements(By.XPATH,".//label[contains(normalize-space(.),'Guide steps')]/textarea"))
        flag("visible_proposal_exact")
        stage("adopt-draft");click(button("Use reviewed steps in draft",assist))
        draft=visible(By.XPATH,".//label[contains(normalize-space(.),'Guide steps')]/textarea",guide)
        expected=f"move {coords[0][0]} {coords[0][1]}\nclick {coords[1][0]} {coords[1][1]}"
        require(draft.get_property("value")==expected and not guide.find_elements(By.CSS_SELECTOR,assist_selector))
        flag("adopted_draft_exact");no_overlay();static_boundary();completed();flag("no_overlay_before_reviewed_preview")
        def exact_marker(point,previous=None):
            overlay=visible(By.CSS_SELECTOR,overlay_selector,dialog)
            require(overlay.get_attribute("viewBox")=="0 0 320 180" and overlay.get_attribute("preserveAspectRatio")=="none")
            require(driver.execute_script("""
              const [c,s]=arguments;if(!c.isConnected||!s.isConnected)return false;const a=c.getBoundingClientRect(),b=s.getBoundingClientRect(),cs=getComputedStyle(s);
              return [a.left-b.left,a.top-b.top,a.width-b.width,a.height-b.height].every(d=>Number.isFinite(d)&&Math.abs(d)<2)&&cs.pointerEvents==='none'&&cs.overflow==='hidden';
            """,image,overlay) is True)
            circles=overlay.find_elements(By.CSS_SELECTOR,"circle");require(len(circles)==2)
            px,py=point[0]+.5,point[1]+.5
            require(all(float(c.get_attribute("cx"))==px and float(c.get_attribute("cy"))==py for c in circles))
            paths=overlay.find_elements(By.CSS_SELECTOR,"path")
            if previous is None:require(not paths)
            else:
                require(len(paths)==2)
                a=(previous[0]+.5,previous[1]+.5)
                b=(px,py)
                body=paths[0].get_attribute("d");head=paths[1].get_attribute("d")
                require(type(body) is str and type(head) is str and len(body)<200 and len(head)<200)
                nums=lambda path:[float(v) for v in re.findall(r"-?(?:[0-9]+(?:\.[0-9]+)?)(?:[eE][+-]?[0-9]+)?",path)]
                bn,hn=nums(body),nums(head)
                require(len(bn)==len(hn)==6 and tuple(bn[:2])==a and tuple(bn[-2:])==b and tuple(hn[2:4])==b)
                require(body.startswith("M ") and " Q " in body and head.startswith("M ") and head.count(" L ")==2)
            static_boundary();completed()
        stage("preview");click(button("Preview guide",guide));exact_marker(coords[0]);flag("first_marker_exact")
        stage("next");click(button("Next guide step",guide));exact_marker(coords[1],coords[0]);flag("second_marker_and_arrow_exact")
        stage("clear");click(button("Clear guide",guide));no_overlay();require(draft.get_property("value")=="");static_boundary();completed()
        flag("clear_removed_overlay");click(button("Close selected image guide",guide))
        stage("cancel-review");assist,_=prepare(image,guide);reviewed2=current_review(assist)
        require(reviewed2==reviewed);completed()
        stage("cancel-prepost");tap.arm_cancel(reviewed2);click(button("Send reviewed guide once",assist))
        require(tap.cancel_ready.wait(10))
        require(tap.snapshot()["cancel_catalog_genuine"] is True and tap.snapshot()["model_posts"]==1)
        click(button("Cancel guide request",assist))
        visible(By.XPATH,".//*[@role='note' and normalize-space(.)='Cancelled locally. The service may already have received the approved request. No retry was sent.']",assist)
        tap.mark_cancelled();require(tap.cancel_done.wait(10))
        flag("cancel_catalog_genuine_before_post")
        time.sleep(1)
        no_review_result();no_overlay();static_boundary();completed(True);flag("cancel_no_model_or_result")
        stage("retire");click(button("Discard selected PNG review",dialog))
        require(wait(lambda:not dialog.find_elements(By.CSS_SELECTOR,canvas_selector+","+guide_selector)))
        no_review_result();no_overlay();static_boundary();completed(True)
        image,guide=select_png()
        require(len(picker_ids)==2);click(button("Open selected image guide",guide))
        draft=visible(By.XPATH,".//label[contains(normalize-space(.),'Guide steps')]/textarea",guide)
        require(draft.get_property("value")=="")
        click(button("Open local AI guide suggestion",guide))
        fresh=visible(By.CSS_SELECTOR,assist_selector,guide)
        require(not fresh.find_elements(By.XPATH,".//button[starts-with(normalize-space(.),'Remove target ')]"))
        require(visible(By.XPATH,".//label[contains(normalize-space(.),'Guide objective')]/textarea",fresh).get_property("value")=="")
        require(not button("Review AI guide request",fresh).is_enabled())
        no_review_result();no_overlay();static_boundary();completed(True);flag("new_selection_retired_old_targets")
        click(button("Close PNG review",dialog));require(wait(lambda:not driver.find_elements(By.CSS_SELECTOR,'dialog[open][aria-labelledby="selected-png-review-heading"]')))
        require(visible(By.XPATH,"//textarea[@placeholder='Describe your next objective...']").get_property("value")==DRAFT)
        unchanged(before);completed(True);flag("no_chat_queue_approval_or_composer_change")
        require(fixture_intact());flag("fixture_unchanged")
        stage("native-close")
        driver.quit();driver=None
        wait(lambda:not Path(f"/proc/{pid}").exists(),15)
        r["counts"]={**tap.snapshot(),"ollama_completed_chats":chat_counts(private/"ollama.log")[0],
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
        if tap is not None:r["counts"].update(tap.snapshot())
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
        success=success and clean and set(r["flags"])==set(FLAGS) and r["counts"].get("unexpected_model")==r["counts"].get("cancel_post")==0
        if success:stage("complete")
        r["status"]="passed" if success else "failed";save()
    return 0 if success else 1

if __name__=="__main__":sys.exit(main())
