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
run_id="${GITHUB_RUN_ID:-}"
[[ "$run_id" =~ ^[1-9][0-9]{0,19}$ && "$GITHUB_RUN_ATTEMPT" == 1 ]]
stage="/var/lib/manus-functional-native-stage-$run_id"
stage_parent_safe() {
  local parent mode
  for parent in / /var /var/lib; do
    [[ -d "$parent" && ! -L "$parent" && "$(realpath -- "$parent")" == "$parent" &&
       "$(stat -c '%u:%g' -- "$parent")" == 0:0 ]] || return 1
    mode="$(stat -c '%a' -- "$parent")" || return 1
    [[ "$mode" =~ ^[0-7]{3,4}$ ]] || return 1
    (( (8#$mode & 022)==0 && (8#$mode & 001)!=0 )) || return 1
  done
  [[ "$(/usr/bin/findmnt --noheadings --output FSTYPE --target /var/lib)" =~ ^(ext4|xfs|btrfs)$ ]]
}
stage_parent_safe
[[ -d "$proof" && ! -L "$proof" ]]
sudo /usr/bin/test ! -e "$stage"
sudo /usr/bin/test ! -L "$stage"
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
account_absent_exact() {
  local db key value rc
  for db in passwd group; do
    if [[ "$db" == passwd ]]; then key="$app_uid"; else key="$app_gid"; fi
    rc=0; value="$(getent "$db" "$app")" || rc=$?
    ((rc==2)) && [[ -z "$value" ]] || return 1
    rc=0; value="$(getent "$db" "$key")" || rc=$?
    ((rc==2)) && [[ -z "$value" ]] || return 1
  done
}
prep_stage account-absence
account_absent_exact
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
       stage_parent_safe &&
       [[ "$stage" == "/var/lib/manus-functional-native-stage-$run_id" &&
          "$(sudo /usr/bin/realpath -- "$stage")" == "$stage" &&
          "$(sudo /usr/bin/stat -c '%u:%g:%a' -- "$stage")" == "0:$app_gid:750" &&
          "$(sudo /usr/bin/stat -c '%d:%i' -- "$stage")" == "$stage_id" ]] &&
       sudo /usr/bin/test -d "$stage" && sudo /usr/bin/test ! -L "$stage"; then
      sudo rm -rf --one-file-system -- "$stage" || ok=1
      sudo /usr/bin/test ! -e "$stage" && sudo /usr/bin/test ! -L "$stage" || ok=1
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
    stage_parent_safe &&
    [[ "$stage_id" =~ ^[0-9]+:[1-9][0-9]*$ && "$stage" == "/var/lib/manus-functional-native-stage-$run_id" &&
       "$(dirname -- "$work")" == "$temp" && "$(basename -- "$work")" =~ ^manus-functional-prep\.[a-zA-Z0-9]{8}$ &&
       -d "$temp" && ! -L "$temp" && "$(realpath -- "$temp")" == "$temp" && -r "$temp" && -x "$temp" &&
       ! -e "$work" && ! -L "$work" ]] &&
    sudo /usr/bin/test ! -e "$stage" && sudo /usr/bin/test ! -L "$stage" &&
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
stage_parent_safe
# Root creates a single exclusive physical disk-backed stage and copies
# the exact reviewed runner from scope/HEAD into fixed root-owned runner.py.
# The runner-home/checkout ACLs are not changed. Numeric future dedicated
# group owns read/search only; no other local account receives a grant.
stage_id="$(sudo /usr/bin/python3 -I -B "$repo/.github/scripts/native_functional_qwen_evidence_held.py" --create-stage "$repo" "$head" "$run_id" "$scope_blob" "$scope_sha")"
[[ "$stage_id" =~ ^[0-9]+:[1-9][0-9]*$ && "$stage_id" == "$(sudo /usr/bin/stat -c '%d:%i' -- "$stage")" &&
   "$(sudo /usr/bin/stat -c '%u:%g:%a' -- "$stage")" == "0:$app_gid:750" ]]
sudo /usr/bin/test ! -L "$stage"
sudo /usr/bin/cp -a -- "$work/runtime" "$work/model" "$stage/"
sudo /usr/bin/chown -R --no-dereference root:"$app_gid" "$stage/runtime" "$stage/model"
sudo /usr/bin/chmod -R u=rX,g=rX,o= "$stage/runtime" "$stage/model"
sudo /usr/bin/install -o root -g "$app_gid" -m440 "$deb" "$stage/functional-package.deb"
sudo /usr/bin/install -o root -g "$app_gid" -m440 native-artifacts/source-commit.txt "$stage/source-commit.txt"
sudo /usr/bin/install -o root -g "$app_gid" -m440 "$proof/functional-package-receipt.json" "$stage/package-receipt.json"
sudo /usr/bin/install -o root -g "$app_gid" -m440 "$proof/functional-acl-receipt.json" "$stage/acl-receipt.json"
[[ "$(sudo /usr/bin/stat -c '%u:%g:%a' -- "$stage")" == "0:$app_gid:750" &&
   "$(sudo /usr/bin/stat -c '%d:%i' -- "$stage")" == "$stage_id" ]]
[[ "$(sudo /usr/bin/sha256sum "$stage/functional-package.deb" | cut -d' ' -f1)" == "$hash" ]]

# Only after all bytes are pinned and accessible. Account is locked, no
# login/home, dedicated sole primary gid; independent root receipt validator
# explicitly checks sudo policy. App exec uses setpriv+all capability drop/NNP.
# Reprove installed package/ACL and protected executable immediately before
# provisioning the new UID, including after long bounded model downloads.
prep_stage installed-before-account
python3 -I -B - >/dev/null <<'VERIFY_INSTANCE'
import hashlib,subprocess,sys
oid="be6aa1ec46772030e0f34b00624f28b3e6218276"
source=subprocess.check_output(["git","cat-file","blob",oid],stderr=subprocess.DEVNULL)
if hashlib.sha256(source).hexdigest()!="f1026b7282123a38af223d79f5b22d0cdd9052fe4737ac92eada791c5356a775":
    raise SystemExit("REFUSED: immutable installed receipt gate")
sys.argv=["reviewed-functional-package","verify-installed"]
exec(compile(source,"<immutable-functional-package>","exec"),{"__name__":"__main__"})
VERIFY_INSTANCE
prep_stage group-create
account_absent_exact
sudo /usr/sbin/groupadd --gid "$app_gid" "$app"
group_created=1
prep_stage user-create
sudo /usr/sbin/useradd --uid "$app_uid" --gid "$app_gid" --no-create-home \
  --home-dir /nonexistent --shell /usr/sbin/nologin --password '!' --no-log-init "$app"
user_created=1
prep_stage staged-runner-reproof
sudo /usr/bin/python3 -I -B "$repo/.github/scripts/native_functional_qwen_evidence_held.py" --verify-prepared-stage \
  "$repo" "$head" "$run_id" "$stage_id" "$scope_blob" "$scope_sha"
prep_stage dedicated-access
# Separate fixed transport qualification from each named access predicate.
# Actual process checks carry no raw paths, credentials or model data.
# Every command has its own ordered typed phase and real exit code; a
# refusal could be its transport, not necessarily an unreadable file.
as_dedicated() (
  cd /
  sudo /usr/bin/setpriv --reuid="$app_uid" --regid="$app_gid" --clear-groups --no-new-privs \
    --inh-caps=-all --ambient-caps=-all --bounding-set=-all \
    /usr/bin/env -i PATH=/usr/bin:/bin LANG=C.UTF-8 LC_ALL=C.UTF-8 "$@"
)
prep_stage dedicated-access-00-identity
as_dedicated /usr/bin/python3 -I -B -c '
import os,re,sys
from pathlib import Path
uid,gid=map(int,sys.argv[1:])
keys={"Uid","Gid","Groups","CapInh","CapPrm","CapEff","CapBnd","CapAmb","NoNewPrivs"}
status=Path("/proc/self/status").read_text(encoding="ascii")
if not 0<len(status)<=65536:raise SystemExit(1)
fields={}
for line in status.splitlines():
    k,sep,value=line.partition(":")
    if sep and k in keys:
        if k in fields:raise SystemExit(1)
        fields[k]=value.strip()
if not (set(fields)==keys and os.getresuid()==(uid,uid,uid) and os.getresgid()==(gid,gid,gid)
        and not os.getgroups() and fields["Uid"].split()==[str(uid)]*4
        and fields["Gid"].split()==[str(gid)]*4 and not fields["Groups"]
        and fields["NoNewPrivs"]=="1" and all(re.fullmatch(r"0{1,32}",fields[k])
        for k in ("CapInh","CapPrm","CapEff","CapBnd","CapAmb"))):raise SystemExit(1)
' "$app_uid" "$app_gid"
prep_stage dedicated-access-01-runner-read
as_dedicated /usr/bin/test -r "$stage/runner.py"
prep_stage dedicated-access-02-installed-exe-read
as_dedicated /usr/bin/test -r "$exe"
prep_stage dedicated-access-03-deb-read
as_dedicated /usr/bin/test -r "$stage/functional-package.deb"
prep_stage dedicated-access-04-source-read
as_dedicated /usr/bin/test -r "$stage/source-commit.txt"
prep_stage dedicated-access-05-package-receipt-read
as_dedicated /usr/bin/test -r "$stage/package-receipt.json"
prep_stage dedicated-access-06-acl-receipt-read
as_dedicated /usr/bin/test -r "$stage/acl-receipt.json"
prep_stage dedicated-access-07-runtime-read
as_dedicated /usr/bin/test -r "$stage/runtime/bin/ollama"
prep_stage dedicated-access-08-model-manifest-read
as_dedicated /usr/bin/test -r "$stage/model/manifests/registry.ollama.ai/library/qwen2.5/1.5b"
prep_stage dedicated-access-09-installed-exe-exec
as_dedicated /usr/bin/test -x "$exe"
prep_stage dedicated-access-10-runtime-exec
as_dedicated /usr/bin/test -x "$stage/runtime/bin/ollama"
prep_stage launcher-attempt
prep_launcher_attempted=true
smoke_rc=0
projection="$(bash .github/scripts/native-functional-qwen-smoke-held.sh "$repo" "$stage" "$exe" \
  "$stage/functional-package.deb" "$stage/source-commit.txt" "$stage/package-receipt.json" \
  "$stage/acl-receipt.json" "$app" "$scope_blob" "$scope_sha" "$stage_id")" || smoke_rc=$?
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
