"""Synthetic classifier/boundary checks. Never start a server, model, browser or File IO."""
import json
import unittest

from linux_qwen_html import (exact_visible_html_report, MODEL, STAGES, FOLLOWUP, TOOL, HtmlAttachmentTap, classify_response,
    expected_action, safe_dialog_text, exact_audit_entries,audit_enum_pair, exact_text_only_followup_request, FOLLOWUP_OBJECTIVE, FOLLOWUP_TEXT_ONLY_SYSTEM)


def stream(text):
    return (json.dumps({"message":{"content":text},"done":False})+"\n"+json.dumps({"done":True})+"\n").encode()


def body(fixture=None, observation=None, extras=()):
    if fixture is None and observation is None:
        messages=[{"role":"system","content":FOLLOWUP_TEXT_ONLY_SYSTEM},{"role":"user","content":FOLLOWUP_OBJECTIVE}]
        messages.extend(extras)
        return {"model":MODEL,"messages":messages,"stream":True,"options":{"temperature":0,"num_predict":4096}}
    messages=[{"role":"system","content":"Propose "+TOOL},{"role":"user","content":"Read "+fixture.name}]
    if observation is not None:
        messages=[{"role":"system","content":"Return the approved observation's exact text as a JSON string."},
                  {"role":"user","content":"Observation: "+json.dumps(observation)}]
    messages.extend(extras)
    return {"model":MODEL,"messages":messages,**({"format":{"type":"string"}} if observation is not None else {})}


def propose(tap, stage):
    tap.begin(stage)
    f=tap.fixtures[stage]
    row=tap.observe(body(f))
    tap.record_report_reply(row,stream("Thought: Select the file.\nAction: "+TOOL+"\nAction Input: "+json.dumps({"name":f.name})),200,False,True)
    tap.freeze_proposal()
    return f


class VisibleBubble:
    def __init__(self, label, content, visible_text=None):
        self.label=label
        self.content=content
        self.text=content if visible_text is None else visible_text
    def get_attribute(self,name):
        self.assert_name(name,"aria-label")
        return self.label
    def get_property(self,name):
        self.assert_name(name,"textContent")
        return self.content
    @staticmethod
    def assert_name(name,expected):
        if name!=expected: raise AssertionError("Unexpected DOM property")


class ExactVisibleHtmlReportTest(unittest.TestCase):
    expected="River & pine 123456"
    label="Exact extracted-text report"

    def test_persisted_final_waits_for_visible_literal_marker(self):
        self.assertFalse(exact_visible_html_report([],self.expected))
        older=VisibleBubble(None,"Older system denial")
        self.assertFalse(exact_visible_html_report([older],self.expected))
        # Even an ordinary bubble containing the expected text is not the
        # verified literal presentation of this actual private final.
        self.assertFalse(exact_visible_html_report([older,VisibleBubble(None,self.expected)],self.expected))
        actual=VisibleBubble(self.label,self.expected)
        self.assertTrue(exact_visible_html_report([older,actual],self.expected))

    def test_unique_exact_literal_must_be_last_visible_bubble(self):
        actual=VisibleBubble(self.label,self.expected)
        later=VisibleBubble(None,"Unsettled visible bubble")
        self.assertFalse(exact_visible_html_report([actual,later],self.expected))
        self.assertTrue(exact_visible_html_report([later,actual],self.expected))

    def test_multiple_visible_marked_reports_are_rejected(self):
        a,b=VisibleBubble(self.label,self.expected),VisibleBubble(self.label,self.expected)
        with self.assertRaisesRegex(RuntimeError,"Ambiguous"):
            exact_visible_html_report([a,b],self.expected)
        with self.assertRaisesRegex(RuntimeError,"Ambiguous"):
            exact_visible_html_report([a,VisibleBubble(self.label,"Other" )],self.expected)

    def test_marked_report_with_wrong_literal_or_visible_text_is_rejected(self):
        for wrong in (VisibleBubble(self.label,self.expected+" "),VisibleBubble(self.label,"Different result"),
                      VisibleBubble(self.label,self.expected,"Not visible as literal")):
            with self.subTest(wrong=wrong):
                with self.assertRaisesRegex(RuntimeError,"not presented literally"):
                    exact_visible_html_report([wrong],self.expected)


    def test_literal_diagnostics_distinguish_absence_duplicate_mismatch_and_not_last(self):
        marker="SYNTHETIC_DO_NOT_LOG"
        def evaluate(bubbles,expected_error=False):
            observed={}
            if expected_error:
                with self.assertRaises(RuntimeError):
                    exact_visible_html_report(bubbles,self.expected,lambda k,v:observed.__setitem__(k,v))
                passed=False
            else:
                passed=exact_visible_html_report(bubbles,self.expected,lambda k,v:observed.__setitem__(k,v))
            self.assertNotIn(marker,json.dumps(observed))
            self.assertTrue(all(type(v) is bool for v in observed.values()))
            return passed,observed
        self.assertEqual(evaluate([]),(False,{"literal-present":False,"literal-unique":False}))
        actual=VisibleBubble(self.label,self.expected)
        passed,flags=evaluate([actual,VisibleBubble(self.label,marker)],True)
        self.assertFalse(passed);self.assertEqual(flags,{"literal-present":True,"literal-unique":False})
        passed,flags=evaluate([VisibleBubble(self.label,marker)],True)
        self.assertFalse(flags['literal-textcontent-exact']);self.assertNotIn('literal-visible-text-exact',flags)
        passed,flags=evaluate([VisibleBubble(self.label,self.expected,marker)],True)
        self.assertTrue(flags['literal-textcontent-exact']);self.assertFalse(flags['literal-visible-text-exact'])
        passed,flags=evaluate([actual,VisibleBubble(None,marker)])
        self.assertFalse(passed);self.assertFalse(flags['literal-last-visible'])
        passed,flags=evaluate([VisibleBubble(None,marker),actual])
        self.assertTrue(passed);self.assertTrue(all(v is True for v in flags.values()))


class HtmlTapTest(unittest.TestCase):
    def test_distinct_fixture_bytes_and_real_reply_classification(self):
        tap=HtmlAttachmentTap()
        self.assertEqual(len({f.name for f in tap.fixtures.values()}),3)
        self.assertEqual(len({f.code for f in tap.fixtures.values()}),3)
        for f in tap.fixtures.values():
            self.assertLess(len(f.source.encode("utf-8")),4096)
            self.assertNotIn(f.expected,f.source)
            self.assertTrue(all(marker in f.source for marker in f.raw_markers))
            good=json.dumps(f.expected)
            self.assertEqual(classify_response(stream(good),200,False,True,f,"report"),"exact-model-final")
            self.assertEqual(classify_response(stream(json.dumps("River & pine 0")),200,False,True,f,"report"),"different-model-final")
            self.assertEqual(classify_response(stream(good+"\nAction: "+TOOL),200,False,True,f,"report"),"invalid-report-format")
            self.assertEqual(classify_response(stream("Final Answer: "+f.expected),200,False,True,f,"report"),"invalid-report-format")
            self.assertEqual(classify_response(stream(json.dumps({"text":f.expected})),200,False,True,f,"report"),"invalid-report-format")
            self.assertEqual(classify_response(stream(good),200,True,True,f,"report"),"invalid-transport")
            self.assertEqual(classify_response(stream(good),200,False,False,f,"report"),"invalid-transport")
            self.assertEqual(classify_response(stream("Action: "+TOOL+"\nAction Input: "+json.dumps({"name":f.name})),200,False,True,f,"proposal"),"exact-proposal")
            self.assertEqual(classify_response(stream("Action: "+TOOL+"\nAction Input: {}"),200,False,True,f,"proposal"),"different-proposal")
        self.assertEqual(classify_response(stream("Final Answer: READY"),200,False,True,None,"followup"),"exact-model-final")
        self.assertEqual(classify_response(stream("READY"),200,False,True,None,"followup"),"invalid-protocol")
        for exact in ("READY"," \tREADY\r\n"):
            self.assertEqual(classify_response(stream(exact),200,False,True,None,"followup",True),"exact-model-final")
        for invalid in ('"READY"',"READY!","READY extra","READY\nAction: Utility.wordCount",
                        "Thought: READY","Action: READY","READY\x1c",chr(96)*3+"text\nREADY\n"+chr(96)*3):
            self.assertNotEqual(classify_response(stream(invalid),200,False,True,None,"followup",True),"exact-model-final",repr(invalid))
        self.assertEqual(classify_response(stream("READY"),200,False,False,None,"followup",True),"invalid-transport")
        measured=(json.dumps({"done":False,"message":{"content":"READY"}})+"\n"+
                  json.dumps({"done":True,"prompt_eval_count":81,"eval_count":2})+"\n").encode()
        self.assertEqual(classify_response(measured,200,False,True,None,"followup",True),"exact-model-final")

    def test_exact_consent_action_canaries_and_per_case_audit_sequences(self):
        tap=HtmlAttachmentTap();f=tap.fixtures["allow"]
        first=(f'read and extract plain text from “{f.name}” inside Manus. No markup or extracted text is sent by this approval. '
               'The extracted text requires a separate preview and transfer approval.')
        second=(f'send only the extracted text shown below from “{f.name}” to ollama/qwen2.5:1.5b (http://localhost:11434). '
                'This is a lexical extraction, not browser rendering; the text may include content hidden by styling. '
                'It may appear in this session’s transcript. The loopback Ollama service may forward requests. '
                'Manus does not independently verify where inference runs. Approve only if you trust that service with the text. Allow once only.')
        self.assertEqual(expected_action(f,False),first)
        self.assertEqual(expected_action(f,True),second)
        self.assertTrue(safe_dialog_text(f,False,first))
        self.assertFalse(safe_dialog_text(f,False,first+" "+f.expected))
        self.assertTrue(safe_dialog_text(f,True,second+" "+f.expected))
        for marker in f.raw_markers:
            self.assertFalse(safe_dialog_text(f,False,first+" "+marker))
            self.assertFalse(safe_dialog_text(f,True,second+" "+f.expected+" "+marker))
        expected=[("tool_execution_end","success"),("tool_execution_start","info"),
                  ("tool_execution_end","failed"),("tool_execution_start","info"),
                  ("tool_execution_end","failed"),("tool_execution_start","info")]
        self.assertTrue(exact_audit_entries(expected))
        self.assertFalse(exact_audit_entries(expected[:-1]))
        self.assertFalse(exact_audit_entries(expected+[("tool_execution_start","info")]))
        self.assertFalse(exact_audit_entries([("tool_execution_end","failed"),*expected[1:]]))
        self.assertFalse(exact_audit_entries(list(reversed(expected))))

    def test_audit_enum_diagnostics_only_fixed_labels_and_no_raw(self):
        self.assertEqual(audit_enum_pair(" tool_execution_end "," SUCCESS "),["tool_execution_end","success"])
        self.assertEqual(audit_enum_pair("",None),["empty","unavailable"])
        self.assertEqual(audit_enum_pair("arbitrary file/path PRIVATE", "arbitrary raw result"),["other","other"])
        self.assertEqual(audit_enum_pair("unavailable","other"),["other","other"])
        self.assertEqual(audit_enum_pair("x"*1000,"FAILED"),["other","failed"])
        # Diagnostic mapping cannot make the strict visible oracle pass.
        bad=[("tool_execution_end","SUCCESS")]+[("tool_execution_start","info")]*5
        self.assertFalse(exact_audit_entries(bad))
        self.assertNotIn("PRIVATE",json.dumps(audit_enum_pair("PRIVATE","PRIVATE")))

    def test_complete_metadata_policy_all_four_phases(self):
        tap=HtmlAttachmentTap()
        propose(tap,"deny-extract")
        propose(tap,"deny-transfer")
        f=propose(tap,"allow")
        tap.allow()
        row=tap.observe(body(f,{"name":f.name,"text":f.expected}))
        tap.record_report_reply(row,stream(json.dumps(f.expected)),200,False,True)
        tap.begin("after")
        row=tap.observe(body())
        tap.record_report_reply(row,stream("Final Answer: "+FOLLOWUP),200,False,True)
        summary=tap.summary()
        self.assertFalse(summary["violation"])
        self.assertEqual(summary["requests"],5)
        for stage in STAGES:
            self.assertEqual(summary["cases"][stage]["genuine_exact_proposals"],1)
        self.assertEqual(summary["cases"]["deny-extract"]["approved_exact_observations"],0)
        self.assertEqual(summary["cases"]["deny-transfer"]["approved_exact_observations"],0)
        self.assertEqual(summary["cases"]["allow"]["approved_exact_observations"],1)
        self.assertEqual(summary["cases"]["allow"]["generic_json_string_reports"],1)
        self.assertEqual(summary["cases"]["allow"]["genuine_exact_model_finals"],1)
        self.assertEqual(summary["cases"]["after"]["genuine_exact_model_finals"],1)
        self.assertFalse(any(marker in json.dumps(summary) for marker in tap.private_markers()))

    def test_preapproval_content_or_observation_rejected(self):
        for mode in ("code","raw","observation","wrong-selection","other-case"):
            with self.subTest(mode=mode):
                tap=HtmlAttachmentTap();tap.begin("deny-extract");f=tap.fixtures["deny-extract"]
                request=body(f)
                if mode=="code": request["messages"][-1]["content"]+=" "+f.code
                if mode=="raw": request["messages"][-1]["content"]+=" "+f.raw_markers[0]
                if mode=="observation": request=body(f,{"name":f.name,"text":f.expected})
                if mode=="wrong-selection": request=body()
                if mode=="other-case": request["messages"][-1]["content"]+=" "+tap.fixtures["allow"].name
                with self.assertRaises(ValueError): tap.observe(request)
                self.assertTrue(tap.violation)

    def test_no_model_request_after_proposal_without_second_allow(self):
        for stage in STAGES:
            with self.subTest(stage=stage):
                tap=HtmlAttachmentTap()
                for s in STAGES:
                    f=propose(tap,s)
                    if s==stage: break
                with self.assertRaises(ValueError): tap.observe(body(f))
                self.assertTrue(tap.violation)

    def test_wrong_or_leaking_report_rejected_after_allow(self):
        for mode in ("wrong-text","wrong-name","raw","extra-private","extra-observation","extra-message","bad-schema","extra-filename"):
            with self.subTest(mode=mode):
                tap=HtmlAttachmentTap()
                for stage in STAGES: f=propose(tap,stage)
                tap.allow()
                observation={"name":f.name,"text":f.expected}
                if mode=="wrong-text": observation["text"]="wrong"
                if mode=="wrong-name": observation["name"]="different.html"
                request=body(f,observation)
                if mode=="raw": request["messages"][0]["content"]+=" "+f.raw_markers[1]
                if mode=="extra-private": request["messages"][0]["content"]+=" "+f.code
                if mode=="extra-observation": request["messages"].append({"role":"user","content":"Observation: {}"})
                if mode=="extra-message": request["messages"].append({"role":"assistant","content":"old step"})
                if mode=="bad-schema": request["format"]={"type":"string","const":f.expected}
                if mode=="extra-filename": request["messages"][0]["content"]+=" "+f.name
                with self.assertRaises(ValueError): tap.observe(request)
                self.assertTrue(tap.violation)

    def test_exact_request_budget_includes_protocol_repairs_and_reports(self):
        tap=HtmlAttachmentTap()
        for stage in STAGES:
            tap.begin(stage);f=tap.fixtures[stage]
            for _ in range(2):
                repair=tap.observe(body(f))
                tap.record_report_reply(repair,stream("Unparseable synthetic response"),200,False,True)
            exact=tap.observe(body(f))
            tap.record_report_reply(exact,stream("Action: "+TOOL+"\nAction Input: "+json.dumps({"name":f.name})),200,False,True)
            tap.freeze_proposal()
        tap.allow()
        for answer in ("different",f.expected):
            row=tap.observe(body(f,{"name":f.name,"text":f.expected}))
            tap.record_report_reply(row,stream(json.dumps(answer)),200,False,True)
        tap.begin("after")
        for answer in ("different",FOLLOWUP):
            row=tap.observe(body())
            tap.record_report_reply(row,stream("Final Answer: "+answer),200,False,True)
        self.assertEqual(tap.count(),13)
        self.assertFalse(tap.violation)
        with self.assertRaises(ValueError): tap.observe(body())
        self.assertTrue(tap.violation)

    def test_text_only_followup_is_source_bound_before_direct_reply(self):
        def before():
            tap=HtmlAttachmentTap()
            for stage in STAGES: f=propose(tap,stage)
            tap.allow();row=tap.observe(body(f,{"name":f.name,"text":f.expected}))
            tap.record_report_reply(row,stream(json.dumps(f.expected)),200,False,True)
            tap.begin("after")
            return tap
        tap=before();request=body()
        self.assertTrue(exact_text_only_followup_request(request))
        row=tap.observe(request);self.assertIs(row["text_only_followup"],True)
        tap.record_report_reply(row,stream("READY"),200,False,True)
        self.assertEqual(tap.summary()["cases"]["after"]["genuine_exact_model_finals"],1)
        for mutation in ("wrong-system","wrong-objective","extra-context","tool-schema","format","image","wrong-stream",
                         "extra-option","invalid-temperature","invalid-token-budget","unknown-header"):
            tap=before();request=body()
            if mutation=="wrong-system":request["messages"][0]["content"]+=" Hidden context."
            elif mutation=="wrong-objective":request["messages"][1]["content"]="READY"
            elif mutation=="extra-context":request["messages"].insert(1,{"role":"assistant","content":"Other public answer."})
            elif mutation=="tool-schema":request["tools"]=[]
            elif mutation=="format":request["format"]={"type":"string"}
            elif mutation=="image":request["messages"][1]["images"]=[]
            elif mutation=="wrong-stream":request["stream"]=1
            elif mutation=="extra-option":request["options"]["stop"]=["READY"]
            elif mutation=="invalid-temperature":request["options"]["temperature"]=False
            elif mutation=="invalid-token-budget":request["options"]["num_predict"]=0
            else:request["headers"]={"unknown":"synthetic"}
            with self.subTest(mutation=mutation):
                self.assertFalse(exact_text_only_followup_request(request))
                with self.assertRaises(ValueError):tap.observe(request)
                self.assertTrue(tap.violation)

    def test_followup_replay_rejected(self):
        for marker_kind in ("prior-code","prior-file","tool","observation"):
            with self.subTest(marker_kind=marker_kind):
                tap=HtmlAttachmentTap()
                for stage in STAGES: f=propose(tap,stage)
                tap.allow()
                row=tap.observe(body(f,{"name":f.name,"text":f.expected}))
                tap.record_report_reply(row,stream(json.dumps(f.expected)),200,False,True)
                tap.begin("after")
                request=body()
                marker={"prior-code":f.code,"prior-file":f.name,"tool":TOOL,"observation":"Observation: {}"}[marker_kind]
                request["messages"].append({"role":"user","content":marker})
                with self.assertRaises(ValueError): tap.observe(request)
                self.assertTrue(tap.violation)


if __name__ == "__main__":
    unittest.main()
