"""Pure fixture/typed policy tests; no app, provider, real data or runtime."""
import ast,copy,json,unittest
from pathlib import Path
from daily_qwen_evidence import cancel_trace,valid_suite,project_suite,MODEL,CANCEL_KEYS,TEAM_FLAGS,denied_identity,typed_deny_phase,typed_deny_geometry,typed_deny_counts,typed_cleanup,DENY_PHASE_POSITIVE,DENY_COUNTS_POSITIVE,DENY_GEOMETRY,DENIAL_MESSAGE,positive_cleanup

class Daily(unittest.TestCase):
    def test_cancel_only_exact_owned_terminal_no_execution(self):
        prompt="fixed synthetic task";text="one fixed phrase"
        events=[{"type":"tool_call","label":"Tool: Utility.wordCount","detail":json.dumps({"text":text}),"sessionId":"s"},
                {"type":"error","detail":"Agent was aborted by user.","sessionId":"s"}]
        msgs=[{"role":"user","taskId":"t","content":prompt}]
        queue=[{"id":"t","sessionId":"s","status":"cancelled","attempts":1}]
        self.assertTrue(cancel_trace(events,msgs,queue,prompt,text))
        for changed in (events+[{"type":"tool_result"}],events+[{"type":"final_answer"}],[{**events[0],"sessionId":"other"},events[1]],events[:1]):
            self.assertFalse(cancel_trace(changed,msgs,queue,prompt,text))
        for q in ([{**queue[0],"status":"failed"}],[{**queue[0],"id":"other"}],[{**queue[0],"attempts":True}]):
            self.assertFalse(cancel_trace(events,msgs,q,prompt,text))
        self.assertFalse(cancel_trace(events,msgs+[{"role":"assistant"}],queue,prompt,text))
    def root(self,n):
        return {"source_commit":"a"*40,"deb_sha256":"b"*64,"installed_exe_sha256":"c"*64,"status":"passed","stage":"native-close",
                "provider":MODEL,"selected_local_response_style":"Repeatable (temperature 0)","owner_verified":True,"cleanup_verified":True,
                "completed_local_chat_requests":n,"completed_http_chat_records":n,"cleanup_phase":{"driver_quit":"yes","owned_app_exit":"absent","services_stopped":"yes","logs_closed":"yes"},"checks":["closing the isolated session terminated the native application"]}
    def test_cancel_receipt_never_passes_on_extra_chats_or_missing_checks(self):
        value={**self.root(1),"cancel_evidence":{k:True for k in CANCEL_KEYS}}
        self.assertTrue(valid_suite("cancel",value,"a"*40,"b"*64,"c"*64))
        for k in CANCEL_KEYS:
            bad=copy.deepcopy(value);bad["cancel_evidence"][k]=False
            self.assertFalse(valid_suite("cancel",bad,"a"*40,"b"*64,"c"*64))
        for key in ("completed_local_chat_requests","completed_http_chat_records"):
            bad={**value,key:2}
            self.assertFalse(valid_suite("cancel",bad,"a"*40,"b"*64,"c"*64))
        value["raw"]="private-canary";value["stage"]="private-canary"
        self.assertNotIn("private-canary",json.dumps(project_suite("cancel",value,"a"*40,"b"*64,"c"*64)))
    def test_exact_three_helper_cases(self):
        value={**self.root(8),"cases":[{"case":name,"status":"passed","observed_chats":n,"observed_helper_completions":h,**{k:True for k in TEAM_FLAGS}} for name,n,h in (("solo",1,0),("review",3,1),("panel",4,2))]}
        self.assertTrue(valid_suite("team",value,"a"*40,"b"*64,"c"*64))
        value["cases"][2]["observed_helper_completions"]=1
        self.assertFalse(valid_suite("team",value,"a"*40,"b"*64,"c"*64))
    def test_denied_current_identity_only_after_exact_persisted_trace(self):
        prompt="fixed synthetic prompt";phrase="silver fox crosses river.";sid="owned-synthetic"
        user={"role":"user","id":"user001","taskId":"task001","content":prompt}
        diagnostic={"role":"system","source":"diagnostic","id":"msg_123456_a1b2c3","content":DENIAL_MESSAGE}
        events=[{"type":"tool_call","label":"Tool: Utility.wordCount","sessionId":sid,"detail":json.dumps({"text":phrase})},
                {"type":"tool_result","label":"Result: Utility.wordCount","sessionId":sid,"success":False,"detail":"Error: Permission denied for Utility.wordCount"},
                {"type":"error","sessionId":sid,"detail":DENIAL_MESSAGE}]
        base={"session":sid,"session_unique":True,"view":"workspace","msgs":[user,diagnostic],"events":events}
        self.assertEqual(denied_identity(base,(0,0),sid,prompt,phrase),("exact",diagnostic["id"]))
        for size in range(3):
            partial={**base,"msgs":[user],"events":events[:size]}
            self.assertEqual(denied_identity(partial,(0,0),sid,prompt,phrase),("pending",None))
        self.assertEqual(denied_identity({**base,"msgs":[user]},(0,0),sid,prompt,phrase),("pending",None))
        for bad in ({**base,"session":"other"},{**base,"session_unique":False},{**base,"view":"settings"},
                    {**base,"msgs":[user,diagnostic,diagnostic]},
                    {**base,"msgs":[user,{**diagnostic,"id":"private-canary"}]},
                    {**base,"msgs":[user,diagnostic,{"role":"assistant"}]},
                    {**base,"events":events+[{"type":"final_answer","sessionId":sid}]},
                    {**base,"events":[events[0],{**events[1],"success":True},events[2]]},
                    {**base,"events":[{**events[0],"detail":'{"text":"a","text":"silver fox crosses river."}'},*events[1:]]}):
            self.assertEqual(denied_identity(bad,(0,0),sid,prompt,phrase),("invalid",None))

    def test_exact_denial_and_cleanup_typed_phase_required(self):
        value={**self.root(4),"deny_progress":dict(DENY_PHASE_POSITIVE),"deny_counts":dict(DENY_COUNTS_POSITIVE),
          "deny_evidence":{"input_fidelity":True,"visible_input_matches_live_proposal":True,"deny_click_completed":True,
                           "truthful_terminal_denial":True,"successful_tool_results":0,"completed_local_chats_after_denial":0,"chat_http_records_after_denial":0}}
        value["checks"]+=["real local inference produced visible correct answer 42","one-time approval, exactly one real tool result 7, and visible model report of 7"]
        self.assertTrue(valid_suite("core",value,"a"*40,"b"*64,"c"*64))
        for key in DENY_PHASE_POSITIVE:
            changed=copy.deepcopy(value);changed["deny_progress"][key]="unobserved"
            self.assertFalse(valid_suite("core",changed,"a"*40,"b"*64,"c"*64))
        for key in DENY_COUNTS_POSITIVE:
            changed=copy.deepcopy(value);changed["deny_counts"][key]=None
            self.assertFalse(valid_suite("core",changed,"a"*40,"b"*64,"c"*64))
        changed=copy.deepcopy(value);changed["cleanup_phase"]["owned_app_exit"]="different-birth"
        self.assertFalse(positive_cleanup(changed["cleanup_phase"]))
        self.assertFalse(valid_suite("core",changed,"a"*40,"b"*64,"c"*64))
        self.assertIsNone(typed_deny_phase({**DENY_PHASE_POSITIVE,"id":"private-canary"}))
        self.assertIsNone(typed_deny_counts({**DENY_COUNTS_POSITIVE,"closed_http_delta":True}))
        self.assertIsNone(typed_cleanup({**value["cleanup_phase"],"raw":"private-canary"}))
        value["deny_progress"]["chat_row"]="private-canary"
        value["raw"]="private-canary"
        out=project_suite("core",value,"a"*40,"b"*64,"c"*64)
        self.assertFalse(out["passed"]);self.assertNotIn("private-canary",json.dumps(out))
        self.assertTrue(out["direct_verified"] and out["approved_verified"])

    def test_denial_row_is_bound_and_no_hidden_or_global_fallback(self):
        source=Path(__file__).with_name("linux-daily-qwen-native.py").read_text()
        tree=ast.parse(source);fn=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=="verify_denied_chat")
        part=ast.get_source_segment(source,fn)
        self.assertIn('[data-message-id=',part)
        self.assertIn("current!=identifier",part)
        self.assertIn("row.find_elements(By.CSS_SELECTOR,'.prose')",part)
        self.assertIn('field.find_elements(By.XPATH,"./*")',part)
        self.assertIn("rendered=parts[2].text",part)
        self.assertIn("passed_denied_word_count_trace",part)
        self.assertLess(part.index("not hit(parts[2])"),part.index("rendered=parts[2].text"))
        self.assertGreater(part.index("after=row_parts()"),part.index("rendered=parts[2].text"))
        self.assertNotIn("textContent",part)
        self.assertNotIn("scrollIntoView",part)
        self.assertNotIn("visible(\"//*[normalize-space(text())='%s']\" % DENIED_TOOL_MESSAGE",source)
        self.assertIn("owned_exit(pid,birth,15)",source)
        self.assertIn("state.sessions.filter",source)
        self.assertNotIn("view:state?.view",source)

    def test_denial_geometry_is_typed_and_requires_both_full_hit_before_read(self):
        exact={"field":"full-hit","paragraph":"full-hit"}
        self.assertEqual(typed_deny_geometry(exact),exact)
        for category in DENY_GEOMETRY[1:-1]:
            self.assertEqual(typed_deny_geometry({"field":category,"paragraph":"full-hit"}),{"field":category,"paragraph":"full-hit"})
            phase={**DENY_PHASE_POSITIVE,"chat_row":"mounted-not-full-hit","field_geometry":category}
            self.assertEqual(typed_deny_phase(phase),phase)
            self.assertIsNone(typed_deny_phase({**phase,"chat_row":"full-hit-exact"}))
        self.assertIsNone(typed_deny_geometry({"field":"unobserved","paragraph":"full-hit"}))
        for field,paragraph in (("full-hit","full-hit"),("unobserved","ancestor-clipped"),("probe-covered","unobserved"),("unobserved","unobserved")):
            self.assertIsNone(typed_deny_phase({**DENY_PHASE_POSITIVE,"chat_row":"mounted-not-full-hit","field_geometry":field,"paragraph_geometry":paragraph}))
        self.assertIsNone(typed_deny_geometry({**exact,"coordinate":"private-canary"}))
        self.assertIsNone(typed_deny_phase({**DENY_PHASE_POSITIVE,"field_geometry":"private-canary"}))
        source=Path(__file__).with_name("linux-daily-qwen-native.py").read_text()
        tree=ast.parse(source)
        script=ast.literal_eval(next(n.value for n in tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=="DENY_CHAT_GEOMETRY_SCRIPT" for t in n.targets)))
        for denied in ("textContent","innerText","innerHTML",".value","scrollIntoView","scrollTo(","scrollBy(","dispatchEvent","focus(",".click("):
            self.assertNotIn(denied,script)
        self.assertNotRegex(script,r"\b(?:scrollTop|scrollLeft)\s*=(?!=)")
        self.assertIn("document.elementFromPoint",script)
        self.assertIn("viewport-clipped",script)
        self.assertIn("ancestor-clipped",script)
        self.assertIn("probe-covered",script)
        self.assertIn("row.querySelectorAll",script)
        self.assertIn("paragraph.childNodes",script)
        fn=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=="verify_denied_chat")
        part=ast.get_source_segment(source,fn)
        self.assertLess(part.index("pre_read=classify_owned_denial_geometry(parts,identifier)"),part.index("rendered=parts[2].text"))
        self.assertLess(part.index('field_geometry=pre_read["field"]'),part.index("rendered=parts[2].text"))
        self.assertLess(part.index('rendered_read="armed"'),part.index("rendered=parts[2].text"))
        self.assertGreater(part.index('rendered_read="returned"'),part.index("rendered=parts[2].text"))
        self.assertIn('chat_row="boolean-contradiction"',part)
        # Keep the latest row_parts refusal, before or after the getter,
        # without overwriting its typed clip/occlusion category.
        for name in ("current","after"):
            branch=next(n for n in ast.walk(fn) if isinstance(n,ast.If) and
              ast.unparse(n.test)==name+" is None")
            self.assertEqual(len(branch.body),1)
            self.assertIsInstance(branch.body[0],ast.Raise)
        self.assertIsNone(typed_deny_phase({**DENY_PHASE_POSITIVE,"rendered_read":"armed"}))
        self.assertIsNone(typed_deny_phase({**DENY_PHASE_POSITIVE,"chat_row":"boolean-contradiction"}))
        partial={**DENY_PHASE_POSITIVE,"chat_row":"boolean-contradiction","field_geometry":"unobserved","paragraph_geometry":"unobserved"}
        self.assertEqual(typed_deny_phase(partial),partial)
        for read in ("unobserved","armed","returned"):
            failed={**DENY_PHASE_POSITIVE,"chat_row":"mounted-not-full-hit","field_geometry":"ancestor-clipped","rendered_read":read}
            self.assertEqual(typed_deny_phase(failed),failed)
        self.assertEqual(part.count("rendered=parts[2].text"),1)
        self.assertGreater(part.index("after=row_parts()"),part.index("rendered=parts[2].text"))
        self.assertNotIn("scrollIntoView",part)

    def test_fixture_no_hidden_model_or_directory_setup(self):
        source=Path(__file__).with_name("linux-daily-qwen-native.py").read_text();ast.parse(source)
        self.assertIn("if suite not in (\"core\", \"team\", \"cancel\")",source)
        self.assertIn('action(baseline,False,stop_text,stop=True)',source)
        self.assertIn('current,again=first_matching_proposal()',source)
        self.assertIn('previews[0].is_displayed() and hit(previews[0])',source)
        self.assertIn('shown = json.loads(previews[0].text)',source)
        self.assertNotIn('previews[0].get_attribute("textContent")',source)
        self.assertIn('driver.session_id==session',source)
        self.assertIn('foreground()==(pid,birth)',source)
        for forbidden in ('localStorage.setItem','dispatchEvent','run_text_smoke','run_html_smoke','selectWorkspace','webkitdirectory'):
            self.assertNotIn(forbidden,source)
if __name__=="__main__":unittest.main()
