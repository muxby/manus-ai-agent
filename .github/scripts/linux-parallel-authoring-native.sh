#!/usr/bin/env bash
# Narrow exact installed GUI-only Parallel acceptance. No model or service.
set -euo pipefail
[[ "$GITHUB_ACTIONS" == true && "$RUNNER_ENVIRONMENT" == github-hosted && "$RUNNER_OS" == Linux ]]
repo="$(pwd -P)"
work="$(mktemp -d "$RUNNER_TEMP/manus-parallel-authoring.XXXXXX")"
cleanup() {
  [[ "$work" == "$RUNNER_TEMP"/manus-parallel-authoring.* && -d "$work" && ! -L "$work" ]] || return 1
  rm -rf -- "$work"
}
trap 'rc=$?; if ! cleanup; then rc=1; fi; exit "$rc"' EXIT
report="$repo/native-smoke-evidence/linux-parallel-authoring.json"
mkdir -p "$(dirname "$report")"
install -d -m 700 -- "$work/home" "$work/xdg"
[[ ! -e "$report" && ! -L "$report" ]]
sha="$(git rev-parse HEAD)"
python3 -I -B .github/scripts/public_parallel_authoring_scope.py --verify
jq -n --arg source "$sha" '{source_commit:$source,status:"incomplete",stage:"prepare",flags:{},counts:{}}' > "$report"
shopt -s nullglob
packs=(native-artifacts/*.deb)
[[ ${#packs[@]} == 1 && -f "${packs[0]}" && ! -L "${packs[0]}" && "$(cat native-artifacts/source-commit.txt)" == "$sha" ]]
sudo apt-get install -y --no-install-recommends "./${packs[0]}"
pkg="$(dpkg-deb --field "${packs[0]}" Package)"
[[ "$(dpkg-query -W -f='${Status}' "$pkg")" == 'install ok installed' ]]
mapfile -t bins < <(dpkg-query -L "$pkg" | grep -E '^/usr/bin/[^/]+$')
[[ ${#bins[@]} == 1 && "${bins[0]}" == /usr/bin/manus-tauri && -f "${bins[0]}" && ! -L "${bins[0]}" && -x "${bins[0]}" ]]
app="${bins[0]}"
cmp "$app" "$RUNNER_TEMP/manus-deb$app"
jq --arg deb "$(sha256sum "${packs[0]}" | cut -d' ' -f1)" --arg exe "$(sha256sum "$app" | cut -d' ' -f1)" '.deb_sha256=$deb|.installed_exe_sha256=$exe' "$report" > "$work/report"
mv "$work/report" "$report"
# Existing owned disposable Xvfb/WebKit recipe, no accessibility or picker setup.
sudo apt-get install -y --no-install-recommends webkit2gtk-driver python3-selenium dbus-x11 xauth xvfb x11-utils iproute2 openbox
cmp "$app" "$RUNNER_TEMP/manus-deb$app"
sudo timeout --signal=TERM --kill-after=10s 420s unshare --net -- bash -eu -c '
  ip link set lo up
  cd "$2/home"
  exec runuser -u "$1" -- env -i HOME="$2/home" XDG_RUNTIME_DIR="$2/xdg" \
    PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 LC_ALL=C.UTF-8 \
    XDG_CONFIG_HOME="$2/home/.config" XDG_DATA_HOME="$2/home/.local/share" XDG_CACHE_HOME="$2/home/.cache" \
    GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 TAURI_WEBVIEW_AUTOMATION=true \
    xvfb-run -a -s "-screen 0 1920x1080x24 -nolisten tcp" dbus-run-session -- \
    /usr/bin/python3 -B "$3/.github/scripts/linux-parallel-authoring-native.py" "$2" "$4" "$5" "$3"
' -- "$(id -un)" "$work" "$repo" "$app" "$report"
cmp "$app" "$RUNNER_TEMP/manus-deb$app"
