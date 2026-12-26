#!/usr/bin/env bash
# Separate installed native local-text workflow acceptance; no provider or chooser.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == Linux ]]
repo="$(pwd -P)"
sha="$(git rev-parse HEAD)"
# Only the newly reviewed independent exact public draft source. No admission
# to any existing workspace, WGC, or generic legacy event.
python3 -I -B .github/scripts/public_attachment_verbatim_scope.py --verify

report="$repo/native-smoke-evidence/linux-native-manual-workflow.json"
mkdir -p "$(dirname "$report")"
jq -n --arg sha "$sha" '{source_commit:$sha,method:"installed native GTK WebView; explicit local text workflow; no model or provider fixture",status:"not-run",stage:"event-guard",checks:[]}' > "$report"
w="$(mktemp -d "$RUNNER_TEMP/manus-native-workflow.XXXXXX")"
install -d -m 700 "$w/home" "$w/xdg"
shopt -s nullglob
packs=(native-artifacts/*.deb)
[[ ${#packs[@]} == 1 && -f "${packs[0]}" && ! -L "${packs[0]}" && "$(cat native-artifacts/source-commit.txt)" == "$sha" ]]
# Independent single Linux lane: install only the guarded retained package.
# Prior combined gate installed it before this workflow-only suite.
sudo apt-get install -y --no-install-recommends "./${packs[0]}"
pkg="$(dpkg-deb --field "${packs[0]}" Package)"
[[ "$(dpkg-query -W -f='${Status}' "$pkg")" == 'install ok installed' ]]
mapfile -t bins < <(dpkg-query -L "$pkg" | grep -E '^/usr/bin/[^/]+$')
[[ ${#bins[@]} == 1 && "${bins[0]}" == /usr/bin/manus-tauri && -f "${bins[0]}" && ! -L "${bins[0]}" && -x "${bins[0]}" ]]
app="${bins[0]}"
# Reuse the exact binary installed above. Never reinstall, build another
# package, use a PATH fallback or start a local model here.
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
  (.checks | type == "array") and .checks == [
    "private Xvfb/DBus accessibility and loopback-only network",
    "exact installed executable owns the foreground native Manus view",
    "opened installed manual local workflow without configuring a model",
    "visible import and preset save preserved inert diagram only, never ran or changed draft",
    "explicit preset insertion copied visible bounded steps without saving, running or carrying input",
    "third operation denial after two approvals exposed no partial or final result",
    "fresh rerun required consent; Stop did not grant the pending copy or publish output",
    "fresh four independently approved operations returned exact six-word result",
    "saved copied graph reopened after renderer reload without input, output, approval or autorun",
    "different input produced exact nine-word result with four fresh approvals and no chat transcript activity",
    "closing WebDriver terminated the installed Manus process"
  ]
' "$report" >/dev/null
