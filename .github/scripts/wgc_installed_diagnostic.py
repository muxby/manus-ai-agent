"""Failure-only fixed labels from the private owned WGC fixture receipt.
Never prints raw receipt/error, accepts success, or changes the native gate.
"""
import json, os, re, stat, subprocess, sys
from pathlib import Path

STAGES=frozenset((
    'startup-entry', 'startup-assembly-desktop', 'startup-caption-interop', 'startup-installer-identity',
    'startup-webview-runtime', 'startup-nsis-install', 'startup-installed-executable', 'startup-fixture-load',
    'fixture-host-build', 'fixture-target-start', 'fixture-decoy-start', 'fixture-cover-check',
    'startup-app-launch', 'startup-main-window', 'startup-first-run', 'startup-caption-targets',
    'startup-caption-state', 'startup-skip-setup', 'preview-open', 'picker-web-control',
    'picker-foreground-owner', 'picker-native-dialog', 'picker-button-proof', 'picker-confirm-empty',
    'picker-confirm-target', 'picker-button-invoke', 'picker-list-select', 'preview-cancel-result',
    'preview-no-selection-result', 'preview-cover-proof', 'frame-result', 'frame-sharing-stopped',
    'ocr-before-request', 'ocr-result', 'preview-discard-reopen', 'stale-target-before-close',
    'stale-target-close', 'stale-target-replacement', 'stale-target-refusal', 'ambiguity-fixture',
    'ambiguity-refusal', 'ambiguity-recovery', 'preview-close', 'fixture-cleanup',
    'startup-settings-ai', 'startup-ollama', 'startup-endpoint', 'startup-close',
))
PICKER_CASES=frozenset(('cancel','no-selection','selected-window','closed-target'))
PICKER_STATES=frozenset((
    'waiting-for-web-control','waiting-for-foreground-owner','waiting-for-owned-dialog','verified-owned-dialog',
    'unsupported-session','main-window-not-foreground','main-window-unavailable','main-window-handle-unavailable',
    'previous-picker-open','capture-restart-required','catalog-unavailable','catalog-empty','catalog-invalid-label',
    'catalog-ambiguous-label','catalog-too-many','preview-binding-changed','native-dialog-failed',
    'native-dialog-creation-failed','native-dialog-owner-rejected','native-list-state-unavailable',
    'native-list-control-unavailable','native-list-rows-unavailable','native-list-mapping-invalid',
    'native-list-default-selection-invalid','native-list-selection-inconsistent','native-dialog-missing-result',
))
BUTTON_STATES=frozenset(('verifying-native-button','native-button-label-or-foreground-unverified','uia-button-process-mismatch',
    'native-button-changed','verified-uia-button-dispatched','verified-native-button-dispatched'))
OCR_STATES=frozenset(('not-started','reading','worker-timeout','asset-verification-failed','isolated-worker-start-failed',
    'engine-init-failed','recognition-failed','engine-error','missing-local-snapshot','worker-input-failed','empty-result','text-read-locally'))
FIXTURE_ROLES=frozenset(('target','decoy'))
FIXTURE_PARENT_STATES=frozenset(('parent-start-process','parent-await-window','parent-child-exited-zero','parent-child-exited-nonzero',
    'parent-window-missing','parent-window-verified','parent-title-mismatch'))
FIXTURE_CHILD_STATES=frozenset(('parent-created','child-host-guard','child-assemblies','child-visual-styles','child-form-type',
    'child-form-instance','child-screen-workarea','child-form-layout','child-label','child-run-enter','child-shown','child-run-returned'))
FIXTURE_STAGES={'fixture-target-start':'target','fixture-decoy-start':'decoy','stale-target-replacement':'target','ambiguity-fixture':'target'}
MAX_RECEIPT=262144
FIELDS=('stage','picker','picker-state','button-state','ocr-state','fixture-role','fixture-parent','fixture-child')

def fixed(value,allowed):
    return value if type(value) is str and value in allowed else 'unknown'

def latest(value):
    return value[-1] if type(value) is list and 1<=len(value)<=16 and type(value[-1]) is dict else {}

def project(data,head):
    unknown=dict.fromkeys(FIELDS,'unknown')
    if type(head) is not str or not re.fullmatch(r'[0-9a-f]{40}',head) or type(data) is not dict or data.get('source_commit')!=head or data.get('runner')!='Windows' or data.get('status')!='failed':
        return unknown
    stage=fixed(data.get('capture_fixed_stage'),STAGES)
    if stage=='unknown':return unknown
    attempt=latest(data.get('capture_picker_attempts'))
    button=latest(data.get('capture_button_paths'))
    ocr=data.get('capture_ocr');ocr=ocr if type(ocr) is dict else {}
    # Optional states are merely last-known fixed labels, not independent
    # proof of a current action. Never print case/outcome/error from arbitrary
    # receipt data; no user title, OCR text, filepath or exception projection.
    case=fixed(attempt.get('case'),PICKER_CASES)
    button_state=fixed(button.get('outcome'),BUTTON_STATES) if case!='unknown' and button.get('case')==case else 'unknown'
    fixture=data.get('capture_fixture_start_failure');fixture=fixture if type(fixture) is dict else {}
    role=fixed(fixture.get('role'),FIXTURE_ROLES)
    if FIXTURE_STAGES.get(stage)!=role:role='unknown';fixture={}
    return {'stage':stage,'picker':case,
        'picker-state':fixed(attempt.get('phase'),PICKER_STATES),
        'button-state':button_state,
        'ocr-state':fixed(ocr.get('status'),OCR_STATES),
        'fixture-role':role,'fixture-parent':fixed(fixture.get('phase'),FIXTURE_PARENT_STATES),
        'fixture-child':fixed(fixture.get('child'),FIXTURE_CHILD_STATES)}

def output(result):
    allowed=(STAGES,PICKER_CASES,PICKER_STATES,BUTTON_STATES,OCR_STATES,FIXTURE_ROLES,FIXTURE_PARENT_STATES,FIXTURE_CHILD_STATES)
    values=[fixed(result.get(key),kinds) for key,kinds in zip(FIELDS,allowed)]
    return 'FAIL: read-only WGC installed diagnostic '+ '; '.join(key+'='+value for key,value in zip(FIELDS,values))+'.'

def unique(pairs):
    result={}
    for key,val in pairs:
        if key in result:raise ValueError('duplicate')
        result[key]=val
    return result

def nonfinite(_):raise ValueError('nonfinite')

def read_fixed_receipt(repo):
    folder=repo/'native-smoke-evidence';path=folder/'windows-startup.json'
    if repo.resolve(strict=True)!=repo or folder.resolve(strict=True)!=folder or path.resolve(strict=True)!=path:raise ValueError('path')
    d=folder.lstat();s=path.lstat()
    if not stat.S_ISDIR(d.st_mode) or not stat.S_ISREG(s.st_mode) or getattr(d,'st_file_attributes',0)&1024 or getattr(s,'st_file_attributes',0)&1024 or s.st_nlink!=1 or not 0<s.st_size<=MAX_RECEIPT:raise ValueError('type')
    identity=lambda v:(v.st_dev,v.st_ino,v.st_size,v.st_nlink,v.st_mtime_ns)
    with path.open('rb') as f:
        if identity(os.fstat(f.fileno()))!=identity(s):raise ValueError('changed')
        raw=f.read(MAX_RECEIPT+1)
        if len(raw)!=s.st_size or identity(os.fstat(f.fileno()))!=identity(s):raise ValueError('changed')
    if identity(path.lstat())!=identity(s):raise ValueError('changed')
    return json.loads(raw.decode('utf-8-sig'),object_pairs_hook=unique,parse_constant=nonfinite)

def main():
    unknown=dict.fromkeys(FIELDS,'unknown')
    try:
        if len(sys.argv)!=2:raise ValueError('argument')
        head=sys.argv[1]
        if not re.fullmatch(r'[0-9a-f]{40}',head) or subprocess.check_output(['git','rev-parse','HEAD'],stderr=subprocess.DEVNULL).decode().strip()!=head:raise ValueError('identity')
        result=project(read_fixed_receipt(Path.cwd()),head)
    except Exception:result=unknown
    print(output(result))

if __name__=='__main__':main()
