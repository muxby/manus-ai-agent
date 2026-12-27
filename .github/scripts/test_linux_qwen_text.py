"""Synthetic strict text tap and literal renderer policy only; no model/UI run."""
import json
import unittest
from copy import deepcopy
from pathlib import Path

from linux_qwen_text import TextAttachmentTap,MODEL,TOOL,STAGES,ALLOW,MAX_REQUESTS,make_fixtures,expected_action,exact_audit_entries,exact_visible_text_report,classify_response
from linux_qwen_html import FOLLOWUP_OBJECTIVE,FOLLOWUP_TEXT_ONLY_SYSTEM,exact_text_only_followup_request


def chunks(text):
    return (json.dumps({"done":False,"message":{"content":text}})+"\n"+json.dumps({"done":True})+"\n").encode()


def proposal(fixture):
    return {"model":MODEL,"messages":[{"role":"system","content":"Exact allowed tool: "+TOOL},
              {"role":"user","content":"Use Attachments.readText on the selected file "+fixture.name+". Reply with only the exact UTF-8 text."}]}


def observation(fixture):
    return {"model":MODEL,"messages":[{"role":"system","content":"Return the observed value as a generic JSON string."},
        {"role":"user","content":"Observation: "+json.dumps({"name":fixture.name,"text":fixture.expected})}],
        "format":{"type":"string"},"options":{"temperature":0,"repeat_penalty":1,"num_predict":256}}


def record(tap,row,text):
    tap.record_report_reply(row,chunks(text),200,False,True)


def exact_proposal(tap,stage):
    tap.begin(stage);f=tap.fixtures[stage]
    row=tap.observe(proposal(f))
    record(tap,row,"Action: Attachments.readText\nAction Input: "+json.dumps({"name":f.name}))
    tap.freeze_proposal()
    return f


def followup_request():
    return {"model":MODEL,"messages":[{"role":"system","content":FOLLOWUP_TEXT_ONLY_SYSTEM},{"role":"user","content":FOLLOWUP_OBJECTIVE}],
            "stream":True,"options":{"temperature":0,"num_predict":4096}}


def complete(followup=True):
    tap=TextAttachmentTap()
    for stage in STAGES:
        fixture=exact_proposal(tap,stage)
        if stage in ALLOW:
            tap.allow()
            row=tap.observe(observation(fixture));record(tap,row,json.dumps(fixture.expected))
    tap.begin("after")
    if followup:
        row=tap.observe(followup_request())
        record(tap,row,"Final Answer: READY")
    return tap


class Node:
    def __init__(self,text,raw=None,white_space="pre-wrap",shown=True,inert=True,marker="Exact attachment-text report"):
        self.text=text;self.raw=text if raw is None else raw;self.style=white_space;self.shown=shown;self.inert=inert;self.marker=marker
    def get_attribute(self,k):return self.marker if k=="aria-label" else None
    def get_property(self,k):return self.raw if k=="textContent" else None
    def value_of_css_property(self,k):return self.style
    def is_displayed(self):return self.shown
    def find_elements(self,*_):return [] if self.inert else [object()]


class TextPolicy(unittest.TestCase):
    def test_synthetic_cases_complete_shape_and_no_denied_transfer(self):
        tap=complete();summary=tap.summary()
        self.assertFalse(summary["violation"]);self.assertEqual(summary["rejected_chats"],0)
        self.assertEqual(summary["requests"],8)
        self.assertEqual(tuple(summary["cases"]),(*STAGES,"after"))
        self.assertEqual(summary["cases"]["deny-read"]["approved_exact_observations"],0)
        self.assertEqual(summary["cases"]["deny-read"]["genuine_exact_model_finals"],0)
        for stage in ALLOW:
            row=summary["cases"][stage]
            self.assertEqual((row["proposal_requests"],row["genuine_exact_proposals"],row["approved_exact_observations"],
                row["generic_json_string_reports"],row["genuine_exact_model_finals"]),(1,1,1,1,1))
        self.assertNotIn(tap.fixtures["allow-lines"].code,json.dumps(summary))

    def test_exact_model_report_strict_whitespace_unicode_and_real_retry(self):
        tap=TextAttachmentTap();exact_proposal(tap,"deny-read")
        fixture=exact_proposal(tap,"allow-lines");tap.allow()
        wrong=fixture.expected+" "
        row=tap.observe(observation(fixture));record(tap,row,json.dumps(wrong))
        self.assertEqual(row["reply"],"different-model-final")
        row=tap.observe(observation(fixture));record(tap,row,json.dumps(fixture.expected))
        self.assertEqual(row["reply"],"exact-model-final")
        with self.assertRaises(ValueError):tap.observe(observation(fixture))
        self.assertTrue(tap.violation)
        f=make_fixtures()["allow-whitespace"]
        for value in [f.expected.strip(),f.expected.replace("\r\n","\n"),f.expected.replace("Status: open. Status: open.","Status: open.")]:
            self.assertEqual(classify_response(chunks(json.dumps(value)),200,False,True,f,"report"),"different-model-final")
        self.assertEqual(classify_response(chunks(json.dumps(f.expected)),200,False,True,f,"report"),"exact-model-final")
        self.assertEqual(classify_response(chunks(json.dumps({"text":f.expected})),200,False,True,f,"report"),"invalid-report-format")
        self.assertEqual(classify_response(chunks(json.dumps(f.expected)),200,False,False,f,"report"),"invalid-transport")

    def test_before_approval_never_deliver_content_and_only_exact_file(self):
        for kind in ("body","marker","other-file","absolute-path","wrong-tool","missing-name"):
            tap=TextAttachmentTap();tap.begin("deny-read");f=tap.fixtures["deny-read"];item=proposal(f)
            if kind=="body":item=observation(f)
            elif kind=="marker":item["messages"][1]["content"]+=f.code
            elif kind=="other-file":item["messages"][1]["content"]+=tap.fixtures["allow-lines"].name
            elif kind=="absolute-path":tap.paths.append("/fixture/private.txt");item["messages"][1]["content"]+="/fixture/private.txt"
            elif kind=="wrong-tool":item["messages"][0]["content"]="No tools"
            else:item["messages"][1]["content"]="Read something"
            with self.subTest(kind=kind),self.assertRaises(ValueError):tap.observe(item)
        tap=TextAttachmentTap();f=exact_proposal(tap,"deny-read")
        with self.assertRaises(RuntimeError):tap.allow()
        with self.assertRaises(ValueError):tap.observe(observation(f))

    def test_report_exact_original_observation_generic_shape_and_caps(self):
        for kind in ("wrong-value","extra-field","wrong-file","extra-message","extra-schema","wrong-repeat","boolean-temperature","extra-guard-name","other-stage"):
            tap=TextAttachmentTap();exact_proposal(tap,"deny-read");f=exact_proposal(tap,"allow-lines");tap.allow()
            body=observation(f)
            if kind=="wrong-value":body["messages"][1]["content"]="Observation: "+json.dumps({"name":f.name,"text":f.expected+" "})
            elif kind=="extra-field":body["messages"][1]["content"]="Observation: "+json.dumps({"name":f.name,"text":f.expected,"more":"x"})
            elif kind=="wrong-file":body["messages"][1]["content"]="Observation: "+json.dumps({"name":"other.txt","text":f.expected})
            elif kind=="extra-message":body["messages"].append({"role":"assistant","content":"extra"})
            elif kind=="extra-schema":body["format"]={"type":"string","const":f.expected}
            elif kind=="wrong-repeat":body["options"]["repeat_penalty"]=1.1
            elif kind=="boolean-temperature":body["options"]["temperature"]=False
            elif kind=="extra-guard-name":body["messages"][0]["content"]+=f.name
            else:body["messages"][0]["content"]+=tap.fixtures["allow-unicode"].code
            with self.subTest(kind=kind),self.assertRaises(ValueError):tap.observe(body)
        self.assertEqual(MAX_REQUESTS,20)

    def test_text_followup_requires_closed_no_tools_request_and_exact_response(self):
        tap=complete(False);request=followup_request()
        self.assertTrue(exact_text_only_followup_request(request))
        row=tap.observe(request);record(tap,row,"READY")
        self.assertEqual(tap.summary()["cases"]["after"]["genuine_exact_model_finals"],1)
        for variant in ("wrong-system","extra-context","tools","format","wrong-objective"):
            tap=complete(False);request=followup_request()
            if variant=="wrong-system":request["messages"][0]["content"]="ReAct"
            elif variant=="extra-context":request["messages"].insert(1,{"role":"assistant","content":"Other public answer."})
            elif variant=="tools":request["tools"]=[]
            elif variant=="format":request["format"]={"type":"string"}
            else:request["messages"][1]["content"]="Reply with READY."
            with self.subTest(variant=variant),self.assertRaises(ValueError):tap.observe(request)
            self.assertTrue(tap.violation)
        for invalid in ("READY!","READY\nAction: Utility.wordCount",'"READY"'):
            tap=complete(False);row=tap.observe(followup_request());record(tap,row,invalid)
            self.assertEqual(tap.summary()["cases"]["after"]["genuine_exact_model_finals"],0)

    def test_followup_prevents_replay(self):
        for marker in ("name","payload","tool","observation","attached-metadata"):
            tap=complete(False);body=followup_request()
            # This is the first follow-up; fail on its private replay itself,
            # not merely on a duplicate completed follow-up.
            values={"name":tap.fixtures["deny-read"].name,"payload":tap.fixtures["allow-lines"].code,
                "tool":TOOL,"observation":"Observation: {}","attached-metadata":"Attached references:"}
            body["messages"][1]["content"]=values[marker]
            with self.assertRaises(ValueError):tap.observe(body)
            self.assertTrue(tap.violation)

    def test_visible_report_requires_current_literal_raw_text_and_whitespace_css(self):
        f=make_fixtures()["allow-whitespace"];old=Node("Previous")
        current=Node(" ".join(f.expected.split()),raw=f.expected)
        self.assertTrue(exact_visible_text_report([old,current],f.expected))
        self.assertFalse(exact_visible_text_report([current,old],f.expected))
        self.assertFalse(exact_visible_text_report([Node(" ".join(f.expected.split()),raw=f.expected.strip())],f.expected))
        with self.assertRaises(RuntimeError):exact_visible_text_report([current,current],f.expected)
        for bad in (Node(current.text,raw=f.expected,white_space="normal"),Node(current.text,raw=f.expected,inert=False),
            Node("Different",raw=f.expected),Node(current.text,raw=f.expected,shown=False)):
            with self.assertRaises(RuntimeError):exact_visible_text_report([bad],f.expected)

    def test_ordinary_visibility_evidence_all_fields_independent(self):
        from linux_qwen_text import ORDINARY_FLAGS,ORDINARY_DIAGNOSTIC_FLAGS,ordinary_visible_result
        names=ORDINARY_FLAGS+ORDINARY_DIAGNOSTIC_FLAGS
        flags=dict.fromkeys(names,True);recorded={}
        self.assertTrue(ordinary_visible_result(flags,lambda k,v:recorded.update({k:v})))
        self.assertEqual(recorded,flags)
        for name in names:
            self.assertEqual(ordinary_visible_result({**flags,name:False},lambda k,v:None),name in ORDINARY_DIAGNOSTIC_FLAGS)
            # Supplementary observations can never rescue a false original viewport gate.
            self.assertFalse(ordinary_visible_result({**flags,name:False,"ordinary-feed-viewport-hit":False},lambda k,v:None))
            for invalid in [dict((k,v) for k,v in flags.items() if k!=name),
                            {**flags,name:1},{**flags,name:"synthetic-text-must-not-appear"}]:
                with self.assertRaisesRegex(RuntimeError,"Unexpected ordinary visibility evidence shape"):
                    ordinary_visible_result(invalid,lambda k,v:self.fail("invalid evidence emitted"))
        with self.assertRaises(RuntimeError):
            ordinary_visible_result({**flags,"raw":True},lambda k,v:self.fail("unexpected evidence emitted"))

    def test_one_read_consent_description_and_exact_audit(self):
        f=make_fixtures()["allow-lines"]
        action=expected_action(f);self.assertIn(f.name,action);self.assertIn(MODEL,action);self.assertNotIn(f.code,action)
        # Independent comparison to the production permission action template
        # avoids an exact-dialog false failure from a typo in fixture copy.
        root=Path(__file__).resolve().parents[2]
        registry=(root/"src/tools/registry.ts").read_text()
        disclosure=(root/"src/tools/loopbackReadDisclosure.ts").read_text()
        template=next(line.split(chr(96))[1] for line in registry.splitlines()
                      if '`read “${attachment.name}” and send the text to ${attachmentDestination}.' in line)
        clause=disclosure.split("export const LOOPBACK_READ_DISCLOSURE =",1)[1].split("'",2)[1]
        expected=(template.replace("${attachment.name}",f.name)
            .replace("${attachmentDestination}",f"ollama/{MODEL} (http://localhost:11434)")
            .replace("${LOOPBACK_READ_DISCLOSURE}",clause))
        self.assertEqual(action,expected)
        self.assertIn("Exact attachment-text report",(root/"src/components/MessageFeed/MessageItem.tsx").read_text())
        good=[("tool_execution_end","success"),("tool_execution_start","info")]*3+[("tool_execution_end","failed"),("tool_execution_start","info")]
        self.assertTrue(exact_audit_entries(good))
        self.assertFalse(exact_audit_entries(good[:-1]))
        self.assertFalse(exact_audit_entries(good[::-1]))

if __name__=="__main__":unittest.main()
