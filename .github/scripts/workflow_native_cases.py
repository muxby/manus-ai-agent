"""Test-only installed WebView workflow acceptance; no provider, IPC or OS input.

Run only from the existing private, loopback-only, exact-installed-executable
host harness when its explicitly separate workflow-only suite is authorized.
All app actions are visible WebDriver controls; AT-SPI checks that no owned
native file dialog appears. Storage inspection is read-only and limited to the
two synthetic diagram keys and aggregate transcript counts.
"""
import json
import math
import re

from workspace_native_cases import hosted_only, verify_webview, wait


DRAFT = "manus-workflow-draft"
PRESETS = "manus-workflow-presets-v1"
PRESET_NAME = "Native workflow fixture"
SOURCE_CANARY = "source-preset-run-canary"
INPUT_SIX = "  alpha   native-run-canary "
INPUT_NINE = " one   two   fresh-native-run-canary "
RUN_CANARIES = (SOURCE_CANARY, "native-run-canary", "fresh-native-run-canary")
NORMALIZE = "Workflow.normalizeWhitespace"
REPEAT = "Workflow.appendRepeatCopy"
COUNT = "Utility.wordCount"
OPERATIONS = ((NORMALIZE, None), (REPEAT, "Copy 2 of 3."),
              (REPEAT, "Copy 3 of 3."), (COUNT, None))
DENIED = "Operation 3 (Repeat text (fixed count): copy 3 of 3) was denied. The workflow stopped without a final result."
CANCELLED = "Workflow cancelled. No final result was returned."

PERMISSION = "//dialog[@open and @role='dialog' and @aria-labelledby='permission-required-title']"
FINAL = "//*[@aria-label='Final text' or @aria-label='Final branch results'] | //p[@role='status' and starts-with(normalize-space(.),'Word count:')]"


class WorkflowNativeError(RuntimeError):
    """Fixed, non-payload category retained on an unsuccessful gate."""
    def __init__(self, category):
        self.category = category
        super().__init__(category)


def require(condition, category):
    if not condition:
        raise WorkflowNativeError(category)


def chain_fixture(entries):
    nodes = []
    for index, (node_id, kind) in enumerate(entries):
        data = {"label": kind}
        if kind == "Loop":
            data["repeatCount"] = 3
        nodes.append({"id": node_id, "type": kind,
                      "position": {"x": 250, "y": 50 + 130 * index}, "data": data})
    edges = [{"id": "edge" + str(i), "source": entries[i][0], "target": entries[i + 1][0]}
             for i in range(len(entries) - 1)]
    return {"version": 1, "nodes": nodes, "edges": edges}


SOURCE = chain_fixture((("sourceRoot", "UserMessage"), ("sourceRepeat", "Loop"), ("sourceCount", "ToolCall")))
TARGET = chain_fixture((("input", "UserMessage"), ("normalize", "NormalizeWhitespace")))
SOURCE_KINDS = ("UserMessage", "Loop", "ToolCall")
TARGET_KINDS = ("UserMessage", "NormalizeWhitespace")
COMBINED_KINDS = TARGET_KINDS + ("Loop", "ToolCall")


def saved_chain(raw, expected_kinds):
    """Independent narrow oracle for the fixture's exact chain, never app runtime."""
    require(isinstance(raw, str) and len(raw.encode("utf-8")) <= 256 * 1024, "saved-diagram-missing-or-oversized")
    require(not any(marker in raw for marker in RUN_CANARIES), "run-text-in-saved-diagram")
    try:
        graph = json.loads(raw)
        require(type(graph) is dict and set(graph) == {"version", "nodes", "edges"}
                and type(graph["version"]) is int and graph["version"] == 1, "saved-diagram-envelope")
        nodes, edges = graph["nodes"], graph["edges"]
        require(type(nodes) is list and type(edges) is list and
                len(nodes) == len(expected_kinds) and len(edges) == len(nodes) - 1, "saved-diagram-size")
        by_id = {}
        for node in nodes:
            require(type(node) is dict and set(node) == {"id", "type", "position", "data"} and
                    type(node["id"]) is str and bool(node["id"]) and node["id"] not in by_id,
                    "saved-node-shape-or-identity")
            position = node["position"]
            require(type(position) is dict and set(position) == {"x", "y"}
                    and all(type(value) in (int, float) and math.isfinite(value) for value in position.values())
                    and re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", node["id"]), "saved-node-position")
            data = node["data"]
            require(type(data) is dict and type(data.get("label")) is str and
                    set(data) == ({"label", "repeatCount"} if node["type"] == "Loop" else {"label"}),
                    "saved-node-data")
            if node["type"] == "Loop":
                require(type(data["repeatCount"]) is int and data["repeatCount"] == 3, "saved-copy-count")
            by_id[node["id"]] = node
        roots = [node_id for node_id, node in by_id.items() if node["type"] == "UserMessage"]
        require(len(roots) == 1, "saved-root")
        next_by_source, targets, edge_ids = {}, set(), set()
        for edge in edges:
            require(type(edge) is dict and set(edge).issubset({"id", "source", "target", "sourceHandle", "targetHandle", "animated"})
                    and type(edge.get("id")) is str and edge["id"] not in edge_ids
                    and re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", edge["id"])
                    and type(edge.get("animated", False)) is bool
                    and edge.get("sourceHandle") is None and edge.get("targetHandle") is None,
                    "saved-edge-shape")
            source, target = edge["source"], edge["target"]
            require(source in by_id and target in by_id and source not in next_by_source and target not in targets,
                    "saved-chain-dependencies")
            edge_ids.add(edge["id"])
            next_by_source[source] = target
            targets.add(target)
        require(roots[0] not in targets, "saved-root-has-parent")
        ordered = []
        current = roots[0]
        for kind in expected_kinds:
            require(current in by_id and current not in ordered and by_id[current]["type"] == kind,
                    "saved-chain-order")
            ordered.append(current)
            current = next_by_source.get(current)
        require(current is None and set(ordered) == set(by_id), "saved-chain-incomplete-or-cyclic")
        return tuple(ordered)
    except (TypeError, ValueError, KeyError, AttributeError):
        raise WorkflowNativeError("invalid-saved-diagram") from None


def saved_preset(raw):
    require(isinstance(raw, str) and len(raw.encode("utf-8")) <= 512 * 1024, "preset-storage-missing-or-oversized")
    require(not any(marker in raw for marker in RUN_CANARIES), "run-text-in-saved-preset")
    try:
        payload = json.loads(raw)
        require(type(payload) is dict and set(payload) == {"version", "entries"}
                and type(payload["version"]) is int and payload["version"] == 1
                and type(payload["entries"]) is list and len(payload["entries"]) == 1,
                "saved-preset-envelope")
        entry = payload["entries"][0]
        require(type(entry) is dict and set(entry) == {"name", "diagram"} and entry["name"] == PRESET_NAME,
                "saved-preset-identity")
        return saved_chain(entry["diagram"], SOURCE_KINDS)
    except (TypeError, ValueError, KeyError, AttributeError):
        raise WorkflowNativeError("invalid-saved-preset") from None


def check_combined_ids(raw):
    ids = saved_chain(raw, COMBINED_KINDS)
    require(ids[:2] == ("input", "normalize")
            and not set(ids[2:]).intersection(node["id"] for node in SOURCE["nodes"]),
            "inserted-steps-not-fresh-visible-copies")
    return ids


def run_manual_workflow_cases(driver, dialogs, checks, phase=lambda _: None):
    """Actual installed app interaction, not a synthetic workflow evaluator.

    The caller must launch only workflow-only in a private verified runner.
    Never start a fixture provider or Ollama for this purely local case.
    """
    from selenium.webdriver.common.by import By
    from selenium.webdriver.support.select import Select
    from selenium.common.exceptions import StaleElementReferenceException

    hosted_only()
    verify_webview(driver)
    dialogs.assert_none()

    def unique_visible(scope, xpath):
        try:
            targets = [element for element in scope.find_elements(By.XPATH, xpath) if element.is_displayed()]
            require(len(targets) <= 1, "ambiguous-visible-workflow-control")
            return targets[0] if targets else None
        except StaleElementReferenceException:
            return None

    def show(xpath, scope=driver):
        return wait(driver, lambda: unique_visible(scope, xpath))

    def button(label, scope=driver):
        return show(f".//button[normalize-space(.)='{label}' or @aria-label='{label}']", scope)

    def press(label, scope=driver):
        verify_webview(driver)
        dialogs.verify_process()
        element = button(label, scope)
        require(element.is_enabled(), "workflow-control-disabled")
        element.click()

    def dialog(title):
        return show(f"//*[@role='dialog' and .//h2[normalize-space(.)='{title}']]")

    def labelled(scope, label, tag):
        verify_webview(driver)
        dialogs.verify_process()
        entry = show(f".//label[normalize-space(.)='{label}']", scope)
        field_id = entry.get_dom_attribute("for")
        require(bool(field_id), "workflow-control-label-missing")
        field = scope.find_element(By.ID, field_id)
        require(field.tag_name == tag and field.is_displayed() and field.is_enabled(), "workflow-control-not-editable")
        return field

    def read(key):
        require(key in (DRAFT, PRESETS), "unrelated-storage-key")
        verify_webview(driver)
        return driver.execute_script("return localStorage.getItem(arguments[0]);", key)

    def transcript_sizes():
        # Only counts. No raw chat, task text, account data or credential values.
        verify_webview(driver)
        dialogs.verify_process()
        return driver.execute_script("""
          const t=JSON.parse(localStorage.getItem('manus-transcript-store') || '{}').state;
          const count=map=>Object.values(map||{}).reduce((n,items)=>n+(Array.isArray(items)?items.length:0),0);
          return [count(t?.messagesBySession),count(t?.eventsBySession)];
        """)

    def input_field():
        return show("//textarea[@id='workflow-run-text']")

    def blank_input():
        wait(driver, lambda: input_field().get_property("value") == "")

    def fill_input(text):
        verify_webview(driver)
        dialogs.verify_process()
        field = input_field()
        require(field.is_enabled() and field.get_property("value") == "", "workflow-input-not-empty-editable")
        field.send_keys(text)
        require(field.get_property("value") == text, "workflow-input-not-exact")

    def no_final():
        require(not driver.find_elements(By.XPATH, FINAL), "unexpected-final-or-partial-workflow-result")

    def no_pending():
        require(not driver.find_elements(By.XPATH, PERMISSION), "unexpected-workflow-permission")
        dialogs.assert_none()

    def visible_diagram(nodes, edges):
        wait(driver, lambda: len(driver.find_elements(By.CSS_SELECTOR, ".react-flow__node")) == nodes
             and len(driver.find_elements(By.CSS_SELECTOR, ".react-flow__edge")) == edges)

    def open_editor():
        press("Workflows")
        show("//h1[normalize-space(.)='Local text workflow']")
        blank_input()
        no_pending()
        no_final()

    def import_graph(graph):
        press("Transfer diagram")
        pane = dialog("Transfer diagram")
        press("Import JSON", pane)
        verify_webview(driver)
        dialogs.verify_process()
        field = show(".//textarea[@placeholder='Paste workflow JSON']", pane)
        raw = json.dumps(graph, separators=(",", ":"))
        field.send_keys(raw)
        require(field.get_property("value") == raw, "workflow-import-input-not-exact")
        show(f".//p[@role='status' and starts-with(normalize-space(.),'Valid diagram: {len(graph['nodes'])} nodes, {len(graph['edges'])} connections.')]", pane)
        press("Replace diagram", pane)
        wait(driver, lambda: unique_visible(driver, "//*[@role='dialog' and .//h2[normalize-space(.)='Transfer diagram']]") is None)
        visible_diagram(len(graph["nodes"]), len(graph["edges"]))
        blank_input()
        no_pending()
        no_final()

    def save_diagram(kinds):
        press("Save")
        show("//p[@role='status' and normalize-space(.)='Saved on this device']")
        raw = read(DRAFT)
        saved_chain(raw, kinds)
        return raw

    def status(value):
        return show(f"//p[@role='status' and normalize-space(.)='{value}']")

    approvals = {"allow_once": 0, "deny": 0, "stop": 0}

    def approve(tool, detail, choice, text):
        # A previous dialog can still be unmounting. Wait for the exact new
        # tool and repeat-copy number, never click a merely visible modal.
        def find_exact():
            pane = unique_visible(driver, PERMISSION)
            if pane is None:
                return None
            try:
                desc = pane.find_element(By.ID, "permission-required-description")
                if desc.find_element(By.TAG_NAME, "span").text != tool:
                    return None
                if detail is not None and detail not in desc.text:
                    return None
                return pane
            except StaleElementReferenceException:
                return None

        pane = wait(driver, find_exact)
        verify_webview(driver)
        dialogs.assert_none()
        desc = pane.find_element(By.ID, "permission-required-description")
        require("No text is sent to a model." in desc.text
                and all(marker not in pane.get_property("textContent") for marker in RUN_CANARIES)
                and text not in pane.get_property("textContent"), "workflow-permission-disclosure-or-private-input")
        for forbidden in ("Allow always", "Allow this session"):
            require(not pane.find_elements(By.XPATH, f".//button/span[normalize-space(.)='{forbidden}']"),
                    "workflow-overbroad-approval")
        require(not button("Run Now").is_enabled() and not input_field().is_enabled(),
                "workflow-not-locked-during-approval")
        no_final()
        require(find_exact() == pane, "workflow-permission-selection-changed")
        action = show(f".//button[span[normalize-space(.)='{choice}']]", pane)
        require(action.is_enabled(), "workflow-approval-action-disabled")
        action.click()
        approvals[{"Allow once": "allow_once", "Deny": "deny", "Stop workflow": "stop"}[choice]] += 1

    def run_case(text, decisions, outcome, count=None):
        require(input_field().get_property("value") == text, "workflow-run-input-changed")
        require((outcome, decisions) in (
            ("denied", ("Allow once", "Allow once", "Deny")),
            ("cancelled", ("Allow once", "Stop workflow")),
            ("done", ("Allow once",) * 4),
        ), "unexpected-workflow-fixture-plan")
        no_pending()
        no_final()
        press("Run Now")
        for index, choice in enumerate(decisions):
            tool, detail = OPERATIONS[index]
            approve(tool, detail, choice, text)
        if outcome == "denied":
            status(DENIED)
            no_final()
        elif outcome == "cancelled":
            status(CANCELLED)
            no_final()
        elif outcome == "done":
            status("Word count: " + str(count))
            require(len(driver.find_elements(By.XPATH, FINAL)) == 1, "unexpected-extra-workflow-result")
        else:
            raise WorkflowNativeError("unknown-workflow-fixture-outcome")
        wait(driver, lambda: not driver.find_elements(By.XPATH, PERMISSION))
        no_pending()
        require(button("Run Now").is_enabled() and input_field().get_property("value") == text,
                "workflow-did-not-return-to-idle")

    phase("workflow-open-without-provider")
    press("Skip Setup")
    button("Workflows")
    base_counts = transcript_sizes()
    require(read(DRAFT) is None and read(PRESETS) is None, "native-workflow-profile-not-fresh")
    open_editor()
    checks.append("opened installed manual local workflow without configuring a model")

    phase("workflow-import-save-preset")
    import_graph(SOURCE)
    fill_input(SOURCE_CANARY)
    press("Workflow presets")
    pane = dialog("Workflow presets")
    name = labelled(pane, "Preset name", "input")
    name.send_keys(PRESET_NAME)
    require(name.get_property("value") == PRESET_NAME, "preset-name-not-exact")
    press("Save new preset", pane)
    show(".//p[@role='status' and contains(normalize-space(.),'Preset copy saved on this device.')]", pane)
    initial_presets = read(PRESETS)
    require(saved_preset(initial_presets) == ("sourceRoot", "sourceRepeat", "sourceCount")
            and read(DRAFT) is None, "preset-save-changed-current-draft")
    press("Close presets", pane)
    no_pending()
    no_final()
    require(input_field().get_property("value") == SOURCE_CANARY, "preset-save-changed-run-input")
    checks.append("visible import and preset save preserved inert diagram only, never ran or changed draft")

    phase("workflow-insert-visible-preset")
    import_graph(TARGET)
    initial_draft = save_diagram(TARGET_KINDS)
    press("Workflow presets")
    pane = dialog("Workflow presets")
    Select(labelled(pane, "Saved preset", "select")).select_by_value(PRESET_NAME)
    Select(labelled(pane, "Insert after text output", "select")).select_by_value("normalize")
    show(".//p[@role='status' and contains(normalize-space(.),'Ready to insert 2 visible step(s) and 3 planned operation(s).')]", pane)
    press("Insert preset steps", pane)
    wait(driver, lambda: unique_visible(driver, "//*[@role='dialog' and .//h2[normalize-space(.)='Workflow presets']]") is None)
    visible_diagram(4, 3)
    show("//*[contains(concat(' ',normalize-space(@class),' '),' react-flow__node ') and .//*[normalize-space(.)='Repeat text (fixed count)']]")
    blank_input()
    require(not button("Run Now").is_enabled() and read(DRAFT) == initial_draft
            and read(PRESETS) == initial_presets, "preset-insertion-auto-saved-or-armed")
    no_pending()
    no_final()
    checks.append("explicit preset insertion copied visible bounded steps without saving, running or carrying input")

    fill_input(INPUT_SIX)
    phase("workflow-deny-mid-run")
    run_case(INPUT_SIX, ("Allow once", "Allow once", "Deny"), "denied")
    checks.append("third operation denial after two approvals exposed no partial or final result")
    phase("workflow-stop-fresh-run")
    run_case(INPUT_SIX, ("Allow once", "Stop workflow"), "cancelled")
    checks.append("fresh rerun required consent; Stop did not grant the pending copy or publish output")
    phase("workflow-approve-result")
    run_case(INPUT_SIX, ("Allow once",) * 4, "done", 6)
    checks.append("fresh four independently approved operations returned exact six-word result")

    phase("workflow-save-reopen")
    combined = save_diagram(COMBINED_KINDS)
    check_combined_ids(combined)
    require(read(PRESETS) == initial_presets, "run-mutated-saved-preset")
    press("Close")
    button("Workflows")
    # Actual renderer reload, still the exact installed owned WebView; not a
    # synthetic localStorage seed. Onboarding and graph should restore naturally.
    driver.refresh()
    button("Workflows")
    verify_webview(driver)
    open_editor()
    visible_diagram(4, 3)
    require(read(DRAFT) == combined and read(PRESETS) == initial_presets
            and not button("Run Now").is_enabled(), "saved-workflow-did-not-restore-inertly")
    checks.append("saved copied graph reopened after renderer reload without input, output, approval or autorun")

    phase("workflow-different-input")
    fill_input(INPUT_NINE)
    run_case(INPUT_NINE, ("Allow once",) * 4, "done", 9)
    require(approvals == {"allow_once": 11, "deny": 1, "stop": 1}, "unexpected-workflow-approval-count")
    require(read(DRAFT) == combined and read(PRESETS) == initial_presets
            and transcript_sizes() == base_counts, "manual-workflow-created-chat-or-persisted-run-data")
    checks.append("different input produced exact nine-word result with four fresh approvals and no chat transcript activity")
    press("Close")
    button("Workflows")
    dialogs.assert_none()
    # Fixed counts and booleans only, never fixture text, schema bodies or logs.
    return {"manual_workflow_runs": 4, "verified_visible_approval_actions": approvals,
            "exact_word_counts_verified": [6, 9], "denied_no_final": True,
            "stopped_no_final": True, "inert_preset_and_saved_reload": True,
            "no_chat_transcript_activity": True, "model_or_provider_configured_for_suite": False}
