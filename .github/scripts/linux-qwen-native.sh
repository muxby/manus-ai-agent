#!/usr/bin/env bash
# No credentials or personal session: stage dependencies, then leave only loopback for the actual app.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == Linux ]]
repo="$(pwd -P)"
w="$(mktemp -d "$RUNNER_TEMP/manus-linux-qwen.XXXXXX")"
report="$repo/native-smoke-evidence/linux-qwen.json"
team_report="$repo/native-smoke-evidence/linux-qwen-team.json"
note_report="$repo/native-smoke-evidence/linux-qwen-notes.json"
lookup_report="$repo/native-smoke-evidence/linux-qwen-note-lookup.json"
html_report="$repo/native-smoke-evidence/linux-qwen-html.json"
mkdir -p "$(dirname "$report")" "$w/home" "$w/model" "$w/runtime" "$w/xdg"
chmod 700 "$w/home" "$w/xdg"
sha="$(git rev-parse HEAD)"
# A branch03 synchronize event may run only after the separate read-only PR35
# current-head precheck has passed for this actual checkout. Opened and legacy
# lanes retain their previous event guards and must not receive this receipt.
if [[ "${GITHUB_EVENT_NAME:-}" == pull_request ]] && jq -e '.action == "synchronize" and (.pull_request.number == 35 or .pull_request.head.ref == "manus-sprint-next-cycle-20261224-03")' "$GITHUB_EVENT_PATH" >/dev/null; then
  [[ "${MANUS_PR35_SYNC_VERIFIED_SHA:-}" == "$sha" && "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo 'PR35 sync acceptance refused: exact current-head precheck receipt required.' >&2; exit 1; }
elif [[ -n "${MANUS_PR35_SYNC_VERIFIED_SHA:-}" ]]; then
  echo 'PR35 sync acceptance refused: unexpected precheck receipt.' >&2
  exit 1
fi

# Separate artifact-free public opened-only lane. A stray receipt or exact
# branch without receipt is terminal; it cannot fall through to legacy
# admissions. The Python helper only rechecks the current event and checkout.
public_open=false
if [[ -n "${MANUS_PUBLIC_OPEN_VERIFIED_SHA:-}" || -n "${MANUS_PUBLIC_OPEN_VERIFIED_PR:-}" ]] ||
   { [[ "${GITHUB_EVENT_NAME:-}" == pull_request ]] && jq -e '.pull_request.head.ref == "manus-sprint-native-html-20261224-artifact-free"' "$GITHUB_EVENT_PATH" >/dev/null; }; then
  python3 -B .github/scripts/public_native_open_scope.py --verify
  public_open=true
fi

jq -n --arg sha "$sha" '{source_commit:$sha,status:"incomplete",stage:"prepare",checks:[]}' > "$report"
team=${MANUS_NATIVE_QWEN_TEAM:-false}
[[ "$team" == true || "$team" == false ]]
if [[ "$team" == true ]]; then
  jq -n --arg sha "$sha" '{source_commit:$sha,status:"not-run",stage:"event-guard",checks:[],cases:[]}' > "$team_report"
  if [[ "$public_open" != true ]] && { [[ "${GITHUB_EVENT_NAME:-}" != pull_request ]] || ! jq -e --arg sha "$sha" 'def pr32: (.repository.full_name == "muxby/manus-ai-agent" and .pull_request.number == 32 and .pull_request.head.ref == "manus-sprint-native-ipc-tauri-security-20261224" and .pull_request.head.repo.full_name == .repository.full_name and .pull_request.base.repo.full_name == .repository.full_name and .pull_request.base.repo.id == .repository.id); def pr27: (.repository.full_name == "muxby/manus-ai-agent" and .pull_request.number == 27 and .pull_request.head.ref == "manus-sprint-native-note-qwen-v2-20261224" and .pull_request.head.repo.full_name == .repository.full_name and .pull_request.base.repo.full_name == .repository.full_name and .pull_request.base.repo.id == .repository.id); (((.action == "opened" or (.action == "synchronize" and .repository.full_name == "muxby/manus-ai-agent" and ((.pull_request.number == 28 and .pull_request.head.ref == "manus-sprint-independent-ui-20261224") or (.pull_request.number == 25 and .pull_request.head.ref == "manus-sprint-native-capture-v3-20261223") or (.pull_request.number == 31 and .pull_request.head.ref == "manus-sprint-local-experience-20261224") or pr32 or pr27))) and .pull_request.draft == true and .pull_request.base.ref == "main" and (.repository.id | type == "number" and . > 0) and .pull_request.head.repo.id == .repository.id and .pull_request.head.sha == $sha and ($sha | test("^[0-9a-f]{40}$")) and (.pull_request.head.ref == "manus-sprint-native-team-20261223" or .pull_request.head.ref == "manus-sprint-native-repeatable-20261223" or .pull_request.head.ref == "manus-sprint-native-lifecycle-20261223" or .pull_request.head.ref == "manus-sprint-native-observation-20261223" or .pull_request.head.ref == "manus-sprint-native-validated-20261223" or .pull_request.head.ref == "manus-sprint-native-grounded-20261223" or .pull_request.head.ref == "manus-sprint-native-release-20261223" or .pull_request.head.ref == "manus-sprint-next-features-20261223" or .pull_request.head.ref == "manus-sprint-independent-features-20261223" or .pull_request.head.ref == "manus-sprint-independent-ui-20261224" or .pull_request.head.ref == "manus-sprint-scoped-workflow-export-20261224" or .pull_request.head.ref == "manus-sprint-attachment-workflow-usage-20261224" or .pull_request.head.ref == "manus-sprint-local-experience-20261224" or pr32 or pr27 or (.repository.full_name == "muxby/manus-ai-agent" and .pull_request.number == 25 and .pull_request.head.ref == "manus-sprint-native-capture-v3-20261223"))) or ((.action == "opened" or (.action == "synchronize" and .pull_request.number == 35 and .pull_request.head.ref == "manus-sprint-next-cycle-20261224-03" and .repository.private == true and .pull_request.head.repo.private == true and .pull_request.base.repo.private == true)) and .repository.full_name == "muxby/manus-ai-agent" and (.repository.id | if type == "number" then (. > 0 and . == floor) else false end) and (.pull_request.number | if type == "number" then (. > 0 and . == floor) else false end) and .pull_request.draft == true and .pull_request.base.ref == "main" and (.pull_request.head.ref == "manus-sprint-next-cycle-20261224-01" or .pull_request.head.ref == "manus-sprint-next-cycle-20261224-02" or .pull_request.head.ref == "manus-sprint-next-cycle-20261224-03") and .pull_request.head.repo.id == .repository.id and .pull_request.base.repo.id == .repository.id and .pull_request.head.repo.full_name == .repository.full_name and .pull_request.base.repo.full_name == .repository.full_name and .pull_request.head.sha == $sha and ($sha | test("^[0-9a-f]{40}$"))))' "$GITHUB_EVENT_PATH" >/dev/null; }; then
    echo 'Native Qwen team test refused: expected an approved same-repository draft PR event and exact checked-out head.' >&2
    exit 1
  fi
  jq -n --arg sha "$sha" '{source_commit:$sha,status:"not-run",stage:"waiting-for-pinned-native-preflight",checks:[],cases:[]}' > "$team_report"
fi
notes=${MANUS_NATIVE_QWEN_NOTES:-false}
lookup=${MANUS_NATIVE_QWEN_LOOKUP:-false}
[[ "$notes" == true || "$notes" == false ]]
[[ "$lookup" == true || "$lookup" == false ]]
note_event=false
if [[ "$public_open" == true ]] || { [[ "${GITHUB_EVENT_NAME:-}" == pull_request ]] && jq -e --arg sha "$sha" '(((.action == "opened" or .action == "synchronize") and .repository.full_name == "muxby/manus-ai-agent" and .pull_request.number == 27 and .pull_request.head.ref == "manus-sprint-native-note-qwen-v2-20261224" and .pull_request.draft == true and .pull_request.base.ref == "main" and (.repository.id | type == "number" and . > 0) and .pull_request.head.repo.id == .repository.id and .pull_request.head.sha == $sha and ($sha | test("^[0-9a-f]{40}$"))) or ((.action == "opened" or (.action == "synchronize" and .pull_request.number == 35 and .pull_request.head.ref == "manus-sprint-next-cycle-20261224-03" and .repository.private == true and .pull_request.head.repo.private == true and .pull_request.base.repo.private == true)) and .repository.full_name == "muxby/manus-ai-agent" and (.repository.id | if type == "number" then (. > 0 and . == floor) else false end) and (.pull_request.number | if type == "number" then (. > 0 and . == floor) else false end) and .pull_request.draft == true and .pull_request.base.ref == "main" and (.pull_request.head.ref == "manus-sprint-next-cycle-20261224-01" or .pull_request.head.ref == "manus-sprint-next-cycle-20261224-02" or .pull_request.head.ref == "manus-sprint-next-cycle-20261224-03") and .pull_request.head.repo.id == .repository.id and .pull_request.base.repo.id == .repository.id and .pull_request.head.repo.full_name == .repository.full_name and .pull_request.base.repo.full_name == .repository.full_name and .pull_request.head.sha == $sha and ($sha | test("^[0-9a-f]{40}$"))))' "$GITHUB_EVENT_PATH" >/dev/null; }; then
  note_event=true
fi
if [[ "$notes" == true || "$lookup" == true || "$note_event" == true ]]; then
  jq -n --arg sha "$sha" '{source_commit:$sha,status:"not-run",stage:"event-guard",checks:[]}' > "$note_report"
  jq -n --arg sha "$sha" '{source_commit:$sha,status:"not-run",stage:"event-guard",checks:[],result_kind:"app-verified-local-lookup-not-model-report"}' > "$lookup_report"
  if [[ "$notes" != true || "$lookup" != true || "$team" != true || "$note_event" != true ]]; then
    echo 'Native note tests refused: both separate note gates and the team gate require the exact approved same-repository draft PR27 head or an explicitly approved next-cycle draft opening or exact verified PR35 sync.' >&2
    exit 1
  fi
  jq -n --arg sha "$sha" '{source_commit:$sha,status:"not-run",stage:"waiting-for-pinned-native-preflight",checks:[]}' > "$note_report"
  jq -n --arg sha "$sha" '{source_commit:$sha,status:"not-run",stage:"waiting-for-pinned-native-preflight",checks:[],result_kind:"app-verified-local-lookup-not-model-report"}' > "$lookup_report"
fi
html=${MANUS_NATIVE_QWEN_HTML:-false}
[[ "$html" == true || "$html" == false ]]
if [[ "$public_open" == true && ( "$team" != true || "$notes" != true || "$lookup" != true || "$html" != true ) ]]; then
  echo 'Artifact-free native acceptance requires every genuine model suite.' >&2; exit 1
fi
html_event=false
if [[ "$public_open" == true ]] || { [[ "${GITHUB_EVENT_NAME:-}" == pull_request ]] && jq -e --arg sha "$sha" '(.action == "opened" or (.action == "synchronize" and .pull_request.number == 35 and .pull_request.head.ref == "manus-sprint-next-cycle-20261224-03" and .repository.private == true and .pull_request.head.repo.private == true and .pull_request.base.repo.private == true)) and .repository.full_name == "muxby/manus-ai-agent" and (.repository.id | if type == "number" then (. > 0 and . == floor) else false end) and (.pull_request.number | if type == "number" then (. > 0 and . == floor) else false end) and .pull_request.draft == true and .pull_request.base.ref == "main" and .pull_request.head.ref == "manus-sprint-next-cycle-20261224-03" and .pull_request.head.repo.id == .repository.id and .pull_request.base.repo.id == .repository.id and .pull_request.head.repo.full_name == .repository.full_name and .pull_request.base.repo.full_name == .repository.full_name and .pull_request.head.sha == $sha and ($sha | test("^[0-9a-f]{40}$"))' "$GITHUB_EVENT_PATH" >/dev/null; }; then
  html_event=true
fi
if [[ "$html" == true || "$html_event" == true ]]; then
  jq -n --arg sha "$sha" '{source_commit:$sha,status:"not-run",stage:"event-guard",checks:[],selection_method:"standard WebDriver native WebView file input; not OS-picker proof"}' > "$html_report"
  if [[ "$html" != true || "$html_event" != true || "$team" != true || "$notes" != true || "$lookup" != true ]]; then
    echo 'Native HTML test refused: requires exact approved branch03 same-repository draft opening or exact verified PR35 sync and all existing real-model gates.' >&2
    exit 1
  fi
  jq -n --arg sha "$sha" '{source_commit:$sha,status:"not-run",stage:"waiting-for-pinned-native-preflight",checks:[],selection_method:"standard WebDriver native WebView file input; not OS-picker proof"}' > "$html_report"
fi
stage() { jq --arg s "$1" '.stage=$s' "$report" > "$w/report" && mv "$w/report" "$report"; }
stop_stage_server() { if [[ -n "${server_pid:-}" ]]; then kill "$server_pid" 2>/dev/null || true; wait "$server_pid" || true; server_pid=; fi; }
trap stop_stage_server EXIT
stage install
sudo apt-get install -y --no-install-recommends webkit2gtk-driver python3-selenium dbus-x11 xauth xvfb x11-utils iproute2
shopt -s nullglob
packs=(native-artifacts/*.deb)
[[ ${#packs[@]} == 1 && "$(<native-artifacts/source-commit.txt)" == "$sha" ]]
sudo apt-get install -y --no-install-recommends "./${packs[0]}"
pkg="$(dpkg-deb --field "${packs[0]}" Package)"
mapfile -t bins < <(dpkg-query -L "$pkg" | grep -E '^/usr/bin/[^/]+$')
[[ ${#bins[@]} == 1 && -x "${bins[0]}" ]]
# Compare to the exact path in the pristine extracted package, even if stripped during bundling.
cmp "${bins[0]}" "$RUNNER_TEMP/manus-deb${bins[0]}"
app="${bins[0]}"
stamp_package() {
  jq --arg deb "$(sha256sum "${packs[0]}" | cut -d' ' -f1)" --arg exe "$(sha256sum "$app" | cut -d' ' -f1)" '.deb_sha256=$deb|.installed_exe_sha256=$exe' "$1" > "$w/report" && mv "$w/report" "$1"
}
stamp_package "$report"
if [[ "$team" == true ]]; then stamp_package "$team_report"; fi
if [[ "$notes" == true ]]; then stamp_package "$note_report"; fi
if [[ "$lookup" == true ]]; then stamp_package "$lookup_report"; fi
if [[ "$html" == true ]]; then stamp_package "$html_report"; fi

stage provider-download
# Official version-qualified CPU-capable binary; no install script or GPU libraries needed.
curl -fLSs --proto '=https' --proto-redir '=https' --retry 2 --max-time 360 https://github.com/ollama/ollama/releases/download/v0.11.10/ollama-linux-amd64.tgz -o "$w/ollama.tgz"
echo "da2be71e972752e3099ef1d1226050d2b3d1ce79a4fec3bdb6edc70a7601e060  $w/ollama.tgz" | sha256sum -c -
tar --no-same-owner --exclude='*/cuda*' --exclude='*/rocm*' --exclude='*/vulkan*' -xzf "$w/ollama.tgz" -C "$w/runtime"
ollama="$w/runtime/bin/ollama"; test -x "$ollama"
export HOME="$w/home" OLLAMA_MODELS="$w/model" OLLAMA_HOST=127.0.0.1:11435 OLLAMA_NO_CLOUD=1
stage model-download
if ss -ltnH 'sport = :11435' | grep -q .; then echo 'Staging port is occupied'; exit 1; fi
"$ollama" serve > "$w/prefetch.log" 2>&1 & server_pid=$!
for _ in $(seq 1 90); do kill -0 "$server_pid"; if curl -fsS http://127.0.0.1:11435/api/version >/dev/null 2>&1; then break; fi; sleep 1; done
"$ollama" pull qwen2.5:1.5b > "$w/pull.log" 2>&1
digest=65ec06548149b04c096a120e4a6da9d4017ea809c91734ea5631e89f96ddc57b
curl -fsS http://127.0.0.1:11435/api/tags | jq -e --arg d "$digest" 'any(.models[]; .name=="qwen2.5:1.5b" and .digest==$d)' >/dev/null
stop_stage_server
stage isolated-native-runtime
# Only dependency preparation has networking. Neither WebKit, Manus, WebDriver nor the inference
# server can reach the internet, user accounts, or other machines during the acceptance test.
# Do not add tauri://localhost to OLLAMA_ORIGINS: v0.11.10 already handles Tauri by default
# but its CORS validator rejects custom-scheme literal additions and panics on startup.
# env -i below intentionally does not inherit/generate any additional allowed origins.
run_suite() {
  local mode="$1" output="$2" private="$w/$1"
  install -d -m 700 "$private" "$private/home" "$private/xdg" || return
  sudo unshare --net -- bash -eu -c '
    ip link set lo up
    exec runuser -u "$1" -- env -i HOME="$7/home" XDG_RUNTIME_DIR="$7/xdg" \
      PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 LC_ALL=C.UTF-8 \
      XDG_CONFIG_HOME="$7/home/.config" XDG_DATA_HOME="$7/home/.local/share" XDG_CACHE_HOME="$7/home/.cache" \
      GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 \
      TAURI_WEBVIEW_AUTOMATION=true OLLAMA_HOST=127.0.0.1:11434 OLLAMA_MODELS="$2/model" \
      OLLAMA_NO_CLOUD=1 \
      OLLAMA_NUM_PARALLEL=1 OLLAMA_MAX_LOADED_MODELS=1 OLLAMA_CONTEXT_LENGTH=4096 OLLAMA_KEEP_ALIVE=10m \
      xvfb-run -a -s "-screen 0 1920x1080x24 -nolisten tcp" dbus-run-session -- \
      /usr/bin/python3 "$3/.github/scripts/linux-qwen-native.py" "$2" "$4" "$5" "$6" "$8" "$7"
  ' -- "$(id -un)" "$w" "$repo" "$app" "$output" "$digest" "$private" "$mode"
}

core_rc=0
run_suite core "$report" || core_rc=$?
team_rc=0
if [[ "$team" == true ]]; then
  run_suite team "$team_report" || team_rc=$?
fi
# Each note suite runs in a fresh private profile. A successful local lookup
# does not satisfy the required real-model note report; retain both statuses.
lookup_rc=0
if [[ "$lookup" == true ]]; then
  run_suite note-lookup "$lookup_report" || lookup_rc=$?
fi
notes_rc=0
if [[ "$notes" == true ]]; then
  run_suite notes "$note_report" || notes_rc=$?
fi
html_rc=0
if [[ "$html" == true ]]; then
  run_suite html-attachment "$html_report" || html_rc=$?
fi
if ((core_rc != 0 || team_rc != 0 || notes_rc != 0 || lookup_rc != 0 || html_rc != 0)); then exit 1; fi
