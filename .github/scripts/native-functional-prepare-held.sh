#!/usr/bin/env bash
# Inert fixture provisioning, never use on a personal/developer machine.
# Exact authorized hosted owner-first workflow, package and ACL helper and
# isolated local genuine model only. No account creation until activation.
set -euo pipefail

# Private runner-owned diagnostic status only. Fixed files in the already
# verified package proof directory; no model text, paths or raw errors.
status_dir="$(realpath -- "$RUNNER_TEMP")/manus-attachment-verbatim-package-proof/functional-stage-receipts"
[[ -d "$status_dir" && ! -L "$status_dir" && "$(realpath -- "$status_dir")" == "$status_dir" &&
   "$(stat -c '%u:%a' -- "$status_dir")" == "$(id -u):700" ]]
prep_journal="$status_dir/prep-phases"
prep_terminal="$status_dir/prep-terminal.json"
(umask 077; set -C; : > "$prep_journal")
prep_phase=none
prep_first_failure=none
prep_first_rc=null
prep_launcher_attempted=false
prep_launcher_rc=null
prep_cleanup_status=not-attempted
prep_cleanup_command_rc=null
cleanup_ready=0
cleaned=0
prep_stage() {
  prep_phase="$1"
  printf '%s\n' "$prep_phase" >> "$prep_journal"
}
prep_failed() {
  if [[ "$prep_first_failure" == none ]]; then
    prep_first_failure="$1"; prep_first_rc="$2"
  fi
}
prep_finish() {
  local rc="$1" extra_cleanup_rc=0 write_rc=0
  trap - EXIT
  set +e
  if ((cleanup_ready && ! cleaned)); then
    cleanup || extra_cleanup_rc=$?
    prep_cleanup_command_rc="$extra_cleanup_rc"
    # Early cleanup may have skipped an allocation whose identity/created
    # flag was never recorded. Do not certify absence solely from rc=0.
    prep_cleanup_status=unverified
  fi
  if ((rc!=0)); then prep_failed "$prep_phase" "$rc"; fi
  # Exclusive typed terminal; never print status on stdout or expose logs.
  (umask 077; set -C; printf '{"phase":"%s","first_failure":"%s","first_rc":%s,"rc":%d,"launcher_attempted":%s,"launcher_rc":%s,"cleanup":"%s","cleanup_command_rc":%s}\n' \
    "$prep_phase" "$prep_first_failure" "$prep_first_rc" "$rc" "$prep_launcher_attempted" "$prep_launcher_rc" "$prep_cleanup_status" "$prep_cleanup_command_rc" > "$prep_terminal") || write_rc=$?
  if ((rc==0 && write_rc!=0)); then exit 1; fi
  exit "$rc"
}
trap 'prep_finish "$?"' EXIT
prep_stage entry

# Prospective fixed hosted recipe. No caller-selected arbitrary account,
# executable, endpoint or file directory. The two fixed-format scope
# values are the owner-open immutable workflow's literal pair, not an
# activation switch, provider, or user-selected path.
[[ "$#" == 2 ]]
scope_blob="$1"
scope_sha="$2"
[[ "$scope_blob" =~ ^[0-9a-f]{40}$ && "$scope_sha" =~ ^[0-9a-f]{64}$ ]]
[[ "$GITHUB_ACTIONS" == true && "$RUNNER_ENVIRONMENT" == github-hosted && "$RUNNER_OS" == Linux ]]
[[ "$GITHUB_REPOSITORY" == muxby/manus-ai-agent && "$GITHUB_EVENT_NAME" == pull_request ]]
[[ "$MANUS_PUBLIC_OPEN_VERIFIED_SHA" =~ ^[0-9a-f]{40}$ && "$MANUS_PUBLIC_OPEN_VERIFIED_PR" =~ ^[1-9][0-9]*$ ]]
repo="$(pwd -P)"
head="$MANUS_PUBLIC_OPEN_VERIFIED_SHA"
[[ "$(git rev-parse HEAD)" == "$head" ]]
temp="$(realpath -- "$RUNNER_TEMP")"
proof="$temp/manus-attachment-verbatim-package-proof"
stage="$temp/manus-functional-native-stage"
[[ -d "$proof" && ! -L "$proof" && ! -e "$stage" && ! -L "$stage" ]]
prep_stage installed-preflight
shopt -s nullglob
packs=(native-artifacts/*.deb)
[[ "${#packs[@]}" == 1 && "$(<native-artifacts/source-commit.txt)" == "$head" ]]
deb="$(realpath -- "${packs[0]}")"
[[ -f "$proof/functional-package-receipt.json" && -f "$proof/functional-acl-receipt.json" ]]
hash="$(sha256sum "$deb" | cut -d' ' -f1)"
[[ "$hash" =~ ^[0-9a-f]{64}$ ]]
jq -e --arg h "$head" --arg d "$hash" '.source_commit==$h and .deb_sha256==$d and .verified==true and (.installed_exe_sha256|test("^[0-9a-f]{64}$"))' \
  "$proof/functional-package-receipt.json" >/dev/null
jq -e --arg h "$head" '.source_commit==$h and .verified==true and (.compiled_acl_sha256|test("^[0-9a-f]{64}$")) and (.compiled_schema_sha256|test("^[0-9a-f]{64}$"))' \
  "$proof/functional-acl-receipt.json" >/dev/null
exe=/usr/bin/manus-tauri
[[ -f "$exe" && ! -L "$exe" && -x "$exe" ]]
[[ "$(sha256sum "$exe" | cut -d' ' -f1)" == "$(jq -r .installed_exe_sha256 "$proof/functional-package-receipt.json")" ]]

app=manus-smoke-qwen-42137
app_uid=42137
app_gid=42137
[[ "$app" != "$(id -un)" && "$app_uid" != "$(id -u)" && "$app_gid" != "$(id -g)" ]]
# Never reuse, modify or delete a preexisting account or group.
prep_stage account-absence
if getent passwd "$app" >/dev/null || getent passwd "$app_uid" >/dev/null ||
   getent group "$app" >/dev/null || getent group "$app_gid" >/dev/null; then
  echo 'REFUSED: dedicated disposable account already exists' >&2; exit 1
fi
prep_stage work-create
# The first disposable allocation is now attempted; interruption may
# leave an unidentified allocation. The early exit must stay unverified.
prep_cleanup_status=unverified
work="$(mktemp -d "$temp/manus-functional-prep.XXXXXXXX")"
stage_id=
user_created=0
group_created=0
passwd_absent() {
  local by_name by_uid name_rc=0 uid_rc=0
  by_name="$(getent passwd "$app")" || name_rc=$?
  by_uid="$(getent passwd "$app_uid")" || uid_rc=$?
  ((name_rc==2 && uid_rc==2)) && [[ -z "$by_name" && -z "$by_uid" ]]
}
uid_process_absent() {
  local matches process_rc=0
  matches="$(pgrep -u "$app_uid")" || process_rc=$?
  ((process_rc==1)) && [[ -z "$matches" ]]
}
cleanup() {
  local ok=0 uid_cleanup_verified=0
  # Do not interpret an NSS/process lookup error as an absent identity or
  # process. A replacement same numeric UID also forbids root-stage deletion.
  if ((user_created)); then
    local by_name by_uid name_rc=0 uid_rc=0
    by_name="$(getent passwd "$app")" || name_rc=$?
    by_uid="$(getent passwd "$app_uid")" || uid_rc=$?
    if ((name_rc==0 && uid_rc==0)) && [[ "$by_name" == "$by_uid" &&
          "$(cut -d: -f1,3,4,6,7 <<<"$by_name")" == "$app:$app_uid:$app_gid:/nonexistent:/usr/sbin/nologin" ]] &&
       uid_process_absent &&
       sudo /usr/sbin/userdel "$app" >/dev/null 2>&1 &&
       passwd_absent && uid_process_absent; then
      uid_cleanup_verified=1
    else
      ok=1
    fi
  elif passwd_absent && uid_process_absent; then
    uid_cleanup_verified=1
  else
    ok=1
  fi
  if ((group_created)); then
    local group_name group_gid name_rc=0 gid_rc=0
    group_name="$(getent group "$app")" || name_rc=$?
    group_gid="$(getent group "$app_gid")" || gid_rc=$?
    # userdel may already remove this exact empty same-name private group.
    # Accept only both independent name and numeric-GID lookup "not found".
    if ((name_rc==2 && gid_rc==2)) && [[ -z "$group_name" && -z "$group_gid" ]]; then
      :
    elif ((name_rc==0 && gid_rc==0)) && [[ "$group_name" == "$group_gid" &&
          "$(cut -d: -f1,3,4 <<<"$group_name")" == "$app:$app_gid:" ]] &&
         ((uid_cleanup_verified)) && passwd_absent && uid_process_absent; then
      sudo /usr/sbin/groupdel "$app" >/dev/null 2>&1 || ok=1
      name_rc=0; gid_rc=0
      group_name="$(getent group "$app")" || name_rc=$?
      group_gid="$(getent group "$app_gid")" || gid_rc=$?
      if ! ((name_rc==2 && gid_rc==2)) || [[ -n "$group_name" || -n "$group_gid" ]]; then ok=1; fi
    else
      ok=1
    fi
  fi
  # Only the exact newly created private staging directories, and only
  # once the known disposable UID is absent. Never follow a replacement.
  if [[ -n "$stage_id" ]]; then
    if ((uid_cleanup_verified)) && passwd_absent && uid_process_absent &&
       [[ "$stage" == "$temp/manus-functional-native-stage" && ! -L "$stage" &&
          "$(stat -c '%d:%i' "$stage")" == "$stage_id" ]]; then
      sudo rm -rf --one-file-system -- "$stage" || ok=1
      [[ ! -e "$stage" && ! -L "$stage" ]] || ok=1
    else
      ok=1
    fi
  fi
  if [[ "$work" == "$temp/manus-functional-prep."* && ! -L "$work" ]]; then
    rm -rf --one-file-system -- "$work" || ok=1
  else
    ok=1
  fi
  cleaned=1
  return "$ok"
}
prep_cleanup_absent() {
  # Read-only final independent absence, only for the complete original
  # cleanup path. Never delete anything here or infer absence on lookup error.
  ((user_created && group_created)) &&
    [[ "$stage_id" =~ ^[0-9]+:[0-9]+$ && "$stage" == "$temp/manus-functional-native-stage" &&
       "$(dirname -- "$work")" == "$temp" && "$(basename -- "$work")" =~ ^manus-functional-prep\.[a-zA-Z0-9]{8}$ &&
       -d "$temp" && ! -L "$temp" && "$(realpath -- "$temp")" == "$temp" && -r "$temp" && -x "$temp" &&
       ! -e "$stage" && ! -L "$stage" && ! -e "$work" && ! -L "$work" ]] &&
    passwd_absent && uid_process_absent || return 1
  local name_value gid_value name_rc=0 gid_rc=0
  name_value="$(getent group "$app")" || name_rc=$?
  gid_value="$(getent group "$app_gid")" || gid_rc=$?
  ((name_rc==2 && gid_rc==2)) && [[ -z "$name_value" && -z "$gid_value" ]]
}
cleanup_ready=1

prep_stage runtime-fetch
mkdir -m 700 "$work/runtime" "$work/model"
# Exact same previously reviewed official local model transport. No
# provider API keys, model variants, pull-by-mutable-tag or external runtime
# access after the network namespace is created.
curl -fLSs --proto '=https' --proto-redir '=https' --retry 2 --max-time 360 \
  https://github.com/ollama/ollama/releases/download/v0.11.10/ollama-linux-amd64.tgz -o "$work/ollama.tgz"
prep_stage runtime-archive
echo "da2be71e972752e3099ef1d1226050d2b3d1ce79a4fec3bdb6edc70a7601e060  $work/ollama.tgz" | sha256sum -c - >/dev/null
prep_stage runtime-extract
tar --no-same-owner --exclude='*/cuda*' --exclude='*/rocm*' --exclude='*/vulkan*' -xzf "$work/ollama.tgz" -C "$work/runtime"
prep_stage runtime-binary
[[ -x "$work/runtime/bin/ollama" ]]
echo "bc38c6ecde180e805903318badf29385d222dd1dd60efe21a6ed2394732fb373  $work/runtime/bin/ollama" | sha256sum -c - >/dev/null
prep_stage model-manifest
digest=65ec06548149b04c096a120e4a6da9d4017ea809c91734ea5631e89f96ddc57b
manifest="$work/model/manifests/registry.ollama.ai/library/qwen2.5"
blobs="$work/model/blobs"
install -d -m700 "$manifest" "$blobs"
fetch_pinned() {
  local url="$1" output="$2" size="$3" sha="$4"
  [[ ! -e "$output" && ! -L "$output" && "$sha" =~ ^[0-9a-f]{64}$ ]]
  curl -fLSs --proto '=https' --proto-redir '=https' --retry 2 --max-time 600 --max-filesize "$size" "$url" -o "$output"
  [[ -f "$output" && ! -L "$output" && "$(wc -c < "$output")" -eq "$size" ]]
  printf '%s  %s\n' "$sha" "$output" | sha256sum -c - >/dev/null
}
registry=https://registry.ollama.ai/v2/library/qwen2.5
fetch_pinned "$registry/manifests/1.5b" "$manifest/1.5b" 857 "$digest"
prep_stage model-layers
while read -r sha size; do
  fetch_pinned "$registry/blobs/sha256:$sha" "$blobs/sha256-$sha" "$size" "$sha"
done <<'PINNED_MODEL_LAYERS'
377ac4d7aeefd5b870c9fccff9a6d4df36901d99fe3277c2f755bc401601ba1c 487
183715c435899236895da3869489cc30ac241476b4971a20285b1a462818a5b4 986048512
66b9ea09bd5b7099cbb4fc820f31b575c0366fa439b08245566692c6784e281e 68
eb4402837c7829a690fa845de4d7f3fd842c2adee476d5341da8a46ea9255175 1482
832dd9e00a68dd83b3c3fb9f5588dad7dcf337a0db50f7d9483f310cd292e92e 11343
PINNED_MODEL_LAYERS

# Verify no archive member escapes these generated runtime/model roots.
# The only root copy below is this checked, digest-pinned local tree.
prep_stage runtime-model-tree
python3 -I -B - "$work" <<'PY'
from pathlib import Path
import os,stat,sys
root=Path(sys.argv[1]).resolve(strict=True)
for name in ("runtime","model"):
    directory=root/name
    count=0
    for parent,dirs,files in os.walk(directory,followlinks=False):
        for n in dirs+files:
            count+=1
            if count>10000:raise SystemExit("refused model/runtime tree")
            p=Path(parent)/n
            st=p.lstat()
            if stat.S_ISLNK(st.st_mode):
                if not p.resolve(strict=True).is_relative_to(directory):raise SystemExit("refused external link")
            elif not (stat.S_ISREG(st.st_mode) or stat.S_ISDIR(st.st_mode)):
                raise SystemExit("refused runtime file type")
PY
prep_stage root-stage
sudo /usr/bin/install -d -o root -g root -m755 "$stage"
stage_id="$(stat -c '%d:%i' "$stage")"
sudo cp -a -- "$work/runtime" "$work/model" "$stage/"
sudo chown -R --no-dereference root:root "$stage/runtime" "$stage/model"
sudo chmod -R a+rX,go-w "$stage/runtime" "$stage/model"
sudo /usr/bin/install -o root -g root -m644 "$deb" "$stage/functional-package.deb"
sudo /usr/bin/install -o root -g root -m644 native-artifacts/source-commit.txt "$stage/source-commit.txt"
sudo /usr/bin/install -o root -g root -m644 "$proof/functional-package-receipt.json" "$stage/package-receipt.json"
sudo /usr/bin/install -o root -g root -m644 "$proof/functional-acl-receipt.json" "$stage/acl-receipt.json"
[[ "$(stat -c '%u:%g:%a' "$stage")" == 0:0:755 ]]
[[ "$(sha256sum "$stage/functional-package.deb" | cut -d' ' -f1)" == "$hash" ]]

# Only after all bytes are pinned and accessible. Account is locked, no
# login/home, dedicated sole primary gid; independent root receipt validator
# explicitly checks sudo policy. App exec uses setpriv+all capability drop/NNP.
# Reprove installed package/ACL and protected executable immediately before
# provisioning the new UID, including after long bounded model downloads.
prep_stage installed-before-account
python3 -I -B - >/dev/null <<'VERIFY_INSTANCE'
import hashlib,subprocess,sys
oid="252e58b00da956d825a5f8c4925dad57d5afe477"
source=subprocess.check_output(["git","cat-file","blob",oid],stderr=subprocess.DEVNULL)
if hashlib.sha256(source).hexdigest()!="78a7ab467c86ee2a1d07fc36b5e6969f350958c1812223ea7cc50c0b316c3daa":
    raise SystemExit("REFUSED: immutable installed receipt gate")
sys.argv=["reviewed-functional-package","verify-installed"]
exec(compile(source,"<immutable-functional-package>","exec"),{"__name__":"__main__"})
VERIFY_INSTANCE
prep_stage group-create
sudo /usr/sbin/groupadd --gid "$app_gid" "$app"
group_created=1
prep_stage user-create
sudo /usr/sbin/useradd --uid "$app_uid" --gid "$app_gid" --no-create-home \
  --home-dir /nonexistent --shell /usr/sbin/nologin --password '!' --no-log-init "$app"
user_created=1
prep_stage dedicated-access
for p in "$repo/.github/scripts/native_functional_qwen_smoke_held.py" "$exe" \
    "$stage/functional-package.deb" "$stage/source-commit.txt" "$stage/package-receipt.json" \
    "$stage/acl-receipt.json" "$stage/runtime/bin/ollama" "$stage/model/manifests/registry.ollama.ai/library/qwen2.5/1.5b"; do
  # No permission relaxation or alternate account if path inaccessible.
  sudo /usr/bin/setpriv --reuid="$app_uid" --regid="$app_gid" --clear-groups --no-new-privs \
    --inh-caps=-all --ambient-caps=-all --bounding-set=-all /usr/bin/test -r "$p"
done
prep_stage launcher-attempt
prep_launcher_attempted=true
smoke_rc=0
projection="$(bash .github/scripts/native-functional-qwen-smoke-held.sh "$repo" "$stage" "$exe" \
  "$stage/functional-package.deb" "$stage/source-commit.txt" "$stage/package-receipt.json" \
  "$stage/acl-receipt.json" "$app" "$scope_blob" "$scope_sha")" || smoke_rc=$?
prep_launcher_rc="$smoke_rc"
if ((smoke_rc!=0)); then prep_failed launcher-attempt "$smoke_rc"; fi
prep_stage account-cleanup
cleanup_rc=0
cleanup || cleanup_rc=$?
prep_cleanup_command_rc="$cleanup_rc"
if ((cleanup_rc==0)) && prep_cleanup_absent; then
  prep_cleanup_status=verified
else
  prep_cleanup_status=unverified
  # This is a projection refusal, not a second cleanup attempt. Preserve
  # the actual cleanup command rc separately from the absence check.
  if ((cleanup_rc==0)); then cleanup_rc=1; fi
  prep_failed account-cleanup "$cleanup_rc"
fi
prep_stage projection-format
# Preserve bounded typed partial results, but cannot claim aggregate pass if
# the disposable UID/GID/staging cleanup fails. No raw subprocess output.
python3 -I -B -c '
import json,sys
try:
    raw,a,b=sys.argv[1:]
    if not 0<len(raw)<=131072:raise ValueError()
    v=json.loads(raw)
    if type(v) is not dict or v.get("scope")!="owned-native-functional-only":raise ValueError()
    v["dedicated_account_and_stage_cleanup"]="verified" if b=="0" else "unverified"
    if a!="0" or b!="0":v["status"]="functional-smoke-incomplete"
    print(json.dumps(v,sort_keys=True,separators=(",",":")))
    sys.exit(0 if v["status"]=="five-functional-semantic-pass" else 1)
except Exception:
    raise SystemExit("REFUSED: functional smoke/account teardown projection")
' "$projection" "$smoke_rc" "$cleanup_rc"
