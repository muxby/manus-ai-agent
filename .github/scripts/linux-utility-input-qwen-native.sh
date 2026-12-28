#!/usr/bin/env bash
# Narrow diagnostic only. Exact package + pinned CPU runtime; all actual native
# UI and inference occur in a private loopback-only network namespace.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == Linux ]]
repo="$(pwd -P)"
w="$(mktemp -d "$RUNNER_TEMP/manus-utility-input-qwen.XXXXXX")"
cleanup() {
  [[ "$w" == "$RUNNER_TEMP"/manus-utility-input-qwen.* && -d "$w" && ! -L "$w" ]] || return 1
  rm -rf -- "$w"
}
trap 'rc=$?; if ! cleanup; then rc=1; fi; exit "$rc"' EXIT
report="$repo/native-smoke-evidence/linux-utility-input-qwen.json"
mkdir -p "$(dirname "$report")" "$w/model" "$w/runtime"
[[ ! -e "$report" && ! -L "$report" ]]
sha="$(git rev-parse HEAD)"
python3 -I -B .github/scripts/public_utility_input_qwen_scope.py --verify
jq -n --arg source "$sha" '{source_commit:$source,status:"incomplete",stage:"prepare",flags:{},counts:{},cases:{},session_routes:{}}' > "$report"
sudo apt-get install -y --no-install-recommends webkit2gtk-driver python3-selenium dbus-x11 xauth xvfb x11-utils iproute2
shopt -s nullglob
packs=(native-artifacts/*.deb)
[[ ${#packs[@]} == 1 && "$(<native-artifacts/source-commit.txt)" == "$sha" ]]
sudo apt-get install -y --no-install-recommends "./${packs[0]}"
pkg="$(dpkg-deb --field "${packs[0]}" Package)"
mapfile -t bins < <(dpkg-query -L "$pkg" | grep -E '^/usr/bin/[^/]+$')
[[ ${#bins[@]} == 1 && "${bins[0]}" == /usr/bin/manus-tauri && -x "${bins[0]}" ]]
cmp "${bins[0]}" "$RUNNER_TEMP/manus-deb${bins[0]}"
app="${bins[0]}"
jq --arg deb "$(sha256sum "${packs[0]}" | cut -d' ' -f1)" --arg exe "$(sha256sum "$app" | cut -d' ' -f1)" '.deb_sha256=$deb|.installed_exe_sha256=$exe' "$report" > "$w/report"
mv "$w/report" "$report"

# Same pinned official archive, actual executable digest and all five model
# layer hashes as the prior successful genuine installed Linux acceptance.
curl -fLSs --proto '=https' --proto-redir '=https' --retry 2 --max-time 360 https://github.com/ollama/ollama/releases/download/v0.11.10/ollama-linux-amd64.tgz -o "$w/ollama.tgz"
echo "da2be71e972752e3099ef1d1226050d2b3d1ce79a4fec3bdb6edc70a7601e060  $w/ollama.tgz" | sha256sum -c -
tar --no-same-owner --exclude='*/cuda*' --exclude='*/rocm*' --exclude='*/vulkan*' -xzf "$w/ollama.tgz" -C "$w/runtime"
ollama="$w/runtime/bin/ollama";test -x "$ollama"
digest=65ec06548149b04c096a120e4a6da9d4017ea809c91734ea5631e89f96ddc57b
manifest_dir="$w/model/manifests/registry.ollama.ai/library/qwen2.5"
blob_dir="$w/model/blobs"
install -d -m 700 -- "$manifest_dir" "$blob_dir"
fetch_pinned() {
  local url="$1" output="$2" size="$3" hash="$4"
  [[ ! -e "$output" && ! -L "$output" ]]
  curl -fLSs --proto '=https' --proto-redir '=https' --retry 2 --max-time 600 \
    --max-filesize "$size" "$url" -o "$output"
  [[ -f "$output" && ! -L "$output" && "$(wc -c < "$output")" -eq "$size" ]]
  printf '%s  %s\n' "$hash" "$output" | sha256sum -c -
}
registry=https://registry.ollama.ai/v2/library/qwen2.5
fetch_pinned "$registry/manifests/1.5b" "$manifest_dir/1.5b" 857 "$digest"
while read -r layer size; do
  fetch_pinned "$registry/blobs/sha256:$layer" "$blob_dir/sha256-$layer" "$size" "$layer"
done <<'PINNED_MODEL_LAYERS'
377ac4d7aeefd5b870c9fccff9a6d4df36901d99fe3277c2f755bc401601ba1c 487
183715c435899236895da3869489cc30ac241476b4971a20285b1a462818a5b4 986048512
66b9ea09bd5b7099cbb4fc820f31b575c0366fa439b08245566692c6784e281e 68
eb4402837c7829a690fa845de4d7f3fd842c2adee476d5341da8a46ea9255175 1482
832dd9e00a68dd83b3c3fb9f5588dad7dcf337a0db50f7d9483f310cd292e92e 11343
PINNED_MODEL_LAYERS
printf '%s  %s\n' bc38c6ecde180e805903318badf29385d222dd1dd60efe21a6ed2394732fb373 "$ollama" | sha256sum -c -

private="$w/utility-input-qwen"
install -d -m 700 "$private" "$private/home" "$private/xdg"
sudo timeout --signal=TERM --kill-after=15s 680s unshare --net -- bash -eu -c '
  ip link set lo up
  exec runuser -u "$1" -- env -i HOME="$7/home" XDG_RUNTIME_DIR="$7/xdg" \
    PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 LC_ALL=C.UTF-8 \
    XDG_CONFIG_HOME="$7/home/.config" XDG_DATA_HOME="$7/home/.local/share" XDG_CACHE_HOME="$7/home/.cache" \
    GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 \
    TAURI_WEBVIEW_AUTOMATION=true OLLAMA_HOST=127.0.0.1:11436 OLLAMA_MODELS="$2/model" \
    OLLAMA_NO_CLOUD=1 OLLAMA_NUM_PARALLEL=1 OLLAMA_MAX_LOADED_MODELS=1 OLLAMA_CONTEXT_LENGTH=4096 OLLAMA_KEEP_ALIVE=10m \
    xvfb-run -a -s "-screen 0 1920x1080x24 -nolisten tcp" dbus-run-session -- \
    /usr/bin/python3 -B "$3/.github/scripts/linux-utility-input-qwen-native.py" "$2" "$4" "$5" "$6" "$7"
' -- "$(id -un)" "$w" "$repo" "$app" "$report" "$digest" "$private"
