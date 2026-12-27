"""Pure projection policy: synthetic metadata only; no actual app or model."""
import copy
import json
import unittest
from pathlib import Path
import re
import subprocess
from public_attachment_native_evidence import (MODEL, HTML_CASES, WINDOWS_CHECKS, VAULT_CHECKS, WORKFLOW, WORKFLOW_CHECKS,
    projected_model, valid_single, valid_html, valid_notes, valid_lookup, integer, NOTE_UI, LOOKUP_UI, HTML_UI, project_html_diagnostics, QWEN, valid_text, project_text_diagnostics, TEXT_UI, TEXT_CASES, TEXT_ALLOW, TEXT_REQUIRED_CHECKPOINTS)

SOURCE='a'*40
PACKAGE='b'*64
EXE='c'*64

def base():
    return {"source_commit":SOURCE,"status":"passed","stage":"native-close","deb_sha256":PACKAGE,
        "installed_exe_sha256":EXE,"provider":dict(MODEL),"selected_local_response_style":"Repeatable (temperature 0)",
        "completed_local_chat_requests":5,"checks":["closing the isolated session terminated the native application"]}


def html():
    r=base();r['selection_method']='standard WebDriver file input; not an OS file chooser'
    def row(proposals,reports,finals,categories):
        return {"requests":len(categories),"proposal_requests":proposals,"genuine_exact_proposals":1 if proposals else 0,
                "approved_exact_observations":reports,"generic_json_string_reports":reports,
                "genuine_exact_model_finals":finals,"reply_categories":categories,"violation_categories":[]}
    r['html_attachment_request_evidence']={"requests":5,"violation":False,"rejected_chats":0,"cases":{
        "deny-extract":row(1,0,0,["exact-proposal"]),"deny-transfer":row(1,0,0,["exact-proposal"]),
        "allow":row(1,1,1,["exact-proposal","exact-model-final"]),"after":row(0,0,1,["exact-model-final"])}}
    r['html_ui_evidence']={stage:{flag:True for flag in fields} for stage,fields in HTML_UI.items()}
    return r

def text_receipt():
    r=base();r["selection_method"]="standard WebDriver file input; not an OS file chooser"
    r["text_acceptance_limits"]={"wall_seconds":900,"admitted_chat_requests":20}
    def row(p,o,f,cats):
        return {"requests":len(cats),"proposal_requests":p,"genuine_exact_proposals":int(bool(p)),
                "approved_exact_observations":o,"generic_json_string_reports":o,"genuine_exact_model_finals":f,
                "reply_categories":cats,"violation_categories":[]}
    r["text_attachment_request_evidence"]={"requests":8,"violation":False,"rejected_chats":0,"cases":{
        "deny-read":row(1,0,0,["exact-proposal"]),
        **{stage:row(1,1,1,["exact-proposal","exact-model-final"]) for stage in TEXT_ALLOW},
        "after":row(0,0,1,["exact-model-final"])}}
    r["completed_local_chat_requests"]=8
    r["text_ui_evidence"]={stage:dict.fromkeys(flags,True) for stage,flags in TEXT_UI.items()}
    r["text_postfinal_checkpoints"]={stage:dict.fromkeys(flags,True) for stage,flags in TEXT_REQUIRED_CHECKPOINTS.items()}
    return r

class TextEvidence(unittest.TestCase):
    def test_audit_enum_projection_cannot_rescue_failed_visible_oracle_or_emit_unknown(self):
        from public_attachment_native_evidence import project_html_audit_enums
        pairs=[["tool_execution_end","success"],["tool_execution_start","info"],["tool_execution_end","failed"],["tool_execution_start","info"],["tool_execution_end","failed"],["tool_execution_start","info"]]
        diagnostic={"rendered":[["empty","empty"]]*6,"dom":pairs}
        self.assertEqual(project_html_audit_enums(diagnostic),{"present":True,"shape_valid":True,**diagnostic})
        for mutation in [None,{}, {"rendered":pairs[:5],"dom":pairs}, {"rendered":pairs+[["other","other"]],"dom":pairs}, {"rendered":[["SECRET_RAW","success"]]+pairs[1:],"dom":pairs},{"rendered":pairs,"dom":pairs,"extra":"SECRET_RAW"}]:
            projected=project_html_audit_enums(mutation);self.assertFalse(projected["shape_valid"]);self.assertNotIn("SECRET_RAW",json.dumps(projected));self.assertNotIn("rendered",projected)
        v=html();v["html_audit_enum_diagnostics"]=diagnostic
        self.assertTrue(projected_model("html",v,SOURCE,PACKAGE,EXE)["passed"])
        v["html_ui_evidence"]["allow"]["exact_three_starts_two_failed_one_successful_end"]=False
        out=projected_model("html",v,SOURCE,PACKAGE,EXE)
        self.assertFalse(out["passed"]);self.assertEqual(out["diagnostics"]["audit_enums"],{"present":True,"shape_valid":True,**diagnostic})

    def test_exact_six_suite_set_and_text_valid_oracle(self):
        self.assertEqual(tuple(QWEN),("core","team","notes","lookup","html","text"))
        r=text_receipt();self.assertTrue(valid_text(r));self.assertTrue(projected_model("text",r,SOURCE,PACKAGE,EXE)["passed"])
        self.assertFalse(projected_model("text",html(),SOURCE,PACKAGE,EXE)["passed"])
        self.assertFalse(projected_model("html",r,SOURCE,PACKAGE,EXE)["passed"])
        for stage in TEXT_UI:
            for key in TEXT_UI[stage]:
                for wrong in (1,False,None):
                    v=copy.deepcopy(r);v["text_ui_evidence"][stage][key]=wrong
                    self.assertFalse(valid_text(v),(stage,key,wrong))
        for stage in TEXT_REQUIRED_CHECKPOINTS:
            for key in TEXT_REQUIRED_CHECKPOINTS[stage]:
                v=copy.deepcopy(r);del v["text_postfinal_checkpoints"][stage][key]
                self.assertFalse(valid_text(v),(stage,key))
                v=copy.deepcopy(r);v["text_postfinal_checkpoints"][stage][key]=1
                self.assertFalse(valid_text(v),(stage,key))
        for stage,field,value in (("deny-read","approved_exact_observations",1),("allow-whitespace","genuine_exact_model_finals",0),
            ("allow-lines","generic_json_string_reports",True),("allow-unicode","approved_exact_observations",1.0),
            ("after","proposal_requests",1),("after","genuine_exact_model_finals",False),
            ("allow-lines","reply_categories",["exact-model-final","exact-proposal"]),
            ("allow-lines","violation_categories",["unknown"]),("allow-lines","reply_categories",["exact-proposal","pending"])):
            v=copy.deepcopy(r);v["text_attachment_request_evidence"]["cases"][stage][field]=value
            self.assertFalse(valid_text(v),(stage,field,value))
        for key,value in (("source_commit","d"*40),("status","failed"),("installed_exe_sha256","e"*64)):
            v=copy.deepcopy(r);v[key]=value
            self.assertFalse(projected_model("text",v,SOURCE,PACKAGE,EXE)["passed"])
        v=copy.deepcopy(r);v["text_acceptance_limits"]["wall_seconds"]=901;self.assertFalse(valid_text(v))
        v=copy.deepcopy(r);v["completed_local_chat_requests"]=7;self.assertFalse(valid_text(v))
        v=copy.deepcopy(r);v["text_attachment_request_evidence"]["leaked_private_field"]=True;self.assertFalse(valid_text(v))

    def test_only_bounded_exact_final_after_one_genuine_retry(self):
        r=text_receipt();wire=r["text_attachment_request_evidence"];row=wire["cases"]["allow-whitespace"]
        row.update(requests=3,approved_exact_observations=2,generic_json_string_reports=2,reply_categories=["exact-proposal","different-model-final","exact-model-final"])
        wire["requests"]+=1;r["completed_local_chat_requests"]+=1;self.assertTrue(valid_text(r))
        row["reply_categories"]=["exact-proposal","exact-model-final","different-model-final"];self.assertFalse(valid_text(r))
        row.update(requests=4,approved_exact_observations=3,generic_json_string_reports=3,reply_categories=["exact-proposal","different-model-final","different-model-final","exact-model-final"])
        wire["requests"]+=1;r["completed_local_chat_requests"]+=1;self.assertFalse(valid_text(r))

    def test_viewport_subpredicates_narrow_failure_without_relaxing_original_gate(self):
        from public_attachment_native_evidence import TEXT_ORDINARY_DIAGNOSTICS
        from linux_qwen_text import ORDINARY_FLAGS,ORDINARY_DIAGNOSTIC_FLAGS,ORDINARY_VIEWPORT_FLAGS
        self.assertEqual(set(ORDINARY_DIAGNOSTIC_FLAGS),TEXT_ORDINARY_DIAGNOSTICS)
        required=TEXT_REQUIRED_CHECKPOINTS["after"]
        self.assertTrue(set(ORDINARY_FLAGS)<=required)
        self.assertFalse(required&TEXT_ORDINARY_DIAGNOSTICS)
        for field in ORDINARY_VIEWPORT_FLAGS:
            v=text_receipt();v["text_postfinal_checkpoints"]["after"][field]=False
            projection=projected_model("text",v,SOURCE,PACKAGE,EXE)
            self.assertEqual(projection["passed"],field in TEXT_ORDINARY_DIAGNOSTICS)
            self.assertIn(field,projection["diagnostics"]["postfinal"]["after"]["false"])
            v["text_postfinal_checkpoints"]["after"]["ordinary-feed-viewport-hit"]=False
            self.assertFalse(projected_model("text",v,SOURCE,PACKAGE,EXE)["passed"])
            v["text_postfinal_checkpoints"]["after"][field]="NEVER_EMIT_RAW_VIEWPORT"
            self.assertNotIn("NEVER_EMIT_RAW_VIEWPORT",json.dumps(projected_model("text",v,SOURCE,PACKAGE,EXE)))
            self.assertFalse(valid_text(v))

    def test_failure_projection_is_only_fixed_text_metadata(self):
        r=text_receipt();marker="SYNTHETIC_PRIVATE_MUST_NOT_ENTER_PUBLIC_OUTPUT"
        r.update(status="failed",stage="text-allow-whitespace-exact-final",failure_type="RuntimeError")
        v=projected_model("text",r,SOURCE,PACKAGE,EXE);self.assertFalse(v["passed"])
        self.assertEqual(v["diagnostics"]["stage"],"text-allow-whitespace-exact-final")
        r.update(stage=marker,status=marker,failure_type=marker,raw=marker)
        r["text_ui_evidence"]["allow-lines"][marker]=marker
        r["text_postfinal_checkpoints"]["allow-lines"][marker]=True
        r["text_postfinal_checkpoints"]["allow-lines"]["literal-textcontent-exact"]=marker
        r["text_attachment_request_evidence"]["cases"]["allow-lines"]["reply_categories"]=[marker]
        r["text_attachment_request_evidence"]["cases"][marker]={"raw":marker}
        output=json.dumps(projected_model("text",r,SOURCE,PACKAGE,EXE))
        self.assertNotIn(marker,output);self.assertFalse(projected_model("text",r,SOURCE,PACKAGE,EXE)["passed"])
        self.assertIn("literal-textcontent-exact",project_text_diagnostics(r)["postfinal"]["allow-lines"]["invalid"])

class PublicEvidence(unittest.TestCase):
    def test_html_exact_success_and_required_actual_final(self):
        r=html();self.assertTrue(valid_html(r));self.assertTrue(projected_model('html',r,SOURCE,PACKAGE,EXE)['passed'])
        for mutation in ('wrong-final','missing-provenance','leak','wrong-schema','after-replay','deny-transfer','source','binary','failure'):
            v=copy.deepcopy(r);e=v['html_attachment_request_evidence'];a=e['cases']['allow']
            if mutation=='wrong-final':a['genuine_exact_model_finals']=0
            if mutation=='missing-provenance':v['html_ui_evidence']['allow']['exact_final_transcript']=False
            if mutation=='leak':e['violation']=True
            if mutation=='wrong-schema':a['generic_json_string_reports']=0
            if mutation=='after-replay':e['cases']['after']['approved_exact_observations']=1
            if mutation=='deny-transfer':e['cases']['deny-transfer']['approved_exact_observations']=1
            if mutation=='source':v['source_commit']='e'*40
            if mutation=='binary':v['installed_exe_sha256']='d'*64
            if mutation=='failure':v['status']='failed'
            with self.subTest(mutation=mutation):self.assertFalse(projected_model('html',v,SOURCE,PACKAGE,EXE)['passed'])

    def test_exact_keys_and_no_numeric_coercion_or_fabricated_totals(self):
        r=html()
        for case,field,value in [('allow','generic_json_string_reports',True),('allow','generic_json_string_reports',1.0),
                                 ('allow','requests',True),('deny-extract','approved_exact_observations',False),
                                 ('after','violation_categories',['unexpected']),('after','reply_categories',['pending']),
                                 ('allow','proposal_requests',2),('allow','genuine_exact_model_finals',True)]:
            v=copy.deepcopy(r);v['html_attachment_request_evidence']['cases'][case][field]=value
            self.assertFalse(valid_html(v),(case,field))
        for case,flag in [('allow','scope_released'),('deny-extract','fixture_bytes_and_path_verified'),('after','queue_binding_verified')]:
            v=copy.deepcopy(r);del v['html_ui_evidence'][case][flag];v['html_ui_evidence'][case]['made_up_flag']=True
            self.assertFalse(valid_html(v))
        v=copy.deepcopy(r);v['html_attachment_request_evidence']['cases']['allow']['unexpected']=True
        self.assertFalse(valid_html(v))
        v=copy.deepcopy(r);v['html_attachment_request_evidence']['requests']=4;v['completed_local_chat_requests']=4
        self.assertFalse(valid_html(v))
        # Legitimate bounded retry categories/counts continue to succeed.
        v=copy.deepcopy(r);row=v['html_attachment_request_evidence']['cases']['allow'];row['requests']=3;row['approved_exact_observations']=2;row['generic_json_string_reports']=2
        row['reply_categories']=['exact-proposal','different-model-final','exact-model-final'];v['completed_local_chat_requests']=6;v['html_attachment_request_evidence']['requests']=6
        self.assertTrue(valid_html(v))

    def test_note_and_lookup_exact_named_ui_flags_and_typed_counts(self):
        common={"violation":False,"rejected_chats":0,"deny_has_bound_reference":True,"allow_has_bound_reference":True,
                "distinct_task_references":True,"no_note_replay":True,"deny_requests":1,"allow_requests":2,"after_requests":1,"requests":4}
        note=base();note['completed_local_chat_requests']=4;note['note_stage']='native-note-complete';note['note_ui_evidence']={k:True for k in NOTE_UI}
        note['note_request_evidence']={**common,"approved_exact_note_observation":True,"no_preapproval_private_note":True,"generic_report_requests":1}
        note['note_answer_evidence']={k:{"answer_exact":True,"rendered_exact":True,"rendered_matches_reply":True} for k in ('allow','after')}
        lookup=base();lookup['completed_local_chat_requests']=3;lookup['lookup_stage']='native-local-lookup-complete';lookup['result_kind']='app-verified-local-lookup-not-model-report';lookup['lookup_ui_evidence']={k:True for k in LOOKUP_UI}
        lookup['local_lookup_request_evidence']={**common,"allow_requests":1,"requests":3,"post_approval_requests":0,"model_report_claimed":False,"no_note_data_on_wire":True}
        for v,check,ui,evidence in [(note,valid_notes,'note_ui_evidence','note_request_evidence'),(lookup,valid_lookup,'lookup_ui_evidence','local_lookup_request_evidence')]:
            self.assertTrue(check(v))
            for modification in ('fake-ui-key','extra-key','boolean-count','float-count','wrong-totals'):
                m=copy.deepcopy(v)
                if modification=='fake-ui-key':del m[ui][next(iter(m[ui]))];m[ui]['made_up_flag']=True
                if modification=='extra-key':m[ui]['made_up_flag']=True
                if modification=='boolean-count':m[evidence]['deny_requests']=True
                if modification=='float-count':m[evidence]['deny_requests']=1.0
                if modification=='wrong-totals':m[evidence]['requests']+=1
                self.assertFalse(check(m),modification)

    def test_note_diagnostics_are_bounded_and_never_rescue_or_leak(self):
        from public_attachment_native_evidence import project_note_diagnostics
        v=base();v["status"]="failed";v["stage"]="note-allow";v["note_stage"]="allow-exact-note-and-recipient"
        v["failure_type"]="TimeoutException";v["note_ui_evidence"]={"allow_note_modal":True,"allow_scope_released":False}
        v["note_request_evidence"]={"requests":3,"deny_requests":1,"allow_requests":2,"after_requests":0,"rejected_chats":0,
            "generic_report_requests":1,"violation":False,"approved_exact_note_observation":True,
            "report_reply_categories":["different-model-digits"],
            "followup_request_classifications":[{"kind":"rejected","violation_reasons":["title_present"]}]}
        v["note_answer_evidence"]={"allow":{"category":"different-digits","answer_exact":False,
            "expected_token_count":0,"numeric_token_count":1}}
        out=projected_model("notes",v,SOURCE,PACKAGE,EXE);self.assertFalse(out["passed"])
        d=out["diagnostics"];self.assertEqual(d["stage"],"allow-exact-note-and-recipient")
        self.assertEqual(d["outer_stage"],"note-allow");self.assertEqual(d["failure_type"],"TimeoutException")
        self.assertIn("allow_note_modal",d["ui"]["true"]);self.assertIn("allow_scope_released",d["ui"]["false"])
        self.assertIn("deny_scope_released",d["ui"]["missing"])
        self.assertEqual(d["wire"]["counts"]["allow_requests"],2);self.assertIn("approved_exact_note_observation",d["wire"]["flags"]["true"])
        self.assertEqual(d["wire"]["report_replies"],["different-model-digits"])
        self.assertEqual(d["wire"]["followup"],[{"kind":"rejected","violation_reasons":["title_present"]}])
        self.assertEqual(d["answers"]["allow"]["category"],"different-digits")
        self.assertIn("answer_exact",d["answers"]["allow"]["flags"]["false"])
        marker="SYNTHETIC_RAW_NOTE_CANARY"
        v["note_stage"]=marker;v["stage"]=marker;v["failure_type"]=marker;v["status"]=marker
        v["note_ui_evidence"][marker]=True;v["note_ui_evidence"]["allow_note_modal"]=marker
        v["note_request_evidence"]["requests"]=True;v["note_request_evidence"]["allow_requests"]=999
        v["note_request_evidence"]["report_reply_categories"]=[marker]
        v["note_request_evidence"]["followup_request_classifications"]=[{"kind":"rejected","violation_reasons":[marker]}]
        v["note_request_evidence"][marker]=marker;v["note_answer_evidence"][marker]={marker:marker}
        v["note_answer_evidence"]["allow"]["category"]=marker;v["note_answer_evidence"]["allow"]["answer_exact"]=marker
        v["note_answer_evidence"]["allow"]["numeric_token_count"]=999
        d=project_note_diagnostics(v);self.assertNotIn(marker,json.dumps(d));self.assertEqual(d["stage"],"unclassified")
        self.assertEqual(d["outer_stage"],"unclassified");self.assertTrue(d["ui"]["unexpected_shape"])
        self.assertIn("allow_note_modal",d["ui"]["invalid"]);self.assertTrue(d["wire"]["unexpected_shape"])
        self.assertNotIn("requests",d["wire"]["counts"]);self.assertNotIn("allow_requests",d["wire"]["counts"])
        self.assertNotIn("report_replies",d["wire"]);self.assertNotIn("followup",d["wire"])
        self.assertTrue(d["unexpected_answer_case"]);self.assertNotIn("numeric_token_count",d["answers"]["allow"]["counts"])
        self.assertFalse(projected_model("notes",v,SOURCE,PACKAGE,EXE)["passed"])

    def test_postfinal_diagnostic_stage_and_named_boolean_presence_only(self):
        r=html();r['status']='failed';r['stage']='html-allow-tool-trace-redaction';r['failure_type']='RuntimeError'
        r['html_postfinal_checkpoints']={'allow':{'agent-provenance-exact':True,'trace-order-exact':False,
            'tool-trace-redaction-exact':1},'after':{}}
        d=project_html_diagnostics(r)
        self.assertEqual(d['stage'],'html-allow-tool-trace-redaction');self.assertEqual(d['status'],'failed')
        self.assertEqual(d['failure_type'],'RuntimeError');self.assertIn('agent-provenance-exact',d['postfinal']['allow']['true'])
        self.assertIn('trace-order-exact',d['postfinal']['allow']['false']);self.assertIn('tool-trace-redaction-exact',d['postfinal']['allow']['invalid'])
        self.assertIn('audit-table-visible',d['postfinal']['allow']['missing']);self.assertIn('queue_binding_verified',d['ui']['allow']['true'])
        # Diagnostics cannot promote a semantic failure, and absence of the
        # optional diagnostic metadata cannot break an otherwise valid gate.
        self.assertFalse(projected_model('html',r,SOURCE,PACKAGE,EXE)['passed'])
        self.assertTrue(projected_model('html',html(),SOURCE,PACKAGE,EXE)['passed'])
        marker='SYNTHETIC_PRIVATE_NOT_IN_PUBLIC_LOG';r['stage']=marker;r['failure_type']=marker;r['status']=marker
        r['html_postfinal_checkpoints']['allow'][marker]=marker
        r['html_postfinal_checkpoints']['allow']['trace-order-exact']=marker
        r['html_ui_evidence']['allow'][marker]=True;r['html_ui_evidence'][marker]={marker:True}
        d=project_html_diagnostics(r);output=json.dumps(d)
        self.assertNotIn(marker,output);self.assertEqual(d['stage'],'unclassified');self.assertEqual(d['failure_type'],'unclassified')
        self.assertTrue(d['unexpected_case']);self.assertTrue(d['postfinal']['allow']['unexpected_shape'])
        self.assertIn('trace-order-exact',d['postfinal']['allow']['invalid']);self.assertTrue(d['ui']['allow']['unexpected_shape'])

    def test_projection_never_echoes_untrusted_receipt_values(self):
        marker='SYNTHETIC_RAW_NEVER_PUBLIC';r=html();r['failure_path']=marker;r['checks'].append(marker)
        r['html_attachment_request_evidence']['cases']['allow']['reply_categories']=[marker]
        r['html_attachment_request_evidence']['cases']['allow']['generic_json_string_reports']=marker
        output=json.dumps(projected_model('html',r,SOURCE,PACKAGE,EXE))
        self.assertNotIn(marker,output)
        self.assertFalse(projected_model('html',r,SOURCE,PACKAGE,EXE)['passed'])
        self.assertFalse(integer(True))

    def test_exact_windows_startup_and_vault_and_mac_not_launch(self):
        w={'source_commit':SOURCE,'status':'passed','installer_sha256':PACKAGE.upper(),'installer_exit_code':0,
           'installed_executable_sha256':EXE,'expected_nsis_executable_sha256':EXE,'standalone_executable_sha256':EXE,
           'passed':list(WINDOWS_CHECKS),'caption_targets':{k:{'Found':True} for k in ('Minimize','Maximize','Restore','Close','Close after setup')}}
        self.assertTrue(valid_single('windows-startup',w,SOURCE,PACKAGE,None));w['installed_executable_sha256']='f'*64
        self.assertFalse(valid_single('windows-startup',w,SOURCE,PACKAGE,None))
        v={'source_commit':SOURCE,'status':'passed','checks':list(VAULT_CHECKS),'cleanup':'slot-absent','failed_at':None}
        self.assertTrue(valid_single('vault',v,SOURCE,PACKAGE,None));v['cleanup']='could-not-confirm';self.assertFalse(valid_single('vault',v,SOURCE,PACKAGE,None))
        m={'source_commit':SOURCE,'status':'passed','stage':'complete','archive_sha256':PACKAGE,'executable_sha256':EXE,
           'architecture':'arm64','bundle_identity_verified':True,'configured_minimum':'11.0.0','plist_minimum':'11.0.0','macho_minimum':'11.0.0',
           'runtime_launch_verified':False,'notarization_verified':False}
        self.assertTrue(valid_single('mac-package',m,SOURCE,PACKAGE,None));m['runtime_launch_verified']=True;self.assertFalse(valid_single('mac-package',m,SOURCE,PACKAGE,None))

    def test_local_workflow_exact_manual_outcomes(self):
        w={'source_commit':SOURCE,'status':'passed','stage':'complete','deb_sha256':PACKAGE,'installed_exe_sha256':EXE,
           'method':'installed native GTK WebView; explicit local text workflow; no model or provider fixture',
           'manual_workflow':copy.deepcopy(WORKFLOW),'checks':list(WORKFLOW_CHECKS)}
        self.assertTrue(valid_single('workflow',w,SOURCE,PACKAGE,EXE))
        for field,value in [('stopped_no_final',False),('stopped_no_final',1),('manual_workflow_runs',4.0),('exact_word_counts_verified',[6.0,9])]:
            bad=copy.deepcopy(w);bad['manual_workflow'][field]=value;self.assertFalse(valid_single('workflow',bad,SOURCE,PACKAGE,EXE))
        bad=copy.deepcopy(w);bad['manual_workflow']['verified_visible_approval_actions']['deny']=True
        self.assertFalse(valid_single('workflow',bad,SOURCE,PACKAGE,EXE))
        # Every fixed stage, ordered and exact, with clean close exactly once.
        wrapper=(Path(__file__).resolve().parent/'linux-workflow-native.sh').read_text()
        query=re.search(r"jq -e --arg sha \"\$sha\" --arg deb \"\$deb_sha\" --arg exe \"\$exe_sha\" '(.+?)' \"\$report\" >/dev/null",wrapper,re.S)
        self.assertIsNotNone(query)
        def shell_accept(v):
            return subprocess.run(['jq','-e','--arg','sha',SOURCE,'--arg','deb',PACKAGE,'--arg','exe',EXE,query.group(1)],input=json.dumps(v),text=True,capture_output=True).returncode==0
        self.assertTrue(shell_accept(w))
        wrong_checks=[WORKFLOW_CHECKS[-1],{str(i):x for i,x in enumerate(WORKFLOW_CHECKS)},
            list(WORKFLOW_CHECKS)+[WORKFLOW_CHECKS[-1]],list(WORKFLOW_CHECKS[:-1]),
            list(WORKFLOW_CHECKS)+['extra'],[WORKFLOW_CHECKS[1],WORKFLOW_CHECKS[0],*WORKFLOW_CHECKS[2:]],
            [*WORKFLOW_CHECKS[:-1],True]]
        for check_list in wrong_checks:
            bad=copy.deepcopy(w);bad['checks']=check_list
            self.assertFalse(valid_single('workflow',bad,SOURCE,PACKAGE,EXE));self.assertFalse(shell_accept(bad))
        bad=copy.deepcopy(w);del bad['checks'];self.assertFalse(valid_single('workflow',bad,SOURCE,PACKAGE,EXE));self.assertFalse(shell_accept(bad))

if __name__=='__main__':unittest.main()
