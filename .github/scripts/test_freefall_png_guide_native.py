"""Pure policy tests only; no browser, OS, model, network or user file."""
import copy
import ast
from pathlib import Path
from email.message import Message
import json
import unittest
from freefall_png_guide_fixture import (
    MODEL,OBJECTIVE,TARGETS,GUIDE_ANSWER,ORIGIN,SCHEMA,SYSTEM,GuideTap,canonical,expected_model_body,
    identical,model_reply_exact,strict_json,valid_headers,png_bytes,valid_fixture,FLAGS,
)
from public_freefall_png_guide_scope import BASE_SHA,BRANCH,OWNER,REPO,REPO_ID,exact_public_open
from public_freefall_png_guide_evidence import EXPECTED_COUNTS,PROVIDER,project,validated

def body():
    return {"model":MODEL,"messages":[{"role":"system","content":SYSTEM},
            {"role":"user","content":canonical({"objective":OBJECTIVE,"targets":TARGETS})}],
            "stream":False,"format":SCHEMA,"options":{"temperature":0,"num_predict":256}}
def reply():
    return {"model":MODEL,"done":True,"done_reason":"stop",
            "message":{"role":"assistant","content":canonical(GUIDE_ANSWER)}}
def wire(value):return canonical(value).encode()
def headers(port,extra=()):
    m=Message();m["Host"]=f"127.0.0.1:{port}";m["Origin"]=ORIGIN
    for k,v in extra:m[k]=v
    return m

class Policy(unittest.TestCase):
    def test_png_exact_static_fixture_and_corruption(self):
        data=png_bytes();self.assertTrue(valid_fixture(data))
        self.assertFalse(valid_fixture(data+b"extra"))
        self.assertFalse(valid_fixture(data[:-1]))
        for offset in (0,22,36,len(data)//2,len(data)-1):
            bad=bytearray(data);bad[offset]^=128
            self.assertFalse(valid_fixture(bytes(bad)))
    def test_exact_text_request_no_coordinates_or_media(self):
        self.assertTrue(expected_model_body(wire(body())))
        self.assertTrue(model_reply_exact(wire(reply())))
        for k,v in (("tools",[]),("images",[]),("format",{}),("stream",True)):
            bad=body();bad[k]=v;self.assertFalse(expected_model_body(wire(bad)))
        for key,val in (("pixels",[1]),("coordinates",[80,58]),("windowName","never"),("ocr","never"),("filename","never"),("extra",True)):
            bad=body();user={"objective":OBJECTIVE,"targets":copy.deepcopy(TARGETS)};user[key]=val
            bad["messages"][1]["content"]=canonical(user)
            self.assertFalse(expected_model_body(wire(bad)))
            bad=body();user={"objective":OBJECTIVE,"targets":copy.deepcopy(TARGETS)};user["targets"][0][key]=val
            bad["messages"][1]["content"]=canonical(user)
            self.assertFalse(expected_model_body(wire(bad)))
        bad=body();bad["options"]["temperature"]=True;self.assertFalse(expected_model_body(wire(bad)))
        for content in ('{"guide":"focus #1\\nclick #2","guide":"focus #1\\nclick #2"}',
                        '{"guide":"click #2\\nfocus #1"}','{"guide":"click 80 58"}','{"guide":"focus #1\\nclick #2","extra":true}'):
            bad=reply();bad["message"]["content"]=content;self.assertFalse(model_reply_exact(wire(bad)))
        bad=reply();bad["done_reason"]="length";self.assertFalse(model_reply_exact(wire(bad)))
        self.assertRaises(ValueError,strict_json,b'{"x":1,"x":2}')
        self.assertFalse(valid_headers(headers(11434,[("Origin",ORIGIN)]),11434))
        self.assertFalse(valid_headers(headers(11434,[("Cookie","fixture")]),11434))
        self.assertFalse(valid_headers(headers(11434,[("MCP-Session-Id","fixture")]),11434))
        self.assertTrue(valid_headers(headers(11434),11434))
    def test_one_chat_and_single_cancel_catalog_no_retry(self):
        tap=GuideTap();exact=wire(body())
        self.assertFalse(tap.admit("POST","/api/chat",exact))
        for _ in range(2):
            tap.arm_setup();self.assertTrue(tap.admit("GET","/api/tags"))
        self.assertFalse(tap.admit("GET","/api/tags"))
        tap.arm_guide(exact)
        self.assertFalse(tap.admit("POST","/api/chat",exact))
        self.assertTrue(tap.admit("GET","/api/tags"))
        self.assertFalse(tap.admit("POST","/api/chat",exact+b" "))
        self.assertTrue(tap.admit("POST","/api/chat",exact))
        self.assertFalse(tap.admit("POST","/api/chat",exact))
        self.assertRaises(ValueError,tap.arm_guide,exact)
        # Synthetic policy setup, never a genuine model completion receipt.
        tap.completed=1;tap.reply_exact=True
        tap.arm_cancel(exact)
        self.assertTrue(tap.admit("GET","/api/tags"))
        self.assertFalse(tap.admit("POST","/api/chat",exact))
        self.assertFalse(tap.admit("GET","/api/tags"))
        self.assertRaises(ValueError,tap.mark_cancelled)
        tap.cancel_catalog=True;tap.cancel_ready.set()
        tap.mark_cancelled();self.assertTrue(tap.cancelled)
        self.assertFalse(tap.admit("POST","/api/chat",exact))
        self.assertRaises(ValueError,tap.arm_cancel,exact)
    def test_owner_exact_open(self):
        repo={"id":REPO_ID,"full_name":REPO,"private":False,"owner":{"login":OWNER}}
        sha="a"*40
        event={"action":"opened","sender":{"login":OWNER},"repository":repo,
               "pull_request":{"number":1,"draft":True,"state":"open","user":{"login":OWNER},
                "head":{"ref":BRANCH,"sha":sha,"repo":repo},"base":{"ref":"main","sha":BASE_SHA,"repo":repo}}}
        self.assertTrue(exact_public_open(event,sha,1))
        for path,bad in [(("action",),"synchronize"),(("sender","login"),"other"),(("pull_request","draft"),False),
                         (("pull_request","state"),"closed"),(("pull_request","base","sha"),"b"*40),(("pull_request","head","ref"),"other")]:
            copied=copy.deepcopy(event);node=copied
            for key in path[:-1]:node=node[key]
            node[path[-1]]=bad;self.assertFalse(exact_public_open(copied,sha,1))
    def test_native_owner_callable_not_rebound(self):
        # Guard exactly the existing ownership callable within the installed
        # runner's main. A synthetic old-shaped rebinding is a failing static
        # fixture, not a claim of real app/GUI behavior.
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
        script=Path(__file__).with_name("linux-freefall-png-guide-native.py").read_text("utf-8")
        self.assertTrue(intact(script))
        self.assertFalse(intact("def main():\n    def owner(): pass\n    owner='pid-output'\n    owner()\n"))
        self.assertTrue(intact("def main():\n    def owner(): pass\n    owner_text='pid-output'\n    owner()\n"))

    def test_settings_route_partial_failure_never_claims_wizard_completion(self):
        source="a"*40;pkg="b"*64;exe="c"*64
        value={"source_commit":source,"status":"failed","stage":"settings-route-endpoint",
               "flags":{"native_owned_window":True,"skip_setup_visible":True,"skip_setup_clicked":True,"raw":"NEVER_RAW"},
               "counts":{"setup_get":0,"model_posts":0}}
        receipt=project(value,source,pkg,exe,1)
        self.assertEqual(receipt["setup_route"],"settings-after-explicit-skip")
        self.assertFalse(receipt["initial_setup_wizard_tested"]);self.assertFalse(receipt["passed"])
        self.assertEqual(receipt["stage"],"settings-route-endpoint")
        self.assertNotIn("NEVER_RAW",canonical(receipt))

    def test_fixed_evidence_requires_every_flag_and_exact_counts(self):
        source="a"*40;pkg="b"*64;exe="c"*64
        value={"source_commit":source,"status":"passed","stage":"complete","deb_sha256":pkg,"installed_exe_sha256":exe,
                "provider":PROVIDER,"flags":{k:True for k in FLAGS},"counts":EXPECTED_COUNTS.copy()}
        self.assertTrue(validated(value,source,pkg,exe));self.assertTrue(project(value,source,pkg,exe,0)["passed"])
        self.assertFalse(project(value,source,pkg,exe,1)["passed"])
        for name in FLAGS:
            bad=copy.deepcopy(value);bad["flags"][name]=False;self.assertFalse(validated(bad,source,pkg,exe))
            bad=copy.deepcopy(value);bad["flags"][name]="PRIVATE_SYNTHETIC_RAW"
            self.assertNotIn("PRIVATE_SYNTHETIC_RAW",canonical(project(bad,source,pkg,exe,0)))
        for name,v in EXPECTED_COUNTS.items():
            bad=copy.deepcopy(value);bad["counts"][name]=not v if type(v) is bool else v+1
            self.assertFalse(validated(bad,source,pkg,exe))
        bad=copy.deepcopy(value);bad["raw"]="PRIVATE_SYNTHETIC_NOT_PRINTED";bad["stage"]="arbitrary raw"
        projected=project(bad,source,pkg,exe,0)
        self.assertFalse(projected["passed"]);self.assertNotIn("PRIVATE_SYNTHETIC",canonical(projected));self.assertNotIn("arbitrary raw",canonical(projected))

if __name__=="__main__":unittest.main()
