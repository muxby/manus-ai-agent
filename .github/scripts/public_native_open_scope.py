"""After-checkout exact synthetic public PR opening receipt. No network or actions."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess

REPO = "muxby/manus-ai-agent"
REPO_ID = 1245806311
BRANCH = "manus-sprint-native-html-20261224-diagnostic"


# A complete five-model-suite HTML diagnostic run is legitimate only for the
# exact independently reviewed corrected product/test source and test-only
# diagnostic harness. Pin every non-CI top-level object and all native
# model/static workflow/Windows/Mac harness identities.
REVIEWED_SOURCE_OBJECTS = {
    ".gitignore": "d055d3da447321b4b38e79533ed133652d8c4f60",
    "CHANGELOG.md": "5bb4186b95136f167a7e1cbcb9618c78bdd8a20c",
    "GUIDE.md": "f74759f1ce98d11fac4aabb6b18a903bab27dd65",
    "README.md": "99f16a0aa7f2cb35a29efcf5f39399a1f2f5a1d7",
    "check_console.mjs": "aa9838ac12538a0587531630983727ff7671a34c",
    "docs": "f7f58b9602b0c270b8d4290a781b4395bfac44ed",
    "index.html": "dcec7a89a5f3a919fd01985c234bfe5eaa9b167e",
    "metadata.json": "1ec059c99ecab1ec2a7a8353cee9218d944c5017",
    "package-lock.json": "2a89ba7d18705711d0d015e06a2a7781526d72dd",
    "package.json": "a6a81d0242fa1768e7e0128691d0e47aab37d913",
    "playwright.config.ts": "d7e2f337944faec033cbf22ad7ed14232a3f8389",
    "pnpm-lock.yaml": "b7a646897b707ae1c5c89ac71dbc441b0e9513b4",
    "pnpm-workspace.yaml": "1564903718d38cd7efef4be97508075d2df6dbfe",
    "public": "4ba5aad17af156a4fd14ce835811905a8cfaa619",
    "src-tauri": "71275e8ac5c77c0d8eba08b0c68d36594039644f",
    "src": "68fa94a1aa43d199a1213b9a1e0e4c284485a97d",
    "tests": "09b25ec6f8dd7a4b85f297cfa25455f25694fe71",
    "tsconfig.json": "0057fbd7fb911f65d09b3e7e6450c336f07b592e",
    "vite.config.ts": "8e03af38a3637ae7744fef63a50f6eb2ebb7a1fe",
    "vitest.config.ts": "a4297a48fb479fc3ada2819829a7e00b7190e360",
    "src/agent-core/htmlVerbatimReport.ts": "489a9e10921870a972d69391f351204fff34e35d",
    ".github/scripts/linux-qwen-native.py": "f29fa8609025e1acc81dd8e7fe149c0cae9951a4",
    ".github/scripts/linux_qwen_team.py": "5edfad82cc1159733ff456b2304c8e60cd1110d1",
    ".github/scripts/linux_qwen_notes.py": "7cfe134d66b9e66becb1442d00c2e38c2842bdce",
    ".github/scripts/linux_qwen_note_lookup.py": "b83d2c4fd4e33d6953d778cf6be5806650cd2197",
    ".github/scripts/linux_qwen_html.py": "01f7bf26ee392ac37a539df656e34a7f895f23c6",
    ".github/scripts/test_linux_qwen_html.py": "ee30e73cc982796adece8323a55a1095561131d9",
    ".github/scripts/linux-workspace-native.py": "2947e6db4e6f189c11a5d7c3b9bea0670d613103",
    ".github/scripts/workflow_native_cases.py": "79232e644702a2d2b8745a5739e4aaaba772ba1b",
    ".github/scripts/windows-startup.ps1": "d0f503db7266a61970e31a05b0ddbd07e341e62d",
    ".github/scripts/windows-caption.cs": "85c879e7a7a9dc5fabc0cd6d12c81d15f8b38276",
    ".github/scripts/macos_package_check.py": "fb75572e0aab22790fcb37e94ba9a63a2ae60e5e",
    ".github/scripts/linux-workspace-native.sh": "53762a84f6c5acd9e005b3d2cba578829453528e",
    ".github/scripts/public-native-build-env.sh": "5f2503874acf402ff3cb28486be2d8feb765b2a3",
    ".github/scripts/test_macos_package_check.py": "4ace45ff51f196eabd933e083e0348ddefe53b87",
    ".github/scripts/test_pr32_native_guards.py": "7784cfde8b20d5f70b7c9f8820976fa8993333a3",
    ".github/scripts/test_public_native_build_env.py": "271ecba51059a9a490502798a95c16c61927b363",
    ".github/scripts/test_workflow_native_cases.py": "cf6a76bf9a84ec41e76629d1c5906298ef533ad8",
    ".github/scripts/windows-preview-fixture.ps1": "3d47f242bed17ac922affa3465804620870cc0c3",
    ".github/scripts/windows-vault-slot.cs": "6d22a08a4872d2bf291f44cdd622847136ded0a4",
    ".github/scripts/windows-window-preview.ps1": "fa3d472f0ecb428e144c624d255dadf9ee978523",
    ".github/scripts/workspace-native-dialog.ps1": "d0699da4092fb7a7fff4a692de1e5177a0c8e2ae",
    ".github/scripts/workspace_native_cases.py": "850334ab617dbb6917452ff1b22999c4ed3eedf8",
    ".github/scripts/workspace_native_dialog.py": "c7decc27ad230181917c2c646a9353bd14902fe6",
}


def exact_reviewed_source(resolve):
    return all(resolve(path)==oid for path,oid in REVIEWED_SOURCE_OBJECTS.items())


def exact_reviewed_root(paths):
    return set(paths)=={".github"}|{path for path in REVIEWED_SOURCE_OBJECTS if "/" not in path}


def pristine_scripts(cwd=None):
    # Test/fixture/projector code executes from the worktree. No generated
    # outputs are expected in this directory. Include ignored/shadow files;
    # ls-files --others intentionally DOES NOT use --exclude-standard.
    for args in (["git","diff","--quiet","--",".github/scripts"],
                 ["git","diff","--cached","--quiet","--",".github/scripts"]):
        if subprocess.run(args,cwd=cwd,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode!=0:return False
    untracked=subprocess.run(["git","ls-files","--others","-z","--",".github/scripts"],cwd=cwd,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    return untracked.returncode==0 and not untracked.stdout


def verified_source(check_worktree=False):
    def resolve(path):
        result=subprocess.run(["git","rev-parse","--verify","HEAD:"+path],text=True,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        return result.stdout.strip() if result.returncode==0 else None
    if not exact_reviewed_source(resolve) or not pristine_scripts():return False
    root=subprocess.run(["git","ls-tree","--name-only","HEAD"],text=True,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    if root.returncode!=0 or not exact_reviewed_root(root.stdout.splitlines()):return False
    if check_worktree:
        paths=list(REVIEWED_SOURCE_OBJECTS)
        return (subprocess.run(["git","diff","--quiet","--",*paths],stderr=subprocess.DEVNULL).returncode==0
                and subprocess.run(["git","diff","--cached","--quiet","--",*paths],stderr=subprocess.DEVNULL).returncode==0)
    return True


def public_repo(value):
    return (type(value) is dict and type(value.get("id")) is int and value["id"] == REPO_ID
            and value.get("full_name") == REPO and value.get("private") is False)


def exact_public_open(event, sha, pr_number):
    if (type(event) is not dict or event.get("action") != "opened" or not public_repo(event.get("repository"))
            or type(sha) is not str or re.fullmatch(r"[0-9a-f]{40}", sha) is None
            or type(pr_number) is not int or pr_number <= 0):
        return False
    pr = event.get("pull_request")
    if type(pr) is not dict or type(pr.get("number")) is not int or pr["number"] != pr_number or pr.get("draft") is not True:
        return False
    head, base = pr.get("head"), pr.get("base")
    return (type(head) is dict and type(base) is dict and head.get("ref") == BRANCH
            and head.get("sha") == sha and base.get("ref") == "main"
            and public_repo(head.get("repo")) and public_repo(base.get("repo")))


def verify_environment(event, sha, env):
    number = env.get("MANUS_PUBLIC_OPEN_VERIFIED_PR", "")
    return (env.get("GITHUB_ACTIONS") == "true" and env.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and env.get("RUNNER_OS") in {"Linux", "Windows", "macOS"}
            and env.get("GITHUB_EVENT_NAME") == "pull_request" and env.get("GITHUB_REPOSITORY") == REPO
            and env.get("MANUS_PUBLIC_OPEN_VERIFIED_SHA") == sha
            and type(number) is str and re.fullmatch(r"[1-9][0-9]*", number) is not None
            and exact_public_open(event, sha, int(number)))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true", required=True)
    parser.add_argument("--pristine", action="store_true")
    args=parser.parse_args()
    try:
        sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
        path = Path(os.environ["GITHUB_EVENT_PATH"])
        if path.stat().st_size > 2_000_000:
            raise ValueError("event bound")
        event = json.loads(path.read_text(encoding="utf-8"))
        if not verify_environment(event, sha, os.environ) or not verified_source(check_worktree=args.pristine):
            raise ValueError("scope")
    except Exception:
        raise SystemExit("Artifact-free native acceptance refused: exact public opened draft/receipt/checkout not proved.") from None

if __name__ == "__main__":
    main()
