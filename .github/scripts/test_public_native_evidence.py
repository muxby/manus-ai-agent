"""Pure projection policy: synthetic metadata only; no actual app or model."""
import copy
import json
import unittest
from pathlib import Path
import re
import subprocess
from public_native_evidence import (MODEL, QWEN, WINDOWS_CHECKS, VAULT_CHECKS, WORKFLOW, WORKFLOW_CHECKS,
    projected_model, valid_single, valid_core, valid_team, valid_notes, valid_lookup, integer, NOTE_UI, LOOKUP_UI)

SOURCE='a'*40
PACKAGE='b'*64
EXE='c'*64

def base():
    return {"source_commit":SOURCE,"status":"passed","stage":"native-close","deb_sha256":PACKAGE,
        "installed_exe_sha256":EXE,"provider":dict(MODEL),"selected_local_response_style":"Repeatable (temperature 0)",
        "completed_local_chat_requests":5,"checks":["closing the isolated session terminated the native application"]}


class PublicEvidence(unittest.TestCase):
    def test_exact_four_model_suite_set_and_core_team_gates(self):
        self.assertEqual(tuple(QWEN),('core','team','notes','lookup'))
        r=base();r['checks'] += ['real local inference produced visible correct answer 42',
            'one-time approval, exactly one real tool result 7, and visible model report of 7']
        r['deny_evidence']={k:True for k in ('input_fidelity','visible_input_matches_live_proposal','deny_click_completed','truthful_terminal_denial')}
        r['deny_evidence'].update(successful_tool_results=0,completed_local_chats_after_denial=0,chat_http_records_after_denial=0)
        self.assertTrue(valid_core(r));self.assertTrue(projected_model('core',r,SOURCE,PACKAGE,EXE)['passed'])
        for key,value in [('successful_tool_results',False),('truthful_terminal_denial',1),('completed_local_chats_after_denial',1)]:
            v=copy.deepcopy(r);v['deny_evidence'][key]=value;self.assertFalse(valid_core(v))
        t=base();t['cases']=[dict(case=case,status='passed',observed_chats=chats,observed_helper_completions=helpers,
             **{k:True for k in ('correct_input','text_only','no_tools_or_errors','expected_review_order','correct_answer','assistant_bubble_displayed','answer_visible')})
             for case,chats,helpers in [('solo',1,0),('review',3,1),('panel',4,2)]]
        self.assertTrue(valid_team(t));self.assertTrue(projected_model('team',t,SOURCE,PACKAGE,EXE)['passed'])
        for key,value in [('observed_helper_completions',True),('observed_chats',3),('correct_answer',False)]:
            v=copy.deepcopy(t);v['cases'][2][key]=value;self.assertFalse(valid_team(v))
        self.assertFalse(integer(True));self.assertFalse(integer(4.0))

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
        marker='SYNTHETIC_RAW_NEVER_PUBLIC';r=base();r['failure_path']=marker;r['checks'].append(marker)
        r['completed_local_chat_requests']=marker;r['unexpected_model_payload']=marker
        for suite in QWEN:
            output=json.dumps(projected_model(suite,r,SOURCE,PACKAGE,EXE));self.assertNotIn(marker,output)
            self.assertFalse(projected_model(suite,r,SOURCE,PACKAGE,EXE)['passed'])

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
