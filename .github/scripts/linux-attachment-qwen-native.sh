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
text_report="$repo/native-smoke-evidence/linux-qwen-text.json"
mkdir -p "$(dirname "$report")" "$w/home" "$w/model" "$w/runtime" "$w/xdg"
chmod 700 "$w/home" "$w/xdg"
sha="$(git rev-parse HEAD)"
# This namespaced lane has no legacy or generic private/public admission.
# The original non-HTML runner remains unchanged at its existing path.
python3 -I -B .github/scripts/public_attachment_verbatim_scope.py --verify
team=${MANUS_NATIVE_QWEN_TEAM:-false}
notes=${MANUS_NATIVE_QWEN_NOTES:-false}
lookup=${MANUS_NATIVE_QWEN_LOOKUP:-false}
html=${MANUS_NATIVE_QWEN_HTML:-false}
text=${MANUS_NATIVE_QWEN_TEXT:-false}
if [[ "$team" != true || "$notes" != true || "$lookup" != true || "$html" != true || "$text" != true ]]; then
  echo 'Exact attachment native acceptance requires all six genuine model suites.' >&2; exit 1
fi
jq -n --arg sha "$sha" '{source_commit:$sha,status:"incomplete",stage:"prepare",checks:[]}' > "$report"
jq -n --arg sha "$sha" '{source_commit:$sha,status:"not-run",stage:"waiting-for-pinned-native-preflight",checks:[],cases:[]}' > "$team_report"
jq -n --arg sha "$sha" '{source_commit:$sha,status:"not-run",stage:"waiting-for-pinned-native-preflight",checks:[]}' > "$note_report"
jq -n --arg sha "$sha" '{source_commit:$sha,status:"not-run",stage:"waiting-for-pinned-native-preflight",checks:[],result_kind:"app-verified-local-lookup-not-model-report"}' > "$lookup_report"
jq -n --arg sha "$sha" '{source_commit:$sha,status:"not-run",stage:"waiting-for-pinned-native-preflight",checks:[],selection_method:"standard WebDriver native WebView file input; not OS-picker proof"}' > "$html_report"
jq -n --arg sha "$sha" '{source_commit:$sha,status:"not-run",stage:"waiting-for-pinned-native-preflight",checks:[],selection_method:"standard WebDriver native WebView file input; not OS-picker proof"}' > "$text_report"
stage() { jq --arg s "$1" '.stage=$s' "$report" > "$w/report" && mv "$w/report" "$report"; }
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
if [[ "$text" == true ]]; then stamp_package "$text_report"; fi

stage provider-download
# Official version-qualified CPU-capable binary; no install script or GPU libraries needed.
curl -fLSs --proto '=https' --proto-redir '=https' --retry 2 --max-time 360 https://github.com/ollama/ollama/releases/download/v0.11.10/ollama-linux-amd64.tgz -o "$w/ollama.tgz"
echo "da2be71e972752e3099ef1d1226050d2b3d1ce79a4fec3bdb6edc70a7601e060  $w/ollama.tgz" | sha256sum -c -
tar --no-same-owner --exclude='*/cuda*' --exclude='*/rocm*' --exclude='*/vulkan*' -xzf "$w/ollama.tgz" -C "$w/runtime"
ollama="$w/runtime/bin/ollama"; test -x "$ollama"
# Fetch only the exact reviewed manifest and digest-addressed layers before any
# model process starts. Refuse changed bytes rather than pulling a mutable tag.
export HOME="$w/home" OLLAMA_MODELS="$w/model" OLLAMA_NO_CLOUD=1
stage model-download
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
# Runtime binary identity is additionally verified against the prior archive
# extraction. The actual driver verifies local version and model digest again.
printf '%s  %s\n' bc38c6ecde180e805903318badf29385d222dd1dd60efe21a6ed2394732fb373 "$ollama" | sha256sum -c -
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
      /usr/bin/python3 -B "$3/.github/scripts/linux-attachment-qwen-native.py" "$2" "$4" "$5" "$6" "$8" "$7"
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
text_rc=0
if [[ "$text" == true ]]; then
  run_suite text-attachment "$text_report" || text_rc=$?
fi
if ((core_rc != 0 || team_rc != 0 || notes_rc != 0 || lookup_rc != 0 || html_rc != 0 || text_rc != 0)); then exit 1; fi
