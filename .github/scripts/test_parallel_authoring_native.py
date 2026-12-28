"""Local pure fixture-policy checks, no browser, Worker or service execution."""
import copy
import ast
import importlib.util
from pathlib import Path
import json
import tempfile
import unittest

from public_parallel_authoring_evidence import COUNTS,FLAGS,INPUT_READINESS,INPUT_FLAGS,identical,project,strict_json,typed_final_observation,positive_final_observation

spec=importlib.util.spec_from_file_location("parallel_native_fixture",Path(__file__).with_name("linux-parallel-authoring-native.py"))
fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)

class ParallelFixtureTest(unittest.TestCase):
    def test_typed_projection(self):
        source="a"*40;package="b"*64;exe="c"*64
        value={"source_commit":source,"status":"passed","stage":"complete","flags":{k:True for k in FLAGS},
               "counts":dict(COUNTS),"deb_sha256":package,"installed_exe_sha256":exe,"input_preflight":"parallel-ready","final_observation":fixture.final_observation("completed",1,1,1,"textarea",True,fixture.FINAL)}
        self.assertTrue(project(value,source,package,exe,0)["passed"])
        self.assertFalse(project(value,source,package,exe,1)["passed"])
        for key in COUNTS:
            altered=copy.deepcopy(value);altered["counts"][key]+=1
            self.assertFalse(project(altered,source,package,exe,0)["passed"])
        for flag in FLAGS:
            altered=copy.deepcopy(value);altered["flags"][flag]=False
            self.assertFalse(project(altered,source,package,exe,0)["passed"])
        altered=copy.deepcopy(value);altered["counts"]["raw"]="never-emit";altered["stage"]="never-emit";altered["flags"]["raw"]=True
        projected=project(altered,source,package,exe,1)
        self.assertFalse(projected["passed"]);self.assertNotIn("never-emit",json.dumps(projected));self.assertNotIn("raw",json.dumps(projected))
        altered=copy.deepcopy(value);altered["counts"]["observer_violations"]=False
        self.assertFalse(project(altered,source,package,exe,0)["passed"])

    def test_input_preflight_is_typed_and_not_direct_react_state(self):
        for label,state in fixture.READINESS_LABELS.items():
            self.assertIn(state,INPUT_READINESS)
            self.assertEqual(fixture.classify_preflight(label,label),state)
        for raw,rendered in [("never-emit","never-emit"),(fixture.PARALLEL_READY,"hidden"),
                             (None,fixture.PARALLEL_READY),(True,True),([],[])]:
            self.assertEqual(fixture.classify_preflight(raw,rendered),"other")
        source="a"*40;package="b"*64;exe="c"*64
        value={"source_commit":source,"status":"passed","stage":"complete","flags":{k:True for k in FLAGS},
               "counts":dict(COUNTS),"deb_sha256":package,"installed_exe_sha256":exe,"input_preflight":"parallel-ready","final_observation":fixture.final_observation("completed",1,1,1,"textarea",True,fixture.FINAL)}
        self.assertTrue(project(value,source,package,exe,0)["passed"])
        for state in INPUT_READINESS:
            if state!="parallel-ready":
                modified={**value,"input_preflight":state}
                self.assertFalse(project(modified,source,package,exe,0)["passed"])
                self.assertEqual(project(modified,source,package,exe,1)["input_preflight"],state)
        for bad in ["raw-secret",None,1,[],{}]:
            modified={**value,"input_preflight":bad}
            result=project(modified,source,package,exe,1)
            self.assertFalse(result["passed"]);self.assertNotIn("input_preflight",result)
            self.assertNotIn("raw-secret",json.dumps(result))
        for key in INPUT_FLAGS:
            altered=copy.deepcopy(value);altered["flags"][key]=False
            self.assertFalse(project(altered,source,package,exe,0)["passed"])
            self.assertIs(project(altered,source,package,exe,1)["flags"][key],False)
            altered["flags"][key]="raw-secret"
            self.assertNotIn(key,project(altered,source,package,exe,1)["flags"])

    def test_real_enter_sequence_preserves_original_fixture_and_spaces(self):
        enter="\ue007"
        keys=fixture.fixture_send_keys(fixture.TEXT,enter)
        self.assertEqual(keys,("  alpha-native-pair  ",enter," beta-native-pair",enter,"  alpha-native-pair  "))
        self.assertEqual("".join("\n" if i%2 else piece for i,piece in enumerate(keys)),fixture.TEXT)
        with self.assertRaises(RuntimeError):fixture.fixture_send_keys(fixture.TEXT,"\n")
        with self.assertRaises(RuntimeError):fixture.fixture_send_keys(fixture.TEXT.strip(),enter)
        with self.assertRaises(RuntimeError):fixture.fixture_send_keys(fixture.TEXT.replace("\n"," "),enter)

    def test_immediate_input_readback_shape_is_diagnostic_only(self):
        base=fixture.TEXT
        expected={"input_immediate_readback_bounded_string":True,"input_immediate_length_exact":True,
                  "input_immediate_lf_count_exact":True,"input_immediate_crlf_to_lf_matches":True}
        self.assertEqual(fixture.classify_fixture_readback(base),expected)
        crlf=base.replace("\n","\r\n")
        self.assertNotEqual(crlf,base)
        self.assertEqual(fixture.classify_fixture_readback(crlf),{**expected,"input_immediate_length_exact":False})
        missing=base.replace("\n","")
        self.assertEqual(fixture.classify_fixture_readback(missing),{**expected,"input_immediate_length_exact":False,
                         "input_immediate_lf_count_exact":False,"input_immediate_crlf_to_lf_matches":False})
        changed=base.replace("alpha","omega")
        self.assertEqual(fixture.classify_fixture_readback(changed),{**expected,"input_immediate_crlf_to_lf_matches":False})
        for invalid in (None,True,[],{},b"raw-secret","x"*8193):
            self.assertEqual(fixture.classify_fixture_readback(invalid),{name:False for name in expected})
        source="a"*40;package="b"*64;exe="c"*64
        value={"source_commit":source,"status":"passed","stage":"complete","flags":{k:True for k in FLAGS},
               "counts":dict(COUNTS),"deb_sha256":package,"installed_exe_sha256":exe,"input_preflight":"parallel-ready","final_observation":fixture.final_observation("completed",1,1,1,"textarea",True,fixture.FINAL)}
        value["flags"].update(fixture.classify_fixture_readback(crlf))
        value["flags"]["input_immediate_value_exact"]=False
        self.assertFalse(project(value,source,package,exe,0)["passed"])
        self.assertIs(project(value,source,package,exe,1)["flags"]["input_immediate_crlf_to_lf_matches"],True)
        self.assertNotIn(crlf,json.dumps(project(value,source,package,exe,1)))

    def test_final_observation_closed_identity_and_no_hidden_or_normalized_success(self):
        good=fixture.final_observation("completed",1,1,1,"textarea",True,fixture.FINAL)
        self.assertEqual(typed_final_observation(good),good)
        self.assertTrue(positive_final_observation(good))
        cases=[
            fixture.final_observation("missing",0,0,0,None,None,None),
            fixture.final_observation("completed",1,1,0,None,None,None,False),
            fixture.final_observation("completed",1,1,1,None,None,None,False),
            fixture.final_observation("completed",2,1,1,"textarea",True,fixture.FINAL),
            fixture.final_observation("completed",2,2,1,None,None,None),
            fixture.final_observation("completed",1,1,1,"textarea",False,fixture.FINAL),
            fixture.final_observation("completed",1,1,1,"other",True,fixture.FINAL),
            fixture.final_observation("completed",1,1,1,"textarea",True,fixture.FINAL.replace("\n","\r\n")),
            fixture.final_observation("completed",1,1,1,"textarea",True,"raw-secret"),
            fixture.final_observation("completed",1,1,1,"textarea",True,"x"*8193),
            fixture.final_observation("completed",1,1,1,"textarea",True,None),
        ]
        for bad in cases:
            self.assertIsNotNone(typed_final_observation(bad))
            self.assertFalse(positive_final_observation(bad))
            self.assertNotIn("raw-secret",json.dumps(bad))
        source="a"*40;package="b"*64;exe="c"*64
        value={"source_commit":source,"status":"passed","stage":"complete","flags":{k:True for k in FLAGS},
               "counts":dict(COUNTS),"deb_sha256":package,"installed_exe_sha256":exe,"input_preflight":"parallel-ready","final_observation":good}
        self.assertTrue(project(value,source,package,exe,0)["passed"])
        for bad in cases:
            result=project({**value,"final_observation":bad},source,package,exe,0)
            self.assertFalse(result["passed"])
            self.assertEqual(result["final_observation"],bad)
        for key,bad in (("status","raw-secret"),("all_final_fields","zero"),("text_fields","multiple"),
                        ("value_kind","not-observed"),("value_read",False),("length_exact",False),("lf_count_exact","raw-secret"),("extra","raw-secret")):
            result=project({**value,"final_observation":{**good,key:bad}},source,package,exe,0)
            self.assertFalse(result["passed"]);self.assertNotIn("final_observation",result)
            self.assertNotIn("raw-secret",json.dumps(result))
        partial=fixture.final_observation("waiting",1,1,1,None,None,None,False)
        self.assertIs(typed_final_observation(partial)["value_read"],False)
        self.assertFalse(positive_final_observation(partial))
        contradictory={**partial,"value_read":True}
        self.assertIsNone(typed_final_observation(contradictory))
        for label,status in fixture.FINAL_STATUS_LABELS.items():
            self.assertEqual(fixture.final_status_kind(1,True,label,label),status)
        self.assertEqual(fixture.final_status_kind(0,False,None,None),"missing")
        self.assertEqual(fixture.final_status_kind(2,True,"raw-secret","raw-secret"),"multiple")
        self.assertEqual(fixture.final_status_kind(1,False,None,None),"hidden")
        self.assertEqual(fixture.final_status_kind(1,True,"raw-secret","raw-secret"),"other")
        self.assertEqual(fixture.final_status_kind(1,True,"Workflow completed.","different"),"other")

    def test_direct_final_native_getters_have_immediate_owned_visible_rechecks(self):
        source=Path(__file__).with_name("linux-parallel-authoring-native.py").read_text("utf-8")
        main=next(n for n in ast.parse(source).body if isinstance(n,ast.FunctionDef) and n.name=="main")
        owned=next(n for n in main.body if isinstance(n,ast.FunctionDef) and n.name=="require_final_owned")
        expected=lambda n: isinstance(n,ast.Expr) and ast.unparse(n.value)=="require_final_owned(final)"
        # Both exact existing getters have their own immediately preceding
        # one-shot owner/identity/visibility check in the same AST body.
        getters={"read_only = final.get_property('readOnly')","actual = field_value(final)"}
        found=set()
        for node in ast.walk(main):
            body=getattr(node,"body",None)
            if not isinstance(body,list):continue
            for i,expr in enumerate(body):
                if not isinstance(expr,ast.Assign):continue
                expr_text=ast.unparse(expr)
                if expr_text in getters:
                    self.assertGreater(i,0);self.assertTrue(expected(body[i-1]));found.add(expr_text)
        self.assertEqual(found,getters)
        self.assertTrue(any(isinstance(n,ast.Expr) and ast.unparse(n.value)=="require(final.is_displayed())" for n in owned.body))

    def test_strict_json_and_case_counts(self):
        with self.assertRaises(ValueError):strict_json(b'{"a":1,"a":1}')
        with self.assertRaises(ValueError):strict_json(b'{"a":NaN}')
        self.assertFalse(identical({"a":True},{"a":1}))
        decisions=[choice for _,choices,_,_ in fixture.CASES for _,choice in choices]
        self.assertEqual((decisions.count("Allow once"),decisions.count("Deny"),decisions.count("Stop workflow")),(7,3,1))
        self.assertEqual(fixture.expected_observer(2),{key:COUNTS[key] for key in fixture.OBSERVATIONS})

    def test_saved_inert_graph(self):
        pair_id="node_11111111-2222-4333-8444-555555555555"
        graph={"version":3,"format":"bounded-parallel-text-pair","nodes":[
            {**fixture.ROOT_NODE,"position":{"x":250,"y":50}},
            {"id":pair_id,"type":"Parallel","position":{"x":250,"y":190},
             "data":{"label":"New Parallel","parallelPair":copy.deepcopy(fixture.PAIR)}},
        ],"edges":[{"id":"edge_1","source":"1","target":pair_id,"sourceHandle":None,"targetHandle":None,"animated":False}]}
        self.assertTrue(fixture.saved_graph(json.dumps(graph),pair_id))
        bad=copy.deepcopy(graph);bad["nodes"][1]["data"]["result"]=fixture.FINAL
        with self.assertRaises(RuntimeError):fixture.saved_graph(json.dumps(bad),pair_id)
        bad=copy.deepcopy(graph);bad["nodes"][1]["data"]["parallelPair"]["join"]="changed"
        with self.assertRaises(RuntimeError):fixture.saved_graph(json.dumps(bad),pair_id)
        with self.assertRaises(RuntimeError):fixture.saved_graph(json.dumps(graph),"node_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")
        bad=copy.deepcopy(graph);bad["edges"][0]["source"]="2"
        with self.assertRaises(RuntimeError):fixture.saved_graph(json.dumps(bad),pair_id)

    def test_compiled_worker_static_identity(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);assets=root/"dist/assets";assets.mkdir(parents=True)
            asset=assets/"parallelTextWorker-abc12345.js";asset.write_text("fixed test chunk")
            renderer=assets/"index-abc12345.js"
            for mode in ("module","classic",None):
                prefix="" if mode is None else 'type:"'+mode+'",'
                renderer.write_text('new Worker(new URL("/assets/'+asset.name+'",import.meta.url),{'+prefix+'name:"manus-parallel-first"});'
                                    'new Worker(new URL("/assets/'+asset.name+'",import.meta.url),{'+prefix+'name:"manus-parallel-second"});')
                expected="implicit-classic" if mode is None else "explicit-classic" if mode=="classic" else "module"
                self.assertEqual(fixture.compiled_worker(root)[:2],("/assets/"+asset.name,expected))
            renderer.write_text('new Worker(new URL("/other.js",import.meta.url),{name:"manus-parallel-first"});')
            with self.assertRaises(RuntimeError):fixture.compiled_worker(root)

if __name__=="__main__":unittest.main()
