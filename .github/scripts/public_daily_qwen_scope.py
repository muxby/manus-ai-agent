"""After-checkout exact daily genuine local-Qwen public PR opening receipt. No network or actions."""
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
BASE_SHA = "2f284156513870968dff36914c35977454b5a8a5"
BASE_TREE = "2e5d7c32be6275fd39b18e1a1214ecb989906596"
BRANCH = "manus-native-linux-daily-qwen-direct-boundary-r5-2f284156-20261229"


# Narrow Linux-only daily genuine local Qwen subset. Eight exact
# diagnostic additions on the actual current parent, one owner opened draft.
# No credential, directory, or product authority expands.
REVIEWED_SOURCE_OBJECTS = {
    ".github/scripts/attachment_verbatim_normalize_build.py": "e91ed8acfbabca0731b7db196519e1e43986fe2c",
    ".github/scripts/linux-qwen-native.py": "5ed58ad801adbb19497fcd018889b50749ddc4a8",
    ".github/scripts/linux-qwen-native.sh": "996753784a571913e7a1fdffeded2ffc1dbf8522",
    ".github/scripts/linux-workflow-native.sh": "3bd21cdc8ec58615bad99b5ef954fde22ee2782c",
    ".github/scripts/linux-workspace-native.py": "2947e6db4e6f189c11a5d7c3b9bea0670d613103",
    ".github/scripts/linux-workspace-native.sh": "53762a84f6c5acd9e005b3d2cba578829453528e",
    ".github/scripts/linux_qwen_note_lookup.py": "b83d2c4fd4e33d6953d778cf6be5806650cd2197",
    ".github/scripts/linux_qwen_notes.py": "7cfe134d66b9e66becb1442d00c2e38c2842bdce",
    ".github/scripts/linux_qwen_team.py": "5edfad82cc1159733ff456b2304c8e60cd1110d1",
    ".github/scripts/macos_package_check.py": "fb75572e0aab22790fcb37e94ba9a63a2ae60e5e",
    ".github/scripts/normalize_tauri_generated.py": "7f24008f89cc08626e972ecca1f089bcc918a4ba",
    ".github/scripts/public-native-build-env.sh": "5f2503874acf402ff3cb28486be2d8feb765b2a3",
    ".github/scripts/public_native_evidence.py": "aa2ae919f025ee38b196266a667e3e09860ce1bb",
    ".github/scripts/public_native_open_scope.py": "358d88c4cf3932e57cd7b1915f231060645d6151",
    ".github/scripts/test_macos_package_check.py": "4ace45ff51f196eabd933e083e0348ddefe53b87",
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
    ".github/workflows/offline-regression.yml": "0000f63955e073170aa981ae0aa0fbf065dd10aa",
    ".github/workflows/windows-native-check.yml": "8fe16bb0b49683c4a569988a8a544711cedfe14e",
    ".github/workflows/windows-native-vault.yml": "0bdd02f1bb6729241ba9ffe0567d0cb33f12d78b",
    ".github/workflows/windows-native-window-preview.yml": "fa3e3ee1284eb7194a102dbee5a3041622dc15f9",
    ".gitignore": "d055d3da447321b4b38e79533ed133652d8c4f60",
    "CHANGELOG.md": "5bb4186b95136f167a7e1cbcb9618c78bdd8a20c",
    "GUIDE.md": "94cc44d2f81a3b0a5a683d00ba22e29f6e050cd7",
    "LICENSE": "72558902aa82df436df50e4a1546ec5bac979659",
    "README.md": "8c72124b6253e60483faab7a135bdb34c9bc9d1b",
    "check_console.mjs": "aa9838ac12538a0587531630983727ff7671a34c",
    "docs": "b5ecdccd2885b0d1fbe116e74d9dffb03c26a3b9",
    "docs/workspace-access.md": "77d11289f6f6e8bd893de9e02a544c9c25118ec2",
    "src/agent-core/workspaceLiteralCount.ts": "e4e1ca450f151451429ddd703ced8641d0459508",
    "tests/e2e/workspace-lines.spec.ts": "3b3fd0db37401d0a7253880ec605105444148112",
    "tests/unit/workspace-literal-count.test.ts": "bb590cbba7bedef2a40430ff9edd57ff3a7906dc",
    "index.html": "dcec7a89a5f3a919fd01985c234bfe5eaa9b167e",
    "metadata.json": "1ec059c99ecab1ec2a7a8353cee9218d944c5017",
    "package-lock.json": "2a89ba7d18705711d0d015e06a2a7781526d72dd",
    "package.json": "a6a81d0242fa1768e7e0128691d0e47aab37d913",
    "playwright.config.ts": "d7e2f337944faec033cbf22ad7ed14232a3f8389",
    "pnpm-lock.yaml": "b7a646897b707ae1c5c89ac71dbc441b0e9513b4",
    "pnpm-workspace.yaml": "1564903718d38cd7efef4be97508075d2df6dbfe",
    "public": "3b9a64fd125497da28a7eeafb44aa916beb2ca97",
    "src": "f628c46ccabd314b28e1d364da8c275d73f6a452",
    "src-tauri": "e20c10a29fe8e255e9264da7f465df4215c47f11",
    "src/agent-core/security/permissions.ts": "52841d1388572d2d6d4b57448acc7ccda643e12d",
    "src/components/layout/PermissionPromptOverlay.tsx": "93c174dc7a22d9d083b10609f46d938b1e6a998f",
    "src/components/layout/RootLayout.tsx": "c06ac7fb3c2726b19d88665f306968e99e00537c",
    "src/components/workflows/CustomNodes.tsx": "9c3f908aa85e4101529104b1ccb770bdfe91fac5",
    "src/components/workflows/ParallelPairConfigurator.tsx": "f17461e01576d017bd64959a9a6e6aaee185da3d",
    "src/components/workflows/WorkflowEditorView.tsx": "0a9c49289df90d83250b4c50a4b8a81c040a3b59",
    "src/components/workflows/WorkflowFinalTextResult.tsx": "2e5a052211a68fcdba81e605765eb9fbb961ce3c",
    "src/components/workflows/WorkflowRunPreflight.tsx": "16bd63944b72d79b62510f5c358e739ca7ee10c9",
    "src/components/workflows/parallelTextPairRunner.ts": "701c87e311e48201f6ea2935058a96b716924569",
    "src/components/workflows/parallelTextProtocol.ts": "b9c357322ddcb4a3e39299188a3d23e50dc1a1ae",
    "src/components/workflows/parallelTextWorker.ts": "3c00bcc0eecf4efb2be6425a140901d1316f75b3",
    "src/components/workflows/parallelTextWorkers.ts": "61ab013b7b7edb81e4178add67408a58812f68f7",
    "src/components/workflows/parallelWorkflowOwner.ts": "c2b85c0b452b0818c59c490b12b9ac0462c5df89",
    "src/components/workflows/workflowDraft.ts": "4c7231d2a4a4a80bc69807e78f5778fe18931301",
    "src/components/workflows/workflowParallelPair.ts": "5360a5be47496a95ea6976be23fd70c1887ad8f7",
    "src/components/workflows/workflowResultReuse.ts": "fc0d8b0b03189f985cc91e622318584f5f893712",
    "src/lib/workflowPureText.ts": "92ceb4b24af675c54c2584054a806e7515a21cc8",
    "src/tools/workflowTextTools.ts": "528458f919edcbcd32b208ddfbb67c2dc0b5a8a0",
    "tests": "caad1a9408ebe42464ed4998c6855419bfa2db9f",
    "tests/e2e/memory-note-finder.spec.ts": "620b0f593f78ec5fcbf13ae8eacfe1c669b60e9a",
    "tests/e2e/workflow-draft.spec.ts": "5715fae40514d778d893dc71889b08b7a2af4769",
    "tests/e2e/workflow-run.spec.ts": "f6b40099ee7f88abf5457902ece54bf38732e8ab",
    "tests/unit/workflow-parallel-pair.test.ts": "6fce2e3d0af225bc3f3a68c90234e8a45eacedf7",
    "tsconfig.json": "0057fbd7fb911f65d09b3e7e6450c336f07b592e",
    "vite.config.ts": "1a1171a017fbb318d9e13a9d802d53af15c29378",
    "vite.legacy-gemini-env.ts": "b16da5bf8734ca936d4b4cf8d42bed30408012a8",
    "vite.pdf-worker.ts": "87499d466ffc4b9c87664df1d4ebe8d38a68310e",
    "vitest.config.ts": "a4297a48fb479fc3ada2819829a7e00b7190e360",
    "docs/local-voice.md": "0b09b6bd8382250b364c297391dc64db551edbb3",
    "docs/review-teams.md": "5674927e79dc4feb70277bd27840cc9f01c59b7f",
    "src/agent-core/voice/canonicalVoiceWav.ts": "254c540b43ae5f5b8d41776a539c699a4335ac7b",
    "src/agent-core/voice/freeApiTranscription.ts": "df7f26bad9c610af258c39fdc2dd6dec6d47c90c",
    "src/components/voice/VoiceInputButton.tsx": "645fe97202666a629b308f72749ec299981e867b",
    "src/agent-core/utilityInputReview.ts": "1a214b5cae5cb88540ea2319d983d8b04460dc35",
    "src/agent-core/os/index.ts": "b362a455fd7b2016922c388896891379dd5286ef",
    "tests/e2e/local-voice.spec.ts": "7ece2a2cbdfb25c578416d4ccb7d48c24022b05c",
    "tests/e2e/team-utility-input.spec.ts": "3f9a299d693012720ed5677c58356544a537b768",
    "tests/unit/local-inference-options.test.ts": "41bcfe2c2402d070c3f32a555c65e1e5fffecce1",
    "tests/unit/selected-voice-wav.test.ts": "ffe1d8740648bc845f6f9830da8480f0a6d81def",
    "tests/unit/utility-input-review.test.ts": "15d301e1c6e1bf95574b1b7ee5b93d9695b004f5",
    "src/components/layout/filePermissionPreview.ts": "3f4e0eb6d95e38f624be1b0802facdcd19714ec2",
    "src/components/workflows/textWorkflow.ts": "648f7dd3ded4df47c0415527cb6f9f28eb265cbf",
    "docs/local-mcp.md": "2b9a978bb122b409ba9d9a4f46b94689a4be0876",
    "src/components/settings/ManualMCPCall.tsx": "fa86db4840c4e32bde1b604d187bc01d3a62375d",
    "src/components/settings/ManualMcpResultDraft.tsx": "dd4b5199af6906c01465d4776b1dda49252cdb5c",
    "src/lib/manualMcpResultComposerDraft.ts": "b57bd3092163c71b6877913ba440119c44666a27",
    "tests/e2e/manual-mcp.spec.ts": "bcd12d7397652b9579b5721fed7f6d48e4568ee3",
    "tests/unit/manual-mcp-result-summary.test.ts": "cfd09970cfde74d65c0ba75143aafa55b6f6f2e2",
    "src/agent-core/agent.ts": "37bdf57b88caa310e015453c5f773b74aa40ced2",
    "src/agent-core/reviewTeam.ts": "8d519159963cf9bb83a01c901c50411c07b8e80e",
    "src/agent-core/types.ts": "a824ca39ea795196f57368dd60118ea395d28651",
    "src/hooks/useAgentRunner.ts": "40c955076d2dc68b3f177aa2222dfcfef3236edc",
    "tests/unit/review-team.test.ts": "587f22201b67cf035407b84274cf26275e3f91dd",
    "docs/freefall-window-guide.md": "e545fc5a43b3a57040aa036b53bb7fc86d213b63",
    "docs/local-browser-references.md": "d2b7b637569ebf58c4ada18136bd3a6446d5590a",
    "docs/local-ollama.md": "1b88ea7005722e8c692c67ed1dd9ae4bd269d3fd",
    "src/components/Browser/BrowserPanel.tsx": "af6e9f47de94e9f89b2619c39e3ee30bb76f1d2c",
    "src/components/Browser/BrowserReferenceOcr.tsx": "893bb45e33b7750afaa7e13ceb4212a97a25172b",
    "src/components/layout/ComposerModelStatus.tsx": "34d9bbaa9817bf39a8de565a699881eec2b81767",
    "src/components/layout/ToolOutputPanel.tsx": "bafec83cbbb16dd8852a62be569eb069a8cb4f34",
    "src/components/layout/WorkspaceCanvas.tsx": "ee5e3ea42089e9be3f4c4f053be8599e8f124783",
    "src/components/screen/FreefallGuide.tsx": "85bd7918e8923a591546b68e3fd5cb31d04b1972",
    "src/components/screen/FreefallGuideAssist.tsx": "d5c8c9c27a378368d9360ba7a9c8a76de0265377",
    "src/components/screen/WindowPreview.tsx": "66e0dfc874bec19dab556a54302771fd92f49073",
    "src/components/screen/windowOcrGuidePoint.ts": "bc5bdfdf3edbc9a95dab3d0cc9b0adcf3ee74e31",
    "src/components/settings/SettingsView.tsx": "c2d05cf37ec9114f89513b0bba039087f654907c",
    "src/lib/composerModelPreference.ts": "d83f2400551077d90090e339b24d119dc3451b6e",
    "src/store/useAgentStore.ts": "87fd5a781b69e77e9088a2f4174d775226112d0b",
    "tests/e2e/browser-references.spec.ts": "fa033efad677f59f7d12e5045e0be2b647827482",
    "tests/e2e/onboarding.spec.ts": "969aafdc172453499fcc36356b9cf0aacc4940e0",
    "tests/e2e/window-preview.spec.ts": "255aaa76610c7abff5e5728401862659b8a6aebf",
    "tests/unit/composer-model-preference.test.ts": "1cd4e71b21a7cc4ba48fffe70775c1fb54bd7e80",
    "tests/unit/window-ocr-guide-point.test.ts": "ba909df54e565129667510d8375cc0366a7ca772",
    "tests/e2e/session-context.spec.ts": "380eb907a70fe5eda72f55cf79a74bfa6d4fbbd2",
    ".github/scripts/daily_qwen_evidence.py": "98cc3547737cd6d382f4e1abc0f01bbb678b8dd8",
    ".github/scripts/linux-daily-qwen-native.py": "1d85bf9d6ea843c52d792f3c27e94b8535761703",
    ".github/scripts/linux-daily-qwen-native.sh": "27ffa5fa01c15b42b503733dd8d6b9edfa94c65b",
    ".github/scripts/test_daily_qwen_policy.py": "e741b4b9a73446d1d06197c2d4c01b48604ca787",
    "src/components/AgentCoordination/AgentCoordinationPanel.tsx": "c7baa78ecaf0ebe818e6ef967172f1f14046e660",
    "src/components/agent/TaskQueuePanel.tsx": "aeaa34810e7f83c98fd4efec367f4a76dbb70717",
    "src/store/useTaskQueueStore.ts": "d82a9aa0d1b4e1eec043e99139e09a5e5f3637e0",
    "src/store/useTranscriptStore.ts": "9167cf7b202996f7cda8d85242e43d7e26a9b32f",
    "tests/e2e/composer-tool-loop.spec.ts": "11f1938e29e23f4c1d58843dd44a74f01a589273",
    "tests/e2e/modal-stop-feedback.spec.ts": "7f057cee4e5838f58c81106737099cdbc81e4084",
    "src/providers/localOllama.ts": "fbdf0749c7adad84899d3d8802152edf4db692c9",
    "src/lib/tauri.ts": "5ef455d7c215ea1587235f5230baab2f67a5f707",
    "src/components/MessageFeed/InertMarkdown.tsx": "97f06ff10039ec15de81573ab2a89417f4663a4f",
    "src/components/MessageFeed/MessageFeed.tsx": "acbf708d3e42675bba264ae0f6894c191f13f1dd",
    "src/components/MessageFeed/MessageItem.tsx": "7fc7de59f16ab83f6c248f0c7e8852b6b2bb8f3b",
    "src/components/agent/RunTimeline.tsx": "0dd27b3561330847bcccf991443970c2487a45ba",
    "docs/window-preview.md": "e2e027c8e9eafd390075babd2d6cac49ca11971c",
    "src/components/MessageFeed/messageTailPolicy.ts": "7d9120739ae768abb0fdf84ec56160dde69f739d",
    "src/components/screen/captureWindowFrame.ts": "078286a3979000ae60a1fa14e1501727bd0807f9",
    "tests/e2e/markdown-output.spec.ts": "03b7717bddff59e1aa2fd4440c8f0fb8ce3b2c29",
    "tests/unit/message-tail-policy.test.ts": "e658dd0399fedbeb75da65195574828496b88601",
    "tests/unit/window-preview.test.ts": "1de2d69016c09e4f9467e2c02712ec5bc7370993",
    "docs/recorded-execution.md": "963833111618fc0591503a29e1b1a2f686cc4d22",
    "src/components/agent/RecordedUtilityResultDraft.tsx": "b1b916d42296b8a172ab66e3ad726527da639849",
    "src/components/agent/recordedResultComposerDraft.ts": "ace89207a817709defce12263895b6db253d0b8e",
    "tests/e2e/audit-presentation.spec.ts": "6fd856d2fbbd5e562e6c0050a97194c2fa0547f3",
    "tests/unit/recorded-result-composer-draft.test.ts": "a6695e65daa318cace8eac854431fb3b3cfc94f8",
    "docs/session-management.md": "0d437783f9badc5657d326dc18f4877b4b90911a",
    "src/agent-core/queueRetryReceipt.ts": "d664e26cb4d7623835353c86748a1329e5ce337f",
    "src/components/agent/TaskQueueRetryControls.tsx": "2c2b86ee5169bbeba3ee4b0457c4d5c61b5de710",
    "src/components/layout/PlainAttachmentInspection.tsx": "b0598d60f634f88ac5c217422aeca3431270ac64",
    "src/tools/attachments/index.ts": "8876fb0e0617a341144bd94fade2a9e9f27591c5",
    "tests/e2e/composer-attachment-state.spec.ts": "da46d36a2c75ef1ba0cc3b9636ecc6f2ef018a70",
    "tests/e2e/run-session-scope.spec.ts": "4c0fc4d2bf2ec3e7d5d4dca3dac48506ee9f4ebd",
    "tests/unit/attachment-inspection.test.ts": "93026a52cd9ac575bebdf4723715e74be91b20ab",
    "tests/unit/task-queue-retry-controls.test.tsx": "667170a4520f6c7a2586a1001db52b80bac01785",
    "tests/unit/task-queue-visible-retry.test.ts": "0d65fdf26ed690d426a95a43ebcf3d9db335e604",
    "src/components/screen/freefallGuideGeometry.ts": "b3361a24934604d8d1de8871be7a04ccc53a8e29",
    "src/components/settings/MCPServersSettings.tsx": "16a81d32cc23dc13916a234594f79132112ac07d",
    "src/components/settings/SharedUI.tsx": "e7b2b254bfc852183485a757ea33653cabdab53a",
    "src/components/workflows/workflowBranchComposerDraft.ts": "54ae1b0ad3b7c1fa3ecd60f30a3466c942b42141",
    "src/lib/manualMcpComposerDraft.ts": "e96a6095aae1894abdc35fa0e69ae36a8872791c",
    "tests/e2e/fixtures/mcp-action.ts": "e1517ef46c30ad8e4550b6ebbc0e4996e61d9fb7",
    "tests/e2e/local-mcp.spec.ts": "a1637caa65b291726b2fc7666a9380c75c9acd46",
    "tests/unit/freefall-guide.test.ts": "a0d751e11b4cdb40d3d30ba63b424ac1a8dfdf44",
    "tests/unit/manual-mcp-composer-draft.test.ts": "0e946dd5703c56f0626954dd6108e05aed29ebfb",
    "tests/unit/workflow-branch-composer-draft.test.ts": "0f3ea042fbdbbb03843082c37c6e0d17c391ac66",
}

EXPECTED_ADDED_PATHS = frozenset((
    ".github/scripts/attachment_verbatim_normalize_build.py",
    ".github/scripts/daily_qwen_evidence.py",
    ".github/scripts/linux-daily-qwen-native.py",
    ".github/scripts/linux-daily-qwen-native.sh",
    ".github/scripts/normalize_tauri_generated.py",
    ".github/scripts/public_daily_qwen_scope.py",
    ".github/scripts/test_daily_qwen_policy.py",
    ".github/workflows/native-public-daily-qwen-open.yml",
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
SELF_PATH = ".github/scripts/public_daily_qwen_scope.py"
WORKFLOW_PATH = ".github/workflows/native-public-daily-qwen-open.yml"
WORKFLOW_CANONICAL_SHA256 = "20122407ddba7fe25a1c8bdde83b8e345e04473e08ef83f7f869db506779f83e"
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
