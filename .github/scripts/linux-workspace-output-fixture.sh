#!/usr/bin/env bash
# Exact public Linux-only synthetic fixture. No external inference or raw upload.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == Linux ]]
repo="$(pwd -P)"
sha="$(git rev-parse HEAD)"
python3 -I -B .github/scripts/public_workspace_output_scope.py --verify
[[ "$sha" == "${MANUS_PUBLIC_OPEN_VERIFIED_SHA:-}" ]]
# All signed system packages are installed before creating the isolated network.
sudo apt-get install -y --no-install-recommends webkit2gtk-driver python3-selenium python3-gi gir1.2-atspi-2.0 at-spi2-core dbus-x11 xauth xvfb x11-utils iproute2 openbox
shopt -s nullglob
packs=(native-artifacts/*.deb)
[[ ${#packs[@]} == 1 && -f "${packs[0]}" && ! -L "${packs[0]}" && "$(<native-artifacts/source-commit.txt)" == "$sha" ]]
sudo apt-get install -y --no-install-recommends "./${packs[0]}"
pkg="$(dpkg-deb --field "${packs[0]}" Package)"
mapfile -t bins < <(dpkg-query -L "$pkg" | grep -E '^/usr/bin/[^/]+$')
[[ ${#bins[@]} == 1 && "${bins[0]}" == /usr/bin/manus-tauri && -f "${bins[0]}" && ! -L "${bins[0]}" && -x "${bins[0]}" ]]
app="${bins[0]}"
cmp "$app" "$RUNNER_TEMP/manus-deb$app"
deb_digest="$(sha256sum "${packs[0]}" | cut -d' ' -f1)"
exe_digest="$(sha256sum "$app" | cut -d' ' -f1)"
[[ "$deb_digest" =~ ^[0-9a-f]{64}$ && "$exe_digest" =~ ^[0-9a-f]{64}$ ]]
# Fixed one-shot private receipt root; all other fixture state sits beneath
# its exclusively created owned runtime subtree. Never remove a preexisting path.
proof="$RUNNER_TEMP/manus-workspace-output-proof"
[[ ! -e "$proof" && ! -L "$proof" ]]
mkdir -m 700 -- "$proof"
work="$proof/runtime"
mkdir -m 700 -- "$work" "$work/home" "$work/xdg"
# Optional one signed-package proof. No raw result reaches logs: the bounded
# helper verifies the actual cached Ubuntu signature/index, exact archive and
# SONAME target before emitting three private values or failing closed.
gtk_version=""; gtk_digest=""; gtk_basename=""
if gtk_tuple="$(/usr/bin/python3 -s -B .github/scripts/linux-workspace-output-fixture.py --prepare-gtk-proof "$work")"; then
    read -r gtk_version gtk_digest gtk_basename gtk_extra <<< "$gtk_tuple"
    [[ "$gtk_tuple" != *$'\n'* && -z "$gtk_extra" && "$gtk_version" =~ ^3\.24\.41-[0-9]{1,3}ubuntu[0-9]{1,3}(\.[0-9]{1,3}){0,3}$ && "$gtk_digest" =~ ^[0-9a-f]{64}$ && "$gtk_basename" =~ ^libgtk-3\.so\.0\.[0-9]{1,6}\.[0-9]{1,6}$ ]] || { gtk_version=""; gtk_digest=""; gtk_basename=""; }
fi
rc=0
# No inherited provider, auth, proxy, display or desktop environment. GNU
# timeout bounds the whole private invocation, including process teardown.
timeout --signal=TERM --kill-after=15s 30m sudo unshare --net -- bash -eu -c '
    ip link set lo up
    cd "$2/home"
    exec runuser -u "$1" -- env -i HOME="$2/home" XDG_RUNTIME_DIR="$2/xdg" \
      GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted RUNNER_OS=Linux RUNNER_TEMP="$6" \
      PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 LC_ALL=C.UTF-8 \
      XDG_CONFIG_HOME="$2/home/.config" XDG_DATA_HOME="$2/home/.local/share" XDG_CACHE_HOME="$2/home/.cache" \
      GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 GTK_USE_PORTAL=0 GTK_MODULES=atk-bridge \
      TAURI_WEBVIEW_AUTOMATION=true \
      xvfb-run -a -s "-screen 0 1920x1080x24 -nolisten tcp" dbus-run-session -- \
      /usr/bin/python3 -B "$3/.github/scripts/linux-workspace-output-fixture.py" "$2" "$4" "$5" "$7" "$8" "$9" "${10}" "${11}" "${12}"
' -- "$(id -un)" "$work" "$repo" "$app" "$proof/receipt.json" "$RUNNER_TEMP" "$sha" "$deb_digest" "$exe_digest" "$gtk_version" "$gtk_digest" "$gtk_basename" || rc=$?
# Fixture cleanup only after entire owned Xvfb/DBus invocation exited; if this
# failed, suppress success even when a receipt exists. No global process kill.
python3 -I -B -c 'import os,shutil,stat,sys; from pathlib import Path; p=Path(sys.argv[1]); parent=Path(sys.argv[2]); s=p.lstat(); assert p.parent==parent and p.name=="runtime" and stat.S_ISDIR(s.st_mode) and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700 and p.resolve(strict=True)==p; assert shutil.rmtree.avoids_symlink_attacks; shutil.rmtree(p); assert not os.path.lexists(p)' "$work" "$proof" || exit 1
exit "$rc"
