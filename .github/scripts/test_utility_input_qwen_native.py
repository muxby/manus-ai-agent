"""Pure source policy checks; no actual network, GUI, Ollama or fake model."""
import copy
import ast
from pathlib import Path
import json
import unittest
from utility_input_qwen_fixture import (
    CASES,MODEL,js_json,strict_json,expected_body,valid_model_body,parse_reply,
    exact_json_text,exact_primary,classify_reply,UtilityTap,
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

    def test_approved_exact_observation_only_and_panel_isolation(self):
        for c in CASES[:2]:
            b=expected_body(c,3);self.assertTrue(valid_model_body(wire(b),c,3))
            self.assertTrue(b["messages"][1]["content"].endswith("Observation: "+c[4]))
            bad=copy.deepcopy(b);bad["messages"][1]["content"]+="9"
            self.assertFalse(valid_model_body(wire(bad),c,3))
        c=CASES[1];b=expected_body(c,4)
        self.assertTrue(valid_model_body(wire(b),c,4))
        b=expected_body(c,5,"real-synthetic-note")
        self.assertTrue(valid_model_body(wire(b),c,5,"real-synthetic-note"))
        self.assertFalse(valid_model_body(wire(b),c,5,"other"))
        self.assertFalse(valid_model_body(wire(b),CASES[2],5,"real-synthetic-note"))
        self.assertIsNone(expected_body(CASES[2],3))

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
        tap.pending=False
        self.assertIsNotNone(tap.admit("POST","/api/chat",wire(expected_body(CASES[0],1))))
        self.assertRaises(ValueError,tap.choose,CASES[0],True)
        tap.pending=False;tap.tasks[0]["posts"]=2;tap.tasks[0]["completed"]=2;tap.tasks[0]["replies"]=["exact","different-or-invalid"];tap.phase="approval"
        self.assertRaises(ValueError,tap.choose,CASES[0],True)
        self.assertIsNone(tap.admit("POST","/api/chat",wire(expected_body(CASES[0],3))))
        tap.tasks[0]["replies"]=["exact","exact"]
        self.assertRaises(ValueError,tap.choose,CASES[0],False)
        tap.choose(CASES[0],True)
        self.assertRaises(ValueError,tap.choose,CASES[0],True)
        self.assertIsNotNone(tap.admit("POST","/api/chat",wire(expected_body(CASES[0],3))))

    def test_wrong_genuine_reply_retires_further_permit(self):
        for phase in (1,2,3,4,5):
            case=CASES[1];tap=UtilityTap();tap.setup=2;tap.task_index=1
            row={"case":case[0],"catalog":1,"posts":phase,"completed":phase-1,"replies":["exact"]*min(phase-1,3),"decision":"allow" if phase>=3 else "none"}
            tap.tasks=[{},row];tap.choices=[True,True if phase>=3 else None];tap.phase="chat";tap.pending=True
            # Simulated policy inputs exercise refusal only; they never run
            # in the app or replace an actual model response in the tap.
            wrong=synthetic_ndjson("wrong") if phase<=3 else b""
            tap.settled(("chat",1,phase),200,wrong)
            self.assertEqual(tap.phase,"refused")
            self.assertFalse(tap.pending)
            self.assertFalse(tap.finished_current())
            self.assertIsNone(tap.admit("POST","/api/chat",wire(expected_body(case,2))))
            self.assertRaises(ValueError,tap.choose,case,True)

    def test_denial_has_no_post_permit(self):
        tap=UtilityTap();tap.setup=2;tap.task_index=2
        tap.tasks=[{}, {}, {"case":CASES[2][0],"catalog":1,"posts":2,"completed":2,"replies":["exact","exact"],"decision":"none"}]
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
             "cases":{k:{f:True for f in CASE_FLAGS} for k in CASE_NAMES}}
        self.assertTrue(validated(row,source,pkg,exe))
        self.assertTrue(project(row,source,pkg,exe,0)["passed"])
        self.assertFalse(project(row,source,pkg,exe,1)["passed"])
        for name in CASE_FLAGS:
            bad=copy.deepcopy(row);bad["cases"]["panel-deny"][name]=False
            self.assertFalse(project(bad,source,pkg,exe,0)["passed"])
        bad=copy.deepcopy(row);bad["counts"]["cases"][0]["replies"][0]="RAW_MODEL_CONTENT_SHOULD_NOT_EMIT"
        bad["other"]="RAW_MODEL_CONTENT_SHOULD_NOT_EMIT";bad["cases"]["panel-allow"]["raw"]="RAW_MODEL_CONTENT_SHOULD_NOT_EMIT"
        self.assertFalse(project(bad,source,pkg,exe,0)["passed"])
        self.assertNotIn("RAW_MODEL_CONTENT_SHOULD_NOT_EMIT",js_json(project(bad,source,pkg,exe,0)))
        bad=copy.deepcopy(row);bad["counts"]["cases"][0]["decision"]=[]
        self.assertFalse(project(bad,source,pkg,exe,0)["passed"])

if __name__=="__main__":unittest.main()
