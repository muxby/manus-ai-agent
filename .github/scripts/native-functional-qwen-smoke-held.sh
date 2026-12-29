#!/usr/bin/env bash
# Inert diagnostic recipe; no workflow invokes it. No user computer or
# network/inference access is added to the product. A separate reviewed
# activation must pin this exact source, package/ACL guard, and owner gate.
set -euo pipefail

# Prospective launcher body below intentionally unreachable. A future approved
# launcher must first run the immutable scope guard in a clean exact checkout,
# then the retained verified package/compiled ACL guard before any build/run.
# No dependencies or model are fetched here: consume separately prepared,
# verified immutable package+model bytes from the same hosted workflow.
[[ "$#" == 10 ]]
repo="$(realpath -- "$1")"
w="$(realpath -- "$2")"
exe="$(realpath -- "$3")"
deb="$(realpath -- "$4")"
source_receipt="$(realpath -- "$5")"
package_receipt="$(realpath -- "$6")"
acl_receipt="$(realpath -- "$7")"
app_user="$8"
scope_blob="$9"
scope_sha="${10}"
[[ "$scope_blob" =~ ^[0-9a-f]{40}$ && "$scope_sha" =~ ^[0-9a-f]{64}$ ]]
[[ "$app_user" =~ ^manus-smoke-[a-z0-9][a-z0-9-]{3,23}$ && "$app_user" != "$(id -un)" ]]
[[ "$repo" != "$w" && "$w/" == "$RUNNER_TEMP/"* && ! -L "$w" ]]
[[ "$GITHUB_ACTIONS" == true && "$RUNNER_ENVIRONMENT" == github-hosted && "$RUNNER_OS" == Linux ]]
[[ -f "$deb" && -f "$source_receipt" && -f "$package_receipt" && -f "$acl_receipt" ]]
# The authorized separate immutable prebuild scope guard runs in the clean
# tree. Reverify the retained source before entering the private runtime.
# Outer immutable caller and separate source/package/ACL gates must have
# independently verified this exact head; flags alone never activate it.
# Independently reviewed workflow literal pair is forwarded positionally;
# no static scope digest is embedded in this source-pinned launcher.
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
[[ "$verified_head" =~ ^[0-9a-f]{40}$ && "$(<"$source_receipt")" == "$verified_head" ]]
# Bootstrap once before any app launch. The separately reviewed immutable
# host caller must pin this bootstrap's actual bytes; the bootstrap pins
# root-owned copies of projector, supervisor and scope. Only the outer
# runner group can read those files; the dedicated app account is distinct.
receipt_root="$(sudo /usr/bin/python3 -I -B "$repo/.github/scripts/native_functional_qwen_evidence_held.py" --init-root "$repo" "$verified_head" "$(id -un)" "$w" "$app_user" "$scope_blob" "$scope_sha")"
[[ "$receipt_root" =~ ^/run/manus-functional-smoke-[a-zA-Z0-9_]{8,32}$ && -d "$receipt_root" && ! -L "$receipt_root" ]]
projector="$receipt_root/projector.py"
supervisor="$receipt_root/supervisor.py"
retained_scope="$receipt_root/scope.py"
cleanup_pending=1
outer_control_failed=0
cleanup_on_exit() {
  if ((cleanup_pending)); then
    # Exact root-owned receipt paths only. The helper refuses unexpected
    # files/inodes and does not run broad recursive deletion.
    sudo /usr/bin/python3 -I -B "$projector" --cleanup-root "$receipt_root" "$verified_head" >/dev/null 2>&1 || true
  fi
}
trap cleanup_on_exit EXIT
for case in direct team0 team1 team2 stop; do
  private="$w/functional-$case"
  [[ ! -e "$private" && ! -L "$private" ]]
  # Root-owned immutable staging and fresh dedicated non-elevated app-account case dirs
  # are validated/created only by the separately authorized prepare helper.
  # Record the actual outer namespaces and launcher package/version/digests
  # before process start. The root-reviewed hard activation is still required.
  if ! sudo /usr/bin/python3 -I -B "$projector" --prepare-outer "$receipt_root" "$case" "$verified_head" "$w"; then
    break
  fi
  # Blocking unshare parent waits for actual namespace PID1. Private /proc
  # observes only fixture descendants. A killed namespace init destroys
  # residual members; positive receipt still needs graceful zero pids/listeners.
  rc=0
  sudo /usr/bin/timeout --signal=TERM --kill-after=15s 770s \
    /usr/bin/unshare --net --pid --fork --mount --propagation private --mount-proc --kill-child=SIGKILL -- \
    /usr/bin/python3 -I -B "$supervisor" \
      "$app_user" "$w" "$repo" "$exe" "$deb" "$source_receipt" "$private" "$case" "$package_receipt" "$acl_receipt" "$verified_head" "$receipt_root" \
    >/dev/null 2>&1 || rc=$?
  # This verifies the actual command returned and the same host namespace
  # and executable identities remain, then binds the exact PID1 receipt.
  # Malformed/missing receipt does not earn teardown success.
  if ! sudo /usr/bin/python3 -I -B "$projector" --record-outer "$receipt_root" "$case" "$verified_head" "$rc"; then
    break
  fi
  if ((rc != 0)); then
    break
  fi
  # Recheck retained actual tracked source and the *accepted prefix*, not
  # only the latest case. Identity drift stops before any new case.
  if ! /usr/bin/python3 -I -B "$retained_scope" --retained "$repo" >/dev/null; then
    if ! sudo /usr/bin/python3 -I -B "$projector" --mark-prefix-refusal "$receipt_root" "$case" "$verified_head" retained-source-refused; then
      outer_control_failed=1
    fi
    break
  fi
  if ! sudo /usr/bin/python3 -I -B "$projector" --accept-prefix "$w" "$receipt_root" "$case" "$verified_head"; then
    if ! sudo /usr/bin/python3 -I -B "$projector" --mark-prefix-refusal "$receipt_root" "$case" "$verified_head" accepted-prefix-refused; then
      outer_control_failed=1
    fi
    break
  fi
done
# Preserve successful earlier functional receipts, the actual first failure's
# bounded status/counts where available, and remaining NOT RUN cases. Never
# print private logs. Nonpositive projection exits with failure.
projection_rc=0
projection="$(sudo /usr/bin/python3 -I -B "$projector" --project "$w" "$receipt_root" "$verified_head")" || projection_rc=$?
cleanup_rc=0
sudo /usr/bin/python3 -I -B "$projector" --cleanup-root "$receipt_root" "$verified_head" || cleanup_rc=$?
cleanup_pending=0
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
