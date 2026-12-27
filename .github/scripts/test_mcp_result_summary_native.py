"""Pure source-policy fixtures. No network connections, model, native GUI, or
process spawn. The actual acceptance runs only after the exact owner scope."""
import copy
from email.message import Message
import json
import unittest
from mcp_result_summary_fixture import (ARGS,CALL,CONTRACT,MODEL,QUESTION,RESULT_TEXT,SUMMARY_ANSWER,ORIGIN,SCHEMA,SERVER,SYSTEM,VERSION,
    ScalarMcp,SummaryTap,canonical,expected_model_body,identical,model_reply_exact,strict_json,valid_headers)
from public_mcp_result_summary_scope import BASE_SHA,BRANCH,OWNER,REPO,REPO_ID,exact_public_open
from public_mcp_result_summary_evidence import EXPECTED_COUNTS,PROVIDER,project,validated
from mcp_result_summary_fixture import FLAGS

def body():
    return {"model":MODEL,"messages":[{"role":"system","content":SYSTEM},
            {"role":"user","content":canonical({"question":QUESTION,"resultText":RESULT_TEXT})}],
            "stream":False,"format":SCHEMA,"options":{"temperature":0,"num_predict":512}}
def reply():
    return {"model":MODEL,"done":True,"done_reason":"stop",
            "message":{"role":"assistant","content":canonical(SUMMARY_ANSWER)}}
def wire(value):return canonical(value).encode()
def headers(port,extra=()):
    m=Message();m["Host"]=f"127.0.0.1:{port}";m["Origin"]=ORIGIN
    for k,v in extra:m[k]=v
    return m

class Policy(unittest.TestCase):
    def test_request_and_reply_strict(self):
        self.assertTrue(expected_model_body(wire(body())))
        self.assertTrue(model_reply_exact(wire(reply())))
        bad=body();bad["tools"]=[{"name":"not allowed"}]
        self.assertFalse(expected_model_body(wire(bad)))
        bad=body();bad["options"]["temperature"]=True
        self.assertFalse(expected_model_body(wire(bad)))
        bad=reply();bad["message"]["content"]='{"answer":"6","answer":"6"}'
        self.assertFalse(model_reply_exact(wire(bad)))
        bad=reply();bad["message"]["content"]='{"answer":6}'
        self.assertFalse(model_reply_exact(wire(bad)))
        bad=reply();bad["message"]["content"]='{"answer":"7"}'
        self.assertFalse(model_reply_exact(wire(bad)))
        bad=body();bad["messages"][1]["content"]=canonical({"question":QUESTION,"resultText":"6","metadata":"forbidden"})
        self.assertFalse(expected_model_body(wire(bad)))
        bad=reply();bad["done_reason"]="length"
        self.assertFalse(model_reply_exact(wire(bad)))
        self.assertRaises(ValueError,strict_json,b'{"x":1,"x":2}')
        self.assertFalse(valid_headers(headers(11434,[("Origin",ORIGIN)]),11434))
        self.assertFalse(valid_headers(headers(11434,[("Cookie","fixture")]),11434))
        self.assertTrue(valid_headers(headers(11434),11434))

    def test_one_model_review_permit_no_retry(self):
        tap=SummaryTap()
        self.assertFalse(tap.admit("POST","/api/chat",wire(body())))
        for _ in range(2):
            tap.arm_setup()
            self.assertTrue(tap.admit("GET","/api/tags"))
        self.assertFalse(tap.admit("GET","/api/tags"))
        exact=wire(body());tap.arm_summary(exact)
        self.assertFalse(tap.admit("POST","/api/chat",exact))
        self.assertTrue(tap.admit("GET","/api/tags"))
        self.assertFalse(tap.admit("POST","/api/chat",exact+b" "))
        self.assertTrue(tap.admit("POST","/api/chat",exact))
        self.assertFalse(tap.admit("POST","/api/chat",exact))
        self.assertRaises(ValueError,tap.arm_summary,exact)

    def test_exact_mcp_two_sessions(self):
        m=ScalarMcp()
        init={"jsonrpc":"2.0","method":"initialize","id":1,"params":{"protocolVersion":VERSION,
              "capabilities":{},"clientInfo":{"name":"Manus discovery","version":"0.1.0"}}}
        self.assertIsNone(m.expected(init,headers(18765)))
        m.arm_discovery()
        for i in (1,2):
            session,_,_,_=m.expected(init,headers(18765))
            self.assertEqual(session,f"fixture-session-{i}")
            fixed=headers(18765,[("MCP-Session-Id",session),("MCP-Protocol-Version",VERSION)])
            self.assertIsNotNone(m.expected({"jsonrpc":"2.0","method":"notifications/initialized"},fixed))
            result=m.expected({"jsonrpc":"2.0","method":"tools/list","id":2,"params":{}},fixed)
            self.assertTrue(identical(result[2],{"tools":[CONTRACT]}))
            call={"jsonrpc":"2.0","method":"tools/call","id":3,"params":CALL}
            if i==1:
                self.assertIsNone(m.expected(call,fixed));m.arm_manual()
            else:
                wrong=copy.deepcopy(call);wrong["params"]["arguments"]["count"]=4
                self.assertIsNone(m.expected(wrong,fixed))
                self.assertTrue(identical(m.expected(call,fixed)[2],{"content":[{"type":"text","text":"6"}],"isError":False}))
                self.assertIsNone(m.expected(call,fixed))
        self.assertEqual((m.discovery,m.manual,m.calls),(3,4,1))
        self.assertTrue(m.distinct and m.exact)

    def test_owner_exact_open_and_no_broader_permission(self):
        repo={"id":REPO_ID,"full_name":REPO,"private":False,"owner":{"login":OWNER}}
        sha="a"*40
        event={"action":"opened","sender":{"login":OWNER},"repository":repo,
               "pull_request":{"number":1,"draft":True,"state":"open","user":{"login":OWNER},
                "head":{"ref":BRANCH,"sha":sha,"repo":repo},"base":{"ref":"main","sha":BASE_SHA,"repo":repo}}}
        self.assertTrue(exact_public_open(event,sha,1))
        for path,bad in [(("action",),"synchronize"),(("sender","login"),"other"),(("pull_request","draft"),False),
                         (("pull_request","state"),"closed"),(("pull_request","base","sha"),"b"*40),
                         (("pull_request","head","ref"),"other")]:
            copied=copy.deepcopy(event);node=copied
            for key in path[:-1]:node=node[key]
            node[path[-1]]=bad
            self.assertFalse(exact_public_open(copied,sha,1))

    def test_fixed_evidence_fail_closed(self):
        source="a"*40;pkg="b"*64;exe="c"*64
        value={"source_commit":source,"status":"passed","stage":"complete","deb_sha256":pkg,"installed_exe_sha256":exe,
                "provider":PROVIDER,"flags":{k:True for k in FLAGS},"counts":EXPECTED_COUNTS.copy()}
        self.assertTrue(validated(value,source,pkg,exe))
        self.assertTrue(project(value,source,pkg,exe,0)["passed"])
        self.assertFalse(project(value,source,pkg,exe,1)["passed"])
        bad=copy.deepcopy(value);bad["counts"]["tool_calls"]=True
        self.assertFalse(validated(bad,source,pkg,exe))
        bad=copy.deepcopy(value);bad["raw"]="PRIVATE_SYNTHETIC_NOT_PRINTED"
        projected=project(bad,source,pkg,exe,0)
        self.assertFalse(projected["passed"]);self.assertNotIn("PRIVATE_SYNTHETIC",canonical(projected))
        bad=copy.deepcopy(value);bad["stage"]="arbitrary raw"
        self.assertNotIn("arbitrary raw",canonical(project(bad,source,pkg,exe,0)))

if __name__=="__main__":unittest.main()
