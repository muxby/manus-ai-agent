"""Pure source policy checks; no actual network, GUI, Ollama or fake model."""
import copy
import ast
from pathlib import Path
import json
import unittest
from utility_input_qwen_fixture import (
    CASES,MODEL,js_json,strict_json,expected_body,valid_model_body,parse_reply,
    exact_json_text,exact_primary,classify_reply,UtilityTap,task_title,split_queue_run_events,classify_helper_text,HELPER_REPLY_KINDS,factual_result,checked_advisory,ADVISORY_LABEL,
)
def wire(value):return js_json(value).encode()
def synthetic_ndjson(text):
    # Parser regression input only, never inserted into native provider or app.
    return wire({"model":MODEL,"done":False,"message":{"role":"assistant","content":text}})+b"\n"+wire({"model":MODEL,"done":True,"done_reason":"stop","message":{"role":"assistant","content":""}})+b"\n"

class PurePolicy(unittest.TestCase):
    def test_two_isolated_messages_and_exact_named_schema(self):
        for c in CASES:
            for phase in (1,2):
                b=expected_body(c,phase)
                self.assertTrue(valid_model_body(wire(b),c,phase))
                self.assertEqual(len(b["messages"]),2)
                for key,val in (("model","other"),("stream",False),("images",[]),("tools",[]),("format",{"type":"object"})):
                    bad=copy.deepcopy(b);bad[key]=val
                    self.assertFalse(valid_model_body(wire(bad),c,phase))
                bad=copy.deepcopy(b);bad["messages"].insert(1,{"role":"system","content":"other"})
                self.assertFalse(valid_model_body(wire(bad),c,phase))
                bad=copy.deepcopy(b);bad["messages"][1]["content"]+="\nother"
                self.assertFalse(valid_model_body(wire(bad),c,phase))
        for c in CASES:
            self.assertFalse(valid_model_body(wire(expected_body(CASES[0],1)),c,2))

    def test_fixed_generic_helper_schema_only_and_no_value_constraint(self):
        shape={"type":"object","properties":{"text":{"type":"string"}},"required":["text"],"additionalProperties":False}
        for c in CASES:
            first=expected_body(c,1)
            self.assertEqual(first["format"],shape)
            self.assertNotIn(c[3],js_json(first["format"]))
            self.assertNotIn("format",expected_body(c,2))
            bad=copy.deepcopy(first);del bad["format"]
            self.assertFalse(valid_model_body(wire(bad),c,1))
            for key,value in (("const",c[3]),("enum",[c[3]]),("default",c[3]),("examples",[c[3]]),("minLength",len(c[3]))):
                bad=copy.deepcopy(first);bad["format"]["properties"]["text"][key]=value
                self.assertFalse(valid_model_body(wire(bad),c,1))
            for phase in (2,3,4,5):
                next_body=expected_body(c,phase,"actual-synthetic-review" if phase==4 else None)
                if next_body is None:continue
                self.assertNotIn("format",next_body)
                bad=copy.deepcopy(next_body);bad["format"]=shape
                self.assertFalse(valid_model_body(wire(bad),c,phase,"actual-synthetic-review" if phase==4 else None))

    def test_closed_result_fact_without_report_and_panel_isolation(self):
        self.assertEqual([c[6] for c in CASES],[2,4,2])
        self.assertEqual(factual_result(CASES[0]),"Actual approved local tool result (Utility.wordCount, not model-generated): 3")
        self.assertEqual(factual_result(CASES[1]),"Actual approved local tool result (Utility.wordCount, not model-generated): 4")
        for c in (CASES[0],CASES[2]):
            self.assertIsNone(expected_body(c,3))
            self.assertIsNone(expected_body(c,4,"real-synthetic-note"))
        self.assertRaises(ValueError,factual_result,CASES[2])
        c=CASES[1];b=expected_body(c,3)
        self.assertTrue(valid_model_body(wire(b),c,3))
        self.assertEqual(strict_json(b["messages"][1]["content"].encode())["draft"],factual_result(c))
        self.assertNotIn("format",b)
        bad=copy.deepcopy(b);bad["messages"][1]["content"]=js_json({"objective":"other","draft":"4"})
        self.assertFalse(valid_model_body(wire(bad),c,3))
        bad=copy.deepcopy(b);bad["format"]={"anyOf":[{"type":"integer"},{"type":"null"}]}
        self.assertFalse(valid_model_body(wire(bad),c,3))
        b=expected_body(c,4,"real-synthetic-note")
        self.assertTrue(valid_model_body(wire(b),c,4,"real-synthetic-note"))
        self.assertEqual(strict_json(b["messages"][1]["content"].encode())["draft"],factual_result(c))
        self.assertFalse(valid_model_body(wire(b),c,4,"other"))
        self.assertFalse(valid_model_body(wire(b),CASES[2],4,"real-synthetic-note"))
        self.assertIsNone(expected_body(c,5,"real-synthetic-note"))
        self.assertIsNone(expected_body(c,4,None))

    def test_bounded_actual_advisory_matches_product_raw_utf16_trim(self):
        self.assertEqual(checked_advisory(" \ufeffactual\u00a0 "),"actual")
        self.assertEqual(checked_advisory("\x85real\x85"),"\x85real\x85")
        self.assertEqual(checked_advisory("x"*3000),"x"*3000)
        for wrong in (None,""," \u2000 "," "*3000+"x","😀"*1501,"\ud800"):
            self.assertIsNone(checked_advisory(wrong))
        self.assertEqual(ADVISORY_LABEL,"Unverified AI review (no further tools used): ")

    def test_exact_json_and_primary_response_not_model_emulation(self):
        for c in CASES:
            good=js_json({"text":c[3]})
            self.assertTrue(exact_json_text(good,c))
            self.assertEqual(classify_reply(good,c,1),"exact")
            action="Action: "+c[2]+"\nAction Input: "+good
            self.assertTrue(exact_primary(action,c))
            self.assertEqual(classify_reply(action,c,2),"exact")
            for bad in ('{"text":"wrong"}','{"text":"wrong","te\\u0078t":'+js_json(c[3])+'}',good+"\nextra",js_json({"text":c[3],"file":"other"})):
                self.assertFalse(exact_json_text(bad,c))
                self.assertFalse(exact_primary("Action: "+c[2]+"\nAction Input: "+bad,c))

    def test_closed_helper_shape_categories_preserve_the_original_exact_gate(self):
        c=CASES[0];good=js_json({"text":c[3]})
        cases=[
            (None,"incomplete"),(good,"exact"),(" \t"+good+"\r\n","exact"),
            (good+"x","json-syntax"),("no","json-syntax"),(chr(96)*3+"json\n"+good+"\n"+chr(96)*3,"json-syntax"),
            ("[]","root-type"),("null","root-type"),("true","root-type"),
            ("{}","fields-mismatch"),(js_json({"text":c[3],"extra":"x"}),"fields-mismatch"),
            ('{"text":3}',"text-type"),('{"text":null}',"text-type"),('{"text":[]}',"text-type"),
            ('{"text":"wrong"}',"literal-mismatch"),('{"text":"red green blue "}',"literal-mismatch"),
            ('{"text":"wrong","te\\u0078t":'+js_json(c[3])+'}',"duplicate-key"),
            ('{"__proto__":1,"text":'+js_json(c[3])+'}',"unsafe-key"),
            (" "*4096+good,"overlength"),("\u2003"*1400+good,"overlength"),
            ("\ud800"+good,"invalid-unicode"),("\x85"+good,"json-syntax"),
            ("\ufeff"+good,"other-invalid"),
        ]
        for value,kind in cases:
            self.assertIn(kind,HELPER_REPLY_KINDS)
            self.assertEqual(classify_helper_text(value,c),kind)
            self.assertEqual(classify_reply(value,c,1),"incomplete" if value is None else "exact" if kind=="exact" else "different-or-invalid")
        # The following literal escapes are valid JSON but not the expected
        # fixed ASCII input; no output text is ever returned by the classifier.
        self.assertEqual(classify_helper_text('{"text":"\\ud800"}',c),"literal-mismatch")

    def test_product_equivalent_decorated_fenced_action_only(self):
        case=CASES[0];obj=js_json({"text":case[3]});tool=case[2]
        good=[
            "```text\nThought: independent proposal\nAction: "+tool+"\nAction Input: "+obj+"\n```",
            "> **Action:** "+tool+"\r\n- **Action Input**: ```json\r\n"+obj+"\r\n```",
            "action: "+tool+"\n__Action Input__: "+obj,
        ]
        for value in good:self.assertTrue(exact_primary(value,case),value)
        bad=["leading prose\n"+good[0],"Action: "+tool.lower()+"\nAction Input: "+obj,
             "Action: "+tool+"\nAction Input: "+obj+"\nObservation: 3",
             "Action: "+tool+"\nAction Input: "+obj+"\nFinal Answer: 3",
             "Thought: first\nThought: second\nAction: "+tool+"\nAction Input: "+obj,
             "Action: "+tool+"\nAction Input: "+obj+"\nAction: "+tool,
             "Action: "+tool+"\nAction Input: ```json\n{\"text\":\"wrong\",\"te\\u0078t\":"+js_json(case[3])+"}\n```"]
        for value in bad:self.assertFalse(exact_primary(value,case),value)

    def test_native_owner_callable_not_rebound(self):
        def intact(source):
            functions=[n for n in ast.parse(source).body if isinstance(n,ast.FunctionDef) and n.name=="main"]
            if len(functions)!=1:return False
            nodes=list(ast.walk(functions[0]))
            definitions=[n for n in nodes if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef)) and n.name=="owner"]
            bindings=[n for n in nodes if (isinstance(n,ast.Name) and n.id=="owner" and isinstance(n.ctx,(ast.Store,ast.Del)))
                      or (isinstance(n,ast.ExceptHandler) and n.name=="owner")
                      or (isinstance(n,ast.arg) and n.arg=="owner")
                      or (isinstance(n,ast.alias) and (n.asname=="owner" or (n.asname is None and n.name=="owner")))]
            return len(definitions)==1 and not bindings
        self.assertTrue(intact(Path(__file__).with_name("linux-utility-input-qwen-native.py").read_text("utf-8")))
        self.assertFalse(intact("def main():\n    def owner(): pass\n    owner='pid-output'\n    owner()\n"))
        self.assertTrue(intact("def main():\n    def owner(): pass\n    owner_text='pid-output'\n    owner()\n"))

    def test_actual_stream_requires_single_terminal_exact_model(self):
        c=CASES[0];s=synthetic_ndjson(js_json({"text":c[3]}))
        self.assertEqual(classify_reply(parse_reply(s),c,1),"exact")
        self.assertIsNone(parse_reply(s+s))
        self.assertIsNone(parse_reply(s.replace(MODEL.encode(),b"other")))
        self.assertIsNone(parse_reply(s.replace(b'"done_reason":"stop"',b'"done_reason":"length"')))
        self.assertIsNone(parse_reply(s.splitlines()[0]))
        self.assertIsNone(parse_reply(s.replace(b'"done":false',b'"done":false,"done":false')))
        self.assertEqual(classify_reply(parse_reply(synthetic_ndjson("no")),c,1),"different-or-invalid")

    def test_preapproval_reject_and_fixed_once_choice(self):
        tap=UtilityTap()
        # Policy state only, not a server. Calling admit verifies no fake
        # model body is passed without an explicit corresponding scope.
        self.assertIsNone(tap.admit("POST","/api/chat",b"{}"))
        tap.setup=2
        tap.begin(CASES[0]);self.assertIsNone(tap.admit("POST","/api/chat",wire(expected_body(CASES[0],1))))
        self.assertEqual(tap.admit("GET","/api/tags"),("catalog",0))
        self.assertIsNone(tap.admit("POST","/api/chat",wire(expected_body(CASES[0],1))))
        self.assertFalse(tap.permits_options("/api/chat","POST",set()))
        self.assertFalse(tap.tasks[0]["owner_confirmed"])
        tap.confirm_owner(CASES[0])
        self.assertTrue(tap.wait_owner(("catalog",0)))
        self.assertRaises(ValueError,tap.confirm_owner,CASES[0])
        tap.pending=False
        self.assertIsNotNone(tap.admit("POST","/api/chat",wire(expected_body(CASES[0],1))))
        self.assertRaises(ValueError,tap.choose,CASES[0],True)
        tap.pending=False;tap.tasks[0]["posts"]=2;tap.tasks[0]["completed"]=2;tap.tasks[0]["replies"]=["exact","different-or-invalid"];tap.phase="approval"
        self.assertRaises(ValueError,tap.choose,CASES[0],True)
        self.assertIsNone(tap.admit("POST","/api/chat",wire(expected_body(CASES[0],3))))
        tap.tasks[0]["replies"]=["exact","exact"];tap.tasks[0]["helper_reply_kind"]="exact"
        self.assertRaises(ValueError,tap.choose,CASES[0],False)
        tap.choose(CASES[0],True)
        self.assertRaises(ValueError,tap.choose,CASES[0],True)
        self.assertTrue(tap.finished_current())
        self.assertIsNone(tap.admit("POST","/api/chat",wire(expected_body(CASES[0],3))))
        self.assertFalse(tap.permits_options("/api/chat","POST",set()))

    def test_actual_owner_permit_cannot_be_bypassed_or_reused(self):
        tap=UtilityTap();tap.setup=2;tap.begin(CASES[0])
        # No actual runtime. This tests the transition even if pending state
        # were to settle incorrectly: no owner, no provider POST.
        r=tap.admit("GET","/api/tags");self.assertEqual(r,("catalog",0))
        tap.pending=False
        self.assertFalse(tap.permits_options("/api/chat","POST",set()))
        self.assertIsNone(tap.admit("POST","/api/chat",wire(expected_body(CASES[0],1))))
        self.assertRaises(ValueError,tap.confirm_owner,CASES[1])
        self.assertFalse(tap.wait_owner(("catalog",1)))
        tap.pending=True;tap.confirm_owner(CASES[0])
        self.assertTrue(tap.wait_owner(r))
        self.assertRaises(ValueError,tap.confirm_owner,CASES[0])
        self.assertIsNone(tap.admit("POST","/api/chat",wire(expected_body(CASES[0],1))))
        tap.pending=False
        self.assertIsNotNone(tap.admit("POST","/api/chat",wire(expected_body(CASES[0],1))))

    def test_wrong_genuine_reply_retires_further_permit(self):
        for phase in (1,2,3,4):
            case=CASES[1];tap=UtilityTap();tap.setup=2;tap.task_index=1
            row={"case":case[0],"catalog":1,"posts":phase,"completed":phase-1,"replies":["exact"]*min(phase-1,2)+["nonempty"]*max(0,phase-3),"decision":"allow" if phase>=3 else "none","owner_confirmed":True,"helper_reply_kind":"not-received" if phase==1 else "exact"}
            tap.tasks=[{},row];tap.choices=[True,True if phase>=3 else None];tap.phase="chat";tap.pending=True
            # Simulated policy inputs exercise refusal only; they never run
            # in the app or replace an actual model response in the tap.
            wrong=synthetic_ndjson("wrong") if phase<=2 else b""
            tap.settled(("chat",1,phase),200,wrong)
            self.assertEqual(tap.phase,"refused")
            self.assertEqual(row["helper_reply_kind"],"json-syntax" if phase==1 else "exact")
            self.assertFalse(tap.pending)
            self.assertFalse(tap.finished_current())
            self.assertIsNone(tap.admit("POST","/api/chat",wire(expected_body(case,2))))
            self.assertRaises(ValueError,tap.choose,case,True)

    def test_exact_queue_dispatch_receipts_separate_from_accepted_run(self):
        case=CASES[0];sid="session_1798400000000";taskid="task_1798400000020_abc123"
        task={"id":taskid,"title":task_title(case),"sessionId":sid,"createdAt":1798400000021,"startedAt":1798400000030,"attempts":1}
        notice=lambda n,kind,detail,**kw:{"id":"event_"+str(n)+"_queue_"+kind+"_"+taskid,"sessionId":sid,
            "type":"orchestrator_event","label":"Queue Runner","detail":detail,"timestamp":n+1,**kw}
        pending=notice(1798400000025,"pending","Queued while the agent starts: "+task["title"])
        dispatch=notice(1798400000031,"runner","Started queued task: "+task["title"],success=True)
        run="12345678-1234-4234-9234-123456789abc"
        accepted=[{"id":"run_event:"+js_json([run,i]),"sessionId":sid,"type":"orchestrator_event","label":"Orchestrator: task_delegated","detail":"fixed"} for i in (0,2)]
        self.assertEqual(split_queue_run_events([dispatch]+accepted,task,sid,case),(accepted,0))
        self.assertEqual(split_queue_run_events([pending,dispatch]+accepted,task,sid,case),(accepted,1))
        for invalid in (accepted,[pending]+accepted,[dispatch,dispatch]+accepted,[pending,pending,dispatch]+accepted,
                        [dispatch]+accepted+[pending],[dispatch,accepted[0],accepted[0]], [dispatch]+list(reversed(accepted))):
            self.assertIsNone(split_queue_run_events(invalid,task,sid,case))
        for key,value in (("id",dispatch["id"].replace(taskid,"other")),("sessionId","other"),("label","other"),
                          ("detail","Started queued task: wrong"),("timestamp",1798400000010),("success",False),("type","error")):
            bad=copy.deepcopy(dispatch);bad[key]=value
            self.assertIsNone(split_queue_run_events([bad]+accepted,task,sid,case))
        bad=copy.deepcopy(pending);bad["success"]=True
        self.assertIsNone(split_queue_run_events([bad,dispatch]+accepted,task,sid,case))
        bad=copy.deepcopy(accepted[1]);bad["id"]="run_event:"+js_json(["12345678-1234-4234-9234-123456789abd",2])
        self.assertIsNone(split_queue_run_events([dispatch,accepted[0],bad],task,sid,case))
        bad=copy.deepcopy(accepted[1]);bad["label"]="Queue Runner"
        self.assertIsNone(split_queue_run_events([dispatch,accepted[0],bad],task,sid,case))
        bad=copy.deepcopy(task);bad["title"]="other"
        self.assertIsNone(split_queue_run_events([dispatch]+accepted,bad,sid,case))
        bad=copy.deepcopy(task);bad["attempts"]=True
        self.assertIsNone(split_queue_run_events([dispatch]+accepted,bad,sid,case))
        bad=copy.deepcopy(pending);bad["detail"]=[]
        self.assertIsNone(split_queue_run_events([bad,dispatch]+accepted,task,sid,case))

    def test_panel_allows_two_advisory_calls_only_after_real_choice_contract(self):
        tap=UtilityTap();tap.setup=2;tap.task_index=1;case=CASES[1]
        row={"case":case[0],"catalog":1,"posts":2,"completed":2,"replies":["exact","exact"],
             "decision":"none","owner_confirmed":True,"helper_reply_kind":"exact"}
        tap.tasks=[{},row];tap.choices=[True,None];tap.phase="approval"
        self.assertIsNone(tap.admit("POST","/api/chat",wire(expected_body(case,3))))
        tap.choose(case,True)
        self.assertIsNotNone(tap.admit("POST","/api/chat",wire(expected_body(case,3))))
        # Pure transport-parser regression, never a serving backend.
        tap.settled(("chat",1,3),200,synthetic_ndjson(" exact alternative "))
        self.assertIsNone(tap.admit("POST","/api/chat",wire(expected_body(case,4,"wrong note"))))
        self.assertIsNotNone(tap.admit("POST","/api/chat",wire(expected_body(case,4,"exact alternative"))))
        tap.settled(("chat",1,4),200,synthetic_ndjson(" advisory text "))
        self.assertTrue(tap.finished_current());self.assertEqual(tap.advisory(case),"advisory text")
        self.assertIsNone(tap.admit("POST","/api/chat",wire(expected_body(case,5))))
        self.assertRaises(ValueError,tap.choose,case,True)

    def test_actual_tool_result_receipt_precedes_later_transport_failure_check(self):
        source=Path(__file__).with_name("linux-utility-input-qwen-native.py").read_text("utf-8")
        main=ast.parse(source)
        f=next(n for n in ast.walk(main) if isinstance(n,ast.FunctionDef) and n.name=="final_state")
        code=ast.unparse(f)
        self.assertLess(code.index("cf('actual_tool_result_event')"),code.index("tap.snapshot()"))
        self.assertIn("partial = split_queue_run_events(es, t, session, case)",code)
        self.assertIn("found[0]['success'] is case[5]",code)
        self.assertIn("exact_action(calls[0], case)",code)

    def test_visibility_measures_full_known_labels_in_owned_message(self):
        source=Path(__file__).with_name("linux-utility-input-qwen-native.py").read_text("utf-8")
        f=next(n for n in ast.walk(ast.parse(source)) if isinstance(n,ast.FunctionDef) and n.name=="prefix_visible")
        code=ast.unparse(f)
        script=next(n.args[0].value for n in ast.walk(f) if isinstance(n,ast.Call) and isinstance(n.func,ast.Attribute) and n.func.attr=="execute_script")
        for token in ("document.createRange()","range.getClientRects()","b.left<nl","b.right>nr","b.top<nt","b.bottom>nb","document.elementFromPoint","p.closest","prefix.slice"):
            self.assertIn(token,script)
        for forbidden in ("scrollIntoView","scrollTop=","dispatchEvent","getSelection","innerHTML"):
            self.assertNotIn(forbidden,script)
        self.assertEqual(code.count("current() == state"),2)
        self.assertLess(script.index("range.getClientRects()"),script.index("n.substringData(0,take)"))
        self.assertIn("whole&&consumed+take===prefix.length",script)
        self.assertIn("prefix_visible(paras[0],row,fact,True)",source)
        self.assertIn("prefix_visible(paras[1],row,ADVISORY_LABEL.rstrip())",source)

    def test_denial_has_no_post_permit(self):
        tap=UtilityTap();tap.setup=2;tap.task_index=2
        tap.tasks=[{}, {}, {"case":CASES[2][0],"catalog":1,"posts":2,"completed":2,"replies":["exact","exact"],"decision":"none","owner_confirmed":True,"helper_reply_kind":"exact"}]
        tap.choices=[True,True,None];tap.phase="approval"
        tap.choose(CASES[2],False)
        self.assertTrue(tap.finished_current())
        self.assertIsNone(tap.admit("POST","/api/chat",wire(expected_body(CASES[2],2))))
        self.assertRaises(ValueError,tap.choose,CASES[2],False)
    def test_closed_projection_rejects_partial_or_fabricated_receipts(self):
        from public_utility_input_qwen_evidence import EXPECTED_COUNTS,PROVIDER,validated,project
        from utility_input_qwen_fixture import CASE_NAMES,FLAGS,CASE_FLAGS
        source="a"*40;pkg="b"*64;exe="c"*64
        row={"source_commit":source,"status":"passed","stage":"complete","deb_sha256":pkg,"installed_exe_sha256":exe,
             "provider":copy.deepcopy(PROVIDER),"flags":{k:True for k in FLAGS},"counts":copy.deepcopy(EXPECTED_COUNTS),
             "cases":{k:{f:True for f in CASE_FLAGS} for k in CASE_NAMES},
             "session_routes":{"review-allow":"initial-empty-unselected","panel-allow":"native-blank-shortcut","panel-deny":"native-blank-shortcut"}}
        for k in CASE_NAMES:
            row["cases"][k].update({"draft_entered":True,"submit_started":True})
            if k in {"review-allow","panel-allow"}:row["cases"][k]["actual_fact_visible"]=True
            if k=="panel-allow":row["cases"][k]["separate_advisory_visible"]=True
            if k=="review-allow":row["cases"][k]["initial_null_owner"]=True
            else:row["cases"][k].update({"shortcut_started":True,"shortcut_returned":True,"blank_owner_preflight":True})
        self.assertTrue(validated(row,source,pkg,exe))
        self.assertTrue(project(row,source,pkg,exe,0)["passed"])
        self.assertFalse(project(row,source,pkg,exe,1)["passed"])
        for name in CASE_FLAGS:
            bad=copy.deepcopy(row);bad["cases"]["panel-deny"][name]=False
            self.assertFalse(project(bad,source,pkg,exe,0)["passed"])
        for key,flag in (("review-allow","actual_fact_visible"),("panel-allow","separate_advisory_visible")):
            bad=copy.deepcopy(row);bad["cases"][key][flag]=False
            self.assertFalse(project(bad,source,pkg,exe,0)["passed"])
        bad=copy.deepcopy(row);bad["counts"]["model_posts"]=10
        self.assertFalse(project(bad,source,pkg,exe,0)["passed"])
        bad=copy.deepcopy(row);bad["counts"]["cases"][0]["replies"][0]="RAW_MODEL_CONTENT_SHOULD_NOT_EMIT"
        bad["other"]="RAW_MODEL_CONTENT_SHOULD_NOT_EMIT";bad["cases"]["panel-allow"]["raw"]="RAW_MODEL_CONTENT_SHOULD_NOT_EMIT"
        self.assertFalse(project(bad,source,pkg,exe,0)["passed"])
        self.assertNotIn("RAW_MODEL_CONTENT_SHOULD_NOT_EMIT",js_json(project(bad,source,pkg,exe,0)))
        bad=copy.deepcopy(row);bad["counts"]["cases"][0]["decision"]=[]
        self.assertFalse(project(bad,source,pkg,exe,0)["passed"])
        for wrong in ("RAW_MODEL_CONTENT_SHOULD_NOT_EMIT","literal-mismatch","incomplete","not-received",[]):
            bad=copy.deepcopy(row);bad["counts"]["cases"][0]["helper_reply_kind"]=wrong
            p=project(bad,source,pkg,exe,0)
            self.assertFalse(p["passed"]);self.assertNotIn("helper_reply_kind",p["counts"]["cases"][0])
            self.assertNotIn("RAW_MODEL_CONTENT_SHOULD_NOT_EMIT",js_json(p))
        bad=copy.deepcopy(row);bad["counts"]["cases"][0]["replies"]=["different-or-invalid"];bad["counts"]["cases"][0]["helper_reply_kind"]="literal-mismatch"
        p=project(bad,source,pkg,exe,0);self.assertFalse(p["passed"])
        self.assertEqual(p["counts"]["cases"][0]["helper_reply_kind"],"literal-mismatch")
        self.assertEqual(p["counts"]["cases"][0]["replies"],["different-or-invalid"])
        bad=copy.deepcopy(row);bad["counts"]["cases"][0]["owner_confirmed"]=False
        self.assertFalse(project(bad,source,pkg,exe,0)["passed"])
        bad=copy.deepcopy(row);bad["session_routes"]["panel-allow"]="initial-empty-generated"
        self.assertFalse(project(bad,source,pkg,exe,0)["passed"])
        bad=copy.deepcopy(row);bad["cases"]["review-allow"]["initial_generated_owner"]=True
        self.assertFalse(project(bad,source,pkg,exe,0)["passed"])

if __name__=="__main__":unittest.main()
