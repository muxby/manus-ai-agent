"""Pure fixture/typed policy tests; no app, provider, real data or runtime."""
import ast,copy,json,unittest
from pathlib import Path
from daily_qwen_evidence import cancel_trace,valid_suite,project_suite,MODEL,CANCEL_KEYS,TEAM_FLAGS,denied_identity,typed_deny_phase,typed_deny_geometry,typed_deny_counts,typed_cleanup,DENY_PHASE_POSITIVE,DENY_COUNTS_POSITIVE,DENY_GEOMETRY,DENIAL_MESSAGE,positive_cleanup,NAV_FIELDS,NAV_DIRECT_CLIP,NAV_POSITIVE,typed_navigation,verified_navigation,NAV_EARLY_FIELDS,NAV_EARLY_STEPS,NAV_EARLY_POSITIVE,typed_navigation_early,PASSIVE_FIELDS,PASSIVE_SAMPLE,typed_passive_geometry,DIRECT_BOUNDARY_FIELDS,typed_direct_boundary,typed_direct_only_navigation_refusal,typed_direct_stale,DIRECT_STALE_EMPTY,DIRECT_STALE_MAX_DISCARDS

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
        boundary={**{k:"unobserved" for k in DIRECT_BOUNDARY_FIELDS},"wait":"returned","immediate_row":"same","old_hit":"passed",
                  "strict_pre_read":"full-hit","getter":"returned","post_row":"same","post_validation":"passed"}
        value.update(direct_boundary=boundary,direct_stale=dict(DIRECT_STALE_EMPTY))
        self.assertTrue(valid_suite("core",value,"a"*40,"b"*64,"c"*64))
        recovered={**value,"direct_stale":{"observed":1,"discarded":1,"disposition":"discarded-current"}}
        self.assertTrue(valid_suite("core",recovered,"a"*40,"b"*64,"c"*64))
        for bad in ({**value,"direct_stale":None},{**value,"direct_boundary":None},
                    {**value,"direct_stale":{"observed":1,"discarded":0,"disposition":"source-refused"}}):
            self.assertFalse(valid_suite("core",bad,"a"*40,"b"*64,"c"*64))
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
            self.assertEqual(len(branch.body),2)
            self.assertIsInstance(branch.body[0],ast.Expr)
            self.assertIsInstance(branch.body[0].value,ast.Call)
            self.assertEqual(ast.unparse(branch.body[0].value.func),"direct_failed")
            self.assertIsInstance(branch.body[1],ast.Raise)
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
    def test_separate_navigation_never_promotes_direct_failure(self):
        direct=dict(NAV_DIRECT_CLIP)
        value={**self.root(4),"status":"failed","stage":"deny-chat","failure_type":"TimeoutException",
               "deny_progress":{**direct,"after_deny_http":"yes"},"deny_counts":dict(DENY_COUNTS_POSITIVE),
               "navigation_initial":direct,"navigation_progress":dict(NAV_POSITIVE),"navigation_early":dict(NAV_EARLY_POSITIVE),"passive_geometry":self.passive_fixture()}
        value["checks"]+=["real local inference produced visible correct answer 42","one-time approval, exactly one real tool result 7, and visible model report of 7"]
        source,pkg,exe="a"*40,"b"*64,"c"*64
        self.assertEqual(typed_navigation(value["navigation_progress"],direct),NAV_POSITIVE)
        self.assertTrue(verified_navigation(value,source,pkg,exe))
        self.assertFalse(verified_navigation({**value,"direct_boundary":{}},source,pkg,exe))
        self.assertFalse(valid_suite("core",value,source,pkg,exe))
        projected=project_suite("core",value,source,pkg,exe)
        self.assertFalse(projected["passed"]);self.assertTrue(projected["navigation_verified"])
        self.assertEqual(projected["navigation_initial"],direct)
        self.assertEqual(projected["deny_progress"],{**direct,"after_deny_http":"yes"})
        self.assertEqual(projected["navigation"],NAV_POSITIVE)
        self.assertEqual(projected["navigation_early"],NAV_EARLY_POSITIVE)
        self.assertEqual(projected["passive_geometry"],self.passive_fixture())
        self.assertFalse(verified_navigation({**value,"passive_geometry":None},source,pkg,exe))
        self.assertFalse(verified_navigation({**value,"navigation_early":None},source,pkg,exe))
        for k in NAV_POSITIVE:
            bad=copy.deepcopy(value);bad["navigation_progress"][k]="unobserved"
            self.assertFalse(verified_navigation(bad,source,pkg,exe),k)
        for key in DENY_COUNTS_POSITIVE:
            bad=copy.deepcopy(value);bad["deny_counts"][key]=None
            self.assertFalse(verified_navigation(bad,source,pkg,exe),key)
        for replacement in ({"status":"passed"},{"stage":"native-close"},{"failure_type":"RuntimeError"},{"owner_verified":False},
                            {"cleanup_verified":False},{"provider":{}},{"source_commit":"d"*40},{"deb_sha256":"d"*64},
                            {"installed_exe_sha256":"d"*64},{"checks":[]},{"cleanup_phase":{**value["cleanup_phase"],"owned_app_exit":"different-birth"}}):
            self.assertFalse(verified_navigation({**value,**replacement},source,pkg,exe))
        for replacement in ({"field_geometry":"full-hit"},{"paragraph_geometry":"ancestor-clipped"},{"rendered_read":"armed"},
                            {"decision":"ready"},{"proposal_kind":"alternate"},{"pre_result_or_final":"observed"}):
            bad=copy.deepcopy(value);bad["navigation_initial"].update(replacement)
            self.assertFalse(verified_navigation(bad,source,pkg,exe))
        bad=copy.deepcopy(value);bad["navigation_progress"]["id"]="private-canary";bad["raw"]="private-canary"
        out=project_suite("core",bad,source,pkg,exe)
        self.assertFalse(out["navigation_verified"]);self.assertNotIn("private-canary",json.dumps(out))

    def test_navigation_partial_phase_is_typed_and_refuses_inconsistent_read(self):
        empty={k:"unobserved" for k in NAV_FIELDS}
        direct=dict(NAV_DIRECT_CLIP)
        for eligibility in ("other-refused","late-direct-available"):
            receipt={**empty,"eligibility":eligibility}
            self.assertEqual(typed_navigation(receipt,direct),receipt)
            self.assertIsNone(typed_navigation({**receipt,"action":"ready"},direct))
        not_run={**empty,"eligibility":"not-run"}
        self.assertEqual(typed_navigation(not_run,None),not_run)
        self.assertIsNone(typed_navigation(not_run,direct))
        direct_success={**DENY_PHASE_POSITIVE,"after_deny_http":"unobserved"}
        self.assertEqual(typed_navigation({**empty,"eligibility":"direct-passed"},direct_success),{**empty,"eligibility":"direct-passed"})
        attempt={**empty,"eligibility":"exact-viewport-clip","button":"full-hit","pre_source":"current","pre_counts":"zero"}
        for action in ("ready","refused-before-click","failed","returned"):
            self.assertEqual(typed_navigation({**attempt,"action":action},direct),{**attempt,"action":action})
        for bad in ({**attempt,"action":"returned","button":"not-full-hit"},{**attempt,"action":"returned","pre_counts":"nonzero"},
                    {**attempt,"action":"failed","motion":"toward-tail"},{**attempt,"action":"returned","rendered_read":"armed"},
                    {**attempt,"read_gate":"full-hit-current"},{**attempt,"action":"returned","post_row":"mounted-not-full-hit","field_geometry":"full-hit","paragraph_geometry":"full-hit"},
                    {**attempt,"action":"returned","post_row":"mounted-not-full-hit","field_geometry":"unobserved","paragraph_geometry":"viewport-clipped"}):
            self.assertIsNone(typed_navigation(bad,direct))
        # A later geometry/identity refusal must remain representable even
        # after the legitimate once-only getter was armed or returned.
        refused={**attempt,"action":"returned","post_source":"refused","post_control":"unobserved","outer":"unobserved","motion":"unobserved","post_row":"changed",
                 "read_gate":"full-hit-current","rendered_read":"returned","post_counts":"zero"}
        self.assertEqual(typed_navigation(refused,direct),refused)
        self.assertIsNone(typed_navigation({**refused,"visible_exact":"yes"},direct))
        mismatch={**NAV_POSITIVE,"post_row":"full-hit-mismatch","visible_exact":"no"}
        self.assertEqual(typed_navigation(mismatch,direct),mismatch)

    def test_navigation_source_once_only_explicit_control_and_no_hidden_result_or_scroll(self):
        source=Path(__file__).with_name("linux-daily-qwen-native.py").read_text()
        tree=ast.parse(source)
        fn={n.name:ast.get_source_segment(source,n) for n in tree.body if isinstance(n,ast.FunctionDef)}
        direct=fn["verify_denied_chat"];nav=fn["navigation_after_direct_clip"]
        self.assertEqual(direct.count("parts=wait(row_parts,45)"),1)
        self.assertIn("except TimeoutException:",direct)
        self.assertNotIn("navigation_after_direct_clip(",direct)
        self.assertIn('r["direct_only_navigation_refusal"]=',direct)
        self.assertLess(direct.index("except TimeoutException:"),direct.index('r["direct_only_navigation_refusal"]='))
        self.assertLess(direct.index('r["direct_only_navigation_refusal"]='),direct.index("rendered=parts[2].text"))
        self.assertIn("last_clipped=None",direct);self.assertIn("last_clipped=parts",direct)
        self.assertEqual(nav.count("button.click()"),1)
        self.assertEqual(nav.count("rendered=parts[2].text"),1)
        self.assertLess(nav.index("parts!=last_parts"),nav.index("button.click()"))
        self.assertLess(nav.index('pre_source="current",pre_counts="zero",action="ready"'),nav.index("button.click()"))
        self.assertLess(nav.index("parts,_=wait(post_readable,25)"),nav.index("rendered=parts[2].text"))
        self.assertLess(nav.index('read_gate="full-hit-current",rendered_read="armed"'),nav.index("rendered=parts[2].text"))
        self.assertGreater(nav.rindex("if not exact_same_hit(parts):return"),nav.index("rendered=parts[2].text"))
        self.assertIn('after["local"][0]>second["local"][0]',nav)
        self.assertIn('now==frozen',nav)
        self.assertIn('raise RuntimeError("Latest navigation receipt retired")',nav)
        self.assertIn('require_post_source();observe_control(confirm)',nav)
        self.assertNotIn("deny_mark(",nav)
        scripts=[ast.literal_eval(n.value) for n in tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id in {"NAV_CONTROL_SCRIPT","NAV_STAMP_SCRIPT"} for t in n.targets)]
        self.assertEqual(len(scripts),2)
        for js in scripts:
            # The fixed product button label comparison is the only allowed
            # textContent access. Neither JS probe reads denial content.
            self.assertLessEqual(js.count('button.textContent!=="Go to latest messages"'),1)
            self.assertNotIn("textContent",js.replace('button.textContent!=="Go to latest messages"',''))
            for denied in ("innerText","innerHTML",".value","scrollIntoView","scrollTo(","scrollBy(","dispatchEvent","focus(",".click("):
                self.assertNotIn(denied,js)
            self.assertNotRegex(js,r"\b(?:scrollTop|scrollLeft)\s*(?:=(?!=)|[+-]=|\+\+|--)")
        for denied in ("scrollIntoView","scrollTo(","scrollBy(","send_keys(","execute_script(\"arguments[0].click","ActionChains","ScrollOrigin"):
            self.assertNotIn(denied,nav)
        self.assertIn('feed.nextElementSibling!==strip',scripts[0])
        self.assertIn("document.elementFromPoint",scripts[1])
        self.assertIn("querySelector('dialog[open],[role=\"dialog\"],[role=\"alertdialog\"]')",scripts[1])
    def test_early_refusal_exact_prefix_and_typed_observations(self):
        direct=dict(NAV_DIRECT_CLIP)
        other={**{k:"unobserved" for k in NAV_FIELDS},"eligibility":"other-refused"}
        def receipt(stage,updates=None,*,outcome="refused",exception="unobserved"):
            value={k:"unobserved" for k in NAV_EARLY_FIELDS}
            for name,group in NAV_EARLY_STEPS:
                if name==stage:break
                value.update(group)
            return {**value,**(updates or {}),"step":stage,"outcome":outcome,"exception":exception}
        changed_direct={**direct,"proposal_kind":"alternate"}
        v=receipt("frozen-phase",{"frozen_phase":"other"})
        self.assertEqual(typed_navigation_early(v,changed_direct,other),v)
        self.assertIsNone(typed_navigation_early(v,direct,other))
        cases=[
            ("last-sample",{"last_sample":"missing"}),
            ("terminal-binding",{"terminal_kind":"pending"}),
            ("terminal-binding",{"terminal_kind":"invalid"}),
            ("current-id",{"current_id":"changed"}),
            ("latest-stored",{"latest_stored":"missing"}),
            ("latest-stored",{"latest_stored":"not-latest"}),
            ("counts",{"counts":"nonzero"}),
            ("passive-geometry",{"passive_geometry":"refused"}),
            ("passive-geometry",{"passive_geometry":"prior-passive-observation-not-current"}),
            ("row-rebind",{"row_kind":"not-mounted"}),
            ("row-rebind",{"row_kind":"ambiguous"}),
            ("row-rebind",{"row_kind":"dialog-present"}),
            ("row-rebind",{"row_kind":"boolean-contradiction"}),
            ("row-rebind",{"row_kind":"mounted-not-full-hit","field_geometry":"ancestor-clipped","paragraph_geometry":"viewport-clipped"}),
            ("same-last-refs",{"same_last_refs":"changed"}),
            ("old-field-hit",{"old_field_hit":"yes"}),
            ("old-paragraph-hit",{"old_paragraph_hit":"yes"}),
            ("source-recheck",{"source_recheck":"refused"}),
        ]
        for stage,updates in cases:
            value=receipt(stage,updates)
            self.assertEqual(typed_navigation_early(value,direct,other),value,stage)
            self.assertIsNone(typed_navigation_early({**value,"raw":"private-canary"},direct,other))
        old_field=receipt("old-field-hit",{"old_field_hit":"yes"})
        self.assertIsNone(typed_navigation_early({**old_field,"old_paragraph_hit":"no"},direct,other))
        self.assertIsNone(typed_navigation_early({**old_field,"last_sample":"missing"},direct,other))
        self.assertIsNone(typed_navigation_early(receipt("row-rebind",{"row_kind":"mounted-not-full-hit","field_geometry":"full-hit","paragraph_geometry":"full-hit"}),direct,other))
        late=receipt("row-rebind",{"row_kind":"full-hit","field_geometry":"full-hit","paragraph_geometry":"full-hit"},outcome="late-direct-available")
        self.assertEqual(typed_navigation_early(late,direct,{**other,"eligibility":"late-direct-available"}),late)
        self.assertIsNone(typed_navigation_early(late,direct,other))
        for stage,_ in NAV_EARLY_STEPS[:-1]:
            value=receipt(stage,outcome="exception",exception="webdriver-stale-element")
            self.assertEqual(typed_navigation_early(value,direct,other),value)
            self.assertIsNone(typed_navigation_early({**value,"exception":"private-canary"},direct,other))
        self.assertEqual(typed_navigation_early(NAV_EARLY_POSITIVE,direct,NAV_POSITIVE),NAV_EARLY_POSITIVE)
        self.assertIsNone(typed_navigation_early(NAV_EARLY_POSITIVE,direct,other))

    def test_early_source_observes_only_the_existing_order_and_no_extra_reads(self):
        source=Path(__file__).with_name("linux-daily-qwen-native.py").read_text()
        tree=ast.parse(source);nav=ast.get_source_segment(source,next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=="navigation_after_direct_clip"))
        early=nav.split('early={key:"unobserved" for key in NAV_EARLY_FIELDS}',1)[1].split("owner();control=driver.execute_script(NAV_CONTROL_SCRIPT",1)[0]
        # Exactly the prior preflight call expressions, with no new query,
        # hidden result, input or action in the instrumentation.
        for call in ("kind,current,frozen=binding()","kind,current,now=binding()","if not no_continuation():",
                     "row_kind,geometry,parts=nav_row(identifier)","if hit(parts[1]):","if hit(parts[2]):","if not current_source():",
                     "chat_count()==4","chat_http_record_count()==4"):
            self.assertEqual(early.count(call),1,call)
        order=["if initial!=NAV_DIRECT_CLIP:","if last_parts is None:","kind,current,frozen=binding()",
               'if kind!="exact":',"if current!=identifier:",'if not frozen["msgs"]:',
               'if frozen["msgs"][-1].get("id")!=identifier:',"if not no_continuation():",
               "row_kind,geometry,parts=nav_row(identifier)",'if row_kind=="full-hit":',
               'if row_kind!="mounted-not-full-hit" or geometry!={"field":"viewport-clipped","paragraph":"viewport-clipped"}:',
               "if parts!=last_parts:","if hit(parts[1]):","if hit(parts[2]):","if not current_source():",
               'nav_mark(eligibility="exact-viewport-clip")']
        self.assertEqual([early.index(k) for k in order],sorted(early.index(k) for k in order))
        for denied in ("driver.","scrollIntoView","send_keys","get_property","get_attribute",".text",".click(","localStorage","dispatchEvent"):
            self.assertNotIn(denied,early)
        self.assertIn('record_early("exception",category)',early)
        self.assertNotIn("str(failure)",early);self.assertNotIn("repr(failure)",early)
    def passive_fixture(self):
        value={k:"inside" for k in PASSIVE_FIELDS}
        value.update(sample="verified",visual="verified",visual_x="equal",visual_y="equal",
                     document_client_x="equal",document_client_y="equal",outer_scroll="origin",feed_y="exact-tail")
        for k in PASSIVE_FIELDS:
            if "_first_clip_" in k:value[k]="none"
        return value

    def test_passive_geometry_only_categories_and_exact_effective_subset(self):
        direct=dict(NAV_DIRECT_CLIP);value=self.passive_fixture()
        self.assertEqual(typed_passive_geometry(value,direct),value)
        self.assertTrue(all(type(v) is str for v in value.values()))
        self.assertIsNone(typed_passive_geometry(value,{**direct,"rendered_read":"returned"}))
        narrower={**value,"visual_x":"smaller","field_effective_x":"clipped-end","paragraph_effective_x":"clipped-end"}
        self.assertEqual(typed_passive_geometry(narrower,direct),narrower)
        for bad in ({**narrower,"field_effective_x":"clipped-start"},{**narrower,"paragraph_layout_x":"clipped-end","paragraph_effective_x":"inside"},
                    {**value,"field_effective_x":"clipped-end"},{**value,"visual":"unavailable"},
                    {**value,"field_first_clip_y":"feed"},{**value,"field_layout_x":5},
                    {**value,"coordinate":"private-canary"},{**value,"feed_y":"private-canary"}):
            self.assertIsNone(typed_passive_geometry(bad,direct))
        ancestor={**value,"field_feed_y":"clipped-end","field_first_clip_y":"feed"}
        self.assertEqual(typed_passive_geometry(ancestor,direct),ancestor)
        absent={**value,"visual":"unavailable","visual_x":"unavailable","visual_y":"unavailable"}
        self.assertEqual(typed_passive_geometry(absent,direct),absent)
        self.assertIsNone(typed_passive_geometry({**absent,"row_effective_y":"clipped-end"},direct))
        for category in PASSIVE_SAMPLE:
            if category=="verified":continue
            refused={k:category if k=="sample" else "unobserved" for k in PASSIVE_FIELDS}
            self.assertEqual(typed_passive_geometry(refused,direct),refused)
            self.assertIsNone(typed_passive_geometry({**refused,"feed_y":"exact-tail"},direct))

    def test_direct_boundary_distinguishes_wait_and_pre_getter_failure(self):
        empty={k:"unobserved" for k in DIRECT_BOUNDARY_FIELDS}
        cases=(
            {**empty,"wait":"expired","failure_boundary":"direct-wait","failure_kind":"wait-expired"},
            {**empty,"wait":"nested-command-timeout","failure_boundary":"direct-wait","failure_kind":"nested-command-timeout"},
            {**empty,"wait":"exception","failure_boundary":"direct-wait","failure_kind":"webdriver-stale-element"},
            {**empty,"wait":"returned","immediate_row":"ineligible","failure_boundary":"immediate-row","failure_kind":"explicit-refused"},
            {**empty,"wait":"returned","immediate_row":"same","old_hit":"passed","strict_pre_read":"ineligible","failure_boundary":"strict-pre-read","failure_kind":"explicit-refused"},
            {**empty,"wait":"returned","immediate_row":"same","old_hit":"passed","strict_pre_read":"full-hit","getter":"exception","failure_boundary":"getter","failure_kind":"webdriver-other"},
            {**empty,"wait":"returned","immediate_row":"same","old_hit":"passed","strict_pre_read":"full-hit","getter":"returned","post_row":"same","post_validation":"passed"},
        )
        for row in cases:
            self.assertEqual(typed_direct_boundary(row),row)
            self.assertIsNone(typed_direct_boundary({**row,"raw":"private-canary"}))
        for bad in ({**cases[0],"immediate_row":"same"},{**cases[3],"getter":"armed"},
                    {**cases[4],"failure_boundary":"direct-wait"},{**cases[1],"failure_kind":"webdriver-other"},
                    {**cases[2],"failure_kind":"unobserved"},{**empty,"first_clip":"verified"}):
            self.assertIsNone(typed_direct_boundary(bad))
        # The first historical clip observation does not mutate the
        # current direct phase or authorize a navigation or alternate read.
        boundary={**cases[4],"first_clip":"verified"}
        value={**self.root(4),"status":"failed","stage":"deny-chat",
            "deny_progress":{**NAV_DIRECT_CLIP,"after_deny_http":"yes"},"deny_counts":dict(DENY_COUNTS_POSITIVE),
            "navigation_progress":{**{k:"unobserved" for k in NAV_FIELDS},"eligibility":"not-run"},
            "direct_boundary":boundary,"direct_passive_initial":dict(NAV_DIRECT_CLIP),"direct_passive_geometry":self.passive_fixture()}
        out=project_suite("core",value,"a"*40,"b"*64,"c"*64)
        self.assertEqual(out["direct_boundary"],boundary)
        self.assertEqual(out["direct_passive_initial"],NAV_DIRECT_CLIP)
        self.assertEqual(out["direct_passive_geometry"],self.passive_fixture())
        self.assertEqual(out["navigation"]["eligibility"],"not-run");self.assertFalse(out["navigation_verified"])
        self.assertFalse(out["passed"]);self.assertEqual(out["deny_progress"],value["deny_progress"])
        other={**value,"direct_passive_geometry":{**self.passive_fixture(),"coordinate":"private-canary"}}
        out=project_suite("core",other,"a"*40,"b"*64,"c"*64)
        self.assertNotIn("direct_passive_geometry",out);self.assertNotIn("private-canary",json.dumps(out))

    def test_passive_source_one_historical_observation_no_navigation_authority(self):
        source=Path(__file__).with_name("linux-daily-qwen-native.py").read_text()
        tree=ast.parse(source)
        script=ast.literal_eval(next(n.value for n in tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=="PASSIVE_GEOMETRY_SCRIPT" for t in n.targets)))
        defs={n.name:ast.get_source_segment(source,n) for n in tree.body if isinstance(n,ast.FunctionDef)}
        fn=defs["passive_current_geometry"];nav=defs["navigation_after_direct_clip"];direct=defs["verify_denied_chat"]
        self.assertEqual(fn.count("driver.execute_script(PASSIVE_GEOMETRY_SCRIPT,*parts,identifier)"),1)
        self.assertEqual(fn.count("if not current_source():return refuse("),2)
        self.assertEqual(fn.count("if not no_continuation():return refuse("),2)
        self.assertIn("except TimeoutError:raise",fn)
        self.assertEqual(direct.count("passive_current_geometry(parts,identifier,current_source,no_continuation,initial)"),1)
        self.assertNotIn("passive_current_geometry(",nav)
        self.assertIn('if first_clip_attempted or r["direct_boundary"]["wait"]!="entered":return',direct)
        self.assertLess(direct.index("first_clip_attempted=True"),direct.index("passive_current_geometry("))
        self.assertIn("sample_first_clip(parts,frozen)",direct)
        self.assertEqual(direct.count("parts=wait(row_parts,45)"),1)
        self.assertEqual(direct.count("rendered=parts[2].text"),1)
        self.assertIn('direct_failed("direct-wait","nested-command-timeout"',direct)
        self.assertIn('direct_failed("direct-wait","wait-expired"',direct)
        self.assertIn('direct_failed("immediate-row","explicit-refused",immediate_row="ineligible")',direct)
        self.assertIn('direct_failed("strict-pre-read","explicit-refused",strict_pre_read="ineligible")',direct)
        # The old action suffix is retained for source comparison but no
        # longer reachable in this separate direct-diagnostic-only lane.
        f=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=="navigation_after_direct_clip")
        receiver=next(n for n in f.body if isinstance(n,ast.Try) and any(
            isinstance(s,ast.Assign) and ast.unparse(s.targets[0])=="early['passive_geometry']" and ast.literal_eval(s.value)=="prior-passive-observation-not-current"
            for s in n.body))
        i=next(i for i,s in enumerate(receiver.body) if isinstance(s,ast.Assign) and ast.unparse(s.targets[0])=="early['passive_geometry']")
        self.assertEqual(ast.unparse(receiver.body[i+1]),"refuse()")
        self.assertEqual(ast.unparse(receiver.body[i+2]),"record_early('refused')")
        self.assertIsInstance(receiver.body[i+3],ast.Return)
        self.assertIn("const first=snapshot();",script);self.assertIn("const last=snapshot();",script)
        self.assertIn('return refuse("unstable")',script);self.assertIn("return out;",script)
        self.assertIn("relative(\"row_spacer\"",script)
        self.assertIn("const layout=[0,0,vw,vh],effective=",script)
        for denied in ("textContent","innerText","innerHTML",".value","scrollIntoView","scrollTo(","scrollBy(","dispatchEvent","focus(",".click(","fetch(","setTimeout","requestAnimationFrame","localStorage","getSelection"):
            self.assertNotIn(denied,script)
        self.assertNotRegex(script,r"\b(?:scrollTop|scrollLeft)\s*(?:=(?!=)|[+-]=|\+\+|--)")
        self.assertNotIn("rendered=",fn);self.assertNotIn(".text",fn);self.assertNotIn("click(",fn)
    def test_direct_boundary_terminal_failure_category_coherence_and_local_timeout_refusal(self):
        empty={k:"unobserved" for k in DIRECT_BOUNDARY_FIELDS}
        for invalid in (
            empty,{**empty,"wait":"entered"},
            {**empty,"wait":"entered","failure_boundary":"direct-wait","failure_kind":"runtime-refused"},
            {**empty,"wait":"exception"},{**empty,"wait":"exception","failure_boundary":"direct-wait","failure_kind":"explicit-refused"},
            {**empty,"wait":"returned","immediate_row":"entered"},
            {**empty,"wait":"returned","immediate_row":"exception"},
            {**empty,"wait":"returned","immediate_row":"ineligible","failure_boundary":"immediate-row","failure_kind":"webdriver-other"},
            {**empty,"wait":"returned","immediate_row":"same","old_hit":"contradiction","failure_boundary":"old-hit","failure_kind":"runtime-refused"},
            {**empty,"wait":"returned","immediate_row":"same","old_hit":"passed","strict_pre_read":"full-hit","getter":"armed","failure_boundary":"getter","failure_kind":"runtime-refused"},
            {**empty,"wait":"returned","immediate_row":"same","old_hit":"passed","strict_pre_read":"full-hit","getter":"exception","failure_boundary":"getter","failure_kind":"nested-command-timeout"}):
            self.assertIsNone(typed_direct_boundary(invalid))
        expired={**empty,"wait":"expired","failure_boundary":"direct-wait","failure_kind":"wait-expired"}
        current={**{k:"unobserved" for k in NAV_FIELDS},"eligibility":"other-refused"}
        self.assertEqual(typed_direct_only_navigation_refusal("direct-only-no-current-passive-sample",expired,NAV_DIRECT_CLIP,current),"direct-only-no-current-passive-sample")
        old={**expired,"first_clip":"verified"}
        self.assertEqual(typed_direct_only_navigation_refusal("prior-passive-observation-not-current",old,NAV_DIRECT_CLIP,current),"prior-passive-observation-not-current")
        self.assertIsNone(typed_direct_only_navigation_refusal("prior-passive-observation-not-current",expired,NAV_DIRECT_CLIP,current))
        self.assertIsNone(typed_direct_only_navigation_refusal("direct-only-no-current-passive-sample",old,NAV_DIRECT_CLIP,current))
        self.assertIsNone(typed_direct_only_navigation_refusal("prior-passive-observation-not-current",old,NAV_DIRECT_CLIP,NAV_POSITIVE))
        value={**self.root(4),"status":"failed","stage":"deny-chat","deny_progress":{**NAV_DIRECT_CLIP,"after_deny_http":"yes"},
               "deny_counts":dict(DENY_COUNTS_POSITIVE),"navigation_initial":dict(NAV_DIRECT_CLIP),"navigation_progress":current,
               "direct_boundary":old,"direct_passive_initial":dict(NAV_DIRECT_CLIP),"direct_passive_geometry":self.passive_fixture(),
               "direct_only_navigation_refusal":"prior-passive-observation-not-current"}
        out=project_suite("core",value,"a"*40,"b"*64,"c"*64)
        self.assertEqual(out["direct_only_navigation_refusal"],"prior-passive-observation-not-current")
        self.assertFalse(out["passed"]);self.assertFalse(out["navigation_verified"])
        self.assertNotIn("direct_only_navigation_refusal",project_suite("core",{**value,"direct_only_navigation_refusal":"private-canary"},"a"*40,"b"*64,"c"*64))

    def test_direct_timeout_route_is_local_only_and_preserves_wall_deadline(self):
        source=Path(__file__).with_name("linux-daily-qwen-native.py").read_text()
        tree=ast.parse(source)
        direct=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=="verify_denied_chat")
        fragment=ast.get_source_segment(source,direct)
        self.assertNotIn("navigation_after_direct_clip(",fragment)
        timeout=next(n for n in ast.walk(direct) if isinstance(n,ast.ExceptHandler) and ast.unparse(n.type)=="TimeoutException" and
                     any(isinstance(s,ast.Expr) and "wait-expired" in ast.unparse(s) for s in n.body))
        part=ast.get_source_segment(source,timeout)
        self.assertIn('r["navigation_initial"]=dict(r["deny_progress"])',part)
        self.assertIn('"prior-passive-observation-not-current"',part)
        self.assertIn('"direct-only-no-current-passive-sample"',part)
        self.assertIn('nav_mark(eligibility="other-refused")',part)
        self.assertIn("except TimeoutError:raise",part)
        self.assertIsInstance(timeout.body[-1],ast.Raise)
        for forbidden in ("binding()","current_source()","no_continuation()","nav_row(","driver.","hit(","chat_count()","chat_http_record_count()","passive_current_geometry(",".text",".click("):
            self.assertNotIn(forbidden,part)
    def test_direct_stale_discard_count_requires_exact_terminal_receipt(self):
        empty={k:"unobserved" for k in DIRECT_BOUNDARY_FIELDS}
        stale={**empty,"wait":"exception","failure_boundary":"direct-wait","failure_kind":"webdriver-stale-element"}
        expired={**empty,"wait":"expired","failure_boundary":"direct-wait","failure_kind":"wait-expired"}
        later={**empty,"wait":"returned","immediate_row":"exception","failure_boundary":"immediate-row","failure_kind":"webdriver-stale-element"}
        nested={**empty,"wait":"nested-command-timeout","failure_boundary":"direct-wait","failure_kind":"nested-command-timeout"}
        receipt={"observed":1,"discarded":1,"disposition":"discarded-current"}
        for boundary in (stale,expired,later,nested):
            self.assertEqual(typed_direct_stale(DIRECT_STALE_EMPTY,boundary),DIRECT_STALE_EMPTY)
            self.assertEqual(typed_direct_stale(receipt,boundary),receipt)
        for why in ("deadline-refused","source-refused","continuation-refused"):
            refused={"observed":2,"discarded":1,"disposition":why}
            self.assertEqual(typed_direct_stale(refused,stale),refused)
            for boundary in (expired,later,nested):self.assertIsNone(typed_direct_stale(refused,boundary))
        exception={"observed":2,"discarded":1,"disposition":"recheck-exception"}
        self.assertEqual(typed_direct_stale(exception,nested),exception)
        self.assertIsNone(typed_direct_stale(exception,later))
        limit={"observed":DIRECT_STALE_MAX_DISCARDS+1,"discarded":DIRECT_STALE_MAX_DISCARDS,"disposition":"limit-refused"}
        self.assertEqual(typed_direct_stale(limit,stale),limit)
        for bad in ({**receipt,"observed":True},{**receipt,"observed":-1},{**receipt,"discarded":0},
                    {**receipt,"disposition":"pending"},{**receipt,"disposition":"private-canary"},
                    {**receipt,"raw":"private-canary"},{**limit,"observed":100},{**limit,"observed":2},
                    {**limit,"disposition":"source-refused"},{**DIRECT_STALE_EMPTY,"observed":1}):
            self.assertIsNone(typed_direct_stale(bad,stale))
        self.assertIsNone(typed_direct_stale(receipt,{**empty,"wait":"entered"}))
        value={**self.root(4),"status":"failed","stage":"deny-chat",
               "deny_progress":{**NAV_DIRECT_CLIP,"after_deny_http":"yes"},"deny_counts":dict(DENY_COUNTS_POSITIVE),
               "direct_boundary":expired,"direct_stale":receipt}
        out=project_suite("core",value,"a"*40,"b"*64,"c"*64)
        self.assertEqual(out["direct_stale"],receipt);self.assertFalse(out["passed"]);self.assertFalse(out["navigation_verified"])
        bad=project_suite("core",{**value,"direct_stale":{**receipt,"raw":"private-canary"}},"a"*40,"b"*64,"c"*64)
        self.assertNotIn("direct_stale",bad);self.assertNotIn("private-canary",json.dumps(bad))

    def test_direct_stale_recovery_source_bounded_only_current_sample(self):
        source=Path(__file__).with_name("linux-daily-qwen-native.py").read_text()
        direct=next(n for n in ast.parse(source).body if isinstance(n,ast.FunctionDef) and n.name=="verify_denied_chat")
        fragment=ast.get_source_segment(source,direct)
        row=next(n for n in direct.body if isinstance(n,ast.FunctionDef) and n.name=="sample_row_parts")
        handlers=[n for n in ast.walk(row) if isinstance(n,ast.ExceptHandler) and ast.unparse(n.type)=="StaleElementReferenceException"]
        self.assertEqual(len(handlers),1)
        h=handlers[0];piece=ast.get_source_segment(source,h)
        self.assertIn('if r["direct_boundary"]["wait"]!="entered" or full_hit_seen:raise',piece)
        self.assertIn("full_hit_seen=True",fragment)
        self.assertIn("last_clipped=None",piece);self.assertIn('chat_row="changed"',piece)
        self.assertIn("if seen>DIRECT_STALE_MAX_DISCARDS:",piece)
        self.assertIn("time.monotonic()<direct_wait_deadline",piece)
        self.assertIn("kind==\"exact\" and current==identifier and now==frozen",piece)
        self.assertIn('now["msgs"][-1].get("id")==identifier',piece)
        self.assertIn("chat_count()==4 and chat_http_record_count()==4",piece)
        self.assertIn("except BaseException:",piece)
        self.assertIn('stale_mark(disposition="recheck-exception");raise',piece)
        self.assertIn("stale_frozen=frozen",piece)
        self.assertIn('stale_mark(discarded=seen,disposition="discarded-current")',piece)
        self.assertEqual(piece.count("return None"),1)
        self.assertIn("(stale_frozen is not None and frozen!=stale_frozen)",fragment)
        self.assertEqual(fragment.count("parts=wait(row_parts,45)"),1)
        self.assertEqual(fragment.count("direct_wait_deadline=time.monotonic()+45"),1)
        self.assertEqual(fragment.count("rendered=parts[2].text"),1)
        for denied in ("driver.","hit(",".text",".click(","scroll","focus(","passive_current_geometry(","wait(","sleep(","sample_owned_row("):
            self.assertNotIn(denied,ast.unparse(h))
if __name__=="__main__":unittest.main()
