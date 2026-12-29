"""Diagnostic-only exact source and hosted owner gate.

INERT. A separate reviewed activation must pin the actual diagnostic commit,
its package/ACL receipt, and authorize the specific owner-open workflow.
This source has no workflow and cannot be enabled through an env flag.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys

BASE = "a3187428c35e1f9eb601aadaea56d7b5d8749cc1"
TREE = "e8351fbdbc0e92c8b7e5ab98038d714df7c3f9d8"
INVENTORY_COUNT = 816
SCOPE_PATH = ".github/scripts/native_functional_qwen_scope_held.py"
WORKFLOW_PATH = ".github/workflows/native-public-functional-qwen-held.yml"
ADDED_PINS = {
    ".github/scripts/native_functional_qwen_smoke_held.py": "9f782f7412e14dc43807120c5f9e1782e3e50fdf",
    ".github/scripts/native-functional-qwen-smoke-held.sh": "d97eb66eee3a24d6d596a2f9d2101b0d98040060",
    ".github/scripts/native_functional_qwen_evidence_held.py": "03d63d58a18257ac5c88cc69fb74e571c170ad90",
    ".github/scripts/native_functional_qwen_namespace_held.py": "a4724d576e2d34674bd7690b4a53edebeebf3904",
    ".github/scripts/normalize_tauri_generated.py": "08f9301a2455570a95e53df1cc478ce39c526db5",
    ".github/scripts/native_functional_package_receipt_held.py": "be6aa1ec46772030e0f34b00624f28b3e6218276",
    ".github/scripts/native-functional-prepare-held.sh": "543e6420ad0e5da639c0a9e2c3a020fe51a351c9"
}
ADDED = set(ADDED_PINS) | {SCOPE_PATH, WORKFLOW_PATH}
WORKFLOW_CANONICAL_SHA256 = "a7d49e375b8dda407ec43c45fde07e5e30b2418bbe96d798a6f7268ae0a7c123"
WORKFLOW_SCOPE_PIN_COUNT = 6
REPOSITORY = "muxby/manus-ai-agent"
# No environment-controlled override. Future immutable owner-first activation
# must be separately reviewed against then-current main and full added paths.
ACTIVATION = {"pr_binding":"owner-open-event-api-current","branch":"manus-native-functional-qwen-smoke-a3187428-classified-r7-review-20261229","workflow_path":".github/workflows/native-public-functional-qwen-held.yml","package_guard_sha256":"f1026b7282123a38af223d79f5b22d0cdd9052fe4737ac92eada791c5356a775","acl_guard_sha256":"f1026b7282123a38af223d79f5b22d0cdd9052fe4737ac92eada791c5356a775"}


def require(ok):
    if not ok:
        raise RuntimeError("functional smoke scope refused")


def git(root, *args):
    return subprocess.check_output(
        ["git", "-C", str(root), *args], stderr=subprocess.DEVNULL,
        timeout=15,
    )


def tree(root, ref):
    raw = git(root, "ls-tree", "-r", "-z", ref)
    out = {}
    for row in raw.split(b"\0"):
        if not row:
            continue
        meta, name = row.split(b"\t", 1)
        mode, kind, oid = meta.decode("ascii").split()
        path = name.decode("utf-8")
        require(mode == "100644" and kind == "blob" and path not in out
                and re.fullmatch(r"[0-9a-f]{40}", oid)
                and all(part not in ("", ".", "..") for part in path.split("/")))
        out[path] = oid
    return out


def blob(data):
    return hashlib.sha1(b"blob " + str(len(data)).encode("ascii") + b"\0" + data).hexdigest()


def verify_diagnostic_bytes(root, actual):
    # Every other added body is immutable. The workflow pins this verifier
    # blob and SHA; normalize just those exact literal self-pin occurrences
    # to avoid a cyclic hash. Future activation requires independent repin.
    require(all(actual.get(path) == oid for path, oid in ADDED_PINS.items()))
    source = git(root, "show", "HEAD:" + SCOPE_PATH)
    source_oid = blob(source)
    source_sha = hashlib.sha256(source).hexdigest()
    require(actual[SCOPE_PATH] == source_oid)
    expected = globals().get("EXPECTED_GUARD_BLOB")
    if expected is not None:
        require(expected == source_oid)
    else:
        path = Path(__file__)
        require(path.is_file() and not path.is_symlink() and path.read_bytes() == source)
    workflow = git(root, "show", "HEAD:" + WORKFLOW_PATH)
    require(blob(workflow) == actual[WORKFLOW_PATH]
            and workflow.count(source_oid.encode("ascii")) == WORKFLOW_SCOPE_PIN_COUNT
            and workflow.count(source_sha.encode("ascii")) == WORKFLOW_SCOPE_PIN_COUNT)
    canonical = workflow.replace(source_oid.encode("ascii"), b"SCOPE_BLOB_SLOT").replace(
        source_sha.encode("ascii"), b"SCOPE_SHA_SLOT")
    require(hashlib.sha256(canonical).hexdigest() == WORKFLOW_CANONICAL_SHA256)


def verify_exact_parent(root, *, retained=False):
    root = Path(root).resolve(strict=True)
    head = git(root, "rev-parse", "HEAD").decode().strip()
    require(re.fullmatch(r"[0-9a-f]{40}", head))
    require(git(root, "rev-list", "--parents", "-n", "1", head).decode().split()
            == [head, BASE])
    require(git(root, "rev-parse", BASE + "^{tree}").decode().strip() == TREE)
    base, actual = tree(root, BASE), tree(root, head)
    require(len(base) == INVENTORY_COUNT and set(actual) - set(base) == ADDED
            and set(base) <= set(actual)
            and all(actual[p] == oid for p, oid in base.items()))
    verify_diagnostic_bytes(root, actual)
    # Before build, no tracked mutation or extra untracked/ignored path.
    # Retained verification may encounter only build outputs outside the
    # tracked tree; all tracked bytes and the parent/delta remain identical.
    if not retained:
        require(git(root, "status", "--porcelain", "-z", "--untracked-files=all",
                    "--ignored=matching") == b"")
    else:
        require(git(root, "status", "--porcelain", "-z", "--untracked-files=no") == b"")
    for name, oid in actual.items():
        p = root / name
        st = p.lstat()
        require(stat.S_ISREG(st.st_mode) and not (st.st_mode & 0o111)
                and p.resolve(strict=True).is_relative_to(root)
                and st.st_size <= 512 * 1024 * 1024)
        require(blob(p.read_bytes()) == oid)
    return head


def verify_host(root, *, retained=False):
    # This candidate intentionally cannot be activated by invoking the file.
    # Bind the actual opened PR number from independently verified scope
    # outputs; a future allocated issue/PR number cannot be pre-predicted.
    require(type(ACTIVATION) is dict)
    require(set(ACTIVATION) == {"pr_binding", "branch", "workflow_path",
                                "package_guard_sha256", "acl_guard_sha256"})
    require(ACTIVATION["pr_binding"] == "owner-open-event-api-current"
            and ACTIVATION["workflow_path"] == WORKFLOW_PATH)
    require(os.environ.get("GITHUB_ACTIONS") == "true"
            and os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and os.environ.get("RUNNER_OS") == "Linux"
            and os.environ.get("GITHUB_REPOSITORY") == REPOSITORY
            and os.environ.get("GITHUB_EVENT_NAME") == "pull_request")
    event = Path(os.environ["GITHUB_EVENT_PATH"])
    require(event.is_file() and not event.is_symlink() and 0 < event.stat().st_size <= 512 * 1024)
    doc = json.loads(event.read_bytes())
    pr = doc.get("pull_request", {})
    number=pr.get("number")
    head=pr.get("head",{}).get("sha")
    api_tree=os.environ.get("MANUS_PUBLIC_OPEN_VERIFIED_TREE","")
    api_workflow=os.environ.get("MANUS_PUBLIC_OPEN_VERIFIED_WORKFLOW_BLOB","")
    require(type(number) is int and 1<=number<=2147483647
            and type(head) is str and re.fullmatch(r"[0-9a-f]{40}",head)
            and os.environ.get("MANUS_PUBLIC_OPEN_VERIFIED_SHA")==head
            and os.environ.get("MANUS_PUBLIC_OPEN_VERIFIED_PR")==str(number)
            and re.fullmatch(r"[0-9a-f]{40}",api_tree)
            and re.fullmatch(r"[0-9a-f]{40}",api_workflow))
    def exact_repo(v):
        return (type(v) is dict and v.get("id")==1245806311
                and v.get("full_name")==REPOSITORY and v.get("private") is False
                and v.get("owner",{}).get("login")=="muxby")
    require(doc.get("action")=="opened" and doc.get("sender",{}).get("login")=="muxby"
            and exact_repo(doc.get("repository"))
            and pr.get("user",{}).get("login")=="muxby" and pr.get("draft") is True
            and pr.get("state")=="open"
            and pr.get("base",{}).get("sha")==BASE and pr.get("base",{}).get("ref")=="main"
            and exact_repo(pr.get("base",{}).get("repo"))
            and exact_repo(pr.get("head",{}).get("repo"))
            and pr.get("head",{}).get("ref")==ACTIVATION["branch"]
            and os.environ.get("GITHUB_ACTOR")=="muxby"
            and os.environ.get("GITHUB_TRIGGERING_ACTOR")=="muxby"
            and os.environ.get("GITHUB_RUN_ATTEMPT")=="1")
    # First independently re-prove the complete expected physical source
    # tree (sole base parent, all product blobs and exact diagnostic pins,
    # workflow canonical inverse), then compare the Git objects to the
    # owner-first API receipts. No mere environment flag certifies source.
    require(verify_exact_parent(root,retained=retained)==head
            and git(root,"rev-parse","HEAD^{tree}").decode().strip()==api_tree
            and git(root,"rev-parse","HEAD:"+WORKFLOW_PATH).decode().strip()==api_workflow)
    # Derive the one exact merge ref only from the accepted actual number.
    # No head/branch fallback and no pre-allocation predicted PR number.
    merge_ref="refs/pull/"+str(number)+"/merge"
    require(os.environ.get("GITHUB_REF")==merge_ref
            and os.environ.get("GITHUB_WORKFLOW_REF")==REPOSITORY+"/"+WORKFLOW_PATH+"@"+merge_ref)
    return head


if __name__ == "__main__":
    # The only supported initial invocation is a separately authorized
    # hosted owner-first exact source preflight. Inert now.
    if ACTIVATION is None:
        raise SystemExit("HELD: functional smoke source is not activated")
    try:
        require(len(sys.argv) == 3 and sys.argv[1] in ("--prebuild", "--retained"))
        print(verify_host(sys.argv[2], retained=sys.argv[1] == "--retained"))
    except Exception:
        raise SystemExit("REFUSED: functional smoke source/owner")
