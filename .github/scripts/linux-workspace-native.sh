#!/usr/bin/env bash
# Installed Linux app and private GTK accessibility session; deterministic local provider only.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == Linux ]]
repo="$(pwd -P)"
w="$(mktemp -d "$RUNNER_TEMP/manus-linux-workspace.XXXXXX")"
report="$repo/native-smoke-evidence/linux-workspace-fixture.json"
mkdir -p "$(dirname "$report")" "$w/home" "$w/xdg"
chmod 700 "$w/home" "$w/xdg"
sha="$(git rev-parse HEAD)"
jq -n --arg sha "$sha" '{source_commit:$sha,method:"installed native GTK; deterministic loopback provider fixture; no AI inference",status:"incomplete",stage:"event-guard",checks:[]}' > "$report"
if [[ "${GITHUB_EVENT_NAME:-}" != pull_request ]] || ! jq -e --arg sha "$sha" 'def pr32: (.repository.full_name == "muxby/manus-ai-agent" and .pull_request.number == 32 and .pull_request.head.ref == "manus-sprint-native-ipc-tauri-security-20261224" and .pull_request.head.repo.full_name == .repository.full_name and .pull_request.base.repo.full_name == .repository.full_name and .pull_request.base.repo.id == .repository.id); def pr26: (.repository.full_name == "muxby/manus-ai-agent" and .pull_request.number == 26 and .pull_request.head.ref == "manus-sprint-native-windows-workspace-v2-20261224" and .pull_request.head.repo.full_name == .repository.full_name and .pull_request.base.repo.full_name == .repository.full_name and .pull_request.base.repo.id == .repository.id); def pr27: (.repository.full_name == "muxby/manus-ai-agent" and .pull_request.number == 27 and .pull_request.head.ref == "manus-sprint-native-note-qwen-v2-20261224" and .pull_request.head.repo.full_name == .repository.full_name and .pull_request.base.repo.full_name == .repository.full_name and .pull_request.base.repo.id == .repository.id); (.action == "opened" or (.action == "synchronize" and .repository.full_name == "muxby/manus-ai-agent" and ((.pull_request.number == 28 and .pull_request.head.ref == "manus-sprint-independent-ui-20261224") or (.pull_request.number == 25 and .pull_request.head.ref == "manus-sprint-native-capture-v3-20261223") or (.pull_request.number == 31 and .pull_request.head.ref == "manus-sprint-local-experience-20261224") or pr32 or pr27 or pr26))) and .pull_request.draft == true and .pull_request.base.ref == "main" and (.repository.id | type == "number" and . > 0) and .pull_request.head.repo.id == .repository.id and .pull_request.head.sha == $sha and ($sha | test("^[0-9a-f]{40}$")) and (.pull_request.head.ref == "manus-sprint-native-workspace-20261223" or .pull_request.head.ref == "manus-sprint-integrated-native-20261223" or .pull_request.head.ref == "manus-sprint-native-repeatable-20261223" or .pull_request.head.ref == "manus-sprint-native-lifecycle-20261223" or .pull_request.head.ref == "manus-sprint-native-observation-20261223" or .pull_request.head.ref == "manus-sprint-native-validated-20261223" or .pull_request.head.ref == "manus-sprint-native-grounded-20261223" or .pull_request.head.ref == "manus-sprint-native-release-20261223" or .pull_request.head.ref == "manus-sprint-next-features-20261223" or .pull_request.head.ref == "manus-sprint-independent-features-20261223" or .pull_request.head.ref == "manus-sprint-independent-ui-20261224" or .pull_request.head.ref == "manus-sprint-scoped-workflow-export-20261224" or .pull_request.head.ref == "manus-sprint-attachment-workflow-usage-20261224" or .pull_request.head.ref == "manus-sprint-local-experience-20261224" or pr32 or pr27 or pr26 or (.repository.full_name == "muxby/manus-ai-agent" and .pull_request.number == 25 and .pull_request.head.ref == "manus-sprint-native-capture-v3-20261223"))' "$GITHUB_EVENT_PATH" >/dev/null; then
  echo 'Native GTK workspace test refused: expected an approved same-repository draft PR event and exact checked-out head.' >&2
  exit 1
fi
jq --arg s install '.stage=$s' "$report" > "$w/report" && mv "$w/report" "$report"
sudo apt-get install -y --no-install-recommends webkit2gtk-driver python3-selenium python3-gi gir1.2-atspi-2.0 at-spi2-core dbus-x11 xauth xvfb x11-utils iproute2 openbox
shopt -s nullglob
packs=(native-artifacts/*.deb)
[[ ${#packs[@]} == 1 && "$(cat native-artifacts/source-commit.txt)" == "$sha" ]]
sudo apt-get install -y --no-install-recommends "./${packs[0]}"
pkg="$(dpkg-deb --field "${packs[0]}" Package)"
mapfile -t bins < <(dpkg-query -L "$pkg" | grep -E '^/usr/bin/[^/]+$')
[[ ${#bins[@]} == 1 && -x "${bins[0]}" ]]
app="${bins[0]}"
cmp "$app" "$RUNNER_TEMP/manus-deb$app"
jq --arg exe "$(sha256sum "$app" | cut -d' ' -f1)" --arg deb "$(sha256sum "${packs[0]}" | cut -d' ' -f1)" \
    '.installed_exe_sha256=$exe | .deb_sha256=$deb | .stage="isolated-runtime"' "$report" > "$w/report"
mv "$w/report" "$report"
sudo unshare --net -- bash -eu -c '
  ip link set lo up
  cd "$2/home"
  exec runuser -u "$1" -- env -i HOME="$2/home" XDG_RUNTIME_DIR="$2/xdg" \
    GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted RUNNER_OS=Linux RUNNER_TEMP="$6" \
    PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 LC_ALL=C.UTF-8 \
    XDG_CONFIG_HOME="$2/home/.config" XDG_DATA_HOME="$2/home/.local/share" XDG_CACHE_HOME="$2/home/.cache" \
    GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 GTK_USE_PORTAL=0 GTK_MODULES=atk-bridge \
    TAURI_WEBVIEW_AUTOMATION=true \
    xvfb-run -a -s "-screen 0 1920x1080x24 -nolisten tcp" dbus-run-session -- \
    /usr/bin/python3 "$3/.github/scripts/linux-workspace-native.py" "$2" "$4" "$5"
' -- "$(id -un)" "$w" "$repo" "$app" "$report" "$RUNNER_TEMP"
