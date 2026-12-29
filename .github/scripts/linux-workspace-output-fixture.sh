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
# Optional show_location provenance. Authenticate only the exact installed
# Ubuntu GTK package via the existing signed indexes before lo isolation.
gtk_proof() {
    local package=libgtk-3-0t64:amd64 library=/usr/lib/x86_64-linux-gnu/libgtk-3.so.0.2400.41
    local record status version arch owner metadata uri expected actual gtk_dir
    local -a sha_rows downloaded
    record="$(dpkg-query -W -f='${Status}\t${Version}\t${Architecture}\n' "$package")" || return 1
    IFS=$'\t' read -r status version arch <<< "$record" || return 1
    [[ "$status" == "install ok installed" && "$arch" == amd64 && "$version" =~ ^3\.24\.41-[0-9]{1,3}ubuntu[0-9]{1,3}(\.[0-9]{1,3}){0,3}$ ]] || return 1
    [[ -f "$library" && ! -L "$library" && "$(realpath -e "$library")" == "$library" ]] || return 1
    owner="$(dpkg-query -S "$library")" || return 1
    [[ "$owner" == "$package: $library" ]] || return 1
    metadata="$(apt-cache show "$package=$version")" || return 1
    mapfile -t sha_rows < <(printf '%s\n' "$metadata" | awk '/^SHA256: [0-9a-f]+$/ {print $2}' | sort -u)
    [[ ${#sha_rows[@]} == 1 && "${sha_rows[0]}" =~ ^[0-9a-f]{64}$ ]] || return 1
    expected="${sha_rows[0]}"
    local -a options=(-o APT::Get::AllowUnauthenticated=false -o Acquire::AllowInsecureRepositories=false -o Acquire::AllowDowngradeToInsecureRepositories=false -o Acquire::Retries=0)
    uri="$(apt-get "${options[@]}" --print-uris download "$package=$version")" || return 1
    # Restrict the exact indexed archive URI to official Ubuntu package hosts.
    # Never expose URI/version/metadata in public output.
    python3 -I -B -c 'import shlex,sys,urllib.parse; rows=sys.argv[1].splitlines(); assert len(rows)==1; parts=shlex.split(rows[0]); assert parts; u=urllib.parse.urlsplit(parts[0]); assert u.scheme in ("http","https") and u.hostname in {"archive.ubuntu.com","security.ubuntu.com","azure.archive.ubuntu.com"} and not(u.username or u.password or u.query or u.fragment or u.port); assert urllib.parse.unquote(u.path)=="/ubuntu/pool/main/g/gtk+3.0/libgtk-3-0t64_"+sys.argv[2]+"_amd64.deb"' "$uri" "$version" || return 1
    gtk_dir="$work/gtk-auth"
    mkdir -m 700 -- "$gtk_dir" "$gtk_dir/extracted" || return 1
    (cd "$gtk_dir" && timeout --signal=TERM --kill-after=5s 120s apt-get "${options[@]}" download "$package=$version") >"$work/gtk-package-proof.log" 2>&1 || return 1
    downloaded=("$gtk_dir"/*.deb)
    [[ ${#downloaded[@]} == 1 && -f "${downloaded[0]}" && ! -L "${downloaded[0]}" ]] || return 1
    actual="$(sha256sum "${downloaded[0]}" | cut -d' ' -f1)" || return 1
    [[ "$actual" == "$expected" && "$(dpkg-deb --field "${downloaded[0]}" Package)" == libgtk-3-0t64 &&
       "$(dpkg-deb --field "${downloaded[0]}" Version)" == "$version" &&
       "$(dpkg-deb --field "${downloaded[0]}" Architecture)" == amd64 ]] || return 1
    dpkg-deb --extract "${downloaded[0]}" "$gtk_dir/extracted" || return 1
    [[ -f "$gtk_dir/extracted$library" && ! -L "$gtk_dir/extracted$library" &&
       "$(realpath -e "$gtk_dir/extracted$library")" == "$gtk_dir/extracted$library" ]] || return 1
    cmp "$gtk_dir/extracted$library" "$library" || return 1
    actual="$(sha256sum "$library" | cut -d' ' -f1)" || return 1
    [[ "$actual" =~ ^[0-9a-f]{64}$ ]] || return 1
    printf '%s %s\n' "$version" "$actual"
}
gtk_version=""; gtk_digest=""
if gtk_pair="$(gtk_proof)"; then
    read -r gtk_version gtk_digest gtk_extra <<< "$gtk_pair"
    [[ -z "$gtk_extra" && "$gtk_version" =~ ^3\.24\.41-[0-9]{1,3}ubuntu[0-9]{1,3}(\.[0-9]{1,3}){0,3}$ && "$gtk_digest" =~ ^[0-9a-f]{64}$ ]] || { gtk_version=""; gtk_digest=""; }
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
      /usr/bin/python3 -B "$3/.github/scripts/linux-workspace-output-fixture.py" "$2" "$4" "$5" "$7" "$8" "$9" "${10}" "${11}"
' -- "$(id -un)" "$work" "$repo" "$app" "$proof/receipt.json" "$RUNNER_TEMP" "$sha" "$deb_digest" "$exe_digest" "$gtk_version" "$gtk_digest" || rc=$?
# Fixture cleanup only after entire owned Xvfb/DBus invocation exited; if this
# failed, suppress success even when a receipt exists. No global process kill.
python3 -I -B -c 'import os,shutil,stat,sys; from pathlib import Path; p=Path(sys.argv[1]); parent=Path(sys.argv[2]); s=p.lstat(); assert p.parent==parent and p.name=="runtime" and stat.S_ISDIR(s.st_mode) and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700 and p.resolve(strict=True)==p; assert shutil.rmtree.avoids_symlink_attacks; shutil.rmtree(p); assert not os.path.lexists(p)' "$work" "$proof" || exit 1
exit "$rc"
