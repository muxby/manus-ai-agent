"""Synthetic classifier/boundary checks. Never start a server, model, browser or File IO."""
import json
import unittest

from linux_qwen_html import (MODEL, STAGES, FOLLOWUP, TOOL, HtmlAttachmentTap, classify_response,
    expected_action, safe_dialog_text, exact_audit_entries)


def stream(text):
    return (json.dumps({"message":{"content":text},"done":False})+"\n"+json.dumps({"done":True})+"\n").encode()


def body(fixture=None, observation=None, extras=()):
    messages=[{"role":"system","content":"Propose "+TOOL if fixture else "Answer the ordinary objective."},
              {"role":"user","content":"Read "+fixture.name if fixture else "Reply with READY."}]
    if observation is not None:
        messages.append({"role":"user","content":"Observation: "+json.dumps(observation)})
    messages.extend(extras)
    return {"model":MODEL,"messages":messages}


def propose(tap, stage):
    tap.begin(stage)
    f=tap.fixtures[stage]
    row=tap.observe(body(f))
    tap.record_report_reply(row,stream("Thought: Select the file.\nAction: "+TOOL+"\nAction Input: "+json.dumps({"name":f.name})),200,False,True)
    tap.freeze_proposal()
    return f


class HtmlTapTest(unittest.TestCase):
    def test_distinct_fixture_bytes_and_real_reply_classification(self):
        tap=HtmlAttachmentTap()
        self.assertEqual(len({f.name for f in tap.fixtures.values()}),3)
        self.assertEqual(len({f.code for f in tap.fixtures.values()}),3)
        for f in tap.fixtures.values():
            self.assertLess(len(f.source.encode("utf-8")),4096)
            self.assertNotIn(f.expected,f.source)
            self.assertTrue(all(marker in f.source for marker in f.raw_markers))
            good="Thought: The observation is enough.\nFinal Answer: "+f.expected
            self.assertEqual(classify_response(stream(good),200,False,True,f,"report"),"exact-model-final")
            self.assertEqual(classify_response(stream("Final Answer: River & pine 0"),200,False,True,f,"report"),"different-model-final")
            self.assertEqual(classify_response(stream(good+"\nAction: "+TOOL),200,False,True,f,"report"),"different-report")
            self.assertEqual(classify_response(stream(good),200,True,True,f,"report"),"invalid-transport")
            self.assertEqual(classify_response(stream(good),200,False,False,f,"report"),"invalid-transport")
            self.assertEqual(classify_response(stream("Action: "+TOOL+"\nAction Input: "+json.dumps({"name":f.name})),200,False,True,f,"proposal"),"exact-proposal")
            self.assertEqual(classify_response(stream("Action: "+TOOL+"\nAction Input: {}"),200,False,True,f,"proposal"),"different-proposal")
        self.assertEqual(classify_response(stream("Final Answer: READY"),200,False,True,None,"followup"),"exact-model-final")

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

    def test_complete_metadata_policy_all_four_phases(self):
        tap=HtmlAttachmentTap()
        propose(tap,"deny-extract")
        propose(tap,"deny-transfer")
        f=propose(tap,"allow")
        tap.allow()
        row=tap.observe(body(f,{"name":f.name,"text":f.expected}))
        tap.record_report_reply(row,stream("Final Answer: "+f.expected),200,False,True)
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
        for mode in ("wrong-text","wrong-name","raw","extra-private","extra-observation"):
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
            tap.record_report_reply(row,stream("Final Answer: "+answer),200,False,True)
        tap.begin("after")
        for answer in ("different",FOLLOWUP):
            row=tap.observe(body())
            tap.record_report_reply(row,stream("Final Answer: "+answer),200,False,True)
        self.assertEqual(tap.count(),13)
        self.assertFalse(tap.violation)
        with self.assertRaises(ValueError): tap.observe(body())
        self.assertTrue(tap.violation)

    def test_followup_replay_rejected(self):
        for marker_kind in ("prior-code","prior-file","tool","observation"):
            with self.subTest(marker_kind=marker_kind):
                tap=HtmlAttachmentTap()
                for stage in STAGES: f=propose(tap,stage)
                tap.allow()
                row=tap.observe(body(f,{"name":f.name,"text":f.expected}))
                tap.record_report_reply(row,stream("Final Answer: "+f.expected),200,False,True)
                tap.begin("after")
                request=body()
                marker={"prior-code":f.code,"prior-file":f.name,"tool":TOOL,"observation":"Observation: {}"}[marker_kind]
                request["messages"].append({"role":"user","content":marker})
                with self.assertRaises(ValueError): tap.observe(request)
                self.assertTrue(tap.violation)


if __name__ == "__main__":
    unittest.main()
