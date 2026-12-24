"""Pure projection policy: synthetic metadata only; no actual app or model."""
import copy
import json
import unittest
from public_native_evidence import (MODEL, HTML_CASES, WINDOWS_CHECKS, VAULT_CHECKS, WORKFLOW,
    projected_model, valid_single, valid_html, valid_notes, valid_lookup, integer, NOTE_UI, LOOKUP_UI, HTML_UI)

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
           'manual_workflow':copy.deepcopy(WORKFLOW),'checks':['closing WebDriver terminated the installed Manus process']}
        self.assertTrue(valid_single('workflow',w,SOURCE,PACKAGE,EXE))
        for field,value in [('stopped_no_final',False),('stopped_no_final',1),('manual_workflow_runs',4.0),('exact_word_counts_verified',[6.0,9])]:
            bad=copy.deepcopy(w);bad['manual_workflow'][field]=value;self.assertFalse(valid_single('workflow',bad,SOURCE,PACKAGE,EXE))
        bad=copy.deepcopy(w);bad['manual_workflow']['verified_visible_approval_actions']['deny']=True
        self.assertFalse(valid_single('workflow',bad,SOURCE,PACKAGE,EXE))

if __name__=='__main__':unittest.main()
