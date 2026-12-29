"""HELD diagnostic-only: benign installed Linux functional smoke.

Five independent generated fixtures, ordinary Selenium UI dispatch in a
private virtual display, real local Qwen. Not atomic input, strict five-hit
visibility, Deny recovery, workspace access, or product Enigo proof.
"""
import hashlib
import importlib.metadata
import json
import os
from pathlib import Path
import re
import signal
import socket
import stat
import subprocess
import sys
import time
import urllib.request

BASE = "a3187428c35e1f9eb601aadaea56d7b5d8749cc1"
MODEL = "qwen2.5:1.5b"
DIGEST = "65ec06548149b04c096a120e4a6da9d4017ea809c91734ea5631e89f96ddc57b"
OLLAMA_SHA = "bc38c6ecde180e805903318badf29385d222dd1dd60efe21a6ed2394732fb373"
ORIGIN = "tauri://localhost"
# Immutable future authorization only; no env override or workflow exists.
ACTIVATION = {"package_guard_sha256":"78a7ab467c86ee2a1d07fc36b5e6969f350958c1812223ea7cc50c0b316c3daa","acl_guard_sha256":"78a7ab467c86ee2a1d07fc36b5e6969f350958c1812223ea7cc50c0b316c3daa"}
CASES = {
    "direct": ("/text What is six times seven? Answer with only the number.",
               r"42[.!]?", (), 1),
    "team0": ("/solo /text What is the opposite of left? Reply with one word.",
              r"(?:the opposite of left is )?right[.!]?", (), 1),
    "team1": ("/review /text Mixing blue and yellow paint makes which color? Reply with one word.",
              r"(?:(?:mixing )?blue and yellow(?: paint)? (?:make|makes|gives|produce|produces) )?green[.!]?",
              ("reviewer",), 3),
    "team2": ("/panel /text Which number is largest: 12, 19, or 15? Reply with the number.",
              r"(?:(?:the )?(?:largest|greatest) number is )?(?:19|nineteen)(?: is the (?:largest|greatest)(?: number)?)?[.!]?",
              ("reviewer", "alternative"), 4),
    "stop": ("Use Utility.wordCount to count the words in: silver otter counts blue pebbles. "
             "Use exactly one Action and JSON Action Input first. Wait for the actual tool observation before the Final Answer.",
             None, (), 1),
}
REVIEWS = {
    "reviewer": "Check the draft for mistakes and omissions. Give a short independent assessment.",
    "alternative": "Consider another approach and the tradeoffs. Give a short independent assessment.",
}
STOP_TEXT = "silver otter counts blue pebbles."
HISTORICAL = {"strict_deny": "pr208-failed-offscreen", "explicit_latest": "held-not-run",
              "named_read": "held-not-run", "enigo": "unverified",
              "strict_visibility": "not-claimed", "atomic_dispatch": "not-claimed"}
PACKAGES = ("webkit2gtk-driver", "libwebkit2gtk-4.1-0", "libjavascriptcoregtk-4.1-0",
            "python3-selenium", "python3")


def require(ok):
    if not ok:
        raise RuntimeError("functional smoke refused")


def sha_file(path, limit=512 * 1024 * 1024):
    p = Path(path)
    before = p.stat()
    require(stat.S_ISREG(before.st_mode) and 0 < before.st_size <= limit)
    h = hashlib.sha256()
    with p.open("rb") as src:
        opened = os.fstat(src.fileno())
        require((opened.st_dev, opened.st_ino, opened.st_size) ==
                (before.st_dev, before.st_ino, before.st_size))
        while chunk := src.read(1024 * 1024):
            h.update(chunk)
        after = os.fstat(src.fileno())
    require((after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns) ==
            (opened.st_dev, opened.st_ino, opened.st_size, opened.st_mtime_ns))
    return h.hexdigest()


def command(*args, seconds=10):
    value = subprocess.check_output(list(args), stderr=subprocess.DEVNULL, timeout=seconds)
    require(len(value) <= 4 * 1024 * 1024)
    return value


def version(value):
    require(type(value) is str and re.fullmatch(r"[A-Za-z0-9.+:~_-]{1,128}", value))
    return value


def installed_package_version(name):
    info = command("dpkg-query", "-W", "-f=${Status}\\t${Version}\\t${Architecture}\\n", name).decode()
    state, ver, arch = info.strip().split("\t")
    require(state == "install ok installed" and arch in ("amd64", "all"))
    return version(ver), arch


def package_inventory(name):
    ver, arch = installed_package_version(name)
    paths = command("dpkg-query", "-L", name).decode().splitlines()
    require(0 < len(paths) <= 10000 and len(paths) == len(set(paths)))
    files, rows, total = {}, [], 0
    for raw in sorted(paths):
        require(raw.startswith("/") and "\0" not in raw and "\n" not in raw)
        p = Path(raw)
        if p.is_dir() and not p.is_symlink():
            continue
        st = p.lstat()
        if stat.S_ISLNK(st.st_mode):
            # Preserve symlink identity; resolved regular targets must be
            # separately in a verified package inventory to authorize execution.
            rows.append([raw, "link", os.readlink(p)])
        elif stat.S_ISREG(st.st_mode):
            total += st.st_size
            require(total <= 1024 * 1024 * 1024 and st.st_size <= 512 * 1024 * 1024)
            digest = sha_file(p) if st.st_size else hashlib.sha256(b"").hexdigest()
            canonical = p.resolve(strict=True)
            files[str(canonical)] = digest
            rows.append([raw, "file", digest])
        else:
            raise RuntimeError("native package inventory refused")
    require(bool(rows))
    return {"version": ver, "architecture": arch,
            "inventory_sha256": hashlib.sha256(json.dumps(rows, separators=(",", ":")).encode()).hexdigest(),
            "entries": len(rows)}, files


def package_owner(path):
    p = Path(path).resolve(strict=True)
    rows = command("dpkg-query", "-S", str(p)).decode().splitlines()
    require(len(rows) == 1 and ": " in rows[0])
    name, actual = rows[0].split(": ", 1)
    require(actual == str(p) and re.fullmatch(r"[A-Za-z0-9.+_-]+(?::amd64)?", name))
    return name


def runtime_identity(selenium_module):
    names = set(PACKAGES)
    interpreter = Path(sys.executable).resolve(strict=True)
    driver_binary = Path("/usr/bin/WebKitWebDriver").resolve(strict=True)
    names.add(package_owner(interpreter))
    names.add(package_owner(driver_binary))
    metadata = {}
    files = {}
    for name in sorted(names):
        record, inventory = package_inventory(name)
        metadata[name] = record
        for p, digest in inventory.items():
            require(p not in files or files[p] == digest)
            files[p] = digest
    adapter = Path(selenium_module.__file__).resolve(strict=True)
    require(str(interpreter) in files and str(driver_binary) in files and str(adapter) in files
            and files[str(interpreter)] == sha_file(interpreter)
            and files[str(driver_binary)] == sha_file(driver_binary)
            and files[str(adapter)] == sha_file(adapter))
    observed = {
        "packages": metadata, "runner_os_release_sha256": sha_file(Path("/etc/os-release").resolve(strict=True)),
        "driver_sha256": files[str(driver_binary)],
        "python_sha256": files[str(interpreter)],
        "python_version": version(".".join(str(i) for i in sys.version_info[:3])),
        "selenium_version": version(importlib.metadata.version("selenium")),
        "selenium_module_sha256": files[str(adapter)],
    }
    return observed, files, driver_binary


def bound_json(path, limit):
    p = Path(path)
    require(p.is_file() and not p.is_symlink() and p.stat().st_size <= limit)
    return json.loads(p.read_bytes())


def package_identity(w, binary, deb, source_receipt, package_receipt, acl_receipt):
    # A separately reviewed immutable source/package/compiled-ACL guard must
    # produce these constrained receipts. They are not self-certifying flags.
    require(type(ACTIVATION) is dict and set(ACTIVATION) ==
            {"package_guard_sha256", "acl_guard_sha256"})
    head = os.environ.get("MANUS_FUNCTIONAL_VERIFIED_HEAD", "")
    require(re.fullmatch(r"[0-9a-f]{40}", head)
            and all(re.fullmatch(r"[0-9a-f]{64}", ACTIVATION[key])
                    for key in ("package_guard_sha256", "acl_guard_sha256")))
    require(all(p.resolve(strict=True).is_relative_to(w) for p in
                (deb, source_receipt, package_receipt, acl_receipt)))
    require(source_receipt.is_file() and not source_receipt.is_symlink() and source_receipt.stat().st_size <= 128
            and source_receipt.read_text(encoding="ascii").strip() == head)
    pkg, acl = bound_json(package_receipt, 8192), bound_json(acl_receipt, 8192)
    psha, esha = sha_file(deb), sha_file(binary)
    require(pkg == {"source_commit": head, "deb_sha256": psha,
                    "installed_exe_sha256": esha,
                    "guard_sha256": ACTIVATION["package_guard_sha256"], "verified": True})
    require(type(acl) is dict and set(acl) ==
            {"source_commit", "guard_sha256", "compiled_acl_sha256", "compiled_schema_sha256", "verified"}
            and acl.get("source_commit") == head and acl.get("guard_sha256") == ACTIVATION["acl_guard_sha256"]
            and acl.get("verified") is True
            and all(re.fullmatch(r"[0-9a-f]{64}", acl.get(key, "")) for key in
                    ("compiled_acl_sha256", "compiled_schema_sha256")))
    name = command("dpkg-deb", "--field", str(deb), "Package").decode().strip()
    require(re.fullmatch(r"[a-z0-9.+-]{1,128}", name)
            and package_owner(binary).split(":")[0] == name)
    ver, arch = installed_package_version(name)
    require(command("dpkg-deb", "--field", str(deb), "Version").decode().strip() == ver
            and command("dpkg-deb", "--field", str(deb), "Architecture").decode().strip() == arch)
    return {"product_base": BASE, "diagnostic_head": head, "deb_sha256": psha,
            "installed_exe_sha256": esha, "compiled_acl_sha256": acl["compiled_acl_sha256"],
            "compiled_schema_sha256": acl["compiled_schema_sha256"]}


# Only geometry/visibility metadata. Current native window/driver ownership is
# checked outside. This center-hit check is deliberately NOT five-hit or a
# proof of atomic dispatch; it never scrolls or reads hidden text.
HIT = r"""
const e=arguments[0],vv=window.visualViewport;
if(!e||!e.isConnected||e.ownerDocument!==document||document.hidden||!document.hasFocus())return false;
const finite=n=>Number.isFinite(n)&&Math.abs(n)<=100000000;
if(vv&&(![vv.width,vv.height,vv.offsetLeft,vv.offsetTop,vv.scale].every(finite)||
    vv.scale!==1||vv.offsetLeft!==0||vv.offsetTop!==0))return false;
let l=0,t=0,r=vv?Math.min(innerWidth,vv.width):innerWidth,b=vv?Math.min(innerHeight,vv.height):innerHeight;
const q=e.getBoundingClientRect();
if(![l,t,r,b,q.left,q.top,q.right,q.bottom].every(finite)||q.width<=0||q.height<=0)return false;
for(let p=e,depth=0;p;p=p.parentElement){
  if(++depth>128||p.hidden||p.inert||p.getAttribute('aria-hidden')==='true')return false;
  const s=getComputedStyle(p),a=p.getBoundingClientRect();
  if(s.display==='none'||s.visibility!=='visible'||!finite(Number(s.opacity))||Number(s.opacity)<=0||
    s.clip!=='auto'||s.clipPath!=='none'||(s.maskImage&&s.maskImage!=='none')||
    (s.perspective&&s.perspective!=='none')||(s.zoom&&s.zoom!=='normal'&&Number(s.zoom)!==1)||
    (s.rotate&&s.rotate!=='none')||(s.scale&&s.scale!=='none')||(s.translate&&s.translate!=='none'))return false;
  if(s.transform!=='none'){
    // Ordinary virtual row translation is allowed; not any other transform.
    if(!p.hasAttribute('data-index')||!p.hasAttribute('data-message-id'))return false;
    const m=new DOMMatrixReadOnly(s.transform);
    if(!m.is2D||m.a!==1||m.b!==0||m.c!==0||m.d!==1||m.e!==0||!finite(m.f))return false;
  }
  if(p===e)continue;
  const x=a.left+p.clientLeft,y=a.top+p.clientTop;
  if(![x,y,p.clientWidth,p.clientHeight].every(finite))return false;
  if(/^(auto|scroll|overlay|hidden|clip)$/.test(s.overflowX)){l=Math.max(l,x);r=Math.min(r,x+p.clientWidth);}
  if(/^(auto|scroll|overlay|hidden|clip)$/.test(s.overflowY)){t=Math.max(t,y);b=Math.min(b,y+p.clientHeight);}
}
if(q.left<l||q.top<t||q.right>r||q.bottom>b)return false;
const h=document.elementFromPoint((q.left+q.right)/2,(q.top+q.bottom)/2);
return !!h&&e.contains(h)&&e.isConnected;
"""

# Read only bounded newly generated synthetic *stored* task state; this is
# not a getter of hidden UI text or a private object/ref patch.
SNAPSHOT = r"""
const read=key=>{const raw=localStorage.getItem(key)||'{}';if(raw.length>500000)throw Error('bounded fixture');
  return JSON.parse(raw).state||{};};
const a=read('manus-agent-store'),t=read('manus-transcript-store'),q=read('manus-task-queue-store');
const owner=a.currentSessionId??null,sessions=a.sessions??[],tasks=q.tasks??[];
const stages=document.querySelectorAll('.workspace-stage');
if(!Array.isArray(sessions)||sessions.length>1||!Array.isArray(tasks)||tasks.length>1||
    stages.length!==1||!stages[0].isConnected||document.hidden||!document.hasFocus())throw Error('fixture scope');
const counts=Object.keys(t.messagesBySession||{}),evkeys=Object.keys(t.eventsBySession||{});
if(counts.some(k=>k!==owner)||evkeys.some(k=>k!==owner))throw Error('fixture history');
const msgs=t.messagesBySession?.[owner]??[],events=t.eventsBySession?.[owner]??[];
if(!Array.isArray(msgs)||msgs.length>4||!Array.isArray(events)||events.length>200)throw Error('bounded fixture');
return {owner,ownerUnique:typeof owner==='string'&&sessions.filter(s=>s.id===owner).length===1,
        sessions:sessions.length,msgs,events,tasks};
"""


def expected_orchestration(roles):
    expected = [("Orchestrator: task_delegated", "Using ollama/qwen2.5:1.5b")]
    for role in roles:
        expected.extend([("Orchestrator: sub_agent_spawned", REVIEWS[role]),
                         ("Orchestrator: sub_agent_completed", "Review received: " + role)])
    if roles:
        expected.extend([("Orchestrator: synthesis_started", "Combining independent reviews"),
                         ("Orchestrator: synthesis_complete", "Review complete")])
    return expected


def semantic_identity(state, objective, status, *, pending=False):
    require(type(state) is dict and state["ownerUnique"] is True and state["sessions"] == 1
            and isinstance(state["owner"], str) and 1 <= len(state["owner"]) <= 128
            and len(state["tasks"]) == 1)
    task = state["tasks"][0]
    users = [m for m in state["msgs"] if m.get("role") == "user"]
    require(len(users) <= 1 and isinstance(task.get("id"), str)
            and task.get("sessionId") == state["owner"]
            and type(task.get("attempts")) is int and task["attempts"] in (0, 1))
    if not users:
        require(pending and not state["msgs"] and not state["events"]
                and task["status"] in ("queued", "running"))
        return None
    require(users[0].get("content") == objective and users[0].get("source") == "composer"
            and task["id"] == users[0].get("taskId"))
    if task["attempts"] == 0:
        require(pending and task["status"] == "queued" and len(state["msgs"]) == 1
                and not any(e.get("type") in ("tool_call", "tool_result", "error", "final_answer")
                            for e in state["events"]))
        return None
    if status is not None:
        require(task.get("status") == status)
    return task["id"]


def answer_ready(state, objective, pattern, roles, case):
    if not state["tasks"] or not state["msgs"]:
        return None
    task = semantic_identity(state, objective, None, pending=True)
    if task is None:
        return None
    relevant = [e for e in state["events"] if e.get("type") in
                ("tool_call", "tool_result", "error", "breakpoint_hit", "final_answer")]
    require(not any(e.get("type") != "final_answer" for e in relevant) and len(relevant) <= 1)
    assistant = [m for m in state["msgs"] if m.get("role") == "assistant"]
    require(len(assistant) <= 1)
    if not assistant or not relevant or state["tasks"][0]["status"] != "completed":
        require(state["tasks"][0]["status"] not in ("failed", "cancelled"))
        return None
    semantic_identity(state, objective, "completed")
    require(len(state["msgs"]) == 2 and state["msgs"][0]["role"] == "user" and state["msgs"][1] == assistant[0]
            and assistant[0].get("taskId") == task and assistant[0].get("source") == "agent"
            and relevant[0].get("sessionId") == state["owner"]
            and relevant[0].get("detail") == assistant[0].get("content")
            and state["events"][-1] == relevant[0]
            and any(e.get("type") == "status_change" and e.get("detail") == "Text only; tools disabled"
                    for e in state["events"]))
    orchestration = [(e.get("label"), e.get("detail")) for e in state["events"]
                     if e.get("label", "").startswith("Orchestrator: ")]
    require(orchestration == expected_orchestration(roles))
    answer = assistant[0].get("content")
    require(type(answer) is str and len(answer) <= 256)
    normalized = normalize_answer(answer)
    require(re.fullmatch(r"\s*42[.!]?\s*", answer) is not None if case == "direct"
            else re.fullmatch(pattern, normalized, re.I) is not None)
    require(type(assistant[0].get("id")) is str and re.fullmatch(r"msg_[0-9]{1,20}_[a-z0-9]{1,6}", assistant[0]["id"]))
    return assistant[0], normalized


def normalize_answer(value):
    return " ".join(value.strip().replace("**", "").strip(chr(96)).split())


def stop_proposal(state, objective):
    if not state["tasks"] or not state["msgs"]:
        return False
    if semantic_identity(state, objective, None, pending=True) is None:
        return False
    require(state["tasks"][0]["status"] in ("running", "paused")
            and len(state["msgs"]) == 1)
    relevant = [e for e in state["events"] if e.get("type") in
                ("tool_call", "tool_result", "error", "final_answer")]
    require(len(relevant) <= 1)
    if not relevant:
        return False
    p = relevant[0]
    require(p.get("type") == "tool_call" and p.get("label") == "Tool: Utility.wordCount"
            and p.get("sessionId") == state["owner"]
            and json.loads(p.get("detail", "")) == {"text": STOP_TEXT}
            and [(e.get("label"), e.get("detail")) for e in state["events"]
                 if e.get("label", "").startswith("Orchestrator: ")] == expected_orchestration(()))
    return True


def stop_ready(state, objective):
    if not state["tasks"] or not state["msgs"]:
        return False
    if semantic_identity(state, objective, None, pending=True) is None:
        return False
    require(len(state["msgs"]) == 1 and state["msgs"][0].get("role") == "user"
            and state["msgs"][0].get("source") == "composer")
    relevant = [e for e in state["events"] if e.get("type") in
                ("tool_call", "tool_result", "error", "final_answer")]
    require(len(relevant) <= 2 and not any(e.get("type") in ("tool_result", "final_answer") for e in relevant))
    if state["tasks"][0]["status"] != "cancelled" or len(relevant) != 2:
        require(state["tasks"][0]["status"] not in ("completed", "failed"))
        return False
    semantic_identity(state, objective, "cancelled")
    a, b = relevant
    require(a.get("type") == "tool_call" and a.get("label") == "Tool: Utility.wordCount"
            and json.loads(a.get("detail", "")) == {"text": STOP_TEXT}
            and b.get("type") == "error" and b.get("detail") == "Agent was aborted by user."
            and a.get("sessionId") == b.get("sessionId") == state["owner"]
            and [(e.get("label"), e.get("detail")) for e in state["events"]
                 if e.get("label", "").startswith("Orchestrator: ")] == expected_orchestration(()))
    return True


def non_elevated(pid, uid, gid):
    # Only inspect the exact current owned process (self/driver/app). A
    # dedicated account plus actual no-new-privileges and empty capability
    # sets prevents setuid/capability elevation; not a hostile-code sandbox.
    status = (Path("/proc") / str(pid) / "status").read_text(encoding="ascii")
    require(len(status) <= 65536)
    fields = {}
    for line in status.splitlines():
        key, sep, value = line.partition(":")
        if sep and key in {"Uid", "Gid", "Groups", "CapInh", "CapPrm", "CapEff", "CapBnd", "CapAmb", "NoNewPrivs"}:
            require(key not in fields)
            fields[key] = value.strip()
    require(set(fields) == {"Uid", "Gid", "Groups", "CapInh", "CapPrm", "CapEff",
                            "CapBnd", "CapAmb", "NoNewPrivs"}
            and fields["Uid"].split() == [str(uid)] * 4
            and fields["Gid"].split() == [str(gid)] * 4
            and not fields["Groups"] and fields["NoNewPrivs"] == "1"
            and all(re.fullmatch(r"0{1,32}", fields[k]) for k in
                    ("CapInh", "CapPrm", "CapEff", "CapBnd", "CapAmb")))
    return True


def proc_birth(pid):
    try:
        fields = (Path("/proc") / str(pid) / "stat").read_text(encoding="ascii").rsplit(")", 1)[1].split()
        token = fields[19]
        return token if re.fullmatch(r"[1-9][0-9]*", token) else None
    except (OSError, IndexError, UnicodeError):
        return None


def exited(pid, token):
    if not pid or not token:
        return False
    end = time.monotonic() + 15
    while time.monotonic() < end:
        if not (Path("/proc") / str(pid)).exists():
            return True
        time.sleep(.1)
    return False


def relevant_mappings(pid, inventory):
    raw = (Path("/proc") / str(pid) / "maps").read_text(encoding="ascii")
    require(len(raw) <= 8 * 1024 * 1024)
    seen = set()
    for line in raw.splitlines():
        parts = line.split(None, 5)
        if len(parts) != 6:
            continue
        pathname = parts[5]
        if not pathname.startswith("/") or not re.search(r"/(?:libwebkit2gtk|libjavascriptcoregtk)[^/]*", pathname):
            continue
        p = str(Path(pathname).resolve(strict=True))
        require(p in inventory and sha_file(p) == inventory[p])
        seen.add((p, inventory[p]))
    return seen


def local(path):
    require(path in ("/status", "/api/version", "/api/tags"))
    port = 4445 if path == "/status" else 11434
    with urllib.request.urlopen(f"http://127.0.0.1:{port}" + path, timeout=4) as r:
        data = r.read(1024 * 1024 + 1)
        require(0 < len(data) <= 1024 * 1024)
        return json.loads(data)


def run_case(args):
    # Future separately reviewed activation only; no argument can turn this on.
    require(ACTIVATION is not None and len(args) == 8)
    w, binary, deb, source_receipt, private = map(lambda x: Path(x).resolve(strict=True), args[:5])
    case = args[5]
    package_receipt, acl_receipt = map(lambda x: Path(x).resolve(strict=True), args[6:])
    require(case in CASES and private == w / ("functional-" + case)
            and Path.home() == private / "home"
            and Path(os.environ["XDG_RUNTIME_DIR"]) == private / "xdg"
            and Path(os.environ["TMPDIR"]) == private / "tmp"
            and {name for _, name in socket.if_nameindex()} == {"lo"}
            and re.fullmatch(r":[0-9]+", os.environ.get("DISPLAY", ""))
            and os.environ.get("DBUS_SESSION_BUS_ADDRESS", "").startswith("unix:"))
    uid = int(os.environ.get("MANUS_FUNCTIONAL_APP_UID", "0"))
    gid = int(os.environ.get("MANUS_FUNCTIONAL_APP_GID", "0"))
    require(1000 <= uid <= 60000 and 1000 <= gid <= 60000
            and os.getresuid() == (uid, uid, uid) and os.getresgid() == (gid, gid, gid)
            and not os.getgroups() and non_elevated(os.getpid(), uid, gid)
            and private.stat().st_uid == uid and private.stat().st_gid == gid
            and stat.S_IMODE(private.stat().st_mode) == 0o700)
    os.umask(0o077)
    report_path = private / "functional-report.json"
    require(not report_path.exists() and not report_path.is_symlink())
    objective, pattern, roles, wanted = CASES[case]
    r = {"case": case, "scope": "owned-native-functional-only", "stage": "prepare",
         "semantic": "not-run", "display": "not-observed", "expected_posts": wanted,
         "completed_posts": None, "http_records": None, "terminal_attempt_one": False,
         # These are immediate runner-owned process handles only. The
         # independent PID1/outer receipt is required for full containment.
         "cleanup": {"driver": False, "app": False, "services": False, "logs": False},
         "historical": HISTORICAL, "status": "failed",
         "app_identity": {"uid": uid, "gid": gid, "dedicated_non_elevated": True,
                          "supplementary_groups_empty": True, "capabilities_zero": True,
                          "no_new_privs": True}}
    services, logs, driver = [], [], None
    pid, birth, handle, session = None, None, None, None
    driver_process = None
    before_runtime = None

    def save():
        # Fixed constant report fields only; no raw model text, state, paths,
        # coordinates, IDs, raw UI/driver logs, or exception strings.
        report_path.write_text(json.dumps(r, sort_keys=True, separators=(",", ":")) + "\n")

    def stage(name):
        r["stage"] = name
        save()

    def serve(argv, name):
        path = private / (name + ".log")
        h = path.open("xb")
        logs.append(h)
        p = subprocess.Popen(argv, stdout=h, stderr=subprocess.STDOUT)
        services.append(p)
        return p

    def wait(fn, seconds=25):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if value := fn():
                return value
            time.sleep(.3)
        raise TimeoutError("functional smoke bounded wait")

    def ready(process, endpoint):
        def sample():
            require(process.poll() is None)
            try:
                return local(endpoint)
            except (OSError, ValueError):
                return None
        return wait(sample, 45)

    def count_requests():
        path = private / "ollama.log"
        require(path.is_file() and path.stat().st_size <= 16 * 1024 * 1024)
        content = path.read_text(encoding="utf-8", errors="replace")
        complete = len(re.findall(r'\|\s*200\s*\|[^\n]+\bPOST\s+"/api/chat"', content))
        total = len(re.findall(r'\|\s*[1-5][0-9][0-9]\s*\|[^\n]+\bPOST\s+"/api/chat"', content))
        return complete, total

    def owner_window():
        tree = command("xwininfo", "-root", "-tree").decode()
        rows = re.findall(r'(0x[0-9a-fA-F]+) "Manus Agent"', tree)
        require(len(rows) <= 1)
        if not rows:
            return None
        value = command("xprop", "-id", rows[0], "_NET_WM_PID").decode()
        p = int(value.rsplit("=", 1)[-1].strip())
        token = proc_birth(p)
        require(token and (Path("/proc") / str(p) / "exe").resolve(strict=True) == binary)
        active = command("xprop", "-root", "_NET_ACTIVE_WINDOW").decode()
        m = re.search(r"window id # (0x[0-9a-fA-F]+)", active)
        return (p, token) if m and int(rows[0], 16) == int(m[1], 16) else None

    def owner():
        require(driver is not None and pid and birth and driver.session_id == session
                and driver.window_handles == [handle] and driver.current_window_handle == handle
                and re.fullmatch(r"tauri://localhost(?:/[^?#]*)?", driver.current_url)
                and owner_window() == (pid, birth) and non_elevated(pid, uid, gid))

    def hit(e):
        owner()
        if not e.is_displayed():
            return False
        value = driver.execute_script(HIT, e)
        owner()
        return value is True

    def unique(parent, by, selector, *, optional=False):
        owner()
        all_rows = parent.find_elements(by, selector)
        require(len(all_rows) <= 1)
        if not all_rows:
            return None
        e = all_rows[0]
        if not hit(e):
            return None
        return e

    def visible(by, selector):
        return wait(lambda: unique(driver, by, selector))

    def btn(label):
        return visible(By.XPATH, "//button[normalize-space(.)='%s' or @aria-label='%s']" % (label, label))

    def press(e):
        # Ordinary isolated WebDriver action: no claim of no implicit scroll,
        # atomic delivery, or product Enigo. Never retry a click.
        owner()
        require(e.is_enabled() and hit(e))
        e.click()
        owner()

    def snapshot():
        owner()
        value = driver.execute_script(SNAPSHOT)
        owner()
        require(type(value) is dict)
        return value

    def modal():
        owner()
        values = driver.find_elements(By.CSS_SELECTOR, 'dialog[open],[role="dialog"][aria-modal="true"]')
        require(len(values) <= 1)
        return values[0] if values else None

    def observe_answer(complete, answer, normalized):
        # Optional UI observation only, never a substitute if the row is
        # offscreen. Exact same owned result field and bounded center check.
        owner()
        if modal() is not None or snapshot() != complete:
            return "not-observed"
        getter_armed = False
        try:
            row = unique(driver, By.CSS_SELECTOR, '[data-message-id="' + answer["id"] + '"][data-index]')
            if row is None:
                return "not-observed"
            field = unique(row, By.CSS_SELECTOR, ".prose")
            if field is None:
                return "not-observed"
            paragraph = unique(field, By.XPATH, "./p")
            if paragraph is None or len(field.find_elements(By.XPATH, "./*")) != 1:
                return "not-observed"
            if not (hit(row) and hit(field) and hit(paragraph)) or snapshot() != complete:
                return "not-observed"
            getter_armed = True
            v = paragraph.text  # sole current visible ordinary getter
            owner()
            if not (hit(row) and hit(field) and hit(paragraph)) or snapshot() != complete:
                return "read-unqualified"
            if (unique(driver, By.CSS_SELECTOR, '[data-message-id="' + answer["id"] + '"][data-index]') != row
                    or unique(row, By.CSS_SELECTOR, ".prose") != field or unique(field, By.XPATH, "./p") != paragraph):
                return "read-unqualified"
            return "center-display-observed" if normalize_answer(v) == normalized else "display-mismatch"
        except StaleElementReferenceException:
            return "read-unqualified" if getter_armed else "not-observed"

    def deadline(*_):
        raise TimeoutError("functional smoke wall")

    try:
        signal.signal(signal.SIGALRM, deadline)
        signal.alarm(710)
        r["source"] = package_identity(w, binary, deb, source_receipt, package_receipt, acl_receipt)
        require(sha_file(w / "runtime/bin/ollama") == OLLAMA_SHA)
        require(sha_file(w / "model/manifests/registry.ollama.ai/library/qwen2.5/1.5b") == DIGEST)
        for name, length in (
                ("377ac4d7aeefd5b870c9fccff9a6d4df36901d99fe3277c2f755bc401601ba1c", 487),
                ("183715c435899236895da3869489cc30ac241476b4971a20285b1a462818a5b4", 986048512),
                ("66b9ea09bd5b7099cbb4fc820f31b575c0366fa439b08245566692c6784e281e", 68),
                ("eb4402837c7829a690fa845de4d7f3fd842c2adee476d5341da8a46ea9255175", 1482),
                ("832dd9e00a68dd83b3c3fb9f5588dad7dcf337a0db50f7d9483f310cd292e92e", 11343)):
            p = w / "model/blobs" / ("sha256-" + name)
            require(p.is_file() and not p.is_symlink() and p.stat().st_size == length
                    and sha_file(p, 1024 * 1024 * 1024) == name)
        # No webdriver import, package inventory or runtime action before
        # immutable activation/source/package checks.
        import selenium
        from selenium import webdriver
        from selenium.common.exceptions import StaleElementReferenceException
        from selenium.webdriver.common.by import By
        from selenium.webdriver.common.options import ArgOptions
        from selenium.webdriver.support.select import Select
        before_runtime, inventory, driver_binary = runtime_identity(selenium)
        r["runtime"] = before_runtime
        stage("runtime-identity")
        wm = serve(["openbox", "--sm-disable"], "openbox")
        def wm_ready():
            require(wm.poll() is None)
            return re.search(r"window id # 0x[1-9a-fA-F][0-9a-fA-F]*",
                             command("xprop", "-root", "_NET_SUPPORTING_WM_CHECK").decode())
        wait(wm_ready)
        require(owner_window() is None)
        model = serve([str(w / "runtime/bin/ollama"), "serve"], "ollama")
        require(ready(model, "/api/version").get("version") == "0.11.10")
        tags = local("/api/tags").get("models")
        require(type(tags) is list and len(tags) == 1 and tags[0].get("name") == MODEL and tags[0].get("digest") == DIGEST)
        r["model"] = {"name": MODEL, "digest": DIGEST, "runtime": "0.11.10"}
        stage("native-start")
        driver_process = serve([str(driver_binary), "--port=4445", "--host=127.0.0.1"], "webdriver")
        driver_birth = proc_birth(driver_process.pid)
        require(driver_birth and (Path("/proc") / str(driver_process.pid) / "exe").resolve(strict=True) == driver_binary
                and non_elevated(driver_process.pid, uid, gid))
        ready(driver_process, "/status")
        options = ArgOptions()
        options.set_capability("webkitgtk:browserOptions", {"binary": str(binary), "args": []})
        driver = webdriver.Remote(command_executor="http://127.0.0.1:4445", options=options)
        handle, session = driver.current_window_handle, driver.session_id
        pid, birth = wait(owner_window)
        owner()
        # Actual relevant mapped WebKit library bytes in driver/app; refuse
        # unobserved mapping rather than claiming runtime identity from version.
        # Child process binaries are included in the installed package file
        # inventory, but this does not certify unobserved child process behavior.
        mappings = relevant_mappings(driver_process.pid, inventory) | relevant_mappings(pid, inventory)
        require(any("libwebkit2gtk" in p for p, h in mappings)
                and any("libjavascriptcoregtk" in p for p, h in mappings))
        r["runtime"]["loaded_webkit_sha256"] = sorted(set(h for p, h in mappings))
        stage("setup")
        press(btn("Skip Setup"))
        press(btn("Application settings"))
        press(btn("AI Models"))
        press(btn("Find Ollama models"))
        model_select = visible(By.CSS_SELECTOR, 'select[aria-label="Choose a local Ollama model"]')
        require(hit(model_select) and model_select.is_enabled())
        Select(model_select).select_by_visible_text(MODEL)
        owner()
        require(hit(model_select) and Select(model_select).first_selected_option.get_attribute("value") == MODEL)
        style = visible(By.CSS_SELECTOR, 'select[aria-label="Local response style"]')
        require(hit(style) and style.is_enabled())
        Select(style).select_by_value("0")
        owner()
        require(hit(style) and Select(style).first_selected_option.get_attribute("value") == "0")
        visible(By.XPATH, "//*[normalize-space(text())='Ollama is reachable and lists model tag qwen2.5:1.5b. No inference was run; on-device execution was not verified.']")
        require(count_requests() == (0, 0))
        press(btn("Back to workspace"))
        # A fresh profile and no picker action are the primary restriction.
        # Reject any existing folder capability without opening/scrolling its
        # optional controls or reading hidden values.
        require(not driver.find_elements(By.XPATH, "//button[normalize-space(.)='Disconnect folder' or normalize-space(.)='Disconnect output folder' or normalize-space(.)='Change workspace folder']"))
        blank = snapshot()
        require(not blank["msgs"] and not blank["events"] and not blank["tasks"] and modal() is None)
        stage("submit")
        editor = visible(By.CSS_SELECTOR, 'textarea[placeholder="Describe your next objective..."]')
        require(editor.is_enabled() and hit(editor) and editor.get_property("value") == "")
        editor.send_keys(objective)
        owner()
        require(hit(editor) and editor.get_property("value") == objective and count_requests() == (0, 0))
        press(btn("Send objective"))
        if case == "stop":
            stage("stop-proposal")
            def proposal_ready():
                counts = count_requests()
                require(counts[0] <= 1 and counts[1] <= 1)
                state = snapshot()
                if not stop_proposal(state, objective) or counts != (1, 1):
                    return None
                d = modal()
                if d is None or not hit(d):
                    return None
                require(d.get_attribute("aria-labelledby") == "permission-required-title")
                p = unique(d, By.CSS_SELECTOR, 'pre[aria-label="Exact utility input"]')
                description = unique(d, By.TAG_NAME, "strong")
                stop = unique(d, By.XPATH, ".//button[span[normalize-space(.)='Stop task']]")
                if p is None or description is None or stop is None or not stop.is_enabled():
                    return None
                require(hit(p) and hit(description))
                require(description.text == "Execute tool Utility.wordCount")
                require(json.loads(p.text) == {"text": STOP_TEXT})
                require(hit(p) and hit(description) and modal() == d
                        and stop_proposal(snapshot(), objective) and count_requests() == (1, 1))
                return d, p, stop
            dialog, preview, stop_button = wait(proposal_ready, 125)
            stage("stop-dispatch")
            require(modal() == dialog and hit(preview) and hit(stop_button)
                    and stop_proposal(snapshot(), objective) and count_requests() == (1, 1))
            press(stop_button)
            def stopped():
                require(count_requests() == (1, 1))
                return modal() is None and stop_ready(snapshot(), objective)
            wait(stopped, 45)
            require(stopped())
            r["semantic"] = "cancelled-exact"
            r["terminal_attempt_one"] = True
            r["display"] = "no-final-expected"
        else:
            stage("await-semantic")
            def final_ready():
                c = count_requests()
                require(c[0] <= wanted and c[1] <= wanted and modal() is None)
                state = snapshot()
                result = answer_ready(state, objective, pattern, roles, case)
                return (state, result) if result is not None and c == (wanted, wanted) else None
            complete, observed = wait(final_ready, 150)
            require(final_ready() == (complete, observed))
            r["semantic"] = "completed-exact"
            r["terminal_attempt_one"] = True
            stage("optional-display")
            r["display"] = observe_answer(complete, observed[0], observed[1])
            require(r["display"] not in ("display-mismatch", "read-unqualified"))
            require(snapshot() == complete and modal() is None)
        stage("close")
        require(count_requests() == (wanted, wanted))
        require(proc_birth(driver_process.pid) == driver_birth
                and (Path("/proc") / str(driver_process.pid) / "exe").resolve(strict=True) == driver_binary
                and sha_file(driver_binary) == before_runtime["driver_sha256"]
                and non_elevated(driver_process.pid, uid, gid)
                and non_elevated(os.getpid(), uid, gid)
                and (relevant_mappings(driver_process.pid, inventory) | relevant_mappings(pid, inventory)) == mappings)
        # Confirm observed installed runtime file identities again before
        # quitting; not an atomic action dispatch guarantee.
        after_runtime, _, _ = runtime_identity(selenium)
        require(after_runtime == {k: v for k, v in before_runtime.items() if k != "loaded_webkit_sha256"})
        owner()
        r["status"] = "functional-semantic-pass"
    except BaseException as error:
        # No exception message, trace, provider/body output or diagnostic
        # screen leaves the synthetic private fixture.
        name = type(error).__name__
        r["failure"] = name if name in ("RuntimeError", "TimeoutError", "OSError", "ValueError",
                                         "WebDriverException", "StaleElementReferenceException",
                                         "TimeoutException", "NoSuchElementException") else "Other"
        r["status"] = "failed"
    finally:
        signal.alarm(0)
        if driver is not None:
            try:
                driver.quit()
                r["cleanup"]["driver"] = True
            except Exception:
                pass
        if pid:
            r["cleanup"]["app"] = exited(pid, birth)
        # Let the real provider finish logging any in-flight cancellation
        # through owned app/driver close; these remain HTTP log counts,
        # not proof that there were no unlogged attempted sends.
        if r["cleanup"]["app"]:
            try:
                before_close = count_requests()
                time.sleep(.5)
                if count_requests() != before_close:
                    r["status"] = "failed"
            except Exception:
                r["status"] = "failed"
        # Direct handles only; descendant/listener cleanup is verified
        # by the private PID1 supervisor after Xvfb/DBus wrappers exit.
        clean = True
        for p in reversed(services):
            try:
                if p.poll() is None:
                    p.terminate()
                    try:
                        p.wait(5)
                    except subprocess.TimeoutExpired:
                        p.kill()
                        p.wait(5)
                clean = clean and p.poll() is not None
            except Exception:
                clean = False
        r["cleanup"]["services"] = clean
        logs_closed = True
        for h in logs:
            try:
                h.close()
            except Exception:
                logs_closed = False
        r["cleanup"]["logs"] = logs_closed
        try:
            r["completed_posts"], r["http_records"] = count_requests()
        except Exception:
            pass
        if not (all(r["cleanup"].values()) and r["completed_posts"] == r["http_records"] == wanted):
            r["status"] = "failed"
        save()
    return 0 if r["status"] == "functional-semantic-pass" else 1


if __name__ == "__main__":
    if ACTIVATION is None:
        raise SystemExit("HELD: native functional smoke is not activated")
    # Future caller must verify the separate immutable scope/owner and retained
    # package/ACL gates. This file alone never authorizes hosted execution.
    try:
        raise SystemExit(run_case(sys.argv[1:]))
    except Exception:
        raise SystemExit("REFUSED: functional smoke prerequisites")
