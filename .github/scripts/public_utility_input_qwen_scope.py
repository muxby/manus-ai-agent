"""After-checkout exact independent utility input review public PR opening receipt. No network or actions."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import stat

REPO = "muxby/manus-ai-agent"
REPO_ID = 1245806311
OWNER = "muxby"
BASE_SHA = "24fa10ee97a901daa8f8d347121239bc2a9db288"
BASE_TREE = "3764e1e36ff2454047ed79ec011cbf3398409c4e"
BRANCH = "manus-native-linux-reviewed-utility-qwen-v2-24fa10ee-20261228"


# Narrow Linux-only genuine local Qwen independent utility input agreement acceptance. The guard is inert
# until the exact actual merged base, diagnostic additions and one owner
# branch have been independently pinned. No product authority expands.
REVIEWED_SOURCE_OBJECTS = {
    ".github/scripts/attachment_verbatim_normalize_build.py": "e91ed8acfbabca0731b7db196519e1e43986fe2c",
    ".github/scripts/linux-utility-input-qwen-native.py": "c30a1912e977b613f4ffe8685e0b0d8f32491d0d",
    ".github/scripts/linux-utility-input-qwen-native.sh": "9ce2d997386961474b9c244c7b89cefbb12cbb08",
    ".github/scripts/linux-qwen-native.py": "5ed58ad801adbb19497fcd018889b50749ddc4a8",
    ".github/scripts/linux-qwen-native.sh": "996753784a571913e7a1fdffeded2ffc1dbf8522",
    ".github/scripts/linux-workflow-native.sh": "3bd21cdc8ec58615bad99b5ef954fde22ee2782c",
    ".github/scripts/linux-workspace-native.py": "2947e6db4e6f189c11a5d7c3b9bea0670d613103",
    ".github/scripts/linux-workspace-native.sh": "53762a84f6c5acd9e005b3d2cba578829453528e",
    ".github/scripts/linux_qwen_note_lookup.py": "b83d2c4fd4e33d6953d778cf6be5806650cd2197",
    ".github/scripts/linux_qwen_notes.py": "7cfe134d66b9e66becb1442d00c2e38c2842bdce",
    ".github/scripts/linux_qwen_team.py": "5edfad82cc1159733ff456b2304c8e60cd1110d1",
    ".github/scripts/macos_package_check.py": "fb75572e0aab22790fcb37e94ba9a63a2ae60e5e",
    ".github/scripts/utility_input_qwen_fixture.py": "312447a17f10301cb8dead94b9bdd8dcd0a38197",
    ".github/scripts/normalize_tauri_generated.py": "7f24008f89cc08626e972ecca1f089bcc918a4ba",
    ".github/scripts/public-native-build-env.sh": "5f2503874acf402ff3cb28486be2d8feb765b2a3",
    ".github/scripts/public_utility_input_qwen_evidence.py": "cb37f5c82834158a8885f138bb9dd88a44999d3d",
    ".github/scripts/public_native_evidence.py": "aa2ae919f025ee38b196266a667e3e09860ce1bb",
    ".github/scripts/public_native_open_scope.py": "358d88c4cf3932e57cd7b1915f231060645d6151",
    ".github/scripts/test_macos_package_check.py": "4ace45ff51f196eabd933e083e0348ddefe53b87",
    ".github/scripts/test_utility_input_qwen_native.py": "a15c833cf90f10d41866a31654d05fe8d8800c4f",
    ".github/scripts/test_pr32_native_guards.py": "7784cfde8b20d5f70b7c9f8820976fa8993333a3",
    ".github/scripts/test_public_native_build_env.py": "271ecba51059a9a490502798a95c16c61927b363",
    ".github/scripts/test_public_native_evidence.py": "e8e675206753bb047f575da3ec9bede2870ce86b",
    ".github/scripts/test_public_native_open_scope.py": "3edbe912c76b7e98c02c46d01ea5d37475f79b42",
    ".github/scripts/test_workflow_native_cases.py": "cf6a76bf9a84ec41e76629d1c5906298ef533ad8",
    ".github/scripts/windows-caption.cs": "85c879e7a7a9dc5fabc0cd6d12c81d15f8b38276",
    ".github/scripts/windows-preview-fixture.ps1": "3d47f242bed17ac922affa3465804620870cc0c3",
    ".github/scripts/windows-startup.ps1": "d0f503db7266a61970e31a05b0ddbd07e341e62d",
    ".github/scripts/windows-vault-slot.cs": "6d22a08a4872d2bf291f44cdd622847136ded0a4",
    ".github/scripts/windows-vault-smoke.ps1": "6dc429b5e20c96f7af447b483d34b36a20a0dd2f",
    ".github/scripts/windows-window-preview.ps1": "fa3d472f0ecb428e144c624d255dadf9ee978523",
    ".github/scripts/workflow_native_cases.py": "79232e644702a2d2b8745a5739e4aaaba772ba1b",
    ".github/scripts/workspace-native-dialog.ps1": "d0699da4092fb7a7fff4a692de1e5177a0c8e2ae",
    ".github/scripts/workspace_native_cases.py": "850334ab617dbb6917452ff1b22999c4ed3eedf8",
    ".github/scripts/workspace_native_dialog.py": "c7decc27ad230181917c2c646a9353bd14902fe6",
    ".github/workflows/native-packages.yml": "ab6ff2fb0d68f67bf61d65186f1b9a567928257d",
    ".github/workflows/native-public-synthetic-open.yml": "92ac0bafb95bc44bf58a0b15fe80e9f927b863da",
    ".github/workflows/offline-regression.yml": "857ae1c74f960ba353aad86a118aedb8fa1f2b23",
    ".github/workflows/windows-native-check.yml": "8fe16bb0b49683c4a569988a8a544711cedfe14e",
    ".github/workflows/windows-native-vault.yml": "0bdd02f1bb6729241ba9ffe0567d0cb33f12d78b",
    ".github/workflows/windows-native-window-preview.yml": "fa3e3ee1284eb7194a102dbee5a3041622dc15f9",
    ".gitignore": "d055d3da447321b4b38e79533ed133652d8c4f60",
    "CHANGELOG.md": "5bb4186b95136f167a7e1cbcb9618c78bdd8a20c",
    "GUIDE.md": "94cc44d2f81a3b0a5a683d00ba22e29f6e050cd7",
    "LICENSE": "72558902aa82df436df50e4a1546ec5bac979659",
    "README.md": "f3118b00571419bb3bce0c7f6fb149b9e03eafc1",
    "check_console.mjs": "aa9838ac12538a0587531630983727ff7671a34c",
    "docs": "3633cef8714c8ec902678695d38e3245113896a8",
    "index.html": "dcec7a89a5f3a919fd01985c234bfe5eaa9b167e",
    "metadata.json": "1ec059c99ecab1ec2a7a8353cee9218d944c5017",
    "package-lock.json": "2a89ba7d18705711d0d015e06a2a7781526d72dd",
    "package.json": "a6a81d0242fa1768e7e0128691d0e47aab37d913",
    "playwright.config.ts": "d7e2f337944faec033cbf22ad7ed14232a3f8389",
    "pnpm-lock.yaml": "b7a646897b707ae1c5c89ac71dbc441b0e9513b4",
    "pnpm-workspace.yaml": "1564903718d38cd7efef4be97508075d2df6dbfe",
    "public": "3b9a64fd125497da28a7eeafb44aa916beb2ca97",
    "src": "733d8eccbca25416519b8edff43ef1f3ee234006",
    "src-tauri": "e20c10a29fe8e255e9264da7f465df4215c47f11",
    "src/agent-core/mcp/MCPClient.ts": "91517242733903a383e169feec22b2cbfc1121a0",
    "src/agent-core/mcp/ManualToolContract.ts": "7f2155d46956ccecb2c8455686029e444ced771b",
    "src/agent-core/mcp/index.ts": "97e3ba6f5ca5da154b7d05c8298ac115d47ac2c6",
    "src/agent-core/mcp/manualMcpModelSuggestion.ts": "d10615c8fb1e6a5bacfb68911a1900842389792c",
    "src/components/layout/WorkspaceCanvas.tsx": "e2cf5834d199c7ce1ab10dde86d0a2524b6895a2",
    "src/components/onboarding/OnboardingView.tsx": "999d60e1cf0340835d748b23af5b51869a069350",
    "src/components/settings/MCPServersSettings.tsx": "db0d2e707bfd0392d4ecdbdac96857e9e060a821",
    "src/components/settings/ManualMCPCall.tsx": "0d9eddf5429c2f49f5d99930d3d025360c9692e4",
    "src/components/settings/ManualMcpResultSummary.tsx": "2418f47b389fc8c3f7e0ded1e1d418b6cc925c24",
    "src/components/settings/ManualMcpSuggestion.tsx": "04106daddd55a0a5ab2da07b25e71480e16aa85f",
    "src/lib/composerDrafts.ts": "52f1e47456689cdbb482498c4a8c85fa74538f48",
    "src/lib/localMcpInventory.ts": "862be34b77de1826be90d82e5a1fc8117b7f4c8a",
    "src/lib/manualMcpComposerDraft.ts": "8756099cc0276d6cf59c4c6fa51a24a4d160fa34",
    "src/providers/localOllama.ts": "fbdf0749c7adad84899d3d8802152edf4db692c9",
    "src/store/useAgentStore.ts": "68657ef7c5db03cac1a6f50cf8d325c6e7b1375e",
    "src/store/useApprovalStore.ts": "7580744b371699377cfba87ff4c3f2c7f6a571ce",
    "src/store/useSettingsStore.ts": "70a09795c65026c259f31f16ca2242268d80807d",
    "src/store/useTaskQueueStore.ts": "d9b5e3564097324ffacc7342ad01fafb604ca52e",
    "src/store/useTranscriptStore.ts": "9167cf7b202996f7cda8d85242e43d7e26a9b32f",
    "tests": "de11161fa328d8ddb1f431ffc598e39ee0c71ab4",
    "tests/e2e/manual-mcp.spec.ts": "e7f4529248bab5727b6d3604c1410691721c4df1",
    "tests/unit/manual-mcp-contract.test.ts": "5a32e33664711c3fac186eadb4139ee8354b0033",
    "tests/unit/manual-mcp-execution.test.ts": "5a0ffd94b09b8808eff0e9414f48a7fb8e67fff5",
    "tests/unit/manual-mcp-model-suggestion.test.ts": "0204d0da760a15e1b35509ceaf9de56488159650",
    "tests/unit/manual-mcp-result-summary.test.ts": "cfd09970cfde74d65c0ba75143aafa55b6f6f2e2",
    "tsconfig.json": "0057fbd7fb911f65d09b3e7e6450c336f07b592e",
    "vite.config.ts": "6f4f777397efc6898f810efa4060e898c8ad0462",
    "vite.pdf-worker.ts": "87499d466ffc4b9c87664df1d4ebe8d38a68310e",
    "vitest.config.ts": "a4297a48fb479fc3ada2819829a7e00b7190e360",
    "src/components/screen/SelectedPngReview.tsx": "9d5f65a6cc32b510674ee4bf2d0fb40c85485391",
    "src/components/screen/selectedPngFrame.ts": "d01cfe5b73ab1a749bc4c3b098ad6fe2ae873808",
    "src/components/screen/FreefallGuide.tsx": "6f958c4740d53143ab38d027000304bd53376e4a",
    "src/components/screen/FreefallGuideAssist.tsx": "a0ec98c1f36f1adb97508e6b287e85e3c060ef53",
    "src/components/screen/freefallGuideGeometry.ts": "6599173bb03310d97237352d67769fee204be06a",
    "src/components/screen/captureWindowFrame.ts": "24eabcd2cabc095f76400fe577559f83a16e118d",
    "src/components/screen/windowOcrRegions.ts": "a51c9522c001aabc40124d61b3e137741056701e",
    "src/components/screen/FreeApiVisionPanel.tsx": "eb9deeb9d1c7a3c74fdd87a284ddce99d5e1c2ac",
    "src/agent-core/mcp/freefallTargetGuide.ts": "6d77e71a46ba1066f5334ac6b980834c1dc2c5c1",
    "tests/e2e/window-preview.spec.ts": "93f28838a14a628e4f57ceb1434756d0e57d1d73",
    "tests/unit/freefall-guide-assist.test.ts": "99d0c36493226b331aeb3d87ae6eb01c519a2a78",
    "tests/unit/freefall-guide.test.ts": "1ecacb7909449b2d83c08d38572f501d87d5db91",
    "src/components/settings/AIModelsSettings.tsx": "bd60c8f6e2943ef3ba4adeff86cc723411da6dbd",
    "src/components/settings/APIKeysSettings.tsx": "7b98cefffd309de07afea4b5ca19401a72375bd0",
    "src/components/settings/SettingsView.tsx": "d19436b4b55a28280d45413f493be498d5d6b9b5",
    "src/components/settings/SharedUI.tsx": "a1968650898c3d0c0b4dcf7228ae70c250452eb4",
    "src/components/settings/checkModelSetup.ts": "caf178acb766febd7625f007b5bf2530cb6484a5",
    "src/providers/ProviderRegistry.ts": "f154215a047c708a55697a37cd5d0f9a0f91e841",
    "src/config/defaults/index.ts": "bc29b54954bb5fce893f23ddc36a88f92e5541bd",
    "tests/e2e/model-setup.spec.ts": "9503618bfaaad08c3e81a0bac15ee6154b5b6af7",
    "src/components/layout/RootLayout.tsx": "c06ac7fb3c2726b19d88665f306968e99e00537c",
    "src/agent-core/utilityInputReview.ts": "1a214b5cae5cb88540ea2319d983d8b04460dc35",
    "src/agent-core/reviewTeam.ts": "8d519159963cf9bb83a01c901c50411c07b8e80e",
    "src/agent-core/reactStep.ts": "05ce4fc740cb76220371fbef45c57f61c1d1f6b6",
    "src/agent-core/namedUtility.ts": "8e718e8427748b5c3654ed6739eee3b035a91b52",
    "src/agent-core/utilityReport.ts": "3995fb972088810ded3923bdfb4ebe431e8383f8",
    "src/agent-core/agent.ts": "a99fc4f78a60e1bc9f43c7d1fa47becfc28cd420",
    "src/agent-core/scalarAnswer.ts": "602a5578fb0d65a93a84af911f7c36129e7cd710",
    "src/agent-core/os/index.ts": "b362a455fd7b2016922c388896891379dd5286ef",
    "src/agent-core/os/ollamaStream.ts": "61aee66005e23d2dae8952cbb291bd37b0d65036",
    "src/agent-core/os/runProvider.ts": "900f12b8b7926b550a3983817e348eb7aa64924e",
    "src/hooks/useAgentRunner.ts": "2fabbbb055bc4a072be14394a3a9f974cc1ddb6c",
    "src/tools/utilities/index.ts": "376e5c425eb4b324d3c92b25d3853183c2510c01",
    "src/tools/registry.ts": "81b9d4559c06ddcc2fcd067c3adac1c5690a3720",
    "src/tools/utilityInput.ts": "e600e78a968c35dc38e78c5994f891f24a6c0d74",
    "src/lib/localFlatJsonSchema.ts": "07089455f55d4b6bd73fb829e68a0b68978d0254",
    "src/providers/localInferenceOptions.ts": "90e516d4f6cb632d6f72eda6ccf3b4df25ceec71",
    "src/components/layout/PermissionPromptOverlay.tsx": "93c174dc7a22d9d083b10609f46d938b1e6a998f",
    "src/components/layout/AgentSidebar.tsx": "0522089b637d1a97ebe4617c0a21cae47c5ac65e",
    "src/components/ui/SessionTemplates.tsx": "db18379cad9d9e6f6ca7cd5e141c596378fabb75",
    "src/components/MessageFeed/MessageFeed.tsx": "1848b0ff1271dae6eb212119195c0532a51f1132",
    "src/components/AgentCoordination/AgentCoordinationPanel.tsx": "7af6e87d12209f982291631a4252d8cecb2de376",
    "src/components/AgentCoordination/coordinationPresentation.ts": "a51400d7dcf066ce798d4da6afe52545bb4c287f",
    "src/components/layout/ToolOutputPanel.tsx": "a3b87dc18d2bfa398e75d162c40652465318ba4a",
    "src/App.tsx": "07c3256bf7154b371e34fca3c4d8eba0825e22f5",
    "tests/e2e/team-utility-input.spec.ts": "3f9a299d693012720ed5677c58356544a537b768",
    "tests/unit/utility-input-review.test.ts": "15d301e1c6e1bf95574b1b7ee5b93d9695b004f5",
    "src/lib/appShortcuts.ts": "0dc03af52fd57bc317c4ae1c4d27a5ada23be438",
    "src/components/layout/CommandPalette.tsx": "04b6b03213e418abdb62fd248bf966b912731531",
    "tests/e2e/app-shortcuts.spec.ts": "fe9fb62b0a054a49225053eb8f696772e7660fc7",
    "tests/e2e/composer-tool-loop.spec.ts": "7910b305a9aad1ef65f80325e3328b9156b7ca3f",
    "docs/local-voice.md": "0b09b6bd8382250b364c297391dc64db551edbb3",
    "docs/review-teams.md": "4982a07caaa0980eff8d83fa7a06f2f7a7bb52ab",
    "src/agent-core/voice/canonicalVoiceWav.ts": "254c540b43ae5f5b8d41776a539c699a4335ac7b",
    "src/agent-core/voice/freeApiTranscription.ts": "df7f26bad9c610af258c39fdc2dd6dec6d47c90c",
    "src/components/voice/VoiceInputButton.tsx": "f1b5571bbbdab7d7c371ce6be44d4ccf8a830b7a",
    "tests/e2e/local-voice.spec.ts": "2c62846563344194047dafcea8b6ec32842dece6",
    "tests/unit/local-inference-options.test.ts": "41bcfe2c2402d070c3f32a555c65e1e5fffecce1",
    "tests/unit/selected-voice-wav.test.ts": "ffe1d8740648bc845f6f9830da8480f0a6d81def",
    "docs/local-mcp.md": "8b60eab06c25bc69926dab9c3e89b0a9b0c71b1d",
    "src/components/settings/ManualMcpResultDraft.tsx": "dd4b5199af6906c01465d4776b1dda49252cdb5c",
    "src/lib/manualMcpResultComposerDraft.ts": "b57bd3092163c71b6877913ba440119c44666a27",
    "src/agent-core/types.ts": "a824ca39ea795196f57368dd60118ea395d28651",
    "tests/unit/review-team.test.ts": "587f22201b67cf035407b84274cf26275e3f91dd",
    "src/components/MessageFeed/MessageItem.tsx": "7fc7de59f16ab83f6c248f0c7e8852b6b2bb8f3b",
    "src/components/MessageFeed/InertMarkdown.tsx": "97f06ff10039ec15de81573ab2a89417f4663a4f",
}

EXPECTED_ADDED_PATHS = frozenset((
    ".github/scripts/attachment_verbatim_normalize_build.py",
    ".github/scripts/linux-utility-input-qwen-native.py",
    ".github/scripts/linux-utility-input-qwen-native.sh",
    ".github/scripts/utility_input_qwen_fixture.py",
    ".github/scripts/normalize_tauri_generated.py",
    ".github/scripts/public_utility_input_qwen_evidence.py",
    ".github/scripts/public_utility_input_qwen_scope.py",
    ".github/scripts/test_utility_input_qwen_native.py",
    ".github/workflows/native-public-utility-input-qwen-open.yml",
))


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


# The immutable workflow executes this independently from its pinned Git
# object and SHA-256, not from potentially modified worktree source. Its own
# canonical identity is bound below, normalizing only those exact references.
SELF_PATH = ".github/scripts/public_utility_input_qwen_scope.py"
WORKFLOW_PATH = ".github/workflows/native-public-utility-input-qwen-open.yml"
WORKFLOW_CANONICAL_SHA256 = "e4c3c088dd0911c71bd13baa3d6011080769f0cce65e3b7827091e110c5d5f1f"
WORKFLOW_GUARD_PINS = 9
ROOT_DIRS = {".github","docs","public","src","src-tauri","tests"}
# These are untracked generated paths, never exceptions to either tracked
# comparison. The initial checkout permits none of them.
OUTPUT_DIRS = ("node_modules","dist","src-tauri/target",
               "native-artifacts","native-smoke-evidence")
CONFIG_FILES = ("ci-bundle.json",)
OUTPUT_FILES = CONFIG_FILES

def tree_entries(tree,cwd=None):
    proc=subprocess.run(["git","ls-tree","-z",tree],cwd=cwd,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    if proc.returncode or not proc.stdout.endswith(b"\0"):return None
    result={}
    for item in proc.stdout[:-1].split(b"\0"):
        header,path=item.split(b"\t",1)
        mode,kind,oid=header.decode("ascii").split()
        name=path.decode("utf-8")
        if name in result:return None
        result[name]=(mode,kind,oid)
    return result

def git_blob(oid,cwd=None):
    if re.fullmatch(r"[0-9a-f]{40}",oid) is None:return None
    proc=subprocess.run(["git","cat-file","blob",oid],cwd=cwd,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    if proc.returncode:return None
    body=proc.stdout
    if hashlib.sha1(b"blob "+str(len(body)).encode("ascii")+b"\0"+body).hexdigest()!=oid:return None
    return body

def canonical_workflow(workflow,oid,digest):
    return (workflow.count(oid)==WORKFLOW_GUARD_PINS and workflow.count(digest)==WORKFLOW_GUARD_PINS
            and hashlib.sha256(workflow.replace(oid,b"<reviewed-attachment-guard-blob>").replace(
                digest,b"<reviewed-attachment-guard-sha256>")).hexdigest()==WORKFLOW_CANONICAL_SHA256)

def workflow_identity(guard_oid,workflow_oid,cwd=None):
    guard=git_blob(guard_oid,cwd)
    workflow=git_blob(workflow_oid,cwd)
    if guard is None or workflow is None:return False
    return canonical_workflow(workflow,guard_oid.encode("ascii"),hashlib.sha256(guard).hexdigest().encode("ascii"))

def exact_tree_inventory(cwd=None,expected_guard=None):
    root=tree_entries("HEAD",cwd)
    if not root or not exact_reviewed_root(root):return False
    for path,(mode,kind,oid) in root.items():
        if (mode,kind)!=(("040000","tree") if path in ROOT_DIRS else ("100644","blob")):return False
        if path!=".github" and oid!=REVIEWED_SOURCE_OBJECTS[path]:return False
    github=tree_entries("HEAD:.github",cwd)
    if not github or set(github)!={"scripts","workflows"} or any(info[:2]!=("040000","tree") for info in github.values()):return False
    scripts=tree_entries("HEAD:.github/scripts",cwd)
    pinned={key.removeprefix(".github/scripts/"):value for key,value in REVIEWED_SOURCE_OBJECTS.items() if key.startswith(".github/scripts/")}
    own=SELF_PATH.rsplit("/",1)[1]
    if not scripts or set(scripts)!=set(pinned)|{own}:return False
    if not all(mode=="100644" and typ=="blob" and (name==own or oid==pinned[name])
               for name,(mode,typ,oid) in scripts.items()):return False
    guard_oid=scripts[own][2]
    if expected_guard is not None and guard_oid!=expected_guard:return False
    workflows=tree_entries("HEAD:.github/workflows",cwd)
    pinned={key.removeprefix(".github/workflows/"):value for key,value in REVIEWED_SOURCE_OBJECTS.items()
            if key.startswith(".github/workflows/")}
    own=WORKFLOW_PATH.rsplit("/",1)[1]
    if not workflows or set(workflows)!=set(pinned)|{own}:return False
    if not all(mode=="100644" and typ=="blob" and (name==own or oid==pinned[name])
               for name,(mode,typ,oid) in workflows.items()):return False
    return workflow_identity(guard_oid,workflows[own][2],cwd)

def raw_git_blob_matches(raw,oid,windows=False):
    # Hash raw bytes ourselves. Git clean filters and attribute rules are not
    # trusted to reinterpret source. On Windows permit only the *entire*
    # canonical UTF-8 LF blob transformed to checkout CRLF, never mixed edits.
    def matches(data):
        return hashlib.sha1(b"blob "+str(len(data)).encode("ascii")+b"\0"+data).hexdigest()==oid
    if matches(raw):return True
    if not windows or b"\r\n" not in raw or b"\0" in raw:return False
    plain=raw.replace(b"\r\n",b"\n")
    try:plain.decode("utf-8")
    except UnicodeError:return False
    return plain.replace(b"\n",b"\r\n")==raw and matches(plain)

def physical_index_inventory(initial,cwd=None,roots=(),files=()):
    root=Path(cwd).resolve() if cwd is not None else Path.cwd().resolve()
    def read(args):
        p=subprocess.run(["git","-c","core.fsmonitor=false",*args],cwd=root,
                         stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        return p.stdout if p.returncode==0 else None
    def normal_directory(path):
        st=path.lstat()
        return stat.S_ISDIR(st.st_mode) and not getattr(st,"st_file_attributes",0)&0x400
    def normal_file(st):
        return (stat.S_ISREG(st.st_mode) and st.st_nlink==1
                and not getattr(st,"st_file_attributes",0)&0x400
                and (os.name=="nt" or not st.st_mode&0o111))
    def dirs_of(paths):
        return {p.as_posix() for name in paths for p in Path(name).parents if p!=Path(".")}
    try:
        if not normal_directory(root):return False
        admin=(root/".git").lstat()
        # Hosted checkout must own a real Git directory. A local Git worktree
        # metadata file is accepted only for source-policy helper testing.
        if not normal_directory(root/".git"):
            if os.environ.get("GITHUB_ACTIONS")=="true" or not normal_file(admin):return False
        rows=read(["ls-tree","-r","-z","HEAD"])
        if not rows or not rows.endswith(b"\0"):return False
        tracked={}
        for row in rows[:-1].split(b"\0"):
            meta,name=row.split(b"\t",1);mode,kind,oid=meta.split()
            path=name.decode("utf-8")
            if (mode!=b"100644" or kind!=b"blob" or not re.fullmatch(rb"[0-9a-f]{40}",oid)
                or not path or path in tracked or any(c in path for c in ("\\","\r","\n",":"))
                or any(c in ("",".","..") for c in path.split("/"))):return False
            tracked[path]=(mode,oid)
        flags=read(["ls-files","-v","-z"])
        if not flags or not flags.endswith(b"\0") or any(not x.startswith(b"H ") for x in flags[:-1].split(b"\0")):return False
        rows=read(["ls-files","--stage","-z"])
        if not rows or not rows.endswith(b"\0"):return False
        index={}
        for row in rows[:-1].split(b"\0"):
            meta,name=row.split(b"\t",1);mode,oid,stage=meta.split()
            path=name.decode("utf-8")
            if stage!=b"0" or path in index:return False
            index[path]=(mode,oid)
        if index!=tracked:return False
        roots=set() if initial else set(roots);files=set() if initial else set(files)
        tracked_dirs=dirs_of(tracked)
        possible_dirs=tracked_dirs|dirs_of(roots|files)
        actual_files=set();actual_dirs=set();actual_generated=set();todo=[root];total=0
        while todo:
            for path in todo.pop().iterdir():
                name=path.relative_to(root).as_posix()
                if name==".git":continue
                if name in roots:
                    if not normal_directory(path):return False
                    actual_dirs.add(name);actual_generated.add(name);continue
                if name in possible_dirs:
                    if not normal_directory(path):return False
                    actual_dirs.add(name);todo.append(path);continue
                if name in files:
                    if not normal_file(path.lstat()):return False
                    actual_generated.add(name);continue
                if name not in tracked:return False
                st=path.lstat()
                if not normal_file(st) or st.st_size>64*1024*1024:return False
                total+=st.st_size
                if total>256*1024*1024:return False
                with path.open("rb") as handle:raw=handle.read(st.st_size+1)
                if len(raw)!=st.st_size or not raw_git_blob_matches(raw,tracked[name][1].decode("ascii"),os.name=="nt"):return False
                actual_files.add(name)
        # Exact physical inventory catches ignored/untracked files, links,
        # hardlinks, *empty* unknown dirs, and generated-path parent shadows.
        return (actual_files==set(tracked) and
                actual_dirs==tracked_dirs|dirs_of(actual_generated)|(actual_generated&roots))
    except (OSError,ValueError,TypeError,UnicodeError):return False

def expected_bundle_config(name):
    if name not in CONFIG_FILES:raise ValueError("unknown generated configuration")
    bundle={"active":True,"publisher":"Manus AI Agent contributors","category":"DeveloperTool",
            "shortDescription":"Desktop AI workspace",
            "icon":["icons/32x32.png","icons/128x128.png","icons/128x128@2x.png","icons/icon.icns","icons/icon.ico"]}
    if name=="ci-bundle.json":bundle["linux"]={"deb":{"depends":["libxdo3"]}}
    return {"bundle":bundle}

def ordinary_path(path, directory):
    # Windows junctions/other reparse tags are not all reported by is_symlink.
    # Missing generated outputs are allowed; dangling links are not.
    try:info=path.lstat()
    except FileNotFoundError:return True
    except OSError:return False
    return (not (getattr(info,"st_file_attributes",0)&0x400)
            and (stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)))

def strict_bundle_config(path):
    try:
        if not ordinary_path(path,False):return False
        before=path.lstat()
        if not 0<before.st_size<=4096:return False
        with path.open("rb") as f:raw=f.read(4097)
        if len(raw)!=before.st_size:return False
        def unique(pairs):
            result=dict(pairs)
            if len(result)!=len(pairs):raise ValueError("duplicate field")
            return result
        def reject_constant(_):
            raise ValueError("non-finite JSON")
        found=json.loads(raw.decode("utf-8"),object_pairs_hook=unique,parse_constant=reject_constant)
        # Compare canonical JSON encodings rather than permissive Python
        # equality (True == 1). No extra key, value or alternate config.
        return json.dumps(found,sort_keys=True)==json.dumps(expected_bundle_config(path.name),sort_keys=True)
    except (OSError,ValueError,RecursionError):return False

def exact_base_parent(commit):
    # cat-file reads the immutable commit header, including on a depth-one
    # checkout where rev-list deliberately hides parents. No second parent.
    if type(commit) is not bytes:return False
    header,sep,_=commit.partition(b"\n\n")
    if not sep:return False
    parents=[line for line in header.split(b"\n") if line.startswith(b"parent ")]
    return parents==[b"parent "+BASE_SHA.encode("ascii")]

def verified_parent(cwd=None):
    # Refuse unfinalized templates, a missing base object, a substituted
    # tree, and every delta except the exact new test-only files.
    if re.fullmatch(r"[0-9a-f]{40}", BASE_SHA) is None: return False
    def git(*args):
        p=subprocess.run(["git",*args],cwd=cwd,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        return p.stdout if p.returncode==0 else None
    commit=git("cat-file","commit","HEAD")
    if not exact_base_parent(commit): return False
    base=git("rev-parse","--verify",BASE_SHA+"^{tree}")
    if base!=BASE_TREE.encode("ascii")+b"\n":return False
    rows=git("diff-tree","--no-commit-id","-r","--name-status","--no-renames","-z",BASE_SHA,"HEAD")
    if not rows or not rows.endswith(b"\0"):return False
    parts=rows[:-1].split(b"\0")
    if len(parts)!=2*len(EXPECTED_ADDED_PATHS) or any(status!=b"A" for status in parts[::2]):return False
    return set(parts[1::2])=={p.encode("ascii") for p in EXPECTED_ADDED_PATHS}

def source_worktree_clean(initial,cwd=None):
    # Exact physical proof is authoritative, rather than Git's configurable
    # filters or stat/diff shortcuts. Generated outputs have no tracked waivers.
    if not physical_index_inventory(initial,cwd,OUTPUT_DIRS,OUTPUT_FILES):return False
    work=Path(cwd).resolve() if cwd is not None else Path.cwd().resolve()
    configs=0
    for rel in CONFIG_FILES:
        p=work/rel
        if os.path.lexists(p):
            if initial or not strict_bundle_config(p):return False
            configs+=1
    return configs<=1

def verified_source(check_worktree=False,cwd=None,expected_guard=None):
    def resolve(path):
        result=subprocess.run(["git","rev-parse","--verify","HEAD:"+path],cwd=cwd,text=True,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        return result.stdout.strip() if result.returncode==0 else None
    return (verified_parent(cwd) and exact_tree_inventory(cwd,expected_guard) and exact_reviewed_source(resolve)
            and source_worktree_clean(check_worktree,cwd))

def public_repo(value):
    return (type(value) is dict and type(value.get("id")) is int and value["id"] == REPO_ID
            and value.get("full_name") == REPO and value.get("private") is False and owner(value.get("owner")))


def owner(value):
    return type(value) is dict and value.get("login")==OWNER

def exact_public_open(event, sha, pr_number):
    if (type(event) is not dict or event.get("action") != "opened" or not owner(event.get("sender")) or not public_repo(event.get("repository"))
            or type(sha) is not str or re.fullmatch(r"[0-9a-f]{40}", sha) is None
            or type(pr_number) is not int or pr_number <= 0):
        return False
    pr = event.get("pull_request")
    if (type(pr) is not dict or type(pr.get("number")) is not int or pr["number"] != pr_number
            or pr.get("draft") is not True or pr.get("state")!="open" or not owner(pr.get("user"))):
        return False
    head, base = pr.get("head"), pr.get("base")
    return (type(head) is dict and type(base) is dict and head.get("ref") == BRANCH
            and head.get("sha") == sha and base.get("ref") == "main" and base.get("sha")==BASE_SHA
            and public_repo(head.get("repo")) and public_repo(base.get("repo")))


def verify_environment(event, sha, env):
    number = env.get("MANUS_PUBLIC_OPEN_VERIFIED_PR", "")
    return (env.get("GITHUB_ACTIONS") == "true" and env.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and env.get("RUNNER_OS") == "Linux"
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
        if not verify_environment(event, sha, os.environ) or not verified_source(check_worktree=args.pristine,expected_guard=globals().get("EXPECTED_GUARD_BLOB")):
            raise ValueError("scope")
    except Exception:
        raise SystemExit("Artifact-free native acceptance refused: exact public opened draft/receipt/checkout not proved.") from None

if __name__ == "__main__":
    main()
