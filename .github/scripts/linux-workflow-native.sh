#!/usr/bin/env bash
# Separate installed native local-text workflow acceptance; no provider or chooser.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == Linux ]]
repo="$(pwd -P)"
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

report="$repo/native-smoke-evidence/linux-native-manual-workflow.json"
mkdir -p "$(dirname "$report")"
jq -n --arg sha "$sha" '{source_commit:$sha,method:"installed native GTK WebView; explicit local text workflow; no model or provider fixture",status:"not-run",stage:"event-guard",checks:[]}' > "$report"
if [[ "$public_open" != true ]] && { [[ "${GITHUB_EVENT_NAME:-}" != pull_request ]] || ! jq -e --arg sha "$sha" '(.action == "opened" or (.action == "synchronize" and .pull_request.number == 35 and .pull_request.head.ref == "manus-sprint-next-cycle-20261224-03" and .repository.private == true and .pull_request.head.repo.private == true and .pull_request.base.repo.private == true)) and .repository.full_name == "muxby/manus-ai-agent" and (.repository.id | if type == "number" then (. > 0 and . == floor) else false end) and (.pull_request.number | if type == "number" then (. > 0 and . == floor) else false end) and .pull_request.draft == true and .pull_request.base.ref == "main" and .pull_request.head.ref == "manus-sprint-next-cycle-20261224-03" and .pull_request.head.repo.id == .repository.id and .pull_request.base.repo.id == .repository.id and .pull_request.head.repo.full_name == .repository.full_name and .pull_request.base.repo.full_name == .repository.full_name and .pull_request.head.sha == $sha and ($sha | test("^[0-9a-f]{40}$"))' "$GITHUB_EVENT_PATH" >/dev/null; }; then
  echo 'Native local workflow test refused: expected exact approved branch03 same-repository draft opening or exact verified PR35 sync and checked-out head.' >&2
  exit 1
fi
w="$(mktemp -d "$RUNNER_TEMP/manus-native-workflow.XXXXXX")"
install -d -m 700 "$w/home" "$w/xdg"
shopt -s nullglob
packs=(native-artifacts/*.deb)
[[ ${#packs[@]} == 1 && "$(cat native-artifacts/source-commit.txt)" == "$sha" ]]
pkg="$(dpkg-deb --field "${packs[0]}" Package)"
[[ "$(dpkg-query -W -f='${Status}' "$pkg")" == 'install ok installed' ]]
mapfile -t bins < <(dpkg-query -L "$pkg" | grep -E '^/usr/bin/[^/]+$')
[[ ${#bins[@]} == 1 && -x "${bins[0]}" ]]
app="${bins[0]}"
# Reuse the exact binary previously installed by the package host. Never
# reinstall, build another package, use a PATH fallback or start Ollama here.
cmp "$app" "$RUNNER_TEMP/manus-deb$app"
deb_sha="$(sha256sum "${packs[0]}" | cut -d' ' -f1)"
exe_sha="$(sha256sum "$app" | cut -d' ' -f1)"
jq --arg deb "$deb_sha" --arg exe "$exe_sha" '.deb_sha256=$deb|.installed_exe_sha256=$exe|.stage="private-runtime-dependencies"' "$report" > "$w/report"
mv "$w/report" "$report"
# Same approved GTK accessibility dependencies as the existing disposable
# Linux workspace harness; no application install or provider downloads.
sudo apt-get install -y --no-install-recommends webkit2gtk-driver python3-selenium python3-gi gir1.2-atspi-2.0 at-spi2-core dbus-x11 xauth xvfb x11-utils iproute2 openbox
cmp "$app" "$RUNNER_TEMP/manus-deb$app"
jq '.stage="isolated-runtime"' "$report" > "$w/report"
mv "$w/report" "$report"
# No user profile, inherited credential variables, external network,
# fixture provider, chooser preference, or legacy IPC probe.
sudo timeout --signal=TERM --kill-after=10s 540s unshare --net -- bash -eu -c '
  ip link set lo up
  cd "$2/home"
  exec runuser -u "$1" -- env -i HOME="$2/home" XDG_RUNTIME_DIR="$2/xdg" \
    GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted RUNNER_OS=Linux RUNNER_TEMP="$6" \
    PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 LC_ALL=C.UTF-8 \
    XDG_CONFIG_HOME="$2/home/.config" XDG_DATA_HOME="$2/home/.local/share" XDG_CACHE_HOME="$2/home/.cache" \
    GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 GTK_USE_PORTAL=0 GTK_MODULES=atk-bridge \
    TAURI_WEBVIEW_AUTOMATION=true \
    xvfb-run -a -s "-screen 0 1920x1080x24 -nolisten tcp" dbus-run-session -- \
    /usr/bin/python3 -B "$3/.github/scripts/linux-workspace-native.py" "$2" "$4" "$5" workflow-only
' -- "$(id -un)" "$w" "$repo" "$app" "$report" "$RUNNER_TEMP"
cmp "$app" "$RUNNER_TEMP/manus-deb$app"
jq -e --arg sha "$sha" --arg deb "$deb_sha" --arg exe "$exe_sha" '
  .source_commit == $sha and .deb_sha256 == $deb and .installed_exe_sha256 == $exe and
  .status == "passed" and .stage == "complete" and
  .method == "installed native GTK WebView; explicit local text workflow; no model or provider fixture" and
  .manual_workflow == {manual_workflow_runs:4,verified_visible_approval_actions:{allow_once:11,deny:1,stop:1},exact_word_counts_verified:[6,9],denied_no_final:true,stopped_no_final:true,inert_preset_and_saved_reload:true,no_chat_transcript_activity:true,model_or_provider_configured_for_suite:false} and
  ([.checks[] | select(. == "closing WebDriver terminated the installed Manus process")] | length) == 1
' "$report" >/dev/null
