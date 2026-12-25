#!/usr/bin/env bash
# Actual browser and existing synthetic provider fixtures. Never run a native
# app or real inference. Dependency installs happen in the previous CI step.
set -euo pipefail
private="$1"
[[ "$private" == /* && -d "$private" && ! -L "$private" ]]
repo="$(pwd -P)"
[[ -d "$private/home" && -d "$private/browser" && -d "$private/tmp" ]]
[[ ! -e "$private/browser-proof.json" && ! -e "$private/receipt.json" ]]
# Isolated network namespace contains only lo. All browser/server/testing
# processes use the normal unprivileged hosted user with a fresh private home.
sudo unshare --net -- bash -eu -c '
    ip link set lo up
    exec runuser -u "$1" -- env -i PATH="$2" HOME="$3/home" USER="$1" LOGNAME="$1" CI=true LANG=C.UTF-8 LC_ALL=C.UTF-8 TMPDIR="$3/tmp" XDG_CACHE_HOME="$3/home/cache" XDG_CONFIG_HOME="$3/home/config" PLAYWRIGHT_BROWSERS_PATH="$3/browser" MANUS_TEST_BASE_URL=http://127.0.0.1:3000 PLAYWRIGHT_JSON_OUTPUT_FILE="$3/receipt.json"       bash -euo pipefail -c '"'"'
        cd "$1"
        node .github/scripts/attachment-browser-version.mjs "$2/browser-proof.json"
        node node_modules/@playwright/test/cli.js test --project=chromium --forbid-only --reporter=json --retries=0 --workers=1 --trace=off --output="$2/test-results" tests/e2e/attachment-read.spec.ts
      '"'"' -- "$4" "$3"
' -- "$(id -un)" "$PATH" "$private" "$repo"
