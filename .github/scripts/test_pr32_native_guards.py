"""Synthetic event tests for exact private native acceptance events.

No GitHub calls, native launch, fixture/model execution or package work. Actual
jq predicates execute against synthetic events. Python evaluates only extracted
boolean expressions, approximating Actions case-insensitive comparison and
strict PowerShell branch expressions; hosted PowerShell remains authoritative.
"""
import ast
import copy
import json
import os
import tempfile
from pathlib import Path
import re
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[2]
REPO = "muxby/manus-ai-agent"
BRANCH = "manus-sprint-native-ipc-tauri-security-20261224"
SHA = "0123456789abcdef0123456789abcdef01234567"
NEXT_BRANCH = "manus-sprint-next-cycle-20261224-01"
NEXT_BRANCH_02 = "manus-sprint-next-cycle-20261224-02"
NEXT_BRANCH_03 = "manus-sprint-next-cycle-20261224-03"
NEXT_BRANCHES = (NEXT_BRANCH, NEXT_BRANCH_02, NEXT_BRANCH_03)


def event(action="synchronize", ref=BRANCH, number=32):
    repo = {"id": 71, "full_name": REPO, "private": True}
    return {
        "action": action, "repository": dict(repo),
        "pull_request": {"number": number, "draft": True,
                         "base": {"ref": "main", "repo": dict(repo)},
                         "head": {"ref": ref, "repo": dict(repo), "sha": SHA}},
    }


def change(source, path, value):
    e = copy.deepcopy(source)
    node = e
    keys = path.split(".")
    for key in keys[:-1]:
        node = node[key]
    node[keys[-1]] = value
    return e


def lookup(value, fields):
    for field in fields:
        value = value.get(field) if isinstance(value, dict) else None
    return value


def boolean(expression):
    # These expressions must never execute code other than literal booleans
    # and comparisons. Reject any unexpected operator, identifier or call.
    tree = ast.parse(expression.strip(), mode="eval")
    allowed = (ast.Expression, ast.BoolOp, ast.And, ast.Or, ast.UnaryOp,
               ast.Not, ast.USub, ast.Compare, ast.Eq, ast.NotEq, ast.Gt, ast.In,
               ast.NotIn, ast.Constant, ast.Tuple, ast.List, ast.Load)
    if not all(isinstance(node, allowed) for node in ast.walk(tree)):
        raise AssertionError("unexpected boolean syntax: " + expression)
    try:
        return bool(eval(compile(tree, "<guard>", "eval"), {"__builtins__": {}}, {}))
    except TypeError:
        return False


def actions(expression, e, runner="Linux", *, event_name="pull_request", needs_result="skipped", verified_sha="", github_ref=None):
    """Actual extracted expression, including Actions case-insensitive strings."""
    expression = expression.strip().removeprefix("${{").removesuffix("}}").strip()
    values = {"github.event_name": event_name, "github.repository": e["repository"]["full_name"],
              "github.ref": github_ref if github_ref is not None else ("refs/pull/"+str(e["pull_request"]["number"])+"/merge" if event_name=="pull_request" else "refs/heads/main"),
              "runner.os": runner, "steps.package_verified.outcome": "success",
              "needs.pr35_sync_current.result": needs_result, "needs.pr35_sync_current.outputs.verified_sha":verified_sha}
    def substitute(match):
        key = match.group(0)
        value = values[key] if key in values else lookup(e, key.split(".")[2:])
        if type(value) is str:
            value = value.casefold()
        return repr(value)
    expression = re.sub(r"\b(?:github\.event\.[\w.]+|github\.event_name|github\.repository|github\.ref|runner\.os|steps\.package_verified\.outcome|needs\.pr35_sync_current\.result|needs\.pr35_sync_current\.outputs\.verified_sha)\b",
                        substitute, expression)
    expression = re.sub(r"'([^']*)'", lambda m: repr(m.group(1).casefold()), expression)
    # Lowercased string literals, not Python boolean constants.
    expression = expression.replace("always()", "True").replace("!cancelled()", "True").replace("&&", " and ").replace("||", " or ")
    expression = re.sub(r"\btrue\b", "True", expression)
    expression = re.sub(r"\bfalse\b", "False", expression)
    return boolean(expression)


def folded(text, marker, key="if"):
    section = text.split(marker, 1)[1]
    match = re.search(r"(?m)^( +)" + re.escape(key) + r": >-\n", section)
    assert match, marker
    width = len(match.group(1))
    body = []
    for line in section[match.end():].splitlines():
        if not line.startswith(" " * (width + 1)):
            break
        body.append(line.strip())
    return " ".join(body)


def ps_value(e, name, extra):
    if name in extra:
        return extra[name]
    if name == "$repoId":
        return e["repository"]["id"]
    if name.startswith("$eventPr."):
        return lookup(e["pull_request"], name.split(".")[1:])
    if name.startswith("$pr."):
        return lookup(extra.get("__current", e["pull_request"]), name.split(".")[1:])
    if name.startswith("$event."):
        return lookup(e, name.split(".")[1:])
    return {"$true": True, "$false": False, "$null": None}.get(name)


def ps_expression(expression, e, extra=None):
    extra = extra or {}
    expression = re.sub(r"(\$[\w.]+)\s+-is\s+\[(int|long|bool)\]",
                        lambda m: repr(type(ps_value(e, m[1], extra)) is (bool if m[2] == "bool" else int)), expression)
    expression = re.sub(r"\$[\w.]+", lambda m: repr(ps_value(e, m[0], extra)), expression)
    for token, replacement in (("-ccontains", " in "), ("-cin", " in "), ("-ceq", " == "), ("-cne", " != "),
                               ("-eq", " == "), ("-ne", " != "), ("-gt", " > "), ("-and", " and "),
                               ("-or", " or "), ("-not", " not ")):
        expression = re.sub(re.escape(token) + r"(?![\w-])", replacement, expression)
    expression = expression.replace("@(", "(")
    return boolean(expression)


def assignment(text, name, next_marker):
    return text.split("$" + name + " = ", 1)[1].split(next_marker, 1)[0].strip().replace("\n", " ")


class ExactPr32GuardTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        paths = ROOT / ".github"
        cls.queries = []
        for name in ("linux-qwen-native.sh", "linux-workspace-native.sh"):
            source = (paths / "scripts" / name).read_text()
            match = re.search(r"""jq -e --arg sha "\$sha" '([^']+)'""", source)
            assert match and 'GITHUB_EVENT_NAME:-' in source
            cls.queries.append(match.group(1))
        pack = (paths / "workflows/native-packages.yml").read_text()
        cls.linux_workflow = [
            re.search(r"MANUS_NATIVE_QWEN_TEAM: (\$\{\{.*\}\})", pack).group(1),
            folded(pack, "- name: Preserve separate native multi-agent evidence"),
            folded(pack, "- name: Exercise installed Linux workspace output with a deterministic fixture"),
            folded(pack, "- name: Preserve native Linux workspace fixture evidence"),
        ]
        cls.preview = (paths / "workflows/windows-native-window-preview.yml").read_text()
        cls.preview_workflow = folded(cls.preview, "  native-preview:")
        cls.vault = (paths / "scripts/windows-vault-smoke.ps1").read_text()
        cls.vault_workflow_source = (paths / "workflows/windows-native-vault.yml").read_text()
        cls.vault_workflow = folded(cls.vault_workflow_source, "  windows-vault:")
        cls.next_opened = assignment(cls.vault_workflow_source, "nextCycleEvent", "$nextCycleCurrent =")
        cls.next_current = assignment(cls.vault_workflow_source, "nextCycleCurrent", "# A next-cycle event MUST")
        cls.precheck_source = pack.split("  pr35_sync_current:\n",1)[1].split("  package:\n",1)[0]
        cls.precheck_if = folded(pack, "  pr35_sync_current:")
        cls.package_if = folded(pack, "  package:")
        cls.precheck_query = re.search(r"""jq -e --arg sha "\$EXPECTED_SHA" --slurpfile event "\$GITHUB_EVENT_PATH" '([\s\S]+?)' >/dev/null""", cls.precheck_source).group(1)
        qwen = (paths / "scripts/linux-qwen-native.sh").read_text()
        all_qwen = re.findall(r"""jq -e --arg sha "\$sha" '([^']+)'""", qwen)
        assert len(all_qwen) == 3
        cls.note_query = all_qwen[1]
        cls.html_query = all_qwen[2]
        cls.html_workflow = [
            re.search(r"MANUS_NATIVE_QWEN_HTML: (\$\{\{.*\}\})", pack).group(1),
            re.search(r"(?m)^        if: (.+)$", pack.split("- name: Preserve separate real-Qwen native HTML attachment evidence",1)[1]).group(1),
        ]
        workflow_script = (paths / "scripts/linux-workflow-native.sh").read_text()
        cls.workflow_query = re.search(r"""jq -e --arg sha "\$sha" '([^']+)'""", workflow_script).group(1)
        cls.workflow_only_admission = [
            re.search(r"(?m)^        if: (.+)$", pack.split("- name: " + title, 1)[1]).group(1)
            for title in ("Exercise installed Linux local workflow without a model", "Preserve native local workflow evidence")
        ]
        cls.workflow_script = workflow_script
        cls.qwen_script = qwen
        cls.receipt_guards = [re.search(r"""(?ms)^if \[\[ [^\n]*jq -e '\.action == "synchronize".*?^fi$""", source).group(0)
                              for source in (qwen, workflow_script)]
        cls.next_qwen_workflow = [re.search(r"MANUS_NATIVE_QWEN_" + name + r": (\$\{\{.*\}\})", pack).group(1)
                                  for name in ("TEAM", "NOTES", "LOOKUP")]
        for title in ("Preserve genuine native Qwen note report evidence", "Preserve separate native verified local lookup evidence"):
            cls.next_qwen_workflow.append(re.search(r"(?m)^        if: (.+)$", pack.split("- name: " + title, 1)[1]).group(1))
        cls.next_qwen_workflow.append(folded(pack, "- name: Preserve separate native multi-agent evidence"))
        cls.exact27 = assignment(cls.preview, "exact27", "$exact32 =")
        cls.exact32 = assignment(cls.preview, "exact32", "$legacyOpened =")
        cls.opened = assignment(cls.preview, "legacyOpened", "$legacySynchronize =")
        cls.sync = assignment(cls.preview, "legacySynchronize", "$branchApproved =")
        cls.preview_branch = assignment(cls.preview, "branchApproved", "if ($env:GITHUB_EVENT_NAME")
        cls.vault_branch = assignment(cls.vault, "branchApproved", "$repoId =")
        cls.previous = tuple(re.findall(r"'(manus-sprint-[^']+)'", cls.vault.split("$previousBranches = @(",1)[1].split(")",1)[0]))

    def strict_jq(self, q, e):
        return subprocess.run(["jq", "-e", "--arg", "sha", SHA, q],
                              input=json.dumps(e), text=True, capture_output=True).returncode == 0

    def strict_preview(self, e):
        x = ps_expression(self.exact32, e)
        x27 = ps_expression(self.exact27, e)
        opened = ps_expression(self.opened, e)
        sync = ps_expression(self.sync, e)
        branch = ps_expression(self.preview_branch, e, {"$exact32": x, "$exact27": x27, "$legacyOpened": opened, "$legacySynchronize": sync})
        pr = e["pull_request"]
        # The actual common preflight & the after-checkout verified SHA are
        # explicitly required, not a permissive model of Actions' expression.
        self.assertIn("$pr.head.repo.id -ne $event.repository.id -or -not $branchApproved", self.preview)
        self.assertIn("$sha -cnotmatch '^[0-9a-f]{40}$'", self.preview)
        self.assertIn("$actual -cne $env:EXPECTED_PREVIEW_SHA", self.preview)
        return (e["action"] in ("opened","synchronize") and pr["draft"] is True
                and pr["head"]["repo"]["id"] == e["repository"]["id"]
                and re.fullmatch(r"[0-9a-f]{40}", pr["head"]["sha"] or "") is not None
                and pr["head"]["sha"] == SHA and branch)

    def strict_vault(self, e):
        pr = e["pull_request"]; repo = e["repository"]
        # Pull out exact32 branch (previous guard already tests other refs).
        expr = self.vault_branch
        prefix = "($previousBranches -ccontains $pr.head.ref)"
        expr = expr.replace(prefix, repr(pr["head"]["ref"] in self.previous), 1)
        branch = ps_expression(expr, e)
        self.assertIn("$pr.base.repo.id -ne $repoId", self.vault)
        self.assertIn("$pr.head.sha -cne $env:EXPECTED_SHA", self.vault)
        return (branch and e["action"] in ("opened","synchronize") and repo["full_name"] == REPO
                and type(repo["id"]) is int and repo["id"] > 0 and pr["draft"] is True and pr["base"]["ref"] == "main"
                and pr["head"]["repo"]["id"] == repo["id"] == pr["base"]["repo"]["id"]
                and pr["head"]["repo"]["full_name"] == REPO == pr["base"]["repo"]["full_name"]
                and pr["head"]["sha"] == SHA)

    def test_exact32_open_and_synchronize_match_all_lanes(self):
        for action in ("opened","synchronize"):
            e = event(action)
            for q in self.queries: self.assertTrue(self.strict_jq(q,e))
            for query in self.linux_workflow: self.assertTrue(actions(query,e))
            self.assertTrue(actions(self.preview_workflow,e,"Windows"))
            self.assertTrue(actions(self.vault_workflow,e,"Windows"))
            self.assertTrue(self.strict_preview(e))
            self.assertTrue(self.strict_vault(e))

    def test_strict_gates_reject_lookalikes(self):
        cases = [
            ("pull_request.number",31),("pull_request.number","32"),
            ("pull_request.head.ref",BRANCH.upper()),
            ("pull_request.head.ref",BRANCH+"-copy"),
            ("pull_request.base.ref","other"),("pull_request.base.ref","MAIN"),
            ("pull_request.draft",False),("pull_request.draft","true"),
            ("repository.full_name","other/repo"),("repository.full_name",REPO.upper()),
            ("repository.id",0),("repository.id","71"),
            ("pull_request.head.repo.id",72),("pull_request.head.repo.id","71"),
            ("pull_request.base.repo.id",72),("pull_request.base.repo.id","71"),
            ("pull_request.head.repo.full_name","fork/repo"),("pull_request.head.repo.full_name",REPO.upper()),
            ("pull_request.base.repo.full_name","fork/repo"),
            ("pull_request.head.sha","a"*40),("pull_request.head.sha",SHA.upper()),
            ("pull_request.head.sha",""),("action","reopened"),("action","SYNCHRONIZE"),
        ]
        for action in ("opened","synchronize"):
            for path,value in cases:
                with self.subTest(action=action,path=path,value=value):
                    e = change(event(action),path,value)
                    for q in self.queries: self.assertFalse(self.strict_jq(q,e))
                    self.assertFalse(self.strict_preview(e))
                    self.assertFalse(self.strict_vault(e))

    def test_coarse_workflow_rejects_unambiguous_mismatches(self):
        # Case-only/type changes may be admitted by Actions' case-insensitive
        # loose comparison; the actual jq/PowerShell preflights reject them.
        cases = [("pull_request.number",31),("pull_request.head.ref",BRANCH+"-copy"),
                 ("pull_request.base.ref","other"),("pull_request.draft",False),
                 ("repository.full_name","other/repo"),("repository.id",0),
                 ("pull_request.head.repo.id",72),("pull_request.base.repo.id",72),
                 ("pull_request.head.repo.full_name","fork/repo"),("pull_request.base.repo.full_name","fork/repo"),
                 ("pull_request.head.sha","")]
        for path,value in cases:
            with self.subTest(path=path):
                e = change(event(),path,value)
                for query in self.linux_workflow: self.assertFalse(actions(query,e))
                self.assertFalse(actions(self.preview_workflow,e,"Windows"))
                self.assertFalse(actions(self.vault_workflow,e,"Windows"))

    def test_pr27_preview_accepts_only_exact_synchronize(self):
        ref = "manus-sprint-native-note-qwen-v2-20261224"
        exact = event(ref=ref, number=27)
        self.assertTrue(actions(self.preview_workflow, exact, "Windows"))
        self.assertTrue(self.strict_preview(exact))
        for q in self.queries:
            self.assertTrue(self.strict_jq(q, exact))
        for q in self.linux_workflow:
            self.assertTrue(actions(q, exact))
        self.assertTrue(actions(self.vault_workflow, exact, "Windows"))
        self.assertTrue(self.strict_vault(exact))
        cases = [("pull_request.number", 26), ("pull_request.number", "27"),
                 ("pull_request.head.ref", ref.upper()),
                 ("pull_request.head.ref", ref + "-copy"),
                 ("pull_request.base.ref", "other"), ("pull_request.base.ref", "MAIN"),
                 ("pull_request.draft", False), ("pull_request.draft", "true"),
                 ("repository.full_name", "other/repo"), ("repository.full_name", REPO.upper()),
                 ("repository.id", 0), ("repository.id", "71"),
                 ("pull_request.head.repo.id", 72), ("pull_request.head.repo.id", "71"),
                 ("pull_request.base.repo.id", 72), ("pull_request.base.repo.id", "71"),
                 ("pull_request.head.repo.full_name", "fork/repo"),
                 ("pull_request.head.repo.full_name", REPO.upper()),
                 ("pull_request.base.repo.full_name", "fork/repo"),
                 ("pull_request.head.sha", "a"*40), ("pull_request.head.sha", SHA.upper()),
                 ("pull_request.head.sha", ""), ("action", "opened"),
                 ("action", "reopened"), ("action", "SYNCHRONIZE")]
        for path, value in cases:
            with self.subTest(path=path, value=value):
                self.assertFalse(self.strict_preview(change(exact, path, value)))
        for path, value in [("pull_request.number", 26), ("pull_request.head.ref", ref+"-copy"),
                            ("pull_request.base.ref", "other"), ("pull_request.draft", False),
                            ("repository.full_name", "other/repo"), ("repository.id", 0),
                            ("pull_request.head.repo.id", 72), ("pull_request.base.repo.id", 72),
                            ("pull_request.head.repo.full_name", "fork/repo"),
                            ("pull_request.base.repo.full_name", "fork/repo"),
                            ("pull_request.head.sha", ""), ("action", "opened"), ("action", "reopened")]:
            with self.subTest(workflow_path=path, value=value):
                self.assertFalse(actions(self.preview_workflow, change(exact, path, value), "Windows"))

    def strict_next_vault_api(self, e, current=None, expected_number=None, expected_sha=SHA, event_name="pull_request"):
        # Evaluate the actual pre-checkout Powershell event and live API scopes
        # using synthetic objects. No gh command or native UI is executed.
        current = dict(e["pull_request"], state="open") if current is None else current
        expected_number = e["pull_request"]["number"] if expected_number is None else expected_number
        if type(expected_number) is not int or expected_number <= 0 or re.fullmatch(r"[0-9a-f]{40}", expected_sha) is None:
            return False
        extra = {"$expectedNumber": expected_number, "$expectedSha": expected_sha, "$eventName": event_name, "__current": current}
        opened = ps_expression(self.next_opened, e, extra)
        extra["$nextCycleEvent"] = opened
        self.assertIn("if ($requireExactNextCycle -and -not $nextCycleCurrent)", self.vault_workflow_source)
        self.assertIn("-and -not $nextCycleCurrent) -or", self.vault_workflow_source)
        self.assertIn("$pr.head.sha -cne $env:EXPECTED_SHA", self.vault_workflow_source)
        self.assertIn("$env:EXPECTED_SHA -cnotmatch '^[0-9a-f]{40}$'", self.vault_workflow_source)
        self.assertIn("test \"$(git rev-parse HEAD)\" = \"$EXPECTED_SHA\"", self.vault_workflow_source)
        return ps_expression(self.next_current, e, extra)

    def test_branch03_html_exact_opening_and_other_pr_sync_rejected(self):
        good=event(action="opened",ref=NEXT_BRANCH_03,number=97)
        self.assertTrue(self.strict_jq(self.html_query,good))
        for q in self.html_workflow:
            self.assertTrue(actions(q,good))
        for path,value in (
            ("action","synchronize"),("action","reopened"),("action","OPENED"),
            ("pull_request.head.ref",NEXT_BRANCH),("pull_request.head.ref",NEXT_BRANCH_02),("pull_request.head.ref",NEXT_BRANCH_03+"-copy"),
            ("pull_request.head.ref",NEXT_BRANCH_03.upper()),("pull_request.number",0),("pull_request.number",97.5),("pull_request.number","97"),
            ("pull_request.draft",False),("pull_request.draft","true"),("pull_request.base.ref","other"),("pull_request.base.ref","MAIN"),
            ("repository.full_name","other/repo"),("repository.full_name",REPO.upper()),("repository.id",0),("repository.id",71.5),("repository.id","71"),
            ("pull_request.head.repo.id",72),("pull_request.head.repo.id","71"),("pull_request.base.repo.id",72),("pull_request.base.repo.id","71"),
            ("pull_request.head.repo.full_name","fork/repo"),("pull_request.base.repo.full_name","fork/repo"),
            ("pull_request.head.sha","a"*40),("pull_request.head.sha",SHA.upper()),("pull_request.head.sha",""),
        ):
            with self.subTest(path=path,value=value):
                self.assertFalse(self.strict_jq(self.html_query,change(good,path,value)))
        for path,value in (("action","synchronize"),("action","reopened"),("pull_request.head.ref",NEXT_BRANCH),
                            ("pull_request.head.ref",NEXT_BRANCH_02),("pull_request.head.ref",NEXT_BRANCH_03+"-copy"),
                            ("pull_request.number",0),("pull_request.draft",False),("pull_request.base.ref","other"),
                            ("repository.full_name","other/repo"),("repository.id",0),("pull_request.head.repo.id",72),
                            ("pull_request.base.repo.id",72),("pull_request.head.repo.full_name","fork/repo"),
                            ("pull_request.base.repo.full_name","fork/repo"),("pull_request.head.sha","")):
            with self.subTest(workflow_path=path,value=value):
                for q in self.html_workflow: self.assertFalse(actions(q,change(good,path,value)))
        self.assertNotEqual(subprocess.run(["jq","-e","--arg","sha","b"*40,self.html_query],
            input=json.dumps(good),text=True,capture_output=True).returncode,0)
        for ref,num in ((BRANCH,32),("manus-sprint-native-note-qwen-v2-20261224",27),("manus-sprint-next-cycle-20261224-04",98)):
            self.assertFalse(self.strict_jq(self.html_query,event(action="opened",ref=ref,number=num)))
        self.assertFalse(actions(self.html_workflow[1],good,"Windows"))

    def test_local_workflow_only_exact_branch03_and_separate_gate(self):
        self.assertEqual(self.workflow_query, self.html_query)
        good = event(action="opened", ref=NEXT_BRANCH_03, number=97)
        self.assertTrue(self.strict_jq(self.workflow_query, good))
        for q in self.workflow_only_admission:
            self.assertTrue(actions(q, good))
            self.assertFalse(actions(q, good, "Windows"))
        self.assertFalse(self.strict_jq(self.queries[1], good))
        for q in self.linux_workflow[2:]:
            self.assertFalse(actions(q, good))
        self.assertFalse(self.strict_preview(good))
        for path, value in (
            ("action", "synchronize"), ("action", "reopened"), ("action", "OPENED"),
            ("pull_request.head.ref", NEXT_BRANCH), ("pull_request.head.ref", NEXT_BRANCH_02),
            ("pull_request.head.ref", NEXT_BRANCH_03+"-copy"), ("pull_request.head.ref", NEXT_BRANCH_03.upper()),
            ("pull_request.number", 0), ("pull_request.number", 97.5), ("pull_request.number", "97"),
            ("pull_request.draft", False), ("pull_request.draft", "true"),
            ("pull_request.base.ref", "other"), ("repository.full_name", "other/repo"),
            ("repository.id", 0), ("repository.id", 71.5), ("repository.id", "71"),
            ("pull_request.head.repo.id", 72), ("pull_request.base.repo.id", 72),
            ("pull_request.head.repo.full_name", "fork/repo"), ("pull_request.base.repo.full_name", "fork/repo"),
            ("pull_request.head.sha", "a"*40), ("pull_request.head.sha", ""),
        ):
            with self.subTest(path=path,value=value):
                self.assertFalse(self.strict_jq(self.workflow_query,change(good,path,value)))
        for path,value in (("action","synchronize"),("action","reopened"),("pull_request.head.ref",NEXT_BRANCH),
                            ("pull_request.head.ref",NEXT_BRANCH_02),("pull_request.head.ref",NEXT_BRANCH_03+"-copy"),
                            ("pull_request.number",0),("pull_request.draft",False),("pull_request.base.ref","other"),
                            ("repository.full_name","other/repo"),("repository.id",0),("pull_request.head.repo.id",72),
                            ("pull_request.base.repo.id",72),("pull_request.head.repo.full_name","fork/repo"),
                            ("pull_request.base.repo.full_name","fork/repo"),("pull_request.head.sha","")):
            for q in self.workflow_only_admission:
                self.assertFalse(actions(q,change(good,path,value)))
        self.assertNotEqual(subprocess.run(["jq","-e","--arg","sha","b"*40,self.workflow_query],
            input=json.dumps(good),text=True,capture_output=True).returncode,0)
        self.assertFalse(self.strict_jq(self.workflow_query,event(action="opened",ref=BRANCH,number=32)))
        self.assertIn('cmp "$app" "$RUNNER_TEMP/manus-deb$app"', self.workflow_script)
        self.assertIn('workflow-only',self.workflow_script)
        self.assertIn('env -i HOME=',self.workflow_script)
        self.assertIn('sudo timeout --signal=TERM --kill-after=10s 540s unshare --net',self.workflow_script)

    def test_next_cycle_unique_opening_only_and_no_extra_native_lanes(self):
        # Actual PR number is assigned by GitHub at opening. No sync admission
        # until that exact number is independently confirmed in a later patch.
        for branch in NEXT_BRANCHES:
            for number in (33, 97):
                e = event(action="opened", ref=branch, number=number)
                for query in (self.queries[0], self.note_query):
                    self.assertTrue(self.strict_jq(query, e))
                for query in self.next_qwen_workflow:
                    self.assertTrue(actions(query, e))
                self.assertTrue(actions(self.vault_workflow, e, "Windows"))
                self.assertTrue(self.strict_next_vault_api(e))
                self.assertTrue(self.strict_vault(e))
                self.assertFalse(self.strict_jq(self.queries[1], e), "workspace gate must remain unextended")
                for query in self.linux_workflow[2:]: self.assertFalse(actions(query, e))
                self.assertFalse(actions(self.preview_workflow, e, "Windows"))
                self.assertFalse(self.strict_preview(e), "screen preview gate must remain unextended")

    def test_next_cycle_rejects_forged_or_later_event_in_strict_layers(self):
        for branch in NEXT_BRANCHES:
            exact = event(action="opened", ref=branch, number=97)
            cases = [
                ("action", "synchronize"), ("action", "reopened"), ("action", "OPENED"),
                ("pull_request.number", 0), ("pull_request.number", -1), ("pull_request.number", "97"), ("pull_request.number", 97.5),
                ("pull_request.head.ref", branch.upper()), ("pull_request.head.ref", branch+"-copy"),
                ("pull_request.base.ref", "other"), ("pull_request.base.ref", "MAIN"),
                ("pull_request.draft", False), ("pull_request.draft", "true"),
                ("repository.full_name", "other/repo"), ("repository.full_name", REPO.upper()),
                ("repository.id", 0), ("repository.id", -71), ("repository.id", "71"), ("repository.id", 71.5),
                ("pull_request.head.repo.id", 72), ("pull_request.head.repo.id", "71"),
                ("pull_request.base.repo.id", 72), ("pull_request.base.repo.id", "71"),
                ("pull_request.head.repo.full_name", "fork/repo"), ("pull_request.head.repo.full_name", REPO.upper()),
                ("pull_request.base.repo.full_name", "fork/repo"), ("pull_request.base.repo.full_name", REPO.upper()),
                ("pull_request.head.sha", "a"*40), ("pull_request.head.sha", SHA.upper()), ("pull_request.head.sha", ""),
            ]
            for path, value in cases:
                with self.subTest(branch=branch, path=path, value=value):
                    e = change(exact, path, value)
                    for query in (self.queries[0], self.note_query): self.assertFalse(self.strict_jq(query, e))
                    self.assertFalse(self.strict_next_vault_api(e))
                    self.assertFalse(self.strict_vault(e))
            # Actions has loose/case-insensitive comparisons. These unambiguous
            # violations must be rejected even before its strict script layers.
            for path, value in [("action", "synchronize"), ("action", "reopened"), ("pull_request.number", 0),
                                ("pull_request.head.ref", branch+"-copy"), ("pull_request.base.ref", "other"),
                                ("pull_request.draft", False), ("repository.full_name", "other/repo"), ("repository.id", 0),
                                ("pull_request.head.repo.id", 72), ("pull_request.base.repo.id", 72),
                                ("pull_request.head.repo.full_name", "fork/repo"), ("pull_request.base.repo.full_name", "fork/repo"),
                                ("pull_request.head.sha", "")]:
                with self.subTest(branch=branch, workflow_path=path, value=value):
                    e = change(exact, path, value)
                    for query in self.next_qwen_workflow: self.assertFalse(actions(query, e))
                    self.assertFalse(actions(self.vault_workflow, e, "Windows"))

    def test_next_cycle_rejects_exact_event_when_checked_out_head_differs(self):
        for branch in NEXT_BRANCHES:
            exact = event(action="opened", ref=branch, number=97)
            for query in (self.queries[0], self.note_query):
                self.assertNotEqual(subprocess.run(["jq", "-e", "--arg", "sha", "b"*40, query],
                    input=json.dumps(exact), text=True, capture_output=True).returncode, 0)

    def test_pr27_note_gates_are_unchanged_and_other_historical_branches_do_not_gain_notes(self):
        for action in ("opened", "synchronize"):
            prior = event(action=action, ref="manus-sprint-native-note-qwen-v2-20261224", number=27)
            self.assertTrue(self.strict_jq(self.note_query, prior))
            for query in (self.next_qwen_workflow[1], self.next_qwen_workflow[2], self.next_qwen_workflow[3], self.next_qwen_workflow[4]):
                self.assertTrue(actions(query, prior))
            other = event(action=action, ref=BRANCH, number=32)
            self.assertFalse(self.strict_jq(self.note_query, other))
            for query in (self.next_qwen_workflow[1], self.next_qwen_workflow[2], self.next_qwen_workflow[3], self.next_qwen_workflow[4]):
                self.assertFalse(actions(query, other))

    def test_next_cycle_vault_api_requires_current_open_same_draft_and_exact_head(self):
        for branch in NEXT_BRANCHES:
            exact = event(action="opened", ref=branch, number=97)
            current = dict(exact["pull_request"], state="open")
            self.assertTrue(self.strict_next_vault_api(exact, current, expected_number=97))
            self.assertFalse(self.strict_next_vault_api(exact, current, expected_number=96))
            self.assertFalse(self.strict_next_vault_api(exact, current, expected_sha="0"*40))
            self.assertFalse(self.strict_next_vault_api(exact, current, event_name="workflow_dispatch"))
            for path, value in [("state", "closed"), ("number", 98), ("number", "97"), ("draft", False), ("draft", "true"),
                                ("base.ref", "other"), ("head.ref", branch.upper()), ("head.ref", branch+"-copy"),
                                ("head.repo.id", 72), ("head.repo.id", "71"), ("base.repo.id", 72), ("base.repo.id", "71"),
                                ("head.repo.full_name", "fork/repo"), ("base.repo.full_name", "fork/repo"), ("head.sha", "a"*40)]:
                with self.subTest(branch=branch, api_path=path, value=value):
                    self.assertFalse(self.strict_next_vault_api(exact, change(current, path, value), expected_number=97))

    def test_current_vault_branch_must_match_this_opening_not_another_approved_literal(self):
        # Even same PR number and SHA cannot authorize a different current ref.
        for branch in NEXT_BRANCHES:
            exact=event(action="opened",ref=branch,number=97)
            current=dict(exact["pull_request"],state="open")
            self.assertTrue(self.strict_next_vault_api(exact,current,expected_number=97))
            for other in NEXT_BRANCHES:
                if other!=branch:
                    with self.subTest(opened_ref=branch,current_ref=other):
                        self.assertFalse(self.strict_next_vault_api(exact,change(current,"head.ref",other),expected_number=97))
        self.assertIn("$pr.head.ref -ceq $eventPr.head.ref", self.vault_workflow_source)

    def test_unapproved_neighboring_next_cycle_branch_cannot_enter_any_native_acceptance_lane(self):
        for ref in ("manus-sprint-next-cycle-20261224-04", "manus-sprint-next-cycle-20261224", *(branch+"-suffix" for branch in NEXT_BRANCHES)):
            for action in ("opened","synchronize"):
                e=event(action=action,ref=ref,number=97)
                for query in (self.queries[0],self.note_query,self.queries[1]): self.assertFalse(self.strict_jq(query,e))
                for query in self.next_qwen_workflow+self.linux_workflow[2:]: self.assertFalse(actions(query,e))
                self.assertFalse(actions(self.preview_workflow,e,"Windows"));self.assertFalse(self.strict_preview(e))
                self.assertFalse(actions(self.vault_workflow,e,"Windows"));self.assertFalse(self.strict_next_vault_api(e));self.assertFalse(self.strict_vault(e))

    def strict_current_pr35_api(self, e, current=None, expected_sha=SHA):
        current=dict(e["pull_request"],state="open") if current is None else current
        with tempfile.NamedTemporaryFile(mode="w",suffix=".json") as event_file:
            json.dump(e,event_file);event_file.flush()
            return subprocess.run(["jq","-e","--arg","sha",expected_sha,"--slurpfile","event",event_file.name,self.precheck_query],
                                  input=json.dumps(current),text=True,capture_output=True).returncode==0

    def test_pr35_exact_sync_all_required_lanes_only_after_independent_current_check(self):
        e=event(action="synchronize",ref=NEXT_BRANCH_03,number=35)
        self.assertTrue(actions(self.precheck_if,e))
        self.assertTrue(self.strict_current_pr35_api(e))
        self.assertTrue(self.strict_next_vault_api(e,expected_number=35))
        self.assertTrue(self.strict_vault(e))
        self.assertTrue(actions(self.vault_workflow,e,"Windows"))
        for q in (self.queries[0],self.note_query,self.html_query,self.workflow_query):self.assertTrue(self.strict_jq(q,e))
        for q in self.next_qwen_workflow+self.html_workflow+self.workflow_only_admission: self.assertTrue(actions(q,e))
        self.assertEqual(self.html_query,self.workflow_query)
        self.assertFalse(self.strict_jq(self.queries[1],e))
        self.assertFalse(self.strict_preview(e));self.assertFalse(actions(self.preview_workflow,e,"Windows"))
        for q in self.linux_workflow[2:]: self.assertFalse(actions(q,e))
        self.assertTrue(actions(self.package_if,e,needs_result="success",verified_sha=SHA))
        for result,receipt in (("skipped",""),("failure",SHA),("cancelled",SHA),("success",""),("success","a"*40)):
            self.assertFalse(actions(self.package_if,e,needs_result=result,verified_sha=receipt))
        # No broad permissions or payload-bearing step in the current API job.
        self.assertIn("permissions:\n      contents: none\n      pull-requests: read",self.precheck_source)
        self.assertIn("gh api --method GET 'repos/muxby/manus-ai-agent/pulls/35' | jq -e",self.precheck_source)
        for forbidden in ("actions/checkout","upload-artifact","npm ","cargo ","sudo "):
            self.assertNotIn(forbidden,self.precheck_source)
        self.assertIn("printf 'verified_sha=%s\\n' \"$EXPECTED_SHA\" >> \"$GITHUB_OUTPUT\"",self.precheck_source)
        self.assertIn("if: needs.pr35_sync_current.result == 'success'", (ROOT/'.github/workflows/native-packages.yml').read_text())
        self.assertIn('"$(git rev-parse HEAD)" == "$MANUS_PR35_SYNC_VERIFIED_SHA"',(ROOT/'.github/workflows/native-packages.yml').read_text())
        self.assertIn('"$html" != true || "$html_event" != true || "$team" != true || "$notes" != true || "$lookup" != true',self.qwen_script)
        self.assertIn('"$notes" != true || "$lookup" != true || "$team" != true || "$note_event" != true',self.qwen_script)

    def test_pr35_sync_current_api_and_actual_runtime_reject_wrong_identity(self):
        good=event(action="synchronize",ref=NEXT_BRANCH_03,number=35)
        cases=[("pull_request.number",34),("pull_request.number","35"),("pull_request.number",35.5),
               ("action","SYNCHRONIZE"),("action","reopened"),("pull_request.head.ref",NEXT_BRANCH),("pull_request.head.ref",NEXT_BRANCH_02),
               ("pull_request.head.ref",NEXT_BRANCH_03.upper()),("pull_request.head.ref",NEXT_BRANCH_03+"-copy"),
               ("repository.id",0),("repository.id","71"),("repository.id",71.5),("repository.full_name",REPO.upper()),("repository.private",False),("repository.private","true"),
               ("pull_request.draft",False),("pull_request.draft","true"),("pull_request.base.ref","MAIN"),("pull_request.base.ref","other"),
               ("pull_request.head.repo.id",72),("pull_request.head.repo.id","71"),("pull_request.base.repo.id",72),("pull_request.base.repo.id","71"),
               ("pull_request.head.repo.full_name","other/repo"),("pull_request.base.repo.full_name","other/repo"),
               ("pull_request.head.repo.private",False),("pull_request.head.repo.private","true"),("pull_request.base.repo.private",False),("pull_request.base.repo.private","true"),
               ("pull_request.head.sha","a"*40),("pull_request.head.sha",SHA.upper()),("pull_request.head.sha","")]
        for path,value in cases:
            with self.subTest(path=path,value=value):
                e=change(good,path,value)
                self.assertFalse(self.strict_current_pr35_api(e))
                self.assertFalse(self.strict_next_vault_api(e));self.assertFalse(self.strict_vault(e))
                for q in (self.queries[0],self.note_query,self.html_query,self.workflow_query):self.assertFalse(self.strict_jq(q,e))
        # Current API alone cannot change number, state, repo, ref, draft or head.
        current=dict(good["pull_request"],state="open")
        for path,value in [("number",34),("number","35"),("state","closed"),("draft",False),("draft","true"),("base.ref","other"),
                           ("head.ref",NEXT_BRANCH),("head.ref",NEXT_BRANCH_02),("head.ref",NEXT_BRANCH_03.upper()),
                           ("head.ref","manus-sprint-native-release-20261223"),("head.sha","a"*40),("head.repo.id",72),("base.repo.id","71"),
                           ("head.repo.full_name","fork/repo"),("base.repo.full_name",REPO.upper()),("head.repo.private",False),("base.repo.private",False)]:
            self.assertFalse(self.strict_current_pr35_api(good,change(current,path,value)))
            self.assertFalse(self.strict_next_vault_api(good,change(current,path,value)))
        self.assertFalse(self.strict_current_pr35_api(good,current,expected_sha="a"*40))
        self.assertFalse(self.strict_current_pr35_api(good,current,expected_sha=SHA.upper()))
        for q in (self.queries[0],self.note_query,self.html_query,self.workflow_query):
            self.assertNotEqual(subprocess.run(["jq","-e","--arg","sha","a"*40,q],input=json.dumps(good),text=True,capture_output=True).returncode,0)

    def test_pr35_package_dependency_preserves_ordinary_events_and_denies_skipped_wrong_sync(self):
        exact=event(action="synchronize",ref=NEXT_BRANCH_03,number=35)
        for e in (event(ref=NEXT_BRANCH_03,number=36),event(ref=NEXT_BRANCH,number=35),change(exact,"pull_request.draft",False),change(exact,"pull_request.head.repo.id",72),change(exact,"pull_request.head.repo.private",False)):
            self.assertFalse(actions(self.precheck_if,e))
            self.assertFalse(actions(self.package_if,e,needs_result="skipped"))
            self.assertFalse(actions(self.package_if,e,needs_result="success",verified_sha=SHA))
        for e in (event(action="opened",ref=NEXT_BRANCH_03,number=35),event(ref=NEXT_BRANCH,number=33),event(ref=NEXT_BRANCH_02,number=34),event(),event(ref="unrelated",number=48)):
            self.assertFalse(actions(self.precheck_if,e))
            self.assertTrue(actions(self.package_if,e))
            self.assertFalse(actions(self.package_if,e,needs_result="failure"))
            self.assertFalse(actions(self.package_if,e,needs_result="success",verified_sha=SHA))
        self.assertTrue(actions(self.package_if,exact,event_name="push"))
        self.assertTrue(actions(self.package_if,exact,event_name="workflow_dispatch"))
        self.assertFalse(actions(self.package_if,change(exact,"pull_request.head.repo.full_name","fork/repo")))

    def test_actual_shell_sync_receipt_checks_before_any_native_work(self):
        exact=event(action="synchronize",ref=NEXT_BRANCH_03,number=35)
        opened=event(action="opened",ref=NEXT_BRANCH_03,number=35)
        with tempfile.NamedTemporaryFile(mode="w",suffix=".json") as event_file:
            for e,receipt,checkout_sha,wanted in [(exact,SHA,SHA,True),(exact,"",SHA,False),(exact,"a"*40,SHA,False),(exact,SHA,"a"*40,False),
                                                  (opened,"",SHA,True),(opened,SHA,SHA,False),(event(),"",SHA,True)]:
                event_file.seek(0);event_file.truncate();json.dump(e,event_file);event_file.flush()
                env=dict(os.environ,GITHUB_EVENT_NAME="pull_request",GITHUB_EVENT_PATH=event_file.name,MANUS_PR35_SYNC_VERIFIED_SHA=receipt,sha=checkout_sha)
                for code in self.receipt_guards:
                    outcome=subprocess.run(["bash","-c",code],env=env,text=True,capture_output=True).returncode==0
                    self.assertEqual(outcome,wanted)

    def test_existing_pr31_and_25_sync_are_unchanged(self):
        for ref,number in (("manus-sprint-local-experience-20261224",31),("manus-sprint-native-capture-v3-20261223",25)):
            e = event(ref=ref,number=number)
            for q in self.queries: self.assertTrue(self.strict_jq(q,e))
            for query in self.linux_workflow: self.assertTrue(actions(query,e))
            self.assertTrue(actions(self.preview_workflow,e,"Windows"))
            self.assertTrue(actions(self.vault_workflow,e,"Windows"))
            self.assertTrue(self.strict_preview(e))
            self.assertTrue(self.strict_vault(e))


if __name__ == "__main__":
    unittest.main()
