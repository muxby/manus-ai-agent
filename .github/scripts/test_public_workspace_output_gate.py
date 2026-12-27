"""Pure closed-scope, evidence and source-order oracles; no live application/service."""
import ast
import datetime
import tempfile
import sys
import copy
import ctypes
import errno
import hashlib
import importlib.util
import io
import os
import stat
import re
import unittest
from pathlib import Path
from unittest.mock import Mock,patch
from types import SimpleNamespace
import public_workspace_output_scope as scope
import public_workspace_output_evidence as evidence

ROOT=Path(__file__).resolve().parents[2]
HEAD="a"*40
DEB="b"*64
EXE="c"*64
CANARY="private-synthetic-value-never-printed"

def event():
    repo={"id":scope.REPO_ID,"full_name":scope.REPO,"private":False,"owner":{"login":scope.OWNER}}
    return {"action":"opened","sender":{"login":scope.OWNER},"repository":copy.deepcopy(repo),"pull_request":{
        "number":117,"draft":True,"state":"open","user":{"login":scope.OWNER},
        "head":{"ref":scope.BRANCH,"sha":HEAD,"repo":copy.deepcopy(repo)},
        "base":{"ref":"main","sha":scope.BASE_SHA,"repo":copy.deepcopy(repo)},
    }}

def env():
    return {"GITHUB_ACTIONS":"true","RUNNER_ENVIRONMENT":"github-hosted","RUNNER_OS":"Linux",
        "GITHUB_EVENT_NAME":"pull_request","GITHUB_REPOSITORY":scope.REPO,
        "MANUS_PUBLIC_OPEN_VERIFIED_SHA":HEAD,"MANUS_PUBLIC_OPEN_VERIFIED_PR":"117"}

def change(value,path,replacement):
    out=copy.deepcopy(value);p=out
    keys=path.split(".")
    for k in keys[:-1]:p=p[k]
    p[keys[-1]]=replacement
    return out

def baseline_receipt():
    drain={key:True for key in evidence.DRAIN_TRUE}
    drain.update(worker_total=20,worker_started=20,worker_completed=20,worker_joined=20,
                 active_workers=0,fixture_chat_requests=13,fixture_observations=2,invalid_or_late_requests=0)
    return {"source_commit":HEAD,"status":"passed","stage":"complete","package_sha256":DEB,
            "installed_exe_sha256":EXE,"checks":{key:True for key in evidence.FLAGS},
            "drain":drain,"fixture_cases":7,"observations":2,
            "location_activation":{"first_picker":False,"reload_picker":False,"count":0,"compatible_gtk_provenance_verified":False}}

class ClosedScope(unittest.TestCase):
    def test_exact_owned_open_scope_and_receipt(self):
        self.assertTrue(scope.exact_public_open(event(),HEAD,117))
        self.assertTrue(scope.verify_environment(event(),HEAD,env()))
    def test_owner_branch_base_and_type_substitutions_fail(self):
        for path,value in (
            ("action","synchronize"),("action","reopened"),("action","OPENED"),
            ("repository.id",str(scope.REPO_ID)),("repository.id",True),("repository.id",scope.REPO_ID+1),
            ("repository.private",True),("repository.private",0),("repository.owner.login","other"),
            ("sender.login","Muxby"),("pull_request.user.login","other"),("pull_request.number",True),
            ("pull_request.number","117"),("pull_request.draft",1),("pull_request.draft",False),
            ("pull_request.state","closed"),("pull_request.head.ref",scope.BRANCH.upper()),
            ("pull_request.head.ref",scope.BRANCH+"-copy"),("pull_request.head.ref","manus-native-linux-six-c91a344f-20261226"),
            ("pull_request.head.ref","manus-native-linux-workspace-output-c91a344f-20261226"),
            ("pull_request.head.ref","manus-native-linux-workspace-output-diag-c91a344f-20261226"),
            ("pull_request.head.sha","f"*40),("pull_request.base.ref","other"),
            ("pull_request.base.sha","f"*40),("pull_request.head.repo.full_name","fork/repo"),
            ("pull_request.head.repo.private",True),("pull_request.base.repo.id",scope.REPO_ID+1),
            ("pull_request.base.repo.owner.login","other"),
        ):
            with self.subTest(field=path):self.assertFalse(scope.exact_public_open(change(event(),path,value),HEAD,117))
    def test_environment_exact_hosted_linux_only(self):
        for key,value in (("GITHUB_ACTIONS","false"),("RUNNER_ENVIRONMENT","self-hosted"),
                          ("RUNNER_OS","Windows"),("RUNNER_OS","macOS"),("GITHUB_EVENT_NAME","workflow_dispatch"),
                          ("GITHUB_REPOSITORY","fork/repo"),("MANUS_PUBLIC_OPEN_VERIFIED_SHA","f"*40),
                          ("MANUS_PUBLIC_OPEN_VERIFIED_PR","0117"),("MANUS_PUBLIC_OPEN_VERIFIED_PR",117)):
            row=env();row[key]=value
            self.assertFalse(scope.verify_environment(event(),HEAD,row))
    def test_exact_one_parent_and_old_fixture_predecessor(self):
        raw=b"tree "+b"b"*40+b"\nparent "+scope.BASE_SHA.encode()+b"\nauthor synthetic\n\nmessage"
        self.assertTrue(scope.exact_base_parent(raw))
        for substitute in (raw.replace(scope.BASE_SHA.encode(),b"f"*40),
            raw.replace(b"\nauthor",b"\nparent "+b"f"*40+b"\nauthor"),raw.decode(),None):
            self.assertFalse(scope.exact_base_parent(substitute))
        self.assertEqual(scope.EXPECTED_MODIFIED_PATHS,{".github/scripts/workspace_native_cases.py":"850334ab617dbb6917452ff1b22999c4ed3eedf8"})
    def test_exact_one_modified_nine_added_delta(self):
        expected={path:"A" for path in scope.EXPECTED_ADDED_PATHS}|{path:"M" for path in scope.EXPECTED_MODIFIED_PATHS}
        self.assertEqual(len(expected),10)
        def wire(records):
            return b"".join(status.encode()+b"\0"+path.encode()+b"\0" for path,status in records.items())
        self.assertTrue(scope.exact_expected_delta(wire(expected)))
        for mutate in (dict(expected,**{".github/scripts/extra.py":"A"}),
                       dict(expected,**{".github/scripts/workspace_native_cases.py":"A"}),
                       dict(expected,**{".github/scripts/workspace_native_cases.py":"D"}),
                       {path:k for path,k in expected.items() if path!=scope.SELF_PATH}):
            self.assertFalse(scope.exact_expected_delta(wire(mutate)))
        self.assertFalse(scope.exact_expected_delta(wire(expected)+b"M\0.github/scripts/workspace_native_cases.py\0"))
        self.assertFalse(scope.exact_expected_delta(wire(expected)[:-1]))
    def test_inventory_pin_mutations_refused(self):
        values=scope.REVIEWED_SOURCE_OBJECTS.copy()
        self.assertTrue(scope.exact_reviewed_source(values.get))
        for key in (".github/scripts/workspace_native_cases.py",".github/scripts/workspace_native_dialog.py",
                    ".github/scripts/linux-workspace-output-fixture.py",".github/scripts/attachment_verbatim_normalize_build.py",
                    ".github/workflows/native-packages.yml","src","src-tauri","README.md","package-lock.json"):
            row=values|{key:"f"*40}
            self.assertFalse(scope.exact_reviewed_source(row.get))
    def test_guard_and_workflow_identity_and_raw_blob(self):
        raw=(ROOT/scope.SELF_PATH).read_bytes()
        oid=hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
        sha=hashlib.sha256(raw).hexdigest()
        workflow=(ROOT/scope.WORKFLOW_PATH).read_bytes()
        self.assertTrue(scope.canonical_workflow(workflow,oid.encode(),sha.encode()))
        for wrong in (workflow+b"\n# synthetic extra",workflow.replace(oid.encode(),b"f"*40,1),
                      workflow+sha.encode(),workflow+oid.encode()):
            self.assertFalse(scope.canonical_workflow(wrong,oid.encode(),sha.encode()))
        self.assertTrue(scope.raw_git_blob_matches(raw,oid))
        self.assertFalse(scope.raw_git_blob_matches(raw+b"\n",oid))
        self.assertFalse(scope.raw_git_blob_matches(raw.replace(b"\n",b"\r\n"),oid))
    def test_source_only_workflow_closed_no_legacy_or_outputs(self):
        workflow=(ROOT/scope.WORKFLOW_PATH).read_text()
        names=re.findall(r"(?m)^  ([a-zA-Z0-9_-]+):\n",workflow.split("\njobs:\n",1)[1])
        self.assertEqual(names,["scope","package","final-current"])
        self.assertIn("types: [opened]",workflow);self.assertIn("contents: none",workflow)
        self.assertEqual(workflow.count("runs-on: ubuntu-24.04"),3)
        self.assertEqual(workflow.count("scope.outputs.verified_sha == github.event.pull_request.head.sha"),2)
        for forbidden in ("workflow_dispatch:","pull_request_target:","synchronize]","windows-202","macos-",
                          "upload-artifact","download-artifact","actions/cache","linux-qwen-native.sh",
                          "linux-workspace-native.sh","linux-workspace-native.py","MANUS_NATIVE_QWEN",
                          "OLLAMA_HOST","github.event.repository.private == true"):
            self.assertNotIn(forbidden,workflow)
        runtime=(ROOT/".github/scripts/linux-workspace-output-fixture.sh").read_text()
        for mandatory in ("public_workspace_output_scope.py --verify","env -i HOME=","unshare --net",
                          "ip link set lo up","-nolisten tcp","dbus-run-session","timeout --signal=TERM",
                          "cmp \"$app\"","shutil.rmtree.avoids_symlink_attacks"):
            self.assertIn(mandatory,runtime)
        self.assertLess(runtime.index("--prepare-gtk-proof"),runtime.index("sudo unshare --net"))
        # Stronger than APT URL guessing: verify the exact cached signed
        # Ubuntu Release, the uncompressed index, and exact package SHA/size
        # before a single bounded fixed HTTPS fetch. No mirror transport retry.
        source=(ROOT/".github/scripts/linux-workspace-output-fixture.py").read_text()
        for marker in ('GTK_PACKAGE="libgtk-3-0t64:amd64"','"/usr/bin/gpgv"','GTK_KEYRING','"/usr/lib/apt/apt-helper"',
                       'signed_index_expectation(verified','signed_package_record(raw','trusted_package_metadata(version,env)',
                       '"/usr/bin/cmp",str(expected_path),str(path)','"/usr/bin/curl","--disable","--proto","=https"',
                       '"--noproxy","*","--max-redirs","0","--retry","0"','hashlib.sha256(raw).hexdigest()==digest'):
            self.assertIn(marker,source)
        self.assertEqual(source.count('"/usr/bin/curl"'),1)
        self.assertNotIn('0.2400.41',source+runtime)
        self.assertNotIn('AllowUnauthenticated=true',source+runtime)
        for forbidden in ("curl ","ollama-linux","killall","xdotool","linux-workspace-native.py","--global"):
            self.assertNotIn(forbidden,runtime)

class Evidence(unittest.TestCase):
    def test_strict_success_schema(self):
        self.assertTrue(evidence.valid_receipt(baseline_receipt(),0,HEAD,DEB,EXE))
    def test_denial_wrong_identity_count_and_type_cannot_pass(self):
        for path,value in (
            ("source_commit","f"*40),("package_sha256","f"*64),("installed_exe_sha256","f"*64),
            ("status","failed"),("stage","drain-owned-fixture"),("fixture_cases",True),("fixture_cases",8),
            ("observations",True),("observations",3),("location_activation.count",True),("location_activation.count",3),
            ("location_activation.first_picker",True),("checks.owned_app_exited",False),
            ("checks.owned_driver_exited",1),("checks.owned_descendants_reaped",False),("checks.private_subreaper_verified",False),("checks.reload_revoked_pending_consent_verified",False),
            ("drain.listener_closed",False),("drain.listener_backlog_empty",False),("drain.owned_app_exited",1),("drain.worker_joined",19),
            ("drain.active_workers",1),("drain.fixture_chat_requests",14),("drain.fixture_observations",3),("drain.invalid_or_late_requests",1),
            ("drain.worker_started",True),("drain.worker_total",129),
        ):
            with self.subTest(field=path):self.assertFalse(evidence.valid_receipt(change(baseline_receipt(),path,value),0,HEAD,DEB,EXE))
        for rc in (1,124,137,False,True,"0"):
            self.assertFalse(evidence.valid_receipt(baseline_receipt(),rc,HEAD,DEB,EXE))
    def test_missing_extra_raw_or_duplicate_field_refused(self):
        for group in (None,"checks","drain","location_activation"):
            value=baseline_receipt();target=value if group is None else value[group]
            target[CANARY]=CANARY
            self.assertFalse(evidence.valid_receipt(value,0,HEAD,DEB,EXE))
            value=baseline_receipt();target=value if group is None else value[group]
            del target[next(iter(target))]
            self.assertFalse(evidence.valid_receipt(value,0,HEAD,DEB,EXE))
        for raw in (b'{"status":"passed","status":"failed"}',b'{"raw":NaN}'):
            with self.assertRaises(ValueError):evidence.strict_load(raw)
    def test_failure_projection_never_echoes_canary_or_raw_fields(self):
        rejected=("unclassified","phase-entry","unclassified","cleanup-unverified")
        good={"source_commit":HEAD,"status":"failed","stage":"first-owned-folder-picker",
              "checkpoint":"picker-location-discovery","reason":"location-control-not-observed","cleanup":"not-certified"}
        self.assertEqual(evidence.failure_projection(good,HEAD),
                         ("first-owned-folder-picker","picker-location-discovery","location-control-not-observed","not-certified"))
        for label in evidence.PHASES-{"first-owned-folder-picker"}:
            record=dict(good,stage=label,checkpoint="phase-entry",reason="unclassified")
            self.assertEqual(evidence.failure_projection(record,HEAD),(label,"phase-entry","unclassified","not-certified"))
        for changed in (None,dict(good,raw=CANARY),dict(good,pid=42),dict(good,stage=CANARY),
                        dict(good,reason=CANARY),dict(good,reason="unknown"),dict(good,checkpoint=CANARY),
                        dict(good,cleanup=CANARY),dict(good,source_commit="f"*40),dict(good,status="passed"),
                        dict(good,checkpoint="pre-file-witness"),dict(good,stage="in-app-deny"),
                        dict(good,reason="fixture:ui-owner"),dict(good,cleanup=True)):
            self.assertEqual(evidence.failure_projection(changed,HEAD),rejected)
        for key in good:
            missing=good.copy();del missing[key]
            self.assertEqual(evidence.failure_projection(missing,HEAD),rejected)
        with self.assertRaises(ValueError):
            evidence.strict_load(b'{"reason":"unclassified","reason":"owned-cwd-mismatch"}')
    def test_optional_activation_receipt_exact_boolean_stage_count_proof(self):
        for first,reload in ((False,False),(True,False),(False,True),(True,True)):
            value=baseline_receipt();value["location_activation"]={"first_picker":first,"reload_picker":reload,
                "count":int(first)+int(reload),"compatible_gtk_provenance_verified":bool(first or reload)}
            self.assertTrue(evidence.valid_receipt(value,0,HEAD,DEB,EXE))
        for part in ({"first_picker":True,"reload_picker":False,"count":1,"compatible_gtk_provenance_verified":False},
                     {"first_picker":True,"reload_picker":True,"count":1,"compatible_gtk_provenance_verified":True},
                     {"first_picker":1,"reload_picker":False,"count":1,"compatible_gtk_provenance_verified":True}):
            self.assertFalse(evidence.valid_receipt(dict(baseline_receipt(),location_activation=part),0,HEAD,DEB,EXE))
    def test_independent_failure_vocab_exact_and_failure_never_passes(self):
        wrapper=load_wrapper()
        self.assertEqual(wrapper.FAILURE_REASONS,evidence.FAILURE_REASONS)
        self.assertEqual(wrapper.FAILURE_CHECKPOINTS,evidence.FAILURE_CHECKPOINTS)
        self.assertEqual(frozenset(wrapper.FIRST_PICKER_CORE_FAILURES)-{"unknown"},evidence.CORE_REASONS)
        self.assertEqual(frozenset(wrapper.FIRST_PICKER_CHECKPOINTS),evidence.CORE_CHECKPOINTS)
        for reason in evidence.CORE_REASONS:
            record={"source_commit":HEAD,"status":"failed","stage":"first-owned-folder-picker",
                    "checkpoint":"pre-file-witness","reason":reason,"cleanup":"cleanup-unverified"}
            self.assertEqual(evidence.failure_projection(record,HEAD),
                             ("first-owned-folder-picker","pre-file-witness",reason,"cleanup-unverified"))
            self.assertFalse(evidence.valid_receipt(record,0,HEAD,DEB,EXE))

def load_wrapper():
    path=ROOT/".github/scripts/linux-workspace-output-fixture.py"
    spec=importlib.util.spec_from_file_location("closed_fixture_wrapper_policy",path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module

class WrapperSource(unittest.TestCase):
    def test_window_probe_exact_owner_title_foreground_viewability(self):
        wrapper=load_wrapper()
        title="Choose a folder for new Manus text files"
        tree='  0x123 "'+title+'": ()  640x480\n'
        def results(*args):
            if args==("xwininfo","-root","-tree"):return tree
            if args==("xprop","-id","0x123","_NET_WM_PID"):return "_NET_WM_PID(CARDINAL) = 42\n"
            if args==("xwininfo","-id","0x123"):return "Map State: IsViewable"
            if args==("xprop","-root","_NET_ACTIVE_WINDOW"):return "window id # 0x123"
            raise AssertionError("unexpected probe")
        with patch.object(wrapper,"command",side_effect=results):
            self.assertEqual(wrapper.exact_window(title,42),("0x123",42))
            with self.assertRaises(RuntimeError):wrapper.exact_window(title,43)
            self.assertIsNone(wrapper.exact_window(title+" suffix",42))
        for changed,answer,want_error in (
            (("xwininfo","-root","-tree"),tree+tree,True),
            (("xprop","-id","0x123","_NET_WM_PID"),"owner not known",True),
            (("xwininfo","-id","0x123"),"Map State: IsUnMapped",False),
            (("xprop","-root","_NET_ACTIVE_WINDOW"),"window id # 0x456",False),
        ):
            def substitute(*args):return answer if args==changed else results(*args)
            with patch.object(wrapper,"command",side_effect=substitute):
                if want_error:
                    with self.assertRaises(RuntimeError):wrapper.exact_window(title,42)
                else:
                    self.assertIsNone(wrapper.exact_window(title,42))
    def test_owned_process_ancestry_and_original_pid_lifetime_pure(self):
        wrapper=load_wrapper();uid=wrapper.os.getuid()
        baseline={42:(21,10,uid),21:(5,8,uid),5:(1,4,uid)}
        with patch.object(wrapper,"process_record",side_effect=baseline.get):
            self.assertTrue(wrapper.descendant(42,5))
            self.assertFalse(wrapper.descendant(42,9))
        for bad in ({42:(21,10,uid),21:(42,8,uid)},
                    {42:(21,10,uid+1),21:(5,8,uid)},
                    {42:(21,10,uid)}):
            with patch.object(wrapper,"process_record",side_effect=bad.get):
                self.assertFalse(wrapper.descendant(42,5))
        owned=wrapper.OwnedApp.__new__(wrapper.OwnedApp);owned.pid=42;owned.start=10
        for value,expected in ((None,True),((21,11,uid),True),((21,10,uid),False)):
            with patch.object(wrapper,"process_record",return_value=value):
                self.assertIs(owned.exited(),expected)
    def test_complete_children_fail_closed_instead_of_truncating(self):
        wrapper=load_wrapper()
        dialog=wrapper.StrictOwnedGtkDialogs.__new__(wrapper.StrictOwnedGtkDialogs)
        node=Mock();node.get_child_count.return_value=129
        with self.assertRaises(wrapper.NativeDialogError):dialog.children(node)
        node.get_child_at_index.assert_not_called()
        node=Mock();children=[object() for _ in range(128)]
        node.get_child_count.return_value=128;node.get_child_at_index.side_effect=children.__getitem__
        self.assertEqual(dialog.children(node),children)
        for counts,returned in (([1,2],[object()]),([1,1,1],[None]),
                                ([2,2,2],[children[0],children[0]]),
                                ([1,1,1],[children[0],children[1]])):
            node=Mock();node.get_child_count.side_effect=counts
            node.get_child_at_index.side_effect=returned
            with self.assertRaises(wrapper.NativeDialogError):dialog.children(node)
    def test_unique_exact_current_owned_control_and_state(self):
        wrapper=load_wrapper()
        dialog=wrapper.StrictOwnedGtkDialogs.__new__(wrapper.StrictOwnedGtkDialogs);dialog.pid=42
        dialog.at=SimpleNamespace(StateType=SimpleNamespace(ENABLED="enabled",SENSITIVE="sensitive"))
        dialog.visible=Mock(return_value=True);dialog.verified_picker=Mock(return_value=object())
        first=Mock();first.get_process_id.return_value=42;first.get_state_set.return_value.contains.return_value=True
        other=Mock();other.get_process_id.return_value=42;other.get_state_set.return_value.contains.return_value=True
        self.assertIs(dialog.exact_control([first],first),first)
        self.assertIsNone(dialog.exact_control([],allow_wait=True))
        for matches,expected in (([first,other],first),([other],first),([],first)):
            with self.assertRaises(wrapper.NativeDialogError):dialog.exact_control(matches,expected,True)
        first.get_process_id.return_value=43
        with self.assertRaises(wrapper.NativeDialogError) as caught:dialog.exact_control([first],first)
        self.assertEqual(caught.exception.category,"owned-output-picker-control-owner-changed")
        first.get_process_id.return_value=42;first.get_state_set.return_value.contains.return_value=False
        with self.assertRaises(wrapper.NativeDialogError) as caught:dialog.exact_control([first],first)
        self.assertEqual(caught.exception.category,"owned-output-picker-control-not-enabled")
        first.get_state_set.return_value.contains.return_value=True;dialog.visible.return_value=False
        with self.assertRaises(wrapper.NativeDialogError) as caught:dialog.exact_control([first],first)
        self.assertEqual(caught.exception.category,"owned-output-picker-control-not-visible")
    def test_label_relations_complete_and_owned(self):
        wrapper=load_wrapper()
        dialog=wrapper.StrictOwnedGtkDialogs.__new__(wrapper.StrictOwnedGtkDialogs);dialog.pid=42
        dialog.at=SimpleNamespace(RelationType=SimpleNamespace(LABELLED_BY=1))
        node=Mock();node.get_name.return_value="";relation=Mock();relation.get_relation_type.return_value=1
        node.get_relation_set.return_value=[relation];relation.get_n_targets.return_value=5
        with self.assertRaises(wrapper.NativeDialogError):dialog.named_location_entry(node)
        relation.get_target.assert_not_called()
        relation.get_n_targets.return_value=1;label=Mock();label.get_process_id.return_value=43
        label.get_name.return_value="Location:";relation.get_target.return_value=label
        with self.assertRaises(wrapper.NativeDialogError):dialog.named_location_entry(node)
        label.get_process_id.return_value=42
        self.assertTrue(dialog.named_location_entry(node))
    def test_picker_stable_handle_and_actual_owned_app_cwd(self):
        wrapper=load_wrapper()
        dialog=wrapper.StrictOwnedGtkDialogs.__new__(wrapper.StrictOwnedGtkDialogs)
        dialog.pid=42;dialog.owner=Mock();dialog.picker_handle="0x123"
        with patch.object(wrapper,"exact_window",return_value=("0x123",42)):
            self.assertEqual(dialog.current_picker(),("0x123",42))
        for found in (None,("0x456",42),("0x123",43)):
            with patch.object(wrapper,"exact_window",return_value=found):
                with self.assertRaises(wrapper.NativeDialogError):dialog.current_picker()
        app=wrapper.OwnedApp.__new__(wrapper.OwnedApp);app.pid=42;app.start=123
        app.binary=Path("/usr/bin/manus-tauri");app.home=Path("/synthetic-private-home")
        def resolved(p,strict=False):
            self.assertTrue(strict)
            return app.binary if str(p)=="/proc/42/exe" else app.home if str(p)=="/proc/42/cwd" else p
        with patch.object(wrapper,"process_record",return_value=(21,123,wrapper.os.getuid())), patch.object(wrapper.Path,"resolve",autospec=True,side_effect=resolved):
            app.verify()
        def wrong_cwd(p,strict=False):
            return Path("/other") if str(p)=="/proc/42/cwd" else resolved(p,strict)
        with patch.object(wrapper,"process_record",return_value=(21,123,wrapper.os.getuid())), patch.object(wrapper.Path,"resolve",autospec=True,side_effect=wrong_cwd):
            with self.assertRaises(wrapper.DiagnosticFailure) as caught:app.verify()
            self.assertEqual(caught.exception.reason,"owned-cwd-mismatch")
    def test_exact_picker_live_node_not_replaced(self):
        wrapper=load_wrapper()
        dialog=wrapper.StrictOwnedGtkDialogs.__new__(wrapper.StrictOwnedGtkDialogs)
        held=object();dialog.picker_node=held;dialog.current_picker=Mock(return_value=("0x123",42))
        with patch.object(wrapper.GtkDialogs,"dialog",return_value=held):
            self.assertIs(dialog.verified_picker(),held)
        for replacement in (None,object()):
            with patch.object(wrapper.GtkDialogs,"dialog",return_value=replacement):
                with self.assertRaises(wrapper.NativeDialogError):dialog.verified_picker()
        source=(ROOT/".github/scripts/linux-workspace-output-fixture.py").read_text()
        strict=source[source.index("class StrictOwnedGtkDialogs"):source.index("def wm_ready")]
        for forbidden in ("get_table_iface","get_selection_iface","add_row_selection","select_child","xdotool"):
            self.assertNotIn(forbidden,strict)
    def test_target_directory_identity_and_exact_entry_content_refuse_changes(self):
        wrapper=load_wrapper()
        dialog=wrapper.StrictOwnedGtkDialogs.__new__(wrapper.StrictOwnedGtkDialogs)
        dialog.picker_target=Path("/synthetic-private-home/manus-workspace-output-1")
        dialog.picker_target_identity=(10,20);dialog.target_identity=Mock(return_value=(10,20))
        entry=Mock();dialog.picker_entry=entry;dialog.verified_location=Mock(return_value=entry)
        entry.get_text_iface.return_value.get_text.return_value=str(dialog.picker_target)
        self.assertIs(dialog.verified_target_value(),entry)
        entry.get_text_iface.return_value.get_text.return_value="/wrong"
        with self.assertRaises(wrapper.NativeDialogError):dialog.verified_target_value()
        entry.get_text_iface.return_value.get_text.return_value=str(dialog.picker_target)
        dialog.target_identity.return_value=(10,21)
        with self.assertRaises(wrapper.NativeDialogError):dialog.verified_target_value()
    def test_every_picker_effect_fresh_owned_checks_and_no_basename_fallback(self):
        wrapper=load_wrapper();events=[]
        def bound_until(probe,category):
            got=probe()
            if not got:raise wrapper.NativeDialogError(category)
            return got
        dialog=wrapper.StrictOwnedGtkDialogs.__new__(wrapper.StrictOwnedGtkDialogs);dialog.pid=42
        dialog.owner=SimpleNamespace(home=Path("/synthetic-private-home"))
        dialog.at=SimpleNamespace(StateType=SimpleNamespace(FOCUSED="focused"))
        target=dialog.owner.home/"manus-workspace-output-1";state={"text":""}
        dialog.target_identity=Mock(return_value=(10,20))
        dialog.current_picker=Mock(side_effect=lambda: events.append("picker") or ("0x123",42))
        picker=object();entry=Mock();button=Mock()
        entry.get_state_set.return_value.contains.return_value=True
        entry.get_component_iface.return_value.grab_focus.side_effect=lambda:events.append("focus") or True
        def text_effect(value):
            events.append("text");state["text"]=value;return True
        entry.get_editable_text_iface.return_value.set_text_contents.side_effect=text_effect
        entry.get_text_iface.return_value.get_text.side_effect=lambda *_:state["text"]
        def location(expected=None,allow_wait=False):
            events.append("location-held" if expected is entry else "location-new");return entry
        def select(expected=None,allow_wait=False):
            events.append("select-held" if expected is button else "select-new");return button
        dialog.verified_location=Mock(side_effect=location);dialog.verified_select=Mock(side_effect=select)
        action=button.get_action_iface.return_value
        action.get_n_actions.return_value=1;action.get_action_name.return_value="activate"
        action.do_action.side_effect=lambda _:events.append("select-effect") or True
        with patch.object(wrapper.GtkDialogs,"dialog",return_value=picker),patch.object(wrapper,"exact_window",return_value=("0x123",42)),patch.object(wrapper,"until",side_effect=bound_until):
            dialog.pick(target)
        self.assertEqual(state["text"],str(target))
        for effect,previous in (("focus",["location-held","picker"]),("text",["location-held","picker"]),
                                ("select-effect",["picker","picker"])):
            at=events.index(effect)
            self.assertEqual(events[at-2:at],previous)
        self.assertEqual([x for x in events if x in {"focus","text","select-effect"}],["focus","text","select-effect"])
        at=events.index("select-effect");self.assertEqual(events[at-3:at],["select-held","picker","picker"])
        self.assertFalse(dialog.picking);self.assertIsNone(dialog.picker_target)
        events.clear();dialog.verified_location=Mock(return_value=None)
        dialog.optional_location=Mock(side_effect=wrapper.NativeDialogError("picker-show-location-provenance-unverified"))
        with patch.object(wrapper.GtkDialogs,"dialog",return_value=picker),patch.object(wrapper,"exact_window",return_value=("0x123",42)),patch.object(wrapper,"until",side_effect=bound_until):
            with self.assertRaises(wrapper.NativeDialogError):dialog.pick(target)
        self.assertNotIn("focus",events);self.assertNotIn("text",events);self.assertNotIn("select-effect",events)
        dialog.optional_location.assert_called_once_with()
        self.assertFalse(dialog.picking);self.assertIsNone(dialog.picker_target)
    def test_first_native_reason_is_captured_before_cleanup_and_no_raw_values(self):
        wrapper=load_wrapper();witness=wrapper.FailureWitness()
        witness.enter_phase("first-owned-folder-picker");witness.mark_core("native-picker-entry")
        witness.mark_native("picker-location-discovery");witness.observe("location-control-not-observed")
        primary=wrapper.NativeDialogError("owned-output-picker-entry-not-visible")
        witness.capture(primary)
        base={"source_commit":HEAD,"status":"failed","stage":"first-owned-folder-picker",
              "checkpoint":"picker-location-discovery","reason":"location-control-not-observed","cleanup":"not-certified"}
        self.assertEqual(witness.receipt(HEAD),base)
        witness.capture(primary)
        self.assertEqual(witness.receipt(HEAD),base)
        witness.capture(RuntimeError(CANARY))
        self.assertEqual(witness.receipt(HEAD),dict(base,cleanup="cleanup-unverified"))
        self.assertNotIn(CANARY,str(witness.receipt(HEAD)))
        source=(ROOT/".github/scripts/linux-workspace-output-fixture.py").read_text()
        self.assertIn("picker_checkpoint=failure.mark_core,picker_failure=failure.capture",source)
        self.assertIn("except Exception as error:\n            failure.capture(error)\n            raise\n        finally:",source)
        self.assertIn("write_receipt(receipt,failure.receipt(source))",source)
    def test_core_checkpoint_and_owner_reason_projection_is_fixed(self):
        wrapper=load_wrapper()
        cases=(("pre-file-witness",RuntimeError("Filesystem contents did not match the exact accepted outcome"),"fixture-entry-or-bytes-mismatch"),
               ("post-request-witness",RuntimeError("The deterministic fixture received an unexpected request sequence"),"fixture-request-sequence"),
               ("native-picker-entry",wrapper.DiagnosticFailure("owned-cwd-mismatch"),"owned-cwd-mismatch"),
               ("selected-path-proof",wrapper.NativeDialogError("selected-folder-differs-from-exact-fixture"),"selected-folder-differs-from-exact-fixture"),
               ("choose-click",RuntimeError(CANARY),"unclassified"),
               ("choose-click",wrapper.NativeDialogError(CANARY),"unclassified"))
        for checkpoint,error,reason in cases:
            witness=wrapper.FailureWitness();witness.enter_phase("first-owned-folder-picker")
            witness.mark_core(checkpoint);witness.capture(error)
            receipt=witness.receipt(HEAD)
            self.assertEqual(receipt["reason"],reason)
            self.assertEqual(evidence.failure_projection(receipt,HEAD),
                             ("first-owned-folder-picker",checkpoint,reason,"not-certified"))
        witness=wrapper.FailureWitness();witness.enter_phase("first-owned-folder-picker")
        with self.assertRaises(wrapper.DiagnosticFailure):witness.mark_core(CANARY)
        with self.assertRaises(wrapper.DiagnosticFailure):witness.observe(CANARY)
        witness.enter_phase("in-app-deny");witness.capture(wrapper.NativeDialogError("owned-output-picker-not-foreground"))
        self.assertEqual(witness.receipt(HEAD)["reason"],"unclassified")
    def test_existing_x11_probe_absence_foreground_and_owner_finite_reasons(self):
        wrapper=load_wrapper();title="Choose a folder for new Manus text files";hints=[]
        tree='  0x123 "'+title+'": ()  640x480\n'
        def result(*args):
            if args==("xwininfo","-root","-tree"):return tree
            if args==("xprop","-id","0x123","_NET_WM_PID"):return "_NET_WM_PID(CARDINAL) = 42\n"
            if args==("xwininfo","-id","0x123"):return "Map State: IsViewable"
            if args==("xprop","-root","_NET_ACTIVE_WINDOW"):return "window id # 0x123"
            raise AssertionError("unexpected probe")
        for changed,answer,want in ((("xwininfo","-root","-tree"),"","x11-title-absent"),
                                    (("xwininfo","-id","0x123"),"Map State: IsUnMapped","x11-not-viewable"),
                                    (("xprop","-root","_NET_ACTIVE_WINDOW"),"window id # 0x456","x11-not-foreground")):
            def substitute(*args):return answer if args==changed else result(*args)
            with patch.object(wrapper,"command",side_effect=substitute):
                self.assertIsNone(wrapper.exact_window(title,42,observe=hints.append))
            self.assertEqual(hints[-1],want)
        for changed,answer,want in ((("xwininfo","-root","-tree"),tree+tree,"x11-title-ambiguous"),
                                    (("xprop","-id","0x123","_NET_WM_PID"),"invalid","x11-owner-property-invalid"),
                                    (("xprop","-id","0x123","_NET_WM_PID"),"_NET_WM_PID(CARDINAL) = 43","x11-owner-mismatch")):
            def substitute(*args):return answer if args==changed else result(*args)
            with patch.object(wrapper,"command",side_effect=substitute):
                with self.assertRaises(wrapper.DiagnosticFailure) as caught:
                    wrapper.exact_window(title,42,observe=hints.append)
            self.assertEqual(caught.exception.reason,want)
        with patch.object(wrapper,"command",side_effect=result):
            self.assertEqual(wrapper.exact_window(title,42,observe=hints.append),("0x123",42))
            self.assertIsNone(hints[-1])
    def test_select_action_full_same_count_reenumeration_rejects_dynamic_ambiguity(self):
        wrapper=load_wrapper()
        dialog=wrapper.StrictOwnedGtkDialogs.__new__(wrapper.StrictOwnedGtkDialogs);dialog.picking=True
        dialog.verified_target_value=Mock();dialog.current_picker=Mock()
        for initial,final,works,index in (
            (("activate","other"),("activate","press"),False,None),
            (("activate","other"),("press","other"),False,None),
            (("other","activate"),("activate","other"),False,None),
            (("activate","other"),("activate","close"),False,None),
            (("other","activate"),("other","activate"),True,1),
        ):
            control=Mock();dialog.verified_select=Mock(return_value=control)
            action=control.get_action_iface.return_value;action.get_n_actions.return_value=2
            action.get_action_name.side_effect=[*initial,*final];action.do_action.return_value=True
            if works:
                dialog.press(control)
                action.do_action.assert_called_once_with(index)
            else:
                with self.assertRaises(wrapper.NativeDialogError):dialog.press(control)
                action.do_action.assert_not_called()
            self.assertEqual([call.args for call in action.get_action_name.call_args_list],[(0,),(1,),(0,),(1,)])
        control=Mock();dialog.verified_select=Mock(return_value=control)
        first=Mock();replacement=Mock();control.get_action_iface.side_effect=[first,replacement]
        first.get_n_actions.return_value=1;first.get_action_name.return_value="activate"
        with self.assertRaises(wrapper.NativeDialogError):dialog.press(control)
        first.do_action.assert_not_called();replacement.do_action.assert_not_called()
    def test_select_action_final_count_and_full_name_bounds_fail_closed(self):
        wrapper=load_wrapper();dialog=wrapper.StrictOwnedGtkDialogs.__new__(wrapper.StrictOwnedGtkDialogs)
        for count,names in ((17,[]),(0,[]),(2,["activate",None]),(2,["activate","x"*129])):
            action=Mock();action.get_n_actions.return_value=count;action.get_action_name.side_effect=names
            with self.assertRaises(wrapper.NativeDialogError):dialog.action_witness(action)
        action=Mock();action.get_n_actions.side_effect=[2,3];action.get_action_name.side_effect=["activate","other"]
        with self.assertRaises(wrapper.NativeDialogError):dialog.action_witness(action)
    def test_private_subreaper_verified_without_real_syscall(self):
        wrapper=load_wrapper()
        class FakePrctl:
            def __init__(self,set_result=0,get_result=0,value=1):
                self.set_result=set_result;self.get_result=get_result;self.value=value;self.calls=[]
            def __call__(self,option,arg,*_):
                self.calls.append(option)
                if option==36:return self.set_result
                if option==37:
                    ctypes.c_int.from_address(arg).value=self.value
                    return self.get_result
                raise AssertionError("unexpected mock syscall")
        for fake,works in ((FakePrctl(),True),(FakePrctl(set_result=-1),False),
                           (FakePrctl(get_result=-1),False),(FakePrctl(value=0),False)):
            with patch.object(ctypes,"CDLL",return_value=type("FakeLibc",(),{"prctl":fake})()):
                if works:
                    wrapper.set_subreaper()
                    self.assertEqual(fake.calls,[36,37])
                else:
                    with self.assertRaises(RuntimeError):wrapper.set_subreaper()
    def test_owned_child_drain_echild_and_timeout_pure(self):
        wrapper=load_wrapper()
        gone=ChildProcessError(errno.ECHILD,"synthetic no children")
        with patch.object(wrapper,"get_subreaper",return_value=True), patch.object(wrapper.os,"waitpid",side_effect=[(42,0),gone]) as reap:
            wrapper.drain_owned_descendants()
            self.assertEqual(reap.call_count,2)
            for call in reap.call_args_list:
                self.assertEqual(call.args,(-1,wrapper.os.WNOHANG))
        with patch.object(wrapper,"get_subreaper",return_value=False), patch.object(wrapper.os,"waitpid") as reap:
            with self.assertRaises(RuntimeError):wrapper.drain_owned_descendants()
            reap.assert_not_called()
        with patch.object(wrapper,"get_subreaper",return_value=True), patch.object(wrapper.os,"waitpid",return_value=(0,0)), patch.object(wrapper.time,"monotonic",side_effect=[0,0,1,20]),patch.object(wrapper.time,"sleep"):
            with self.assertRaises(RuntimeError):wrapper.drain_owned_descendants()
        with patch.object(wrapper,"get_subreaper",return_value=True), patch.object(wrapper.os,"waitpid",side_effect=ChildProcessError(errno.EPERM,"synthetic wrong error")):
            with self.assertRaises(RuntimeError):wrapper.drain_owned_descendants()
    def test_ownership_and_drain_after_close_order(self):
        target=ROOT/".github/scripts/linux-workspace-output-fixture.py"
        source=target.read_text()
        ast.parse(source)
        suite=source[source.index("def installed_suite"):source.index("def main")]
        markers=("set_subreaper()","with owned_fixture_provider() as fixture","requests=fixture.requests",
                 "fixture.assert_ui_owner(requests)","driver=webdriver.Remote(",
                 "configure_fixture(driver,fixture_owner=fixture,fixture_requests=requests)",
                 "run_workspace_cases(driver,dialogs,home,checks,phase,fixture_owner=fixture,fixture_requests=requests,picker_checkpoint=failure.mark_core,picker_failure=failure.capture)",
                 "driver.quit()","wait(app.exited,15)","stop_owned(wd)","stop_owned(wm)",
                 'flags["owned_driver_exited"]=True','flags["owned_window_manager_exited"]=True',
                 'drain_owned_descendants()','flags["owned_descendants_reaped"]=True',
                 "fixture.finalize(requests,expected,owned_app_exited=(flags")
        positions=[suite.index(marker) for marker in markers]
        self.assertEqual(positions,sorted(positions))
        for forbidden in ("assert_retired_native_ipc(","run_manual_workflow_cases(","setInputFiles","fixture_provider() as requests",
                          "xdotool","pyautogui","enigo"):
            self.assertNotIn(forbidden,suite)
    def test_pinned_exact_picker_and_nonraw_receipt(self):
        source=(ROOT/".github/scripts/linux-workspace-output-fixture.py").read_text()
        self.assertIn('class StrictOwnedGtkDialogs(GtkDialogs)',source)
        self.assertIn('got[0]!=self.picker_handle',source)
        self.assertIn('exact_window(PICK,self.pid,observe=self.observe)',source)
        self.assertIn('descendant(pid,webdriver_pid)',source)
        self.assertIn('fixture.finalize(requests,expected,owned_app_exited=(flags["owned_app_exited"] and flags["owned_descendants_reaped"]))',source)
        self.assertIn('with path.open("xb")',source)
        self.assertNotIn("print(",source)
        self.assertNotIn("traceback",source)

class MockAccessible:
    def __init__(self,name,role,pid=42,states=None,attrs=None):
        self.name=name;self.role=role;self.pid=pid
        self.states=set(("SHOWING","ENABLED","SENSITIVE","EDITABLE","SINGLE_LINE") if states is None else states)
        self.attrs={} if attrs is None else attrs
        self.parent=None;self.kids=[];self.editable=object();self.component=object();self.text=object()
    def attach(self,child):
        child.parent=self;self.kids.append(child);return child
    def get_name(self):return self.name
    def get_role(self):return self.role
    def get_process_id(self):return self.pid
    def get_child_count(self):return len(self.kids)
    def get_child_at_index(self,i):return self.kids[i]
    def get_parent(self):return self.parent
    def get_state_set(self):return self
    def contains(self,x):return x in self.states
    def get_relation_set(self):return []
    def get_attributes(self):return self.attrs
    def get_editable_text_iface(self):return self.editable
    def get_component_iface(self):return self.component
    def get_text_iface(self):return self.text

def fake_picker(wrapper):
    root=MockAccessible("Choose a folder for new Manus text files","FILE_CHOOSER")
    inner=root.attach(MockAccessible("File Chooser Widget","FILE_CHOOSER"))
    layer=inner.attach(MockAccessible("Location Layer","FILLER"))
    entry=layer.attach(MockAccessible("","TEXT",attrs={"placeholder-text":"Location"}))
    dialog=wrapper.StrictOwnedGtkDialogs.__new__(wrapper.StrictOwnedGtkDialogs);dialog.pid=42
    dialog.at=SimpleNamespace(Role=SimpleNamespace(FILE_CHOOSER="FILE_CHOOSER",FILLER="FILLER",TEXT="TEXT",ENTRY="ENTRY"),
                              StateType=SimpleNamespace(SHOWING="SHOWING",ENABLED="ENABLED",SENSITIVE="SENSITIVE",
                                                        EDITABLE="EDITABLE",SINGLE_LINE="SINGLE_LINE"))
    dialog.picker_node=root;dialog.inner_node=None;dialog.location_layer=None;dialog.post_show_entry=None
    dialog.verified_picker=Mock(return_value=root);dialog.current_picker=Mock(return_value=("0x1",42))
    dialog.failure=wrapper.FailureWitness();dialog.failure.enter_phase("first-owned-folder-picker")
    dialog.activation=wrapper.LocationActivation()
    return dialog,root,inner,layer,entry

class GtkLocationPolicy(unittest.TestCase):
    def test_exact_source_placeholder_old_named_union_and_outer_role(self):
        wrapper=load_wrapper();dialog,root,inner,layer,entry=fake_picker(wrapper)
        self.assertIs(dialog.verified_location(),entry)
        self.assertIs(dialog.inner_node,inner);self.assertIs(dialog.location_layer,layer)
        entry.name="Location"
        self.assertIs(dialog.verified_location(entry),entry)   # same object deduped
        inner.attach(MockAccessible("Location","ENTRY"))
        with self.assertRaises(wrapper.NativeDialogError):dialog.verified_location(entry)
    def test_placeholder_hierarchy_duplicate_name_role_state_owner_or_bound_refused(self):
        wrapper=load_wrapper()
        def wrong_inner(d,r,i,l,e):i.name="other"
        def extra_chooser(d,r,i,l,e):r.attach(MockAccessible("other","FILE_CHOOSER"))
        def duplicate_layer(d,r,i,l,e):i.attach(MockAccessible("Location Layer","FILLER"))
        def wrong_layer_role(d,r,i,l,e):l.role="PANEL"
        def wrong_parent(d,r,i,l,e):l.kids.remove(e);i.attach(e)
        def forged_parent(d,r,i,l,e):l.kids.remove(e);i.attach(e);e.parent=l
        def wrong_role(d,r,i,l,e):e.role="ENTRY"
        def no_edit(d,r,i,l,e):e.states.remove("EDITABLE")
        def multi_line(d,r,i,l,e):e.states.remove("SINGLE_LINE")
        def no_enabled(d,r,i,l,e):e.states.remove("ENABLED")
        def no_sensitive(d,r,i,l,e):e.states.remove("SENSITIVE")
        def bad_attributes(d,r,i,l,e):e.attrs=None
        for mutate in (wrong_inner,extra_chooser,duplicate_layer,wrong_layer_role,wrong_parent,forged_parent,
                       wrong_role,no_edit,multi_line,no_enabled,no_sensitive,bad_attributes):
            dialog,root,inner,layer,entry=fake_picker(wrapper);mutate(dialog,root,inner,layer,entry)
            with self.subTest(mutate=mutate.__name__),self.assertRaises(wrapper.NativeDialogError):
                dialog.verified_location(allow_wait=True)
        dialog,root,inner,layer,entry=fake_picker(wrapper);entry.pid=99
        self.assertIsNone(dialog.verified_location(allow_wait=True))
        dialog,root,inner,layer,entry=fake_picker(wrapper);entry.attrs={}
        self.assertIsNone(dialog.verified_location(allow_wait=True))
        self.assertEqual(dialog.failure.hint,"location-control-not-observed")
        dialog,root,inner,layer,entry=fake_picker(wrapper)
        for _ in range(4):
            group=inner.attach(MockAccessible("group","FILLER"))
            for _ in range(100):group.attach(MockAccessible("other","LABEL"))
        with self.assertRaises(wrapper.NativeDialogError):dialog.verified_location(allow_wait=True)
    def test_consumed_show_requires_exact_source_placeholder_not_old_name_only(self):
        wrapper=load_wrapper()
        stage="first-owned-folder-picker"
        def consumed(dialog,root,inner):
            dialog.activation.proved(stage);dialog.activation.consume(stage,"0x123",root,inner)
        # Direct pre-action exact named Location remains eligible; no show.
        d,r,i,l,e=fake_picker(wrapper);e.attrs={};e.name="Location"
        self.assertIs(d.verified_location(),e);self.assertEqual(d.activation.receipt()["count"],0)
        # After show, a name-only control anywhere is not fresh source evidence.
        d,r,i,l,e=fake_picker(wrapper);e.attrs={};e.name="Location";consumed(d,r,i)
        with self.assertRaises(wrapper.NativeDialogError) as caught:d.verified_location(allow_wait=True)
        self.assertEqual(caught.exception.category,"picker-post-show-placeholder-required")
        # Fresh source-backed entry becomes the pinned post-show entry; same
        # object also named Location is deduped, but loss/replace is denied.
        d,r,i,l,e=fake_picker(wrapper);consumed(d,r,i)
        self.assertIs(d.verified_location(),e);self.assertIs(d.post_show_entry,e);self.assertIs(d.location_layer,l)
        e.name="Location";self.assertIs(d.verified_location(e),e)
        e.attrs={}
        with self.assertRaises(wrapper.NativeDialogError) as caught:d.verified_location(e)
        self.assertEqual(caught.exception.category,"picker-post-show-placeholder-lost")
        d,r,i,l,e=fake_picker(wrapper);consumed(d,r,i);self.assertIs(d.verified_location(),e)
        l.kids.remove(e)
        replacement=l.attach(MockAccessible("","TEXT",attrs={"placeholder-text":"Location"}))
        with self.assertRaises(wrapper.NativeDialogError) as caught:d.verified_location(allow_wait=True)
        self.assertEqual(caught.exception.category,"picker-post-show-placeholder-identity-changed")
        self.assertIsNot(d.post_show_entry,replacement)
        d,r,i,l,e=fake_picker(wrapper);consumed(d,r,i)
        i.attach(MockAccessible("Location","ENTRY"))
        with self.assertRaises(wrapper.NativeDialogError) as caught:d.verified_location()
        self.assertEqual(caught.exception.category,"owned-output-picker-control-ambiguous")
        d,r,i,l,e=fake_picker(wrapper);consumed(d,r,i);e.attrs={}
        self.assertIsNone(d.verified_location(allow_wait=True))
        self.assertEqual(d.failure.hint,"location-control-not-observed-after-show-location")
    def test_real_post_show_matcher_refuses_old_named_only_before_focus_text_select(self):
        wrapper=load_wrapper();d,root,inner,layer,entry=fake_picker(wrapper)
        layer.kids.remove(entry)
        target=Path("/private/manus-workspace-output-1");d.target_identity=Mock(return_value=(10,20))
        d.gtk_version="3.24.41-4ubuntu1.3";d.gtk_digest="a"*64;d.gtk_basename="libgtk-3.so.0.2409.32";d.owner=Mock()
        d.current_picker=Mock(return_value=("0x123",42))
        d.press=Mock();action=Mock();action.get_n_actions.return_value=1;action.get_action_name.return_value="show_location"
        inner.get_action_iface=Mock(return_value=action)
        old=MockAccessible("Location","ENTRY");old.component=Mock();old.editable=Mock()
        def expose_old(_):
            inner.attach(old);return True
        action.do_action.side_effect=expose_old
        def once(probe,category):
            value=probe()
            if value is None:raise wrapper.NativeDialogError(category)
            return value
        with patch.object(wrapper.GtkDialogs,"dialog",return_value=root),patch.object(wrapper,"exact_window",return_value=("0x123",42)),\
             patch.object(wrapper,"verify_gtk_provenance",return_value=True),patch.object(wrapper,"until",side_effect=once):
            with self.assertRaises(wrapper.NativeDialogError) as caught:d.pick(target)
        self.assertEqual(caught.exception.category,"picker-post-show-placeholder-required")
        action.do_action.assert_called_once_with(0)
        old.component.grab_focus.assert_not_called();old.editable.set_text_contents.assert_not_called();d.press.assert_not_called()
        self.assertEqual(d.activation.receipt()["count"],1)
    def test_real_post_show_matcher_accepts_fresh_strict_placeholder_only(self):
        wrapper=load_wrapper();d,root,inner,layer,old=fake_picker(wrapper)
        layer.kids.remove(old)
        d.picking=True;d.picker_handle="0x123";d.picker_target=Path("/private/manus-workspace-output-1")
        d.picker_target_identity=(10,20);d.target_identity=Mock(return_value=(10,20))
        d.gtk_version="3.24.41-4ubuntu1.3";d.gtk_digest="a"*64;d.gtk_basename="libgtk-3.so.0.2409.32";d.owner=Mock()
        d.current_picker=Mock(return_value=("0x123",42));action=Mock();action.get_n_actions.return_value=1
        action.get_action_name.return_value="show_location";inner.get_action_iface=Mock(return_value=action)
        fresh=MockAccessible("","TEXT",attrs={"placeholder-text":"Location"})
        def expose_fresh(_):
            layer.attach(fresh);return True
        action.do_action.side_effect=expose_fresh
        def once(probe,category):
            value=probe()
            if value is None:raise wrapper.NativeDialogError(category)
            return value
        with patch.object(wrapper,"verify_gtk_provenance",return_value=True),patch.object(wrapper,"until",side_effect=once):
            self.assertIs(d.optional_location(),fresh)
        self.assertIs(d.post_show_entry,fresh);self.assertIs(d.location_layer,layer)
        self.assertIs(d.verified_location(fresh),fresh);action.do_action.assert_called_once_with(0)
    def test_owned_gtk_loaded_maps_and_version_provenance_pure(self):
        wrapper=load_wrapper();name="libgtk-3.so.0.2409.32";library=wrapper.GTK_LIB_DIR/name
        path=str(library).encode()
        row=b"1000-2000 r-xp 00000000 08:01 123 "+path+b"\n"
        self.assertTrue(wrapper.gtk_maps_match(row,8,1,123,library))
        for bad in (row.replace(b"08:01",b"08:02"),row.replace(b"123 ",b"124 "),
                    row.replace(b"r-xp",b"r--p"),row+b"2000-3000 r--p 0 08:01 99 /tmp/libgtk-3.so.0\n",
                    row.replace(path,path+b" (deleted)"),b""):
            self.assertFalse(wrapper.gtk_maps_match(bad,8,1,123,library))
        self.assertFalse(wrapper.gtk_maps_match(row,8,1,123,Path("/tmp")/name))
        for actual,want in (((3,24,41),True),((3,24,42),False)):
            lib=Mock()
            for getter,val in zip(("gtk_get_major_version","gtk_get_minor_version","gtk_get_micro_version"),actual):
                getattr(lib,getter).return_value=val
            with patch.object(ctypes,"CDLL",return_value=lib) as load:
                self.assertIs(wrapper.gtk_version_matches(library),want)
                load.assert_called_once_with(str(library))
            lib.gtk_init.assert_not_called()
        app=Mock();app.pid=42;app.home=Path("/private/home");version="3.24.41-4ubuntu1.3"
        with patch.object(wrapper,"fixed_digest") as digest:
            for bad in ("3.24.42-4ubuntu1","3.24.41","untrusted","3.24.41-4ubuntu1.9999"):
                self.assertFalse(wrapper.verify_gtk_provenance(app,bad,"a"*64,name))
            self.assertFalse(wrapper.verify_gtk_provenance(app,version,"a"*64,"../"+name))
            digest.assert_not_called()
        st=SimpleNamespace(st_mode=stat.S_IFREG|0o644,st_dev=os.makedev(8,1),st_ino=123,st_uid=0,st_gid=0,st_nlink=1,
                           st_size=42,st_mtime_ns=3,st_ctime_ns=4)
        witness=(name,library,(("link",),wrapper.file_identity(st)))
        def prove(*,mapped=row,digests=("a"*64,"a"*64),owners=(True,True,True,True),versions=(version,version),link=witness,version_match=True):
            with patch.object(wrapper,"gtk_link_target",side_effect=[witness,link]),patch.object(wrapper.Path,"lstat",return_value=st),\
                 patch.object(wrapper,"fixed_digest",side_effect=list(digests)),patch.object(wrapper.Path,"open",return_value=io.BytesIO(mapped)),\
                 patch.object(wrapper,"gtk_version_matches",return_value=version_match),patch.object(wrapper,"installed_package_version",side_effect=list(versions)),\
                 patch.object(wrapper,"exact_package_owner",side_effect=list(owners)):
                return wrapper.verify_gtk_provenance(app,version,"a"*64,name)
        self.assertTrue(prove())
        self.assertFalse(prove(mapped=row.replace(b"123 ",b"124 ")))
        self.assertFalse(prove(digests=("b"*64,"a"*64)))
        self.assertFalse(prove(digests=("a"*64,"b"*64)))
        self.assertFalse(prove(owners=(True,False)))
        self.assertFalse(prove(versions=(version,"3.24.41-4ubuntu1.2")))
        self.assertFalse(prove(link=(name,library,(("new-link",),wrapper.file_identity(st)))))
        self.assertFalse(prove(version_match=False))
    def test_root_owned_physical_metadata_refuses_writable_indirect_or_changed_file(self):
        wrapper=load_wrapper();path=Path("/etc/apt/apt-mirrors.txt")
        good=SimpleNamespace(st_mode=stat.S_IFREG|0o644,st_dev=8,st_ino=1,st_uid=0,st_gid=0,st_nlink=1,st_size=3,st_mtime_ns=1,st_ctime_ns=2)
        with patch.object(wrapper,"root_directory_chain") as chain,patch.object(wrapper.Path,"resolve",autospec=True,side_effect=lambda p,strict:p),patch.object(wrapper.Path,"lstat",return_value=good):
            self.assertIs(wrapper.root_file(path,512),good);chain.assert_called_once_with(path.parent)
        for change in ({"st_uid":1000},{"st_mode":stat.S_IFREG|0o666},{"st_mode":stat.S_IFLNK|0o777},{"st_nlink":2},{"st_size":513}):
            bad=SimpleNamespace(**(vars(good)|change))
            with patch.object(wrapper,"root_directory_chain"),patch.object(wrapper.Path,"resolve",autospec=True,side_effect=lambda p,strict:p),patch.object(wrapper.Path,"lstat",return_value=bad):
                with self.assertRaises(RuntimeError):wrapper.root_file(path,512)
        with patch.object(wrapper,"root_directory_chain"),patch.object(wrapper.Path,"resolve",return_value=Path("/elsewhere")),patch.object(wrapper.Path,"lstat",return_value=good):
            with self.assertRaises(RuntimeError):wrapper.root_file(path,512)
    def test_exact_gtk_mirror_bytes_and_uri_no_generic_fallback(self):
        wrapper=load_wrapper()
        filename="pool/main/g/gtk+3.0/libgtk-3-0t64_3.24.41-4ubuntu1.3_amd64.deb"
        tail=b"https://archive.ubuntu.com/ubuntu/\tpriority:2\nhttps://security.ubuntu.com/ubuntu/\tpriority:3\n"
        uri="mirror+file:/etc/apt/apt-mirrors.txt/"+filename
        choices=(tail,b"http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n"+tail,
                 b"http://us-east-2.ec2.archive.ubuntu.com/ubuntu/\tpriority:1\n"+tail)
        for value in choices:
            self.assertTrue(wrapper.exact_mirror_list(value))
            self.assertEqual(wrapper.approved_gtk_uri(uri,filename,value),"https://archive.ubuntu.com/ubuntu/"+filename)
        for bad in (tail+b"https://other.example/ubuntu/\tpriority:1\n",tail.replace(b"priority:2",b"priority:1"),tail.replace(b"https:",b"file:"),tail.rstrip(),b"# comment\n"+tail,None):
            self.assertFalse(wrapper.exact_mirror_list(bad));self.assertIsNone(wrapper.approved_gtk_uri(uri,filename,bad))
        for host in wrapper.GTK_OFFICIAL_HOSTS:
            self.assertEqual(wrapper.approved_gtk_uri("http://"+host+"/ubuntu/"+filename,filename),"https://"+host+"/ubuntu/"+filename)
        for bad in ("mirror+file:/tmp/mirrors/"+filename,uri+"?q=x","mirror+https://archive.ubuntu.com/"+filename,
                    "https://other.example/ubuntu/"+filename,"https://user@archive.ubuntu.com/ubuntu/"+filename,
                    "https://archive.ubuntu.com:443/ubuntu/"+filename,"https://archive.ubuntu.com/ubuntu/../"+filename,
                    "https://archive.ubuntu.com/ubuntu%2F"+filename,"https://archive.ubuntu.com/ubuntu/"+filename+"\n"):
            self.assertIsNone(wrapper.approved_gtk_uri(bad,filename,tail))
        self.assertIsNone(wrapper.approved_gtk_uri(uri,"../"+filename,tail))
    def test_actual_signed_release_index_and_exact_package_record(self):
        wrapper=load_wrapper();version="3.24.41-4ubuntu1.3";filename="pool/main/g/gtk+3.0/libgtk-3-0t64_"+version+"_amd64.deb"
        package=("Package: libgtk-3-0t64\nVersion: "+version+"\nArchitecture: amd64\nSource: gtk+3.0\nFilename: "+filename+"\nSHA256: "+"a"*64+"\nSize: 1234\n\n").encode()
        raw=b"Package: unrelated\nVersion: 1\n\n"+package
        digest=hashlib.sha256(raw).hexdigest();size=len(raw)
        release=("Origin: Ubuntu\nLabel: Ubuntu\nCodename: noble\nSuite: noble-updates\nArchitectures: amd64 arm64\nComponents: main universe\nDate: Fri, 25 Dec 2026 00:00:00 +0000\nValid-Until: Sun, 27 Dec 2026 00:00:00 +0000\nSHA256:\n "+digest+" "+str(size)+" main/binary-amd64/Packages\n").encode()
        now=datetime.datetime(2026,12,26,tzinfo=datetime.timezone.utc)
        self.assertEqual(wrapper.signed_index_expectation(release,"noble-updates",now),(digest,size))
        self.assertEqual(wrapper.signed_package_record(raw,version,digest,size),(filename,"a"*64,1234))
        for bad in (release.replace(b"Origin: Ubuntu",b"Origin: Other"),release.replace(b"Suite: noble-updates",b"Suite: noble-security"),
                    release.replace(b"main/binary-amd64/Packages",b"main/binary-amd64/Packages.xz"),
                    release+b" "+digest.encode()+b" 12 main/binary-amd64/Packages\n",release+b"Origin: Ubuntu\n"):
            with self.assertRaises(RuntimeError):wrapper.signed_index_expectation(bad,"noble-updates",now)
        with self.assertRaises(RuntimeError):wrapper.signed_index_expectation(release,"noble-updates",datetime.datetime(2026,12,28,tzinfo=datetime.timezone.utc))
        with self.assertRaises(RuntimeError):wrapper.signed_package_record(raw+b"x",version,digest,size+1)
        for bad in (raw+package,raw.replace(filename.encode(),b"pool/evil.deb"),raw.replace(b"Size: 1234",b"Size: 999999999"),raw.replace(b"Source: gtk+3.0",b"Source: other"),raw.replace(b"Source: gtk+3.0",b"Source: gtk+3.0 (other)")):
            with self.assertRaises(RuntimeError):wrapper.signed_package_record(bad,version,hashlib.sha256(bad).hexdigest(),len(bad))
        index=wrapper.GTK_LISTS/"_etc_apt_apt-mirrors.txt_dists_noble-updates_main_binary-amd64_Packages.lz4"
        self.assertEqual(wrapper.source_index_paths(index,"noble-updates"),wrapper.GTK_LISTS/"_etc_apt_apt-mirrors.txt_dists_noble-updates_InRelease")
        for bad in (Path("/tmp")/index.name,index.with_name(index.name.replace("amd64","arm64"))):
            with self.assertRaises(RuntimeError):wrapper.source_index_paths(bad,"noble-updates")
        info=SimpleNamespace(st_mode=stat.S_IFREG|0o644,st_dev=1,st_ino=2,st_uid=0,st_gid=0,st_nlink=1,st_size=100,st_mtime_ns=3,st_ctime_ns=4)
        owner=("ubuntu-keyring: "+str(wrapper.GTK_KEYRING)+"\n").encode()
        with patch.object(wrapper,"root_file",return_value=info),patch.object(wrapper,"bounded_command",side_effect=[owner,release,raw]) as calls,patch.object(wrapper,"signed_index_expectation",return_value=(digest,size)):
            self.assertEqual(wrapper.checked_signed_index(index,"noble-updates",version,{"HOME":"/private"}),(filename,"a"*64,1234))
        self.assertEqual(calls.call_args_list[1].args[0][:6],["/usr/bin/gpgv","--homedir","/private","--keyring",str(wrapper.GTK_KEYRING),"--output"])
        self.assertEqual(calls.call_args_list[2].args[0],["/usr/lib/apt/apt-helper","cat-file",str(index)])
    def test_exact_signed_cache_origin_and_mirror_proof_mock_only(self):
        wrapper=load_wrapper();version="3.24.41-4ubuntu1.3";filename="pool/main/g/gtk+3.0/libgtk-3-0t64_"+version+"_amd64.deb"
        file=SimpleNamespace(filename=str(wrapper.GTK_LISTS/"_etc_apt_apt-mirrors.txt_dists_noble-updates_main_binary-amd64_Packages.lz4"),origin="Ubuntu",label="Ubuntu",component="main",archive="noble-updates")
        index=Mock();index.is_trusted=True;index.exists=True;index.has_packages=True;index.archive_uri.return_value="mirror+file:/etc/apt/apt-mirrors.txt/"+filename
        apt=Mock();apt.SourceList.return_value.read_main_list.return_value=True;apt.SourceList.return_value.find_index.return_value=index
        apt.Cache.return_value={wrapper.GTK_PACKAGE:SimpleNamespace(current_ver=SimpleNamespace(ver_str=version,arch="amd64",file_list=[(file,0),(SimpleNamespace(filename="/var/lib/dpkg/status"),0)]))}
        mirrors=b"https://archive.ubuntu.com/ubuntu/\tpriority:2\nhttps://security.ubuntu.com/ubuntu/\tpriority:3\n"
        with patch.dict(sys.modules,{"apt_pkg":apt}),patch.object(wrapper,"checked_signed_index",return_value=(filename,"a"*64,1234)),patch.object(wrapper,"root_bytes",return_value=mirrors):
            self.assertEqual(wrapper.trusted_package_metadata(version,{}),("https://archive.ubuntu.com/ubuntu/"+filename,"a"*64,1234))
            apt.Cache.assert_called_once_with(None)  # no progress may contaminate the private proof tuple
            for field,value in (("is_trusted",False),("exists",False),("has_packages",False)):
                old=getattr(index,field);setattr(index,field,value)
                with self.assertRaises(RuntimeError):wrapper.trusted_package_metadata(version,{})
                setattr(index,field,old)
            file.origin="Other"
            with self.assertRaises(RuntimeError):wrapper.trusted_package_metadata(version,{})
    def test_soname_exact_relative_authenticated_target_and_match(self):
        wrapper=load_wrapper();name="libgtk-3.so.0.2409.32";version="3.24.41-4ubuntu1.3"
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve();soname=root/"libgtk-3.so.0";target=root/name;target.write_bytes(b"synthetic")
            soname.symlink_to(name)
            observed=wrapper.gtk_link_target(soname,False)
            self.assertEqual(observed[:2],(name,target))
            for bad in (str(target),"../"+name,"other.so",name+"/child"):
                soname.unlink();soname.symlink_to(bad)
                with self.assertRaises((RuntimeError,FileNotFoundError)):wrapper.gtk_link_target(soname,False)
            soname.unlink();soname.symlink_to(name);target.unlink();target.symlink_to(root/"other.so")
            with self.assertRaises(RuntimeError):wrapper.gtk_link_target(soname,False)
        target=wrapper.GTK_LIB_DIR/name;extracted=Path("/private/extract")/str(target).lstrip("/")
        old=(name,extracted,("source-link","source-file"));live=(name,target,("installed-link","installed-file"))
        def matched(*,source=old,installed=live,hashes=("a"*64,"a"*64),owner=True,last_version=version):
            with patch.object(wrapper,"gtk_link_target",side_effect=[old,live,installed,source]),patch.object(wrapper,"fixed_digest",side_effect=list(hashes)),\
                 patch.object(wrapper,"exact_package_owner",return_value=owner),patch.object(wrapper,"bounded_command",return_value=b""),\
                 patch.object(wrapper,"installed_package_version",return_value=last_version):
                return wrapper.match_gtk_library(Path("/private/extract"),version,{})
        self.assertEqual(matched(),(name,"a"*64))
        for change in ({"source":(name,extracted,("new-link","source-file"))},{"installed":(name,target,("installed-link","changed-file"))},
                       {"hashes":("a"*64,"b"*64)},{"owner":False},{"last_version":"3.24.41-4ubuntu1.2"}):
            with self.assertRaises(RuntimeError):matched(**change)
    def test_prepare_exact_single_approved_download_and_archive_mock_only(self):
        wrapper=load_wrapper();version="3.24.41-4ubuntu1.3";name="libgtk-3.so.0.2409.32";payload=b"synthetic signed archive bytes";digest=hashlib.sha256(payload).hexdigest()
        url="https://archive.ubuntu.com/ubuntu/pool/main/g/gtk+3.0/libgtk-3-0t64_"+version+"_amd64.deb"
        for bad in (False,True,"unsigned"):
            with tempfile.TemporaryDirectory() as temp:
                root=Path(temp).resolve();proof=root/"manus-workspace-output-proof";proof.mkdir(mode=0o700);work=proof/"runtime";work.mkdir(mode=0o700);(work/"home").mkdir(mode=0o700)
                eventfile=root/"event.json";eventfile.write_text("{}")
                with patch.dict(os.environ,{"RUNNER_TEMP":str(root),"GITHUB_EVENT_PATH":str(eventfile)}),patch.object(wrapper,"hosted_only"),\
                     patch.object(wrapper.sys,"platform","linux"),patch.object(wrapper,"command",return_value="a"*40),patch.object(scope,"verify_environment",return_value=True),\
                     patch.object(scope,"verified_source",return_value=True),patch.object(wrapper,"installed_package_version",return_value=version),\
                     patch.object(wrapper,"trusted_package_metadata",return_value=(url,digest,len(payload)),side_effect=RuntimeError("synthetic unsigned source") if bad=="unsigned" else None),\
                     patch.object(wrapper,"bounded_command",side_effect=[b"x" if bad else payload,b"libgtk-3-0t64\n",(version+"\n").encode(),b"amd64\n",b""]) as calls,\
                     patch.object(wrapper,"match_gtk_library",return_value=(name,"b"*64)):
                    if bad:
                        with self.assertRaises(RuntimeError):wrapper.prepare_gtk_provenance(work)
                    else:self.assertEqual(wrapper.prepare_gtk_provenance(work),(version,"b"*64,name))
                downloads=[c for c in calls.call_args_list if c.args[0][0]=="/usr/bin/curl"]
                if bad=="unsigned":
                    self.assertEqual(downloads,[]);calls.assert_not_called();continue
                self.assertEqual(len(downloads),1);args=downloads[0].args[0]
                self.assertEqual(args[-1],url);self.assertIn("--max-redirs",args);self.assertNotIn("--location",args)
                if bad:self.assertEqual(calls.call_count,1)
    def test_two_exact_stages_and_no_reuse_consumption(self):
        wrapper=load_wrapper();a=wrapper.LocationActivation();first="first-owned-folder-picker";reload="reload-interrupts-unapproved-workspace-run"
        root=object();inner=object();second_root=object();second_inner=object()
        self.assertEqual(a.receipt()["count"],0)
        with self.assertRaises(wrapper.NativeDialogError):a.consume(first,"0x1",root,inner)
        a.proved(first);a.consume(first,"0x1",root,inner)
        with self.assertRaises(wrapper.NativeDialogError):a.consume(first,"0x2",second_root,second_inner)
        a.proved(reload)
        for handle,r,i in (("0x1",second_root,second_inner),("0x2",root,second_inner),("0x2",second_root,inner)):
            with self.assertRaises(wrapper.NativeDialogError):a.consume(reload,handle,r,i)
        a.consume(reload,"0x2",second_root,second_inner)
        self.assertEqual(a.receipt(),{"first_picker":True,"reload_picker":True,"count":2,"compatible_gtk_provenance_verified":True})
        for stage in (first,reload,"unexpected"):
            with self.assertRaises(wrapper.NativeDialogError):a.consume(stage,"0x3",object(),object())
    def mock_optional(self,wrapper,entries):
        d=wrapper.StrictOwnedGtkDialogs.__new__(wrapper.StrictOwnedGtkDialogs);d.picking=True
        d.picker_node=object();d.picker_handle="0x123";d.picker_target=Path("/private/manus-workspace-output-1")
        d.picker_target_identity=(10,20);d.target_identity=Mock(return_value=(10,20));d.owner=Mock()
        d.failure=wrapper.FailureWitness();d.failure.enter_phase("first-owned-folder-picker");d.activation=wrapper.LocationActivation()
        d.gtk_version="3.24.41-4ubuntu1.3";d.gtk_digest="a"*64;d.gtk_basename="libgtk-3.so.0.2409.32"
        d.current_picker=Mock(return_value=("0x123",42))
        d.verified_location=Mock(side_effect=entries);d.inner_node=Mock();d.current_inner=Mock(return_value=d.inner_node)
        action=d.inner_node.get_action_iface.return_value;action.get_n_actions.return_value=1
        action.get_action_name.return_value="show_location";action.do_action.return_value=True
        return d,action
    def test_optional_exact_action_only_on_absence_and_compliant_provenance(self):
        wrapper=load_wrapper();entry=object();d,action=self.mock_optional(wrapper,[entry])
        with patch.object(wrapper,"verify_gtk_provenance") as proof:
            self.assertIs(d.optional_location(),entry);proof.assert_not_called()
        action.do_action.assert_not_called()
        d,action=self.mock_optional(wrapper,[None])
        with patch.object(wrapper,"verify_gtk_provenance",return_value=False):
            with self.assertRaises(wrapper.NativeDialogError):d.optional_location()
        action.do_action.assert_not_called()
        d,action=self.mock_optional(wrapper,[None,None])
        with patch.object(wrapper,"verify_gtk_provenance",side_effect=[True,False]):
            with self.assertRaises(wrapper.NativeDialogError):d.optional_location()
        action.do_action.assert_not_called()
        for entries in ([None,entry],[None,None,entry]):
            d,action=self.mock_optional(wrapper,list(entries))
            with patch.object(wrapper,"verify_gtk_provenance",return_value=True):
                self.assertIs(d.optional_location(),entry)
            action.do_action.assert_not_called()
        d,action=self.mock_optional(wrapper,[None,None,None,entry])
        def once(probe,category):
            value=probe()
            if value is None:raise wrapper.NativeDialogError(category)
            return value
        with patch.object(wrapper,"verify_gtk_provenance",return_value=True) as proof,patch.object(wrapper,"until",side_effect=once):
            self.assertIs(d.optional_location(),entry);self.assertEqual(proof.call_count,2)
        action.do_action.assert_called_once_with(0);self.assertEqual(d.activation.receipt()["count"],1)
        d,action=self.mock_optional(wrapper,[None,None,None,None,None])
        with patch.object(wrapper,"verify_gtk_provenance",return_value=True),patch.object(wrapper,"until",side_effect=once):
            with self.assertRaises(wrapper.NativeDialogError):d.optional_location()
            with self.assertRaises(wrapper.NativeDialogError):d.optional_location()
        action.do_action.assert_called_once_with(0);self.assertEqual(d.activation.receipt()["count"],1)
    def test_optional_action_wrong_ambiguous_changed_owner_or_foreground_no_effect(self):
        wrapper=load_wrapper()
        for mode in ("missing-interface","duplicates","wrong-name","changed-name","replaced-interface","owner","foreground","wrong-stage","target-replaced"):
            d,action=self.mock_optional(wrapper,[None,None,None])
            if mode=="missing-interface":d.inner_node.get_action_iface.return_value=None
            elif mode=="duplicates":action.get_n_actions.return_value=2
            elif mode=="wrong-name":action.get_action_name.return_value="activate"
            elif mode=="changed-name":action.get_action_name.side_effect=["show_location","activate"]
            elif mode=="replaced-interface":d.inner_node.get_action_iface.side_effect=[action,Mock()]
            elif mode=="owner":d.current_inner.side_effect=wrapper.NativeDialogError("picker-inner-chooser-name-mismatch")
            elif mode=="foreground":d.current_picker.side_effect=wrapper.NativeDialogError("owned-output-picker-not-foreground")
            elif mode=="target-replaced":d.target_identity.side_effect=[(10,20),(10,21)]
            else:d.failure.enter_phase("native-no")
            with patch.object(wrapper,"verify_gtk_provenance",return_value=True):
                with self.subTest(mode=mode), self.assertRaises(wrapper.NativeDialogError):d.optional_location()
            action.do_action.assert_not_called()

if __name__=="__main__":unittest.main()
