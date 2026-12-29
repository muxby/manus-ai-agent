#!/usr/bin/env bash
# Inert diagnostic recipe; no workflow invokes it. No user computer or
# network/inference access is added to the product. A separate reviewed
# activation must pin this exact source, package/ACL guard, and owner gate.
set -euo pipefail

# Runner-only fixed phase status, separate from root-owned semantic receipts.
status_dir="$(realpath -- "$RUNNER_TEMP")/manus-attachment-verbatim-package-proof/functional-stage-receipts"
[[ -d "$status_dir" && ! -L "$status_dir" && "$(realpath -- "$status_dir")" == "$status_dir" &&
   "$(stat -c '%u:%a' -- "$status_dir")" == "$(id -u):700" ]]
launcher_journal="$status_dir/launcher-phases"
launcher_terminal="$status_dir/launcher-terminal.json"
(umask 077; set -C; : > "$launcher_journal")
launcher_phase=none
launcher_first_failure=none
launcher_first_rc=null
launcher_cleanup_status=not-attempted
launcher_cleanup_command_rc=null
launcher_bootstrap_rc=null
cleanup_pending=0
launcher_stage() {
  launcher_phase="$1"
  printf '%s\n' "$launcher_phase" >> "$launcher_journal"
}
launcher_failed() {
  if [[ "$launcher_first_failure" == none ]]; then
    launcher_first_failure="$1"; launcher_first_rc="$2"
  fi
}
launcher_finish() {
  local rc="$1" extra_cleanup_rc=0 write_rc=0
  trap - EXIT
  set +e
  if ((cleanup_pending)); then
    # Same exact existing protected root receipt cleanup, never broad.
    sudo /usr/bin/python3 -I -B "$projector" --cleanup-root "$receipt_root" "$verified_head" >/dev/null 2>&1 || extra_cleanup_rc=$?
    launcher_cleanup_command_rc="$extra_cleanup_rc"
    # Early launcher/root bootstrap uncertainty is not a complete normal
    # root cleanup proof, even if this exact cleanup returns zero.
    launcher_cleanup_status=unverified
  fi
  if ((rc!=0)); then launcher_failed "$launcher_phase" "$rc"; fi
  (umask 077; set -C; printf '{"phase":"%s","first_failure":"%s","first_rc":%s,"rc":%d,"cleanup":"%s","cleanup_command_rc":%s,"bootstrap_command_rc":%s}\n' \
    "$launcher_phase" "$launcher_first_failure" "$launcher_first_rc" "$rc" "$launcher_cleanup_status" "$launcher_cleanup_command_rc" "$launcher_bootstrap_rc" > "$launcher_terminal") || write_rc=$?
  if ((rc==0 && write_rc!=0)); then exit 1; fi
  exit "$rc"
}
trap 'launcher_finish "$?"' EXIT
launcher_stage entry

# Prospective launcher body below intentionally unreachable. A future approved
# launcher must first run the immutable scope guard in a clean exact checkout,
# then the retained verified package/compiled ACL guard before any build/run.
# No dependencies or model are fetched here: consume separately prepared,
# verified immutable package+model bytes from the same hosted workflow.
[[ "$#" == 11 ]]
repo="$(realpath -- "$1")"
run_id="${GITHUB_RUN_ID:-}"
[[ "$run_id" =~ ^[1-9][0-9]{0,19}$ && "$GITHUB_RUN_ATTEMPT" == 1 ]]
w="/var/lib/manus-functional-native-stage-$run_id"
[[ "$2" == "$w" && "$3" == /usr/bin/manus-tauri &&
   "$4" == "$w/functional-package.deb" && "$5" == "$w/source-commit.txt" &&
   "$6" == "$w/package-receipt.json" && "$7" == "$w/acl-receipt.json" ]]
# The fixed stage is root:dedicated-group only; the host runner never
# joins that group. Use only these exact root-owned path observations.
exe="$(realpath -- "$3")"
deb="$4"
source_receipt="$5"
package_receipt="$6"
acl_receipt="$7"
[[ "$exe" == "$3" && "$(sudo /usr/bin/realpath -- "$w")" == "$w" ]]
for asset in "$deb" "$source_receipt" "$package_receipt" "$acl_receipt"; do
  [[ "$(sudo /usr/bin/realpath -- "$asset")" == "$asset" ]]
  sudo /usr/bin/test -f "$asset"
  sudo /usr/bin/test ! -L "$asset"
done
app_user="$8"
scope_blob="$9"
scope_sha="${10}"
stage_id="${11}"
[[ "$scope_blob" =~ ^[0-9a-f]{40}$ && "$scope_sha" =~ ^[0-9a-f]{64}$ &&
   "$stage_id" =~ ^[0-9]+:[1-9][0-9]*$ && "$(sudo /usr/bin/stat -c '%d:%i' -- "$w")" == "$stage_id" ]]
[[ "$app_user" =~ ^manus-smoke-[a-z0-9][a-z0-9-]{3,23}$ && "$app_user" != "$(id -un)" ]]
[[ "$repo" != "$w" && "$w" == "/var/lib/manus-functional-native-stage-$run_id" ]]
sudo /usr/bin/test ! -L "$w"
[[ "$GITHUB_ACTIONS" == true && "$RUNNER_ENVIRONMENT" == github-hosted && "$RUNNER_OS" == Linux ]]
# The authorized separate immutable prebuild scope guard runs in the clean
# tree. Reverify the retained source before entering the private runtime.
# Outer immutable caller and separate source/package/ACL gates must have
# independently verified this exact head; flags alone never activate it.
# Independently reviewed workflow literal pair is forwarded positionally;
# no static scope digest is embedded in this source-pinned launcher.
launcher_stage retained-scope
verified_head="$(/usr/bin/python3 -I -B -c '
import hashlib,re,subprocess,sys
repo,oid,digest=sys.argv[1:]
if not re.fullmatch(r"[0-9a-f]{40}",oid) or not re.fullmatch(r"[0-9a-f]{64}",digest):
    raise SystemExit("REFUSED: literal source identity")
def git(*args):
    return subprocess.check_output(["/usr/bin/git","-C",repo,*args],stderr=subprocess.DEVNULL,timeout=15)
count=git("cat-file","-s",oid).strip()
if re.fullmatch(rb"[1-9][0-9]{0,5}",count) is None or int(count)>128*1024:
    raise SystemExit("REFUSED: literal scope size")
src=git("cat-file","blob",oid)
if (len(src)!=int(count) or hashlib.sha256(src).hexdigest()!=digest
        or hashlib.sha1(b"blob "+str(len(src)).encode()+b"\0"+src).hexdigest()!=oid):
    raise SystemExit("REFUSED: literal scope identity")
sys.argv=["reviewed-functional-scope","--retained",repo]
exec(compile(src,"<immutable-functional-scope>","exec"),{"__name__":"__main__","EXPECTED_GUARD_BLOB":oid})
' "$repo" "$scope_blob" "$scope_sha")"
[[ "$verified_head" =~ ^[0-9a-f]{40}$ && "$(sudo /usr/bin/cat -- "$source_receipt")" == "$verified_head" ]]
# Bootstrap once before any app launch. The separately reviewed immutable
# host caller must pin this bootstrap's actual bytes; the bootstrap pins
# root-owned copies of projector, supervisor and scope. Only the outer
# runner group can read those files; the dedicated app account is distinct.
launcher_stage root-bootstrap
launcher_cleanup_status=unverified
# The path is fixed by the actual first-attempt run ID, never discovered by
# reading arbitrary stdout. The trusted helper emits only bounded typed
# status; the actual sudo/command return remains a distinct observation.
receipt_root="/run/manus-functional-smoke-native_$run_id"
projector="$receipt_root/projector.py"
supervisor="$receipt_root/supervisor.py"
retained_scope="$receipt_root/scope.py"
bootstrap_rc=0
bootstrap_raw="$(sudo /usr/bin/python3 -I -B "$repo/.github/scripts/native_functional_qwen_evidence_held.py" --init-root "$repo" "$verified_head" "$(id -un)" "$w" "$app_user" "$scope_blob" "$scope_sha" "$run_id" "$stage_id")" || bootstrap_rc=$?
launcher_bootstrap_rc="$bootstrap_rc"
bootstrap_capture=bounded
if (( ${#bootstrap_raw}>8192 )); then
  bootstrap_capture=oversize
  bootstrap_raw=
fi
bootstrap_control_rc=0
if ((bootstrap_rc==0)); then
  # Bind actual exact success receipt's created inode before granting
  # cleanup authority or proceeding to any case. No path-only cleanup.
  identity="$(/usr/bin/python3 -I -B -c '
import json,sys
raw,rid=sys.argv[1:]
try:
    def unique_object(pairs):
        out={}
        for key,value in pairs:
            if key in out:raise ValueError()
            out[key]=value
        return out
    v=json.loads(raw,object_pairs_hook=unique_object)
    phases=("entry","runner-account","account-arguments","account-records","account-locked-shadow",
            "account-sudo-provenance","account-sudo-list","account-sudo-denial","stage-path","source-reproof",
            "stage-runner-reproof","static-pins","root-parent","root-allocate","root-open","root-own",
            "write-projector","write-supervisor","write-scope","write-meta","root-final","handoff")
    keys={"kind","run_id","phases","phase","status","rc","sudo_list_rc","subcommand_rc",
          "root_created","root_identity","cleanup","cleanup_rc"}
    if not (0<len(raw.encode("utf8"))<=8192 and type(v) is dict and set(v)==keys
            and v["kind"]=="native-functional-root-bootstrap-v1" and v["run_id"]==rid
            and raw==json.dumps(v,sort_keys=True,separators=(",",":"))
            and type(v["phases"]) is list and tuple(v["phases"])==phases and v["phase"]=="handoff"
            and v["status"]=="success" and type(v["rc"]) is int and v["rc"]==0
            and type(v["sudo_list_rc"]) is int and v["sudo_list_rc"]==0 and v["subcommand_rc"] is None
            and v["root_created"] is True and v["cleanup"]=="handed-off" and v["cleanup_rc"] is None):
        raise ValueError()
    ident=v["root_identity"]
    if not (type(ident) is dict and set(ident)=={"dev","ino"} and all(
              type(ident[k]) is int and 0<=ident[k]<=2**64-1 for k in ident) and ident["ino"]>0):
        raise ValueError()
    print(str(ident["dev"])+":"+str(ident["ino"]))
except Exception:
    raise SystemExit(1)
' "$bootstrap_raw" "$run_id")" || bootstrap_control_rc=$?
  root_parent_mode="$(stat -c '%a' -- /run)" || bootstrap_control_rc=1
  if ((bootstrap_control_rc==0)) && [[ "$bootstrap_capture" == bounded &&
       "$receipt_root" == "/run/manus-functional-smoke-native_$run_id" && -d /run && ! -L /run &&
       "$(realpath -- /run)" == /run && "$(stat -c '%u:%g' -- /run)" == 0:0 &&
       "$root_parent_mode" =~ ^[0-7]{3,4}$ && "$identity" =~ ^[0-9]+:[1-9][0-9]*$ ]] &&
       (( (8#$root_parent_mode & 022)==0 && (8#$root_parent_mode & 001)!=0 )) &&
       sudo /usr/bin/test -d "$receipt_root" && sudo /usr/bin/test ! -L "$receipt_root" &&
       [[ "$(sudo /usr/bin/realpath -- "$receipt_root")" == "$receipt_root" &&
          "$(sudo /usr/bin/stat -c '%d:%i' -- "$receipt_root")" == "$identity" &&
          "$(sudo /usr/bin/stat -c '%u:%g:%a' -- "$receipt_root")" == "0:$(id -g):750" ]]; then
    cleanup_pending=1
  else
    bootstrap_control_rc=1
  fi
  launcher_stage root-bootstrap-return
fi
# Runner-private bounded transport envelope only. Public projector validates
# it independently and emits just fixed enums/rc, never the captured payload.
(umask 077; set -C; /usr/bin/python3 -I -B -c '
import json,sys
rc,capture,raw=sys.argv[1:]
rc=int(rc)
if not 0<=rc<=255 or capture not in ("bounded","oversize"):raise SystemExit(1)
if len(raw.encode("utf8"))>8192:capture="oversize"
print(json.dumps({"command_rc":rc,"capture":capture,"payload":raw if capture=="bounded" else None},
                 sort_keys=True,separators=(",",":")))
' "$bootstrap_rc" "$bootstrap_capture" "$bootstrap_raw" > "$status_dir/bootstrap-transport.json")
if ((bootstrap_rc!=0)); then launcher_failed root-bootstrap "$bootstrap_rc"; exit "$bootstrap_rc"; fi
if ((bootstrap_control_rc!=0 || ! cleanup_pending)); then
  launcher_failed root-bootstrap-return 1
  exit 1
fi
outer_control_failed=0
for case in direct team0 team1 team2 stop; do
  launcher_stage "$case-prepare-outer"
  private="$w/functional-$case"
  sudo /usr/bin/test ! -e "$private"
  sudo /usr/bin/test ! -L "$private"
  # Root-owned immutable staging and fresh dedicated non-elevated app-account case dirs
  # are validated/created only by the separately authorized prepare helper.
  # Record the actual outer namespaces and launcher package/version/digests
  # before process start. The root-reviewed hard activation is still required.
  step_rc=0
  sudo /usr/bin/python3 -I -B "$projector" --prepare-outer "$receipt_root" "$case" "$verified_head" "$w" || step_rc=$?
  if ((step_rc!=0)); then
    launcher_failed "$launcher_phase" "$step_rc"
    break
  fi
  # Blocking unshare parent waits for actual namespace PID1. Private /proc
  # observes only fixture descendants. A killed namespace init destroys
  # residual members; positive receipt still needs graceful zero pids/listeners.
  launcher_stage "$case-namespace"
  rc=0
  sudo /usr/bin/timeout --signal=TERM --kill-after=15s 770s \
    /usr/bin/unshare --net --pid --fork --mount --propagation private --mount-proc --kill-child=SIGKILL -- \
    /usr/bin/python3 -I -B "$supervisor" \
      "$app_user" "$w" "$exe" "$deb" "$source_receipt" "$private" "$case" "$package_receipt" "$acl_receipt" "$verified_head" "$receipt_root" \
    >/dev/null 2>&1 || rc=$?
  if ((rc!=0)); then launcher_failed "$launcher_phase" "$rc"; fi
  launcher_stage "$case-record-outer"
  # This verifies the actual command returned and the same host namespace
  # and executable identities remain, then binds the exact PID1 receipt.
  # Malformed/missing receipt does not earn teardown success.
  step_rc=0
  sudo /usr/bin/python3 -I -B "$projector" --record-outer "$receipt_root" "$case" "$verified_head" "$rc" || step_rc=$?
  if ((step_rc!=0)); then
    launcher_failed "$launcher_phase" "$step_rc"
    break
  fi
  if ((rc != 0)); then
    break
  fi
  # Recheck retained actual tracked source and the *accepted prefix*, not
  # only the latest case. Identity drift stops before any new case.
  launcher_stage "$case-retained-scope"
  step_rc=0
  /usr/bin/python3 -I -B "$retained_scope" --retained "$repo" >/dev/null || step_rc=$?
  if ((step_rc!=0)); then
    launcher_failed "$launcher_phase" "$step_rc"
    if ! sudo /usr/bin/python3 -I -B "$projector" --mark-prefix-refusal "$receipt_root" "$case" "$verified_head" retained-source-refused; then
      outer_control_failed=1
    fi
    break
  fi
  launcher_stage "$case-accept-prefix"
  step_rc=0
  sudo /usr/bin/python3 -I -B "$projector" --accept-prefix "$w" "$receipt_root" "$case" "$verified_head" || step_rc=$?
  if ((step_rc!=0)); then
    launcher_failed "$launcher_phase" "$step_rc"
    if ! sudo /usr/bin/python3 -I -B "$projector" --mark-prefix-refusal "$receipt_root" "$case" "$verified_head" accepted-prefix-refused; then
      outer_control_failed=1
    fi
    break
  fi
done
# Preserve successful earlier functional receipts, the actual first failure's
# bounded status/counts where available, and remaining NOT RUN cases. Never
# print private logs. Nonpositive projection exits with failure.
launcher_stage project
projection_rc=0
projection="$(sudo /usr/bin/python3 -I -B "$projector" --project "$w" "$receipt_root" "$verified_head")" || projection_rc=$?
if ((projection_rc!=0)); then launcher_failed project "$projection_rc"; fi
launcher_stage root-cleanup
cleanup_rc=0
sudo /usr/bin/python3 -I -B "$projector" --cleanup-root "$receipt_root" "$verified_head" || cleanup_rc=$?
launcher_cleanup_command_rc="$cleanup_rc"
if ((cleanup_rc==0 && cleanup_pending)) &&
   [[ "$receipt_root" =~ ^/run/manus-functional-smoke-[a-zA-Z0-9_]{8,32}$ &&
      -d /run && ! -L /run && "$(realpath -- /run)" == /run && -r /run && -x /run &&
      ! -e "$receipt_root" && ! -L "$receipt_root" ]]; then
  launcher_cleanup_status=verified
else
  launcher_cleanup_status=unverified
  # No second root removal. Only the diagnostic aggregate refuses.
  if ((cleanup_rc==0)); then cleanup_rc=1; fi
  launcher_failed root-cleanup "$cleanup_rc"
fi
cleanup_pending=0
launcher_stage projection-format
# Print the bounded typed semantic projection only after separate receipt-root
# cleanup is known. A cleanup/control failure cannot earn aggregate success.
# The root-owned projector already eliminated raw content. No log is printed.
/usr/bin/python3 -I -B -c '
import json,sys
try:
    raw,projection_rc,cleanup_rc,control=sys.argv[1:]
    if not 0 < len(raw) <= 131072: raise ValueError()
    value=json.loads(raw)
    if type(value) is not dict or value.get("scope")!="owned-native-functional-only": raise ValueError()
    value["receipt_root_cleanup"]="verified" if cleanup_rc=="0" else "unverified"
    value["outer_control"]="verified" if control=="0" else "unverified"
    if projection_rc!="0" or cleanup_rc!="0" or control!="0":
        value["status"]="functional-smoke-incomplete"
    print(json.dumps(value,sort_keys=True,separators=(",",":")))
    sys.exit(0 if value["status"]=="five-functional-semantic-pass" else 1)
except Exception:
    raise SystemExit("REFUSED: functional projection/receipt-root cleanup")
' "$projection" "$projection_rc" "$cleanup_rc" "$outer_control_failed"
