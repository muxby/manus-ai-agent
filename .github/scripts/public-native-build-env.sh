#!/usr/bin/env bash
# Trusted fixed-name environment filter for disposable public synthetic CI.
# Only this small sanitizer starts in the runner environment. Actual package,
# dependency, policy, test and compile commands arrive on stdin and run in a
# freshly constructed environment. Never inspect or print credential values.
set -euo pipefail
# Fail closed instead of letting env -i supply implicit host defaults. Event
# and verified checkout contents are checked separately by the scope helper.
refuse() { echo 'Artifact-free build child refused: required hosted scope or OS environment missing.' >&2; exit 1; }
# Bash may initialize a nonexported default PATH when the runner did not
# actually supply one. Never let that implicit default authorize a child.
/usr/bin/printenv PATH >/dev/null || refuse
[[ -n ${PATH:-} && -n ${RUNNER_TEMP:-} && ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${GITHUB_EVENT_NAME:-} == pull_request && ${GITHUB_REPOSITORY:-} == muxby/manus-ai-agent && -n ${GITHUB_EVENT_PATH:-} &&
   ${MANUS_PUBLIC_OPEN_VERIFIED_SHA:-} =~ ^[0-9a-f]{40}$ && ${MANUS_PUBLIC_OPEN_VERIFIED_PR:-} =~ ^[1-9][0-9]*$ ]] || refuse
case ${RUNNER_OS:-} in
  Windows)
    [[ -n ${HOME:-${USERPROFILE:-}} && -n ${SystemRoot:-${SYSTEMROOT:-${WINDIR:-}}} && -n ${TEMP:-${TMP:-}} ]] || refuse ;;
  Linux|macOS) [[ -n ${HOME:-} ]] || refuse ;;
  *) refuse ;;
esac
# Cross-platform runner and OS/toolchain discovery; no proxy/auth/provider,
# Actions runtime/results/OIDC, npm/Cargo registry or general GITHUB_* wildcard.
allowed=(
  PATH HOME USER LOGNAME LANG LC_ALL TMPDIR TMP TEMP SHELL CI
  RUNNER_OS RUNNER_TEMP RUNNER_ENVIRONMENT
  GITHUB_ACTIONS GITHUB_EVENT_NAME GITHUB_REPOSITORY GITHUB_EVENT_PATH GITHUB_WORKSPACE
  MANUS_PUBLIC_OPEN_VERIFIED_SHA MANUS_PUBLIC_OPEN_VERIFIED_PR EXPECTED_SHA PR_NUMBER
  TARGET_BUNDLE CARGO_INCREMENTAL CARGO_BUILD_JOBS CARGO_HOME RUSTUP_HOME RUSTUP_TOOLCHAIN
  SDKROOT DEVELOPER_DIR MACOSX_DEPLOYMENT_TARGET
  USERPROFILE USERNAME USERDOMAIN LOCALAPPDATA APPDATA ProgramData PROGRAMDATA
  SystemRoot SYSTEMROOT WINDIR SystemDrive SYSTEMDRIVE ComSpec COMSPEC PATHEXT OS
  ProgramFiles PROGRAMFILES 'ProgramFiles(x86)' 'PROGRAMFILES(X86)' CommonProgramFiles COMMONPROGRAMFILES
  'CommonProgramFiles(x86)' 'COMMONPROGRAMFILES(X86)' ALLUSERSPROFILE PUBLIC HOMEDRIVE HOMEPATH
  PROCESSOR_ARCHITECTURE PROCESSOR_IDENTIFIER PROCESSOR_LEVEL PROCESSOR_REVISION NUMBER_OF_PROCESSORS
  SESSIONNAME MSYSTEM MSYSTEM_CARCH MSYSTEM_CHOST MSYSTEM_PREFIX MINGW_PREFIX MSYS MSYS2_PATH_TYPE
  VSINSTALLDIR VCINSTALLDIR VCToolsInstallDir VCToolsVersion WindowsSdkDir WindowsSDKVersion
  UniversalCRTSdkDir UCRTVersion INCLUDE LIB LIBPATH VisualStudioVersion VSCMD_ARG_TGT_ARCH VSCMD_ARG_HOST_ARCH
)
safe=()
for name in "${allowed[@]}"; do
  # printenv is called only for listed noncredential names, not all values.
  # Include only set variables; never source BASH_ENV/ENV in the child.
  if value="$(/usr/bin/printenv "$name")"; then safe+=("$name=$value"); fi
done
exec env -i "${safe[@]}" bash --noprofile --norc -euo pipefail
