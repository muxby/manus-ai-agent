"""Closed hosted output chooser fixture; no physical input, external model or raw evidence."""
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
import time

from workspace_native_cases import (
    CASES, EXPECTED_WORKSPACE_REQUESTS, FIRST_PICKER_CHECKPOINTS, FIRST_PICKER_CORE_FAILURES,
    classify_first_picker_failure, configure_fixture, hosted_only, owned_fixture_provider,
    run_workspace_cases, verify_webview,
)
from workspace_native_dialog import GtkDialogs, NativeDialogError, PICK, until

HEX40 = re.compile(r"[0-9a-f]{40}")
HEX64 = re.compile(r"[0-9a-f]{64}")
GTK_VERSION=re.compile(r"3\.24\.41-[0-9]{1,3}ubuntu[0-9]{1,3}(?:\.[0-9]{1,3}){0,3}")
GTK_LIBRARY=Path("/usr/lib/x86_64-linux-gnu/libgtk-3.so.0.2400.41")
PICKER_STAGES=frozenset(("first-owned-folder-picker","reload-interrupts-unapproved-workspace-run"))
CASE_CHECKS = (
    "the real native picker selected the exact disposable folder",
    "visible exact target and full UTF-8 preview; in-app Deny wrote nothing",
    "native No wrote nothing after the in-app button was approved",
    "native Yes created exactly the expected Unicode bytes, including literal percent",
    "second native Yes could not overwrite the first file",
    "explicit disconnect hid the write tool and rejected its proposal without consent or any native prompt",
    "reload interrupted pending consent, released the old run, and required a new folder selection",
    "exact deterministic fixture request sequence; original output and neighboring file identities and bytes remained unchanged",
)
PHASES = frozenset((
    "private-runtime", "private-accessibility", "private-gtk-chooser-preferences",
    "installed-app", "configure-fixture", "first-owned-folder-picker",
    "in-app-deny", "native-no", "native-yes-exact-file", "native-existing-file-refusal",
    "revoke-output-folder", "verify-revoked-output-unoffered",
    "reload-interrupts-unapproved-workspace-run", "verify-reloaded-output-unoffered",
    "close-owned-runtime", "drain-owned-descendants", "drain-owned-fixture",
))
FLAGS = (
    "private_home_cwd_verified", "loopback_only_verified", "private_x11_dbus_verified",
    "private_gtk_preferences_verified", "owned_installed_executable_verified",
    "single_installed_webview_verified", "zero_discovery_posts_verified",
    "native_output_picker_verified", "exact_renderer_deny_verified",
    "native_no_verified", "native_yes_exact_bytes_verified",
    "collision_refused_original_identity_verified", "disconnect_tool_unoffered_verified",
    "reload_revoked_pending_consent_verified", "neighbor_and_output_identity_verified",
    "owned_app_exited", "owned_driver_exited", "owned_window_manager_exited",
    "private_subreaper_verified", "owned_descendants_reaped",
)

# Failure-only diagnostic vocabulary. No raw exception text, UI data, process
# identifier, path, label, action name or provider payload enters a receipt.
NATIVE_CHECKPOINTS=frozenset((
    "picker-target-identity","picker-owned-dialog-discovery","picker-location-discovery",
    "picker-focus-prepare","picker-focus-pre-effect","picker-text-prepare","picker-text-pre-effect",
    "picker-target-value-proof","picker-select-control-discovery","picker-select-action-initial",
    "picker-select-action-final","picker-select-pre-effect",
    "picker-show-location-provenance","picker-show-location-initial","picker-show-location-pre-effect",
    "picker-location-after-show-location",
))
NATIVE_REASONS=frozenset((
    "workspace-native-child-count-bound","workspace-native-child-missing-or-repeated",
    "workspace-native-child-count-changed","workspace-native-child-replaced",
    "workspace-native-relation-count-bound","workspace-native-label-count-bound",
    "workspace-native-label-owner-unproved","workspace-native-label-replaced",
    "workspace-native-label-count-changed","owned-output-picker-not-foreground",
    "owned-output-picker-handle-changed","owned-output-picker-owner-changed",
    "owned-output-picker-atspi-dialog-disappeared","owned-output-picker-atspi-dialog-identity-changed",
    "owned-output-picker-control-missing","owned-output-picker-control-ambiguous",
    "owned-output-picker-control-identity-changed","owned-output-picker-control-owner-changed",
    "owned-output-picker-control-not-visible","owned-output-picker-control-not-enabled","owned-output-picker-control-not-sensitive",
    "owned-output-picker-entry-interface-missing","picker-target-outside-private-fixture",
    "picker-target-not-private-directory","picker-target-identity-changed",
    "owned-output-picker-entry-path-mismatch","owned-output-picker-select-action-missing",
    "owned-output-picker-select-action-bound","owned-output-picker-select-action-changed",
    "owned-output-picker-select-action-ambiguous","owned-output-picker-select-action-replaced",
    "owned-output-picker-select-action-refused","owned-output-picker-entry-not-visible",
    "owned-output-picker-entry-component-missing","owned-output-picker-entry-focus-refused",
    "owned-output-picker-entry-not-focused","owned-output-picker-entry-editable-missing",
    "owned-output-picker-entry-focus-changed","owned-output-picker-entry-text-refused",
    "owned-output-picker-select-not-visible","installed-executable-identity-mismatch",
    "ambiguous-native-dialog-or-control","native-accessibility-tree-limit",
    "selected-folder-differs-from-exact-fixture",
    "picker-inner-chooser-missing-or-ambiguous","picker-inner-chooser-name-mismatch",
    "picker-owned-hierarchy-unproved","picker-location-layer-ambiguous-or-role-mismatch",
    "picker-location-attributes-unproved","picker-placeholder-hierarchy-unproved",
    "picker-placeholder-state-unproved","picker-location-layer-identity-changed",
    "picker-post-show-placeholder-required","picker-post-show-placeholder-lost","picker-post-show-placeholder-identity-changed",
    "picker-show-location-provenance-unverified","picker-show-location-stage-refused",
    "picker-show-location-action-unproved","picker-show-location-action-replaced",
    "picker-show-location-action-refused","owned-output-picker-entry-not-visible-after-show-location",
))
DIAGNOSTIC_REASONS=frozenset((
    "diagnostic-checkpoint-unrecognized","diagnostic-observation-unrecognized",
    "owned-process-unreadable","owned-process-lifetime-unproved","owned-process-uid-unproved",
    "owned-executable-unavailable","owned-executable-mismatch","owned-cwd-unavailable","owned-cwd-mismatch",
    "picker-target-resolution-unavailable","picker-target-metadata-unavailable",
    "x11-title-probe-failed","x11-title-ambiguous","x11-owner-probe-failed",
    "x11-owner-property-invalid","x11-owner-mismatch","x11-viewability-probe-failed","x11-foreground-probe-failed",
))
HINT_REASONS=frozenset((
    "atspi-owned-dialog-absent","x11-title-absent","x11-not-viewable","x11-not-foreground",
    "location-control-not-observed","select-control-not-observed","location-control-not-observed-after-show-location",
))
PENDING_HINTS={
    "owned-output-picker-not-foreground":frozenset(("atspi-owned-dialog-absent","x11-title-absent","x11-not-viewable","x11-not-foreground")),
    "owned-output-picker-entry-not-visible":frozenset(("location-control-not-observed",)),
    "owned-output-picker-select-not-visible":frozenset(("select-control-not-observed",)),
    "owned-output-picker-entry-not-visible-after-show-location":frozenset(("location-control-not-observed-after-show-location",)),
}
FAILURE_CHECKPOINTS=frozenset(FIRST_PICKER_CHECKPOINTS)|NATIVE_CHECKPOINTS|{"phase-entry"}
FAILURE_REASONS=NATIVE_REASONS|DIAGNOSTIC_REASONS|HINT_REASONS|(frozenset(FIRST_PICKER_CORE_FAILURES)-{"unknown"})|{"unclassified"}

class DiagnosticFailure(RuntimeError):
    def __init__(self,reason):
        self.reason=reason if type(reason) is str and reason in DIAGNOSTIC_REASONS else "unclassified"
        super().__init__(self.reason)

def diagnostic_require(ok,reason):
    if not ok:
        raise DiagnosticFailure(reason)

class FailureWitness:
    """One finite first-primary failure, captured before emergency cleanup.

    Diagnostic fields are not success evidence. No raw exception contents are
    retained here; only its transient identity distinguishes a later cleanup
    exception from the same primary error being re-raised.
    """
    def __init__(self):
        self.stage="private-runtime"
        self.checkpoint="phase-entry"
        self.hint=None
        self.primary=None
        self.primary_id=None
        self.cleanup="not-certified"

    def enter_phase(self,stage):
        require(type(stage) is str and stage in PHASES)
        self.stage=stage
        self.checkpoint="phase-entry"
        self.hint=None

    def mark_core(self,checkpoint):
        diagnostic_require(self.stage=="first-owned-folder-picker" and type(checkpoint) is str
                           and checkpoint in FIRST_PICKER_CHECKPOINTS,"diagnostic-checkpoint-unrecognized")
        self.checkpoint=checkpoint
        self.hint=None

    def mark_native(self,checkpoint):
        diagnostic_require(type(checkpoint) is str and checkpoint in NATIVE_CHECKPOINTS,
                           "diagnostic-checkpoint-unrecognized")
        if self.stage in PICKER_STAGES:
            self.checkpoint=checkpoint
            self.hint=None

    def observe(self,hint):
        diagnostic_require(hint is None or type(hint) is str and hint in HINT_REASONS,
                           "diagnostic-observation-unrecognized")
        if self.stage in PICKER_STAGES:
            self.hint=hint

    def cleanup_error(self):
        self.cleanup="cleanup-unverified"

    def classify(self,error):
        if self.stage not in PICKER_STAGES:
            return "unclassified"
        if type(error) is DiagnosticFailure:
            return error.reason if error.reason in DIAGNOSTIC_REASONS else "unclassified"
        if type(error) is NativeDialogError:
            code=error.category
            if type(code) is not str or code not in NATIVE_REASONS:
                return "unclassified"
            if self.hint in PENDING_HINTS.get(code,frozenset()):
                return self.hint
            return code
        if self.stage!="first-owned-folder-picker":return "unclassified"
        try:
            reason=classify_first_picker_failure(self.checkpoint,error)
        except Exception:
            return "unclassified"
        return reason if type(reason) is str and reason in FIRST_PICKER_CORE_FAILURES and reason!="unknown" else "unclassified"

    def capture(self,error):
        if self.primary is not None:
            if id(error)!=self.primary_id:
                self.cleanup_error()
            return
        if self.stage in {"close-owned-runtime","drain-owned-descendants","drain-owned-fixture"}:
            self.cleanup_error()
        try:
            reason=self.classify(error)
        except Exception:
            reason="unclassified"
        if reason not in FAILURE_REASONS or reason=="unknown":
            reason="unclassified"
        checkpoint=self.checkpoint if self.checkpoint in FAILURE_CHECKPOINTS else "phase-entry"
        self.primary=(self.stage,checkpoint,reason)
        self.primary_id=id(error)

    def receipt(self,source):
        stage,checkpoint,reason=self.primary or (self.stage,"phase-entry","unclassified")
        return {"source_commit":source,"status":"failed","stage":stage,"checkpoint":checkpoint,
                "reason":reason,"cleanup":self.cleanup}

def require(ok):
    if not ok:
        raise RuntimeError("closed native output fixture refused")

def private_directory(path):
    s=path.lstat()
    require(path.resolve(strict=True)==path and stat.S_ISDIR(s.st_mode)
            and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700)

def fixed_digest(path):
    s=path.lstat()
    require(stat.S_ISREG(s.st_mode) and 0<s.st_size<=512*1024*1024)
    h=hashlib.sha256()
    with path.open("rb") as fp:
        before=os.fstat(fp.fileno())
        require((s.st_dev,s.st_ino,s.st_size)==(before.st_dev,before.st_ino,before.st_size))
        for data in iter(lambda:fp.read(1<<20),b""):
            h.update(data)
        after=os.fstat(fp.fileno())
        require((s.st_dev,s.st_ino,s.st_size)==(after.st_dev,after.st_ino,after.st_size))
    return h.hexdigest()

def write_receipt(path, value):
    encoded=json.dumps(value,sort_keys=True,separators=(",",":"),ensure_ascii=True).encode("ascii")
    require(0<len(encoded)<=8192)
    with path.open("xb") as fp:
        fp.write(encoded)

def command(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.DEVNULL, timeout=5)

def wait(probe, seconds=20):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        if result:=probe():
            return result
        time.sleep(.2)
    raise RuntimeError("bounded native readiness")

def process_record(pid):
    if type(pid) is not int or pid<=1:
        raise RuntimeError("invalid process identity")
    proc=Path(f"/proc/{pid}")
    try:
        data=(proc/"stat").read_text()
        fields=data.rsplit(")",1)[1].split()
        return (int(fields[1]),int(fields[19]),proc.stat().st_uid)
    except FileNotFoundError:
        return None

def descendant(pid, parent):
    seen=set()
    for _ in range(32):
        if pid==parent:
            return True
        if pid<=1 or pid in seen:
            return False
        seen.add(pid)
        record=process_record(pid)
        if record is None or record[2]!=os.getuid():
            return False
        pid=record[0]
    return False

def exact_window(title, pid=None, foreground=True,observe=None):
    # The same read-only X11 probes. A fixed pending observation is emitted
    # only at an existing branch; no extra window query or raw value leaves.
    def note(hint):
        if observe is not None:observe(hint)
    def probe(reason,*args):
        try:
            return command(*args)
        except (OSError,subprocess.SubprocessError):
            raise DiagnosticFailure(reason) from None
    tree=probe("x11-title-probe-failed","xwininfo","-root","-tree")
    matches=re.findall(r'^\s*(0x[0-9a-fA-F]+) "'+re.escape(title)+r'"(?=[:\s]|$)',tree,re.M)
    diagnostic_require(len(matches)<=1,"x11-title-ambiguous")
    if not matches:
        note("x11-title-absent")
        return None
    handle=matches[0]
    prop=probe("x11-owner-probe-failed","xprop","-id",handle,"_NET_WM_PID")
    owner=re.fullmatch(r"_NET_WM_PID\(CARDINAL\) = (\d+)\s*",prop)
    diagnostic_require(owner is not None,"x11-owner-property-invalid")
    observed=int(owner[1])
    if pid is not None:
        diagnostic_require(observed==pid,"x11-owner-mismatch")
    if "Map State: IsViewable" not in probe("x11-viewability-probe-failed","xwininfo","-id",handle):
        note("x11-not-viewable")
        return None
    if foreground:
        active=probe("x11-foreground-probe-failed","xprop","-root","_NET_ACTIVE_WINDOW")
        match=re.search(r"window id # (0x[0-9a-fA-F]+)",active)
        if not match or int(match[1],16)!=int(handle,16):
            note("x11-not-foreground")
            return None
    note(None)
    return handle,observed

class OwnedApp:
    def __init__(self,pid,binary,webdriver_pid,home):
        self.pid=pid
        self.binary=binary
        self.webdriver_pid=webdriver_pid
        self.home=home
        require(home==Path.home() and home.resolve(strict=True)==home)
        record=process_record(pid)
        require(record is not None and record[2]==os.getuid() and descendant(pid,webdriver_pid))
        self.start=record[1]
        self.verify()
    def verify(self):
        try:
            record=process_record(self.pid)
        except (OSError,ValueError,IndexError):
            raise DiagnosticFailure("owned-process-unreadable") from None
        diagnostic_require(record is not None and record[1]==self.start,"owned-process-lifetime-unproved")
        diagnostic_require(record[2]==os.getuid(),"owned-process-uid-unproved")
        try:
            executable=Path(f"/proc/{self.pid}/exe").resolve(strict=True)
        except (OSError,RuntimeError):
            raise DiagnosticFailure("owned-executable-unavailable") from None
        diagnostic_require(executable==self.binary,"owned-executable-mismatch")
        try:
            cwd=Path(f"/proc/{self.pid}/cwd").resolve(strict=True)
        except (OSError,RuntimeError):
            raise DiagnosticFailure("owned-cwd-unavailable") from None
        diagnostic_require(cwd==self.home,"owned-cwd-mismatch")
    def exited(self):
        found=process_record(self.pid)
        return found is None or found[1]!=self.start

def gtk_maps_match(raw,device_major,device_minor,inode):
    # Exact loaded GTK metadata of the owned app only, never output maps.
    if type(raw) is not bytes or not 0<len(raw)<=2*1024*1024:return False
    seen=0;executable=False;canonical=str(GTK_LIBRARY).encode("ascii")
    for row in raw.splitlines():
        parts=row.split(None,5)
        if len(parts)<6 or b"/libgtk-3.so." not in parts[5]:continue
        if parts[5]!=canonical:return False
        try:
            device=parts[3].split(b":")
            if len(device)!=2 or int(device[0],16)!=device_major or int(device[1],16)!=device_minor or int(parts[4])!=inode:return False
        except ValueError:return False
        seen+=1
        if seen>32:return False
        executable|=b"x" in parts[1]
    return seen>0 and executable

def gtk_version_matches():
    # Version getters on same verified library only; never gtk_init.
    import ctypes
    lib=ctypes.CDLL(str(GTK_LIBRARY));actual=[]
    for name in ("gtk_get_major_version","gtk_get_minor_version","gtk_get_micro_version"):
        get=getattr(lib,name);get.argtypes=[];get.restype=ctypes.c_uint;actual.append(get())
    return tuple(actual)==(3,24,41)

def verify_gtk_provenance(app,version,digest):
    # Sterile parent authenticated downloaded exact Ubuntu package and
    # compared extracted bytes before isolation. Rebind to actual app map.
    app.verify()
    if (type(version) is not str or GTK_VERSION.fullmatch(version) is None
            or type(digest) is not str or HEX64.fullmatch(digest) is None):return False
    try:
        st=GTK_LIBRARY.lstat()
        if (not stat.S_ISREG(st.st_mode) or GTK_LIBRARY.resolve(strict=True)!=GTK_LIBRARY
                or fixed_digest(GTK_LIBRARY)!=digest):return False
        with Path(f"/proc/{app.pid}/maps").open("rb") as stream:
            maps=stream.read(2*1024*1024+1)
        verified=gtk_maps_match(maps,os.major(st.st_dev),os.minor(st.st_dev),st.st_ino) and gtk_version_matches()
        after=GTK_LIBRARY.lstat()
        verified=verified and (st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns,st.st_ctime_ns)==(after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns)
    except (OSError,RuntimeError,ValueError,AttributeError,TypeError):
        return False
    app.verify()
    return verified is True

class LocationActivation:
    """One optional action per exact expected output-picker stage, max two."""
    def __init__(self):
        self.proven=set();self.used=set();self.targets=[]
    def eligible(self,stage):
        return type(stage) is str and stage in PICKER_STAGES and stage not in self.used and len(self.used)<2
    def proved(self,stage):
        if not self.eligible(stage):raise NativeDialogError("picker-show-location-stage-refused")
        self.proven.add(stage)
    def consume(self,stage,handle,picker,inner):
        if (not self.eligible(stage) or stage not in self.proven or type(handle) is not str
                or re.fullmatch(r"0x[0-9a-fA-F]+",handle) is None or picker is None or inner is None or picker is inner
                or any(handle==old_handle or picker is old_picker or inner is old_inner for old_handle,old_picker,old_inner in self.targets)):
            raise NativeDialogError("picker-show-location-stage-refused")
        self.targets.append((handle,picker,inner));self.used.add(stage)  # before effect, no retry even on false/exception
    def receipt(self):
        require(self.used<=self.proven<=PICKER_STAGES and len(self.used)==len(self.targets)<=2)
        return {"first_picker":"first-owned-folder-picker" in self.used,
                "reload_picker":"reload-interrupts-unapproved-workspace-run" in self.used,
                "count":len(self.used),"compatible_gtk_provenance_verified":bool(self.proven)}

class StrictOwnedGtkDialogs(GtkDialogs):
    """Strict owned native output chooser; complete bounded matching.

    No basename/row fallback. The chosen direct child of the private HOME
    is typed through the unique owned visible editable Location control,
    never into an arbitrary focus or keyboard target.
    """
    def __init__(self,app,failure,activation,gtk_version,gtk_digest):
        self.owner=app
        self.failure=failure
        self.activation=activation
        self.gtk_version=gtk_version
        self.gtk_digest=gtk_digest
        self.picking=False
        self.picker_handle=None
        self.picker_node=None
        self.picker_entry=None
        self.picker_target=None
        self.picker_target_identity=None
        self.inner_node=None
        self.location_layer=None
        self.post_show_entry=None
        super().__init__(app.pid,app.binary)

    def mark(self,checkpoint):
        witness=getattr(self,"failure",None)
        if witness is not None:witness.mark_native(checkpoint)

    def observe(self,hint):
        witness=getattr(self,"failure",None)
        if witness is not None:witness.observe(hint)

    def verify_process(self):
        self.owner.verify()
        super().verify_process()

    def children(self,node):
        # In the historical adapter, min(128, count) could hide a competing
        # visible dialog/control. Refuse excess, missing, repeated or changing
        # entries instead of ever searching a truncated accessibility tree.
        count=node.get_child_count()
        if type(count) is not int or not 0<=count<=128:
            raise NativeDialogError("workspace-native-child-count-bound")
        children=[]
        for i in range(count):
            child=node.get_child_at_index(i)
            if child is None or any(child is previous for previous in children):
                raise NativeDialogError("workspace-native-child-missing-or-repeated")
            children.append(child)
        if node.get_child_count()!=count:
            raise NativeDialogError("workspace-native-child-count-changed")
        for i,child in enumerate(children):
            if node.get_child_at_index(i) is not child:
                raise NativeDialogError("workspace-native-child-replaced")
        if node.get_child_count()!=count:
            raise NativeDialogError("workspace-native-child-count-changed")
        return children

    def named_location_entry(self,node):
        names={(node.get_name() or "").strip().rstrip(":").casefold()}
        relations=node.get_relation_set() or []
        if len(relations)>32:
            raise NativeDialogError("workspace-native-relation-count-bound")
        for relation in relations:
            if relation.get_relation_type()!=self.at.RelationType.LABELLED_BY:
                continue
            count=relation.get_n_targets()
            if type(count) is not int or not 0<=count<=4:
                raise NativeDialogError("workspace-native-label-count-bound")
            labels=[]
            for idx in range(count):
                label=relation.get_target(idx)
                if label is None or label.get_process_id()!=self.pid or any(label is previous for previous in labels):
                    raise NativeDialogError("workspace-native-label-owner-unproved")
                labels.append(label)
                names.add((label.get_name() or "").strip().rstrip(":").casefold())
            for idx,label in enumerate(labels):
                if relation.get_target(idx) is not label:
                    raise NativeDialogError("workspace-native-label-replaced")
            if relation.get_n_targets()!=count:
                raise NativeDialogError("workspace-native-label-count-changed")
        return bool(names & {"location","file name","name"})

    def current_picker(self):
        self.owner.verify()
        got=exact_window(PICK,self.pid,observe=self.observe)
        if got is None:
            raise NativeDialogError("owned-output-picker-not-foreground")
        if got[0]!=self.picker_handle:
            raise NativeDialogError("owned-output-picker-handle-changed")
        if got[1]!=self.pid:
            raise NativeDialogError("owned-output-picker-owner-changed")
        return got

    def verified_picker(self):
        self.current_picker()
        current=super().dialog(PICK)
        if current is None:
            raise NativeDialogError("owned-output-picker-atspi-dialog-disappeared")
        if current is not self.picker_node:
            raise NativeDialogError("owned-output-picker-atspi-dialog-identity-changed")
        self.current_picker()
        return current

    def exact_control(self,matches,expected=None,allow_wait=False):
        # Only the same live owned object, never an equal-looking row or stale
        # control. No fallback if accessibility proxies cannot be reidentified.
        if not matches and allow_wait and expected is None:
            return None
        if not matches:
            raise NativeDialogError("owned-output-picker-control-missing")
        if len(matches)!=1:
            raise NativeDialogError("owned-output-picker-control-ambiguous")
        if expected is not None and matches[0] is not expected:
            raise NativeDialogError("owned-output-picker-control-identity-changed")
        item=matches[0]
        states=item.get_state_set()
        if item.get_process_id()!=self.pid:
            raise NativeDialogError("owned-output-picker-control-owner-changed")
        if not self.visible(item):
            raise NativeDialogError("owned-output-picker-control-not-visible")
        if not states.contains(self.at.StateType.ENABLED):
            raise NativeDialogError("owned-output-picker-control-not-enabled")
        if not states.contains(self.at.StateType.SENSITIVE):
            raise NativeDialogError("owned-output-picker-control-not-sensitive")
        self.verified_picker()
        return item

    def visible_owned_tree(self,root):
        # Same complete bounded traversal, exact private owned picker only.
        queue=[root];found=[]
        for _ in range(384):
            if not queue:return found
            node=queue.pop(0)
            if self.visible(node) and node.get_process_id()==self.pid:found.append(node)
            queue.extend(self.children(node))
        raise NativeDialogError("native-accessibility-tree-limit")

    def owned_chain(self,node,ancestor):
        # Exact actual parent chain and direct-child identity, bounded.
        seen=[]
        for _ in range(32):
            if node.get_process_id()!=self.pid or any(node is old for old in seen):
                raise NativeDialogError("picker-owned-hierarchy-unproved")
            if node is ancestor:return
            seen.append(node);parent=node.get_parent()
            if parent is None or parent.get_process_id()!=self.pid or sum(child is node for child in self.children(parent))!=1:
                raise NativeDialogError("picker-owned-hierarchy-unproved")
            node=parent
        raise NativeDialogError("picker-owned-hierarchy-unproved")

    def exact_inner(self,root,nodes):
        # Outer GtkFileChooserDialog is separately pinned, also FILE_CHOOSER.
        # Exactly one visible owned descendant chooser; no competing role.
        candidates=[node for node in nodes if node is not root and node.get_role()==self.at.Role.FILE_CHOOSER]
        if len(candidates)!=1:raise NativeDialogError("picker-inner-chooser-missing-or-ambiguous")
        inner=self.exact_control(candidates,self.inner_node)
        if inner.get_name()!="File Chooser Widget":raise NativeDialogError("picker-inner-chooser-name-mismatch")
        self.owned_chain(inner,root);self.inner_node=inner
        return inner

    def current_inner(self):
        root=self.verified_picker()
        return self.exact_inner(root,self.visible_owned_tree(root))

    def source_location_matches(self,inner,nodes,text_nodes):
        # GTK source-backed actual placeholder, exact named direct parent.
        layers=[node for node in nodes if node.get_name()=="Location Layer"]
        if len(layers)>1:raise NativeDialogError("picker-location-layer-ambiguous-or-role-mismatch")
        layer=layers[0] if layers else None
        if layer is not None:
            if layer.get_role()!=self.at.Role.FILLER:raise NativeDialogError("picker-location-layer-ambiguous-or-role-mismatch")
            self.owned_chain(layer,inner)
        if self.location_layer is not None and layer is not self.location_layer:
            raise NativeDialogError("picker-location-layer-identity-changed")
        matched=[]
        for node in text_nodes:
            attrs=node.get_attributes()
            if type(attrs) is not dict or len(attrs)>64:raise NativeDialogError("picker-location-attributes-unproved")
            if attrs.get("placeholder-text")!="Location":continue
            if (layer is None or node.get_role()!=self.at.Role.TEXT or node.get_parent() is not layer
                    or sum(child is node for child in self.children(layer))!=1):
                raise NativeDialogError("picker-placeholder-hierarchy-unproved")
            states=node.get_state_set()
            if (not states.contains(self.at.StateType.EDITABLE) or not states.contains(self.at.StateType.SINGLE_LINE)
                    or not states.contains(self.at.StateType.ENABLED) or not states.contains(self.at.StateType.SENSITIVE)):
                raise NativeDialogError("picker-placeholder-state-unproved")
            self.owned_chain(node,inner);matched.append(node)
        if matched:self.location_layer=layer
        return matched

    def verified_location(self,expected=None,allow_wait=False):
        root=self.verified_picker();nodes=self.visible_owned_tree(root);inner=self.exact_inner(root,nodes)
        roles={self.at.Role.TEXT,self.at.Role.ENTRY}
        text_nodes=[node for node in nodes if node.get_role() in roles]
        matches=[node for node in text_nodes if self.named_location_entry(node)]
        for node in matches:self.owned_chain(node,inner)
        source=self.source_location_matches(inner,nodes,text_nodes)
        for node in source:
            if not any(node is existing for existing in matches):matches.append(node)
        after_show=self.failure.stage in self.activation.used
        # After a consumed show_location action, a name-only entry does not
        # prove that the exact source-backed Location Layer was made visible.
        # Waiting is permitted only for complete absence before the first
        # entry. Once observed, the same exact source placeholder must remain.
        if after_show:
            if not source:
                if self.post_show_entry is not None or expected is not None:
                    raise NativeDialogError("picker-post-show-placeholder-lost")
                if matches:
                    raise NativeDialogError("picker-post-show-placeholder-required")
            elif len(source)!=1 or len(matches)!=1 or matches[0] is not source[0]:
                raise NativeDialogError("owned-output-picker-control-ambiguous")
            elif self.post_show_entry is not None and source[0] is not self.post_show_entry:
                raise NativeDialogError("picker-post-show-placeholder-identity-changed")
        item=self.exact_control(matches,expected,allow_wait)
        if item is None:
            self.observe("location-control-not-observed-after-show-location" if after_show else "location-control-not-observed")
        if item is not None and (item.get_editable_text_iface() is None or item.get_component_iface() is None
                                 or item.get_text_iface() is None):
            raise NativeDialogError("owned-output-picker-entry-interface-missing")
        if after_show and item is not None:self.post_show_entry=item
        return item

    def show_location_witness(self,action):
        # Exact singleton action from reviewed GTK chooser class, no alias.
        if action is None:raise NativeDialogError("picker-show-location-action-unproved")
        count=action.get_n_actions()
        if type(count) is not int or count!=1:raise NativeDialogError("picker-show-location-action-unproved")
        names=(action.get_action_name(0),)
        if names!=("show_location",) or action.get_n_actions()!=count:
            raise NativeDialogError("picker-show-location-action-unproved")
        return names

    def optional_location(self):
        # Only after bounded complete absence; if entry appears, no action.
        if (not self.picking or self.picker_target is None
                or self.target_identity(self.picker_target)!=self.picker_target_identity):
            raise NativeDialogError("picker-target-identity-changed")
        entry=self.verified_location(allow_wait=True)
        if entry is not None:return entry
        stage=self.failure.stage
        if not self.activation.eligible(stage):raise NativeDialogError("picker-show-location-stage-refused")
        self.mark("picker-show-location-provenance")
        if not verify_gtk_provenance(self.owner,self.gtk_version,self.gtk_digest):
            raise NativeDialogError("picker-show-location-provenance-unverified")
        self.activation.proved(stage)
        self.mark("picker-show-location-initial")
        entry=self.verified_location(allow_wait=True)
        if entry is not None:return entry
        inner=self.current_inner();action=inner.get_action_iface();first=self.show_location_witness(action)
        self.mark("picker-show-location-pre-effect")
        # Rebind provenance before the effect, then repeat complete current
        # absence/owner/chooser/action identity and singleton witness.
        if not verify_gtk_provenance(self.owner,self.gtk_version,self.gtk_digest):
            raise NativeDialogError("picker-show-location-provenance-unverified")
        if (self.failure.stage!=stage or not self.picking
                or self.target_identity(self.picker_target)!=self.picker_target_identity):
            raise NativeDialogError("picker-show-location-stage-refused")
        entry=self.verified_location(allow_wait=True)
        if entry is not None:return entry
        observed=self.inner_node;latest=observed.get_action_iface()
        if observed is not inner or latest is not action:raise NativeDialogError("picker-show-location-action-replaced")
        self.current_picker()
        if self.show_location_witness(latest)!=first:raise NativeDialogError("picker-show-location-action-unproved")
        self.current_picker()
        if self.failure.stage!=stage or not self.picking:
            raise NativeDialogError("picker-show-location-stage-refused")
        self.activation.consume(stage,self.picker_handle,self.picker_node,inner)
        if not latest.do_action(0):raise NativeDialogError("picker-show-location-action-refused")
        self.mark("picker-location-after-show-location")
        return until(lambda:self.verified_location(allow_wait=True),"owned-output-picker-entry-not-visible-after-show-location")

    def verified_select(self,expected=None,allow_wait=False):
        root=self.verified_picker()
        matches=self.controls(root,{"Select","Open"},{self.at.Role.PUSH_BUTTON})
        item=self.exact_control(matches,expected,allow_wait)
        if item is None:self.observe("select-control-not-observed")
        return item

    def target_identity(self,target):
        home=self.owner.home
        self.verify_process()
        if target.parent!=home:
            raise NativeDialogError("picker-target-outside-private-fixture")
        try:
            resolved=target.resolve(strict=True)
        except (OSError,RuntimeError):
            raise DiagnosticFailure("picker-target-resolution-unavailable") from None
        if target!=resolved or not target.name.startswith("manus-workspace-output-"):
            raise NativeDialogError("picker-target-outside-private-fixture")
        try:
            record=target.lstat()
        except OSError:
            raise DiagnosticFailure("picker-target-metadata-unavailable") from None
        if not stat.S_ISDIR(record.st_mode):
            raise NativeDialogError("picker-target-not-private-directory")
        return record.st_dev,record.st_ino

    def verified_target_value(self):
        if (self.picker_entry is None or self.picker_target is None
                or self.target_identity(self.picker_target)!=self.picker_target_identity):
            raise NativeDialogError("picker-target-identity-changed")
        entry=self.verified_location(self.picker_entry)
        if entry.get_text_iface().get_text(0,-1)!=str(self.picker_target):
            raise NativeDialogError("owned-output-picker-entry-path-mismatch")
        return entry

    def action_witness(self,action):
        if action is None:
            raise NativeDialogError("owned-output-picker-select-action-missing")
        count=action.get_n_actions()
        if type(count) is not int or not 1<=count<=16:
            raise NativeDialogError("owned-output-picker-select-action-bound")
        # Enumerate every bounded current name, including unallowed actions.
        # The action count alone cannot detect an added second allowed action.
        names=tuple(action.get_action_name(i) for i in range(count))
        if (any(type(name) is not str or not 1<=len(name)<=128 for name in names)
                or action.get_n_actions()!=count):
            raise NativeDialogError("owned-output-picker-select-action-changed")
        allowed={"click","press","activate"}
        matches=[(i,name) for i,name in enumerate(names) if name.lower() in allowed]
        if len(matches)!=1:
            raise NativeDialogError("owned-output-picker-select-action-ambiguous")
        return names,matches[0]

    def press(self,control):
        if not self.picking:
            return super().press(control)
        self.mark("picker-select-action-initial")
        self.verified_target_value()
        current=self.verified_select(control)
        action=current.get_action_iface()
        original=self.action_witness(action)
        # Reacquire the exact picker + same control + owner + enabled state
        # and the complete current action interface immediately before effect.
        self.mark("picker-select-action-final")
        self.verified_target_value()
        observed=self.verified_select(current)
        latest=observed.get_action_iface()
        if latest is not action:
            raise NativeDialogError("owned-output-picker-select-action-replaced")
        self.current_picker()
        final=self.action_witness(latest)
        if final!=original:
            raise NativeDialogError("owned-output-picker-select-action-changed")
        self.mark("picker-select-pre-effect")
        self.current_picker()
        if not latest.do_action(final[1][0]):
            raise NativeDialogError("owned-output-picker-select-action-refused")

    def pick(self,target):
        self.mark("picker-target-identity")
        identity=self.target_identity(target)
        # Wait only for the actual app-owned chooser to become foreground by
        # normal GTK behavior. Never force focus on an X11 window.
        def owned_picker():
            node=super(StrictOwnedGtkDialogs,self).dialog(PICK)
            if node is None:
                self.observe("atspi-owned-dialog-absent")
                return None
            window=exact_window(PICK,self.pid,observe=self.observe)
            return (node,window[0]) if window else None
        self.mark("picker-owned-dialog-discovery")
        self.picker_node,self.picker_handle=until(owned_picker,"owned-output-picker-not-foreground")
        self.inner_node=None
        self.location_layer=None
        self.post_show_entry=None
        self.picking=True
        self.picker_target=target
        self.picker_target_identity=identity
        try:
            # Require the exact named editable Location entry. If GTK exposes
            # only a basename row or another control, fail without any effect.
            self.mark("picker-location-discovery")
            try:
                entry=until(lambda:self.verified_location(allow_wait=True),"owned-output-picker-entry-not-visible")
            except NativeDialogError as error:
                if error.category!="owned-output-picker-entry-not-visible":raise
                entry=self.optional_location()
            self.picker_entry=entry
            self.mark("picker-focus-prepare")
            current=self.verified_location(entry)
            component=current.get_component_iface()
            if component is None:
                raise NativeDialogError("owned-output-picker-entry-component-missing")
            self.mark("picker-focus-pre-effect")
            self.verified_location(entry)
            self.current_picker()
            if not component.grab_focus():
                raise NativeDialogError("owned-output-picker-entry-focus-refused")
            self.mark("picker-text-prepare")
            current=self.verified_location(entry)
            if not current.get_state_set().contains(self.at.StateType.FOCUSED):
                raise NativeDialogError("owned-output-picker-entry-not-focused")
            editable=current.get_editable_text_iface()
            if editable is None:
                raise NativeDialogError("owned-output-picker-entry-editable-missing")
            self.mark("picker-text-pre-effect")
            focused=self.verified_location(entry)
            if not focused.get_state_set().contains(self.at.StateType.FOCUSED):
                raise NativeDialogError("owned-output-picker-entry-focus-changed")
            self.current_picker()
            if not editable.set_text_contents(str(target)):
                raise NativeDialogError("owned-output-picker-entry-text-refused")
            self.mark("picker-target-value-proof")
            self.verified_target_value()
            self.mark("picker-select-control-discovery")
            control=until(lambda:self.verified_select(allow_wait=True),"owned-output-picker-select-not-visible")
            self.press(control)
        finally:
            self.picking=False
            self.picker_handle=None
            self.picker_node=None
            self.picker_entry=None
            self.picker_target=None
            self.picker_target_identity=None
            self.inner_node=None
            self.location_layer=None
            self.post_show_entry=None

def wm_ready(process):
    require(process.poll() is None)
    value=re.search(r"window id # (0x[0-9a-fA-F]+)",command("xprop","-root","_NET_SUPPORTING_WM_CHECK"))
    return value is not None and int(value[1],16)!=0

def driver_ready(process):
    from urllib.request import urlopen
    require(process.poll() is None)
    try:
        with urlopen("http://127.0.0.1:4445/status",timeout=2) as fp:
            return fp.status==200 and json.load(fp).get("value",{}).get("ready") is True
    except OSError:
        return False

def stop_owned(process):
    # Popen owns the child. Never kill by name/window or a guessed PID.
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=4)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=4)
    require(process.poll() is not None)

def set_subreaper():
    # Linux-only test process. The private wrapper becomes the reparenting
    # destination for orphaned descendants, not a general process manager.
    import ctypes
    libc=ctypes.CDLL(None,use_errno=True)
    prctl=libc.prctl
    prctl.argtypes=[ctypes.c_int,ctypes.c_ulong,ctypes.c_ulong,ctypes.c_ulong,ctypes.c_ulong]
    prctl.restype=ctypes.c_int
    require(prctl(36,1,0,0,0)==0)  # PR_SET_CHILD_SUBREAPER
    require(get_subreaper(prctl))

def get_subreaper(prctl=None):
    import ctypes
    if prctl is None:
        libc=ctypes.CDLL(None,use_errno=True)
        prctl=libc.prctl
        prctl.argtypes=[ctypes.c_int,ctypes.c_ulong,ctypes.c_ulong,ctypes.c_ulong,ctypes.c_ulong]
        prctl.restype=ctypes.c_int
    value=ctypes.c_int(-1)
    return prctl(37,ctypes.addressof(value),0,0,0)==0 and value.value==1  # PR_GET_CHILD_SUBREAPER

def drain_owned_descendants(seconds=12):
    # Called only after exact owned app exit and explicit Popen waits. Kernel
    # waitpid(-1) can affect only this private wrapper's own/adopted children.
    # ECHILD proves all such descendants are gone, without a host process scan.
    require(get_subreaper())
    deadline=time.monotonic()+seconds
    reaped=0
    while time.monotonic()<deadline:
        try:
            pid,_=os.waitpid(-1,os.WNOHANG)
        except ChildProcessError as error:
            require(error.errno==errno.ECHILD)
            return
        except InterruptedError:
            continue
        require(type(pid) is int and pid>=0)
        if pid:
            reaped+=1
            require(reaped<=128)
        else:
            time.sleep(min(.05,max(0,deadline-time.monotonic())))
    raise RuntimeError("owned descendants exceeded bounded teardown")

def installed_suite(work,binary,flags,phase,failure,activation,gtk_version,gtk_digest):
    from selenium import webdriver
    from selenium.webdriver.common.options import ArgOptions
    from selenium.webdriver.remote.remote_connection import RemoteConnection
    hosted_only()
    require(sys.platform=="linux" and {name for _,name in socket.if_nameindex()}=={"lo"})
    flags["loopback_only_verified"]=True
    temp=Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    home=work/"home";xdg=work/"xdg"
    for p in (work,home,xdg,work.parent):
        private_directory(p)
    require(work.parent==temp/"manus-workspace-output-proof" and work.name=="runtime"
            and home==Path.cwd()==Path.home() and Path(os.environ["XDG_RUNTIME_DIR"])==xdg)
    require(binary==Path("/usr/bin/manus-tauri") and binary.resolve(strict=True)==binary)
    flags["private_home_cwd_verified"]=True
    set_subreaper()
    flags["private_subreaper_verified"]=True
    phase("private-accessibility")
    require(bool(os.environ.get("DISPLAY")) and bool(os.environ.get("DBUS_SESSION_BUS_ADDRESS")))
    subprocess.run(["gdbus","call","--session","--dest","org.a11y.Bus",
                    "--object-path","/org/a11y/bus","--method","org.a11y.Bus.GetAddress"],
                   stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True,timeout=12)
    flags["private_x11_dbus_verified"]=True
    phase("private-gtk-chooser-preferences")
    for key,value in (("startup-mode","cwd"),("location-mode","filename-entry")):
        args=["org.gtk.Settings.FileChooser",key]
        subprocess.run(["gsettings","set",*args,value],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True,timeout=6)
        require(command("gsettings","get",*args).strip()==repr(value))
    flags["private_gtk_preferences_verified"]=True
    phase("installed-app")
    # Bounded remote command timeouts, with whole invocation independently
    # bounded by the private shell. Refuse unsupported Selenium instead of retry.
    RemoteConnection.set_timeout(12)
    with owned_fixture_provider() as fixture, (work/"webdriver.log").open("xb") as log:
        requests=fixture.requests
        require(type(requests) is list and not requests)
        fixture.assert_ui_owner(requests)
        wm=subprocess.Popen(["openbox","--sm-disable"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        wd=None;driver=None;app=None
        try:
            wait(lambda:wm_ready(wm))
            wd=subprocess.Popen(["WebKitWebDriver","--port=4445","--host=127.0.0.1"],stdout=log,stderr=subprocess.STDOUT)
            wait(lambda:driver_ready(wd))
            options=ArgOptions()
            options.set_capability("webkitgtk:browserOptions",{"binary":str(binary),"args":[]})
            fixture.assert_ui_owner(requests)
            driver=webdriver.Remote(command_executor="http://127.0.0.1:4445",options=options)
            verify_webview(driver)
            require(driver.current_url=="tauri://localhost" or driver.current_url.startswith(("tauri://localhost/","tauri://localhost?")))
            _,pid=wait(lambda:exact_window("Manus Agent"))
            app=OwnedApp(pid,binary,wd.pid,home)
            flags["owned_installed_executable_verified"]=True
            flags["single_installed_webview_verified"]=True
            dialogs=StrictOwnedGtkDialogs(app,failure,activation,gtk_version,gtk_digest)
            phase("configure-fixture")
            configure_fixture(driver,fixture_owner=fixture,fixture_requests=requests)
            verify_webview(driver);app.verify()
            require(fixture.requests is requests and requests==[])
            flags["zero_discovery_posts_verified"]=True
            checks=[]
            expected=run_workspace_cases(driver,dialogs,home,checks,phase,fixture_owner=fixture,fixture_requests=requests,picker_checkpoint=failure.mark_core,picker_failure=failure.capture)
            require(type(expected) is tuple and expected==EXPECTED_WORKSPACE_REQUESTS
                    and tuple(checks)==CASE_CHECKS and fixture.requests is requests)
            for key in FLAGS[7:15]:
                flags[key]=True
            phase("close-owned-runtime")
            fixture.assert_ui_owner(requests)
            driver.quit()
            driver=None
            wait(app.exited,15)
            flags["owned_app_exited"]=True
        except Exception as error:
            failure.capture(error)
            raise
        finally:
            # Emergency cleanup is not acceptance; any exception propagates.
            try:
                if driver is not None:
                    try:driver.quit()
                    except Exception:failure.cleanup_error()
            finally:
                try:
                    if wd is not None:stop_owned(wd)
                except Exception:
                    failure.cleanup_error()
                    raise
                finally:
                    try:stop_owned(wm)
                    except Exception:
                        failure.cleanup_error()
                        raise
        require(app is not None and app.exited() and wd is not None and wd.poll() is not None and wm.poll() is not None)
        flags["owned_driver_exited"]=True
        flags["owned_window_manager_exited"]=True
        phase("drain-owned-descendants")
        drain_owned_descendants()
        flags["owned_descendants_reaped"]=True
        phase("drain-owned-fixture")
        drain=fixture.finalize(requests,expected,owned_app_exited=(flags["owned_app_exited"] and flags["owned_descendants_reaped"]))
    # Final proof is possible only after the context finalized all its owned
    # worker/socket lifetimes. No new code may touch a service or app here.
    require(set(flags)==set(FLAGS) and all(flag is True for flag in flags.values()))
    return drain

def main(argv):
    require(len(argv)==8)
    work,binary,receipt=map(Path,argv[:3])
    source,deb_digest,exe_digest,gtk_version,gtk_digest=argv[3:]
    require(HEX40.fullmatch(source) is not None and all(HEX64.fullmatch(x) is not None for x in (deb_digest,exe_digest)))
    require(receipt==work.parent/"receipt.json" and not os.path.lexists(receipt))
    flags={key:False for key in FLAGS};failure=FailureWitness();activation=LocationActivation()
    def phase(label):
        failure.enter_phase(label)
    try:
        require(fixed_digest(binary)==exe_digest)
        drain=installed_suite(work,binary,flags,phase,failure,activation,gtk_version,gtk_digest)
        require(fixed_digest(binary)==exe_digest)
        value={"source_commit":source,"status":"passed","stage":"complete","package_sha256":deb_digest,
               "installed_exe_sha256":exe_digest,"checks":flags,"drain":drain,
               "fixture_cases":len(CASES),"observations":EXPECTED_WORKSPACE_REQUESTS.count("observation"),"location_activation":activation.receipt()}
        write_receipt(receipt,value)
        return 0
    except Exception as error:
        # Keep the first finite reason even if later cleanup failed. Failure
        # cleanup is never certified; no raw exception or payload is retained.
        failure.capture(error)
        write_receipt(receipt,failure.receipt(source))
        return 1

if __name__=="__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Exception:
        sys.exit(1)
