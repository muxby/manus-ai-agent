"""Pure fixture/typed policy tests; no app, provider, real data or runtime."""
import ast,copy,json,unittest
from pathlib import Path
from daily_qwen_evidence import cancel_trace,valid_suite,project_suite,MODEL,CANCEL_KEYS,TEAM_FLAGS

class Daily(unittest.TestCase):
    def test_cancel_only_exact_owned_terminal_no_execution(self):
        prompt="fixed synthetic task";text="one fixed phrase"
        events=[{"type":"tool_call","label":"Tool: Utility.wordCount","detail":json.dumps({"text":text}),"sessionId":"s"},
                {"type":"error","detail":"Agent was aborted by user.","sessionId":"s"}]
        msgs=[{"role":"user","taskId":"t","content":prompt}]
        queue=[{"id":"t","sessionId":"s","status":"cancelled","attempts":1}]
        self.assertTrue(cancel_trace(events,msgs,queue,prompt,text))
        for changed in (events+[{"type":"tool_result"}],events+[{"type":"final_answer"}],[{**events[0],"sessionId":"other"},events[1]],events[:1]):
            self.assertFalse(cancel_trace(changed,msgs,queue,prompt,text))
        for q in ([{**queue[0],"status":"failed"}],[{**queue[0],"id":"other"}],[{**queue[0],"attempts":True}]):
            self.assertFalse(cancel_trace(events,msgs,q,prompt,text))
        self.assertFalse(cancel_trace(events,msgs+[{"role":"assistant"}],queue,prompt,text))
    def root(self,n):
        return {"source_commit":"a"*40,"deb_sha256":"b"*64,"installed_exe_sha256":"c"*64,"status":"passed","stage":"native-close",
                "provider":MODEL,"selected_local_response_style":"Repeatable (temperature 0)","owner_verified":True,"cleanup_verified":True,
                "completed_local_chat_requests":n,"completed_http_chat_records":n,"checks":["closing the isolated session terminated the native application"]}
    def test_cancel_receipt_never_passes_on_extra_chats_or_missing_checks(self):
        value={**self.root(1),"cancel_evidence":{k:True for k in CANCEL_KEYS}}
        self.assertTrue(valid_suite("cancel",value,"a"*40,"b"*64,"c"*64))
        for k in CANCEL_KEYS:
            bad=copy.deepcopy(value);bad["cancel_evidence"][k]=False
            self.assertFalse(valid_suite("cancel",bad,"a"*40,"b"*64,"c"*64))
        for key in ("completed_local_chat_requests","completed_http_chat_records"):
            bad={**value,key:2}
            self.assertFalse(valid_suite("cancel",bad,"a"*40,"b"*64,"c"*64))
        value["raw"]="private-canary";value["stage"]="private-canary"
        self.assertNotIn("private-canary",json.dumps(project_suite("cancel",value,"a"*40,"b"*64,"c"*64)))
    def test_exact_three_helper_cases(self):
        value={**self.root(8),"cases":[{"case":name,"status":"passed","observed_chats":n,"observed_helper_completions":h,**{k:True for k in TEAM_FLAGS}} for name,n,h in (("solo",1,0),("review",3,1),("panel",4,2))]}
        self.assertTrue(valid_suite("team",value,"a"*40,"b"*64,"c"*64))
        value["cases"][2]["observed_helper_completions"]=1
        self.assertFalse(valid_suite("team",value,"a"*40,"b"*64,"c"*64))
    def test_fixture_no_hidden_model_or_directory_setup(self):
        source=Path(__file__).with_name("linux-daily-qwen-native.py").read_text();ast.parse(source)
        self.assertIn("if suite not in (\"core\", \"team\", \"cancel\")",source)
        self.assertIn('action(baseline,False,stop_text,stop=True)',source)
        self.assertIn('current,again=first_matching_proposal()',source)
        self.assertIn('previews[0].is_displayed() and hit(previews[0])',source)
        self.assertIn('shown = json.loads(previews[0].text)',source)
        self.assertNotIn('previews[0].get_attribute("textContent")',source)
        self.assertIn('driver.session_id==session',source)
        self.assertIn('foreground()==(pid,birth)',source)
        for forbidden in ('localStorage.setItem','dispatchEvent','run_text_smoke','run_html_smoke','selectWorkspace','webkitdirectory'):
            self.assertNotIn(forbidden,source)
if __name__=="__main__":unittest.main()
