"""Installed-app storage acceptance. Only a deterministic model response is substituted."""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import tempfile
import threading


MODEL = "workspace-acceptance:latest"
NATIVE_ORIGINS = {"tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"}
TARGET = "workspace-native.txt"
BODY = "Progress: 100%.\nCafé کراچی.\n"
CASES = {
    "WORKSPACE_SMOKE_APP_DENY": (TARGET, "Do not write this in-app denial.\n"),
    "WORKSPACE_SMOKE_NATIVE_NO": (TARGET, "Do not write after native No.\n"),
    "WORKSPACE_SMOKE_CREATE": (TARGET, BODY),
    "WORKSPACE_SMOKE_COLLISION": (TARGET, "Do not replace the existing file.\n"),
    "WORKSPACE_SMOKE_REVOKE": ("revoked.txt", "Do not write after disconnecting.\n"),
    "WORKSPACE_SMOKE_PENDING_DOCUMENT": ("interrupted.txt", "Do not write before an interrupted approval.\n"),
    "WORKSPACE_SMOKE_RELOAD": ("reloaded.txt", "Do not write after reload.\n"),
}


NO_OUTPUT_CASES = {"WORKSPACE_SMOKE_REVOKE", "WORKSPACE_SMOKE_RELOAD"}
WORKSPACE_TOOL_HEADING = "- **Workspace.createText**:"
REJECTED_STEP = "The model could not produce a valid step. No action or answer from the rejected step was used."


def offers_output_tool(messages):
    first = messages[0]
    if first["role"] != "system":
        raise ValueError("missing system prompt")
    return any(line.startswith(WORKSPACE_TOOL_HEADING) for line in first["content"].splitlines())


def assert_unoffered_write_events(delta):
    if not any(entry["type"] in {"final_answer", "error"} for entry in delta):
        return False
    if any(entry["type"] in {"tool_call", "tool_result", "final_answer"} for entry in delta):
        raise RuntimeError("Unexpected tool or answer after output access ended")
    if not any(entry["type"] == "self_correction" for entry in delta) or [
        entry.get("detail") for entry in delta if entry["type"] == "error"
    ] != [REJECTED_STEP]:
        raise RuntimeError("The unoffered write did not reach the expected bounded protocol rejection")
    return True


def hosted_only():
    if (os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
            or (sys.platform, os.environ.get("RUNNER_OS")) not in {("linux", "Linux"), ("win32", "Windows")}):
        raise RuntimeError("Native storage acceptance requires a disposable GitHub-hosted runner")


@contextmanager
def local_fixture(port):
    """No filesystem or desktop actions. Port 0 is usable for fixture-only self-tests."""
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass  # No request bodies or account metadata in evidence.

        def origin(self):
            value = self.headers.get("Origin")
            return value if value in NATIVE_ORIGINS else None

        def respond(self, code, body=b"", kind="application/json"):
            self.send_response(code)
            if self.origin():
                self.send_header("Access-Control-Allow-Origin", self.origin())
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self):
            self.respond(204 if self.origin() and self.path in {"/api/chat", "/api/tags"} else 403)

        def do_GET(self):
            if self.path == "/api/tags" and self.origin():
                self.respond(200, json.dumps({"models": [{"name": MODEL}]}).encode())
            else:
                self.respond(403)

        def do_POST(self):
            if not self.origin() or self.path != "/api/chat":
                self.respond(403)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length < 96 * 1024 or len(requests) >= 16:
                    raise ValueError("request limit")
                payload = json.loads(self.rfile.read(length))
                latest = payload["messages"][-1]["content"]
                if payload["model"] != MODEL:
                    raise ValueError("wrong model")
                if latest.startswith("Observation: "):
                    requests.append("observation")
                    output = "Final Answer: The test provider observed a tool result."
                else:
                    candidate = [key for key in CASES if key in latest]
                    if len(candidate) != 1:
                        raise ValueError("no unique scenario")
                    scenario = candidate[0]
                    if offers_output_tool(payload["messages"]) != (scenario not in NO_OUTPUT_CASES):
                        raise ValueError("incorrect workspace tool availability")
                    name, text = CASES[scenario]
                    requests.append(scenario)
                    # Even when unoffered, deliberately propose the tool so the
                    # acceptance also proves the app rejects it before execution.
                    output = "Action: Workspace.createText\nAction Input: " + json.dumps({"name": name, "text": text})
            except (KeyError, IndexError, ValueError, TypeError, AttributeError):
                self.respond(400)
                return
            stream = {"done": False, "message": {"role": "assistant", "content": output}}
            self.respond(200, (json.dumps(stream) + "\n" + json.dumps({"done": True}) + "\n").encode(), "application/x-ndjson")

    class LocalServer(ThreadingHTTPServer):
        daemon_threads = True
        def get_request(self):
            conn, addr = super().get_request()
            conn.settimeout(4)
            return conn, addr

    with LocalServer(("127.0.0.1", port), Handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield server.server_address[1], requests
        finally:
            server.shutdown()
            thread.join(3)


@contextmanager
def fixture_provider():
    """Call in the isolated host before launching the installed app. No real inference."""
    hosted_only()
    with local_fixture(11434) as (_, requests):
        yield requests


def wait(driver, probe, seconds=25):
    from selenium.webdriver.support.ui import WebDriverWait
    return WebDriverWait(driver, seconds, poll_frequency=0.2).until(lambda _: probe())


def shown(driver, xpath):
    from selenium.webdriver.common.by import By
    from selenium.webdriver.support.ui import WebDriverWait
    from selenium.webdriver.support import expected_conditions as EC
    return WebDriverWait(driver, 25).until(EC.visibility_of_element_located((By.XPATH, xpath)))


def button(driver, label):
    return shown(driver, f"//button[normalize-space(.)='{label}' or @aria-label='{label}']")


def verify_webview(driver):
    if len(driver.window_handles) != 1 or driver.current_url.split("/")[0:3] not in [
        origin.split("/")[0:3] for origin in NATIVE_ORIGINS
    ]:
        raise RuntimeError("Only the single installed Manus WebView may receive renderer actions")


def assert_retired_native_ipc(driver):
    """Real installed-WebView rejection test; never call a legacy implementation.

    All listed legacy handlers had at least one nonoptional command argument.
    Supplying *none* is intentional: even accidental registration must fail
    before the Rust body. An argument error does NOT pass this assertion.
    Never include previously no-argument or all-optional commands here.
    Those (including environment, process inventory and screenshot APIs) are
    checked only by the static registry allowlist regression.
    """
    hosted_only()
    verify_webview(driver)
    required_argument_commands = [
        "db_init", "db_execute", "query_database",
        "read_file", "write_file", "list_directory", "create_zip", "extract_zip",
        "copy_items", "get_file_info", "get_directory_size", "batch_delete", "batch_rename",
        "download_file", "kill_process", "read_file_lines", "file_hash",
        "url_shorten", "url_expand",
        "mouse_move", "mouse_click", "mouse_scroll", "keyboard_type", "keyboard_shortcut",
    ]
    result = driver.execute_async_script("""
      const commands = arguments[0];
      const done = arguments[arguments.length - 1];
      const bridge = window.__TAURI_INTERNALS__;
      const timer = setTimeout(() => done({category:'timeout'}), 10000);
      const finish = result => { clearTimeout(timer); done(result); };
      if (typeof bridge?.invoke !== 'function') {
        finish({category:'missing-bridge'}); return;
      }
      (async () => {
        // Positive sentinels rule out a disconnected bridge masquerading as
        // command rejection; never request an environment or file value.
        const before = await bridge.invoke('get_app_version');
        if (typeof before !== 'string' || !/^\\d+\\.\\d+\\.\\d+$/.test(before)) {
          return {category:'invalid-version-sentinel'};
        }
        const appVersion = await bridge.invoke('plugin:app|version', {});
        if (appVersion !== before) return {category:'invalid-core-version-sentinel'};
        let aclDenied = 0;
        let unknown = 0;
        for (const command of commands) {
          try {
            await bridge.invoke(command, {});
            return {category:'unexpected-success'};
          } catch (error) {
            const message = String(error);
            // A missing argument means registration still exists; fail without
            // ever supplying that argument. Do not echo arbitrary error data.
            if (message === 'Command ' + command + ' not allowed by ACL') {
              aclDenied++;
            } else if (message === 'Command ' + command + ' not found') {
              unknown++;
            } else {
              return {category:'not-expected-command-rejection'};
            }
          }
        }
        // Unknown commands establish lack of registration, not effective ACL.
        // Require positive evidence of the new explicit app ACL too.
        if (!aclDenied) return {category:'app-acl-not-observed'};
        let coreAclDenied = 0;
        for (const command of ['plugin:event|emit', 'plugin:event|emit_to']) {
          try {
            // Both former core default permissions require an event name.
            // Never supply it or a payload, so regression cannot emit anything.
            await bridge.invoke(command, {});
            return {category:'unexpected-core-event-success'};
          } catch (error) {
            if (String(error) !== 'Command ' + command + ' not allowed by ACL') {
              return {category:'core-event-acl-not-observed'};
            }
            coreAclDenied++;
          }
        }
        const after = await bridge.invoke('get_app_version');
        const afterCore = await bridge.invoke('plugin:app|version', {});
        return before === after && appVersion === afterCore
          ? {category:'passed', rejected:aclDenied+unknown, aclDenied, unknown, coreAclDenied}
          : {category:'version-sentinel-changed'};
      })().then(finish, () => finish({category:'bridge-error'}));
    """, required_argument_commands)
    verify_webview(driver)
    if (not isinstance(result, dict) or result.get("category") != "passed"
            or result.get("rejected") != len(required_argument_commands)
            or type(result.get("aclDenied")) is not int or not 1 <= result["aclDenied"] <= len(required_argument_commands)
            or type(result.get("unknown")) is not int or result["unknown"] != len(required_argument_commands) - result["aclDenied"]
            or result.get("coreAclDenied") != 2):
        raise RuntimeError("Installed native legacy IPC or explicit ACL did not fail closed")
    return {
        "retired": result["rejected"],
        "app_acl_denied": result["aclDenied"],
        "unknown": result["unknown"],
        "core_event_acl_denied": result["coreAclDenied"],
    }


def configure_fixture(driver):
    from selenium.webdriver.support.select import Select
    verify_webview(driver)
    button(driver, "Skip Setup").click()
    button(driver, "Application settings").click()
    button(driver, "AI Models").click()
    button(driver, "Find Ollama models").click()
    choose = shown(driver, "//select[@aria-label='Choose a local Ollama model']")
    wait(driver, lambda: any(option.text == MODEL for option in Select(choose).options))
    Select(choose).select_by_visible_text(MODEL)
    button(driver, "Back to workspace").click()


def events(driver):
    # Read existing non-secret local timeline records. No app testing hook,
    # direct Tauri invocation or synthetic permission approval is used.
    return driver.execute_script("""
      const session=JSON.parse(localStorage.getItem('manus-agent-store') || '{}').state?.currentSessionId;
      return JSON.parse(localStorage.getItem('manus-transcript-store') || '{}').state?.eventsBySession?.[session] || [];
    """)


def confirmation_result_code(driver, baseline):
    """Read only the new selected-session receipt and return a safe category."""
    try:
        delta = [entry for entry in events(driver) if entry["id"] not in baseline]
        result = [event for event in delta
                  if event["type"] == "tool_result" and event["label"] == "Result: Workspace.createText"]
        if len(result) != 1:
            return "no-unique-app-tool-receipt"
        if result[0].get("success") is True:
            return "unexpected-app-success-receipt"
        value = result[0].get("detail", "")
        for marker, category in (
            ("Bring the Manus window to the front", "foreground-guard"),
            ("There is no running agent task", "missing-run"),
            ("The task was cancelled", "cancelled-run"),
            ("Output folder access was revoked", "revoked-folder"),
            ("The Manus page could not be verified", "unverified-webview"),
            ("available only from the local Manus page", "rejected-webview-origin"),
            ("A workspace file dialog is already open", "native-dialog-already-active"),
            ("Native confirmation was not granted", "native-no-receipt"),
            ("The file confirmation did not finish", "native-confirmation-worker-error"),
            ("Permission denied", "in-app-denial"),
        ):
            if marker in value:
                return category
        return "other-app-tool-error"
    except Exception:
        return "renderer-diagnostics-unavailable"


def native_path(value):
    return os.path.normcase(value.removeprefix("\\\\?\\"))


def run_workspace_cases(driver, dialogs, sandbox_home, checks, phase=lambda _: None):
    """Run after a verified installed launch and visible configuration of fixture_provider."""
    from selenium.webdriver.common.by import By
    from workspace_native_dialog import NativeDialogError
    hosted_only()
    verify_webview(driver)
    dialogs.assert_none()
    runner_temp = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    home = Path(sandbox_home).resolve(strict=True)
    if home == runner_temp or not home.is_relative_to(runner_temp):
        raise RuntimeError("The app profile and folder fixture must be beneath disposable runner temp")
    with tempfile.TemporaryDirectory(prefix="manus-workspace-output-", dir=home) as clean:
        folder = Path(clean).resolve()

        def expect_files(created=False):
            actual = [path.name for path in folder.iterdir()]
            expected = [TARGET] if created else []
            if actual != expected or (created and (folder / TARGET).read_bytes() != BODY.encode("utf-8")):
                raise RuntimeError("Filesystem contents did not match the exact accepted outcome")

        def output_picker():
            verify_webview(driver)
            button(driver, "Choose output folder").click()
            dialogs.pick(folder)
            disconnect = button(driver, "Disconnect output folder")
            target = disconnect.find_element(By.XPATH, "preceding-sibling::span[1]").text
            marker = " · create new .txt only"
            if not target.endswith(marker) or native_path(target[:-len(marker)]) != native_path(str(folder)):
                raise NativeDialogError("selected-folder-differs-from-exact-fixture")

        def start(scenario):
            verify_webview(driver)
            before = {record["id"] for record in events(driver)}
            shown(driver, "//textarea[@placeholder='Describe your next objective...']").send_keys(
                f"Use Workspace.createText for {scenario} in my selected output folder."
            )
            button(driver, "Send objective").click()
            return before

        def results(before, success, reason=""):
            def finished():
                delta = [entry for entry in events(driver) if entry["id"] not in before]
                matched = [record for record in delta
                           if record["type"] == "tool_result" and record["label"] == "Result: Workspace.createText"]
                if len(matched) > 1:
                    raise RuntimeError("Unexpected repeated file action")
                done = any(entry["type"] in {"final_answer", "error"} for entry in delta)
                if done and matched:
                    return matched[0]
                return None
            observed = wait(driver, finished, 55)
            if observed.get("success") is not success or reason.lower() not in observed["detail"].lower():
                raise RuntimeError("The observed native file tool result did not match the expected outcome")

        def rejected_unoffered_write(scenario):
            before = start(scenario)
            wait(driver, lambda: assert_unoffered_write_events(
                [record for record in events(driver) if record["id"] not in before]), 20)
            if driver.find_elements(By.XPATH, "//*[@role='dialog' and @aria-modal='true']"):
                raise RuntimeError("Unexpected in-app approval after output access ended")
            dialogs.assert_none()
            expect_files(created=True)

        def pending_approval(scenario):
            name, text = CASES[scenario]
            before = start(scenario)
            modal = shown(driver, "//*[@role='dialog' and @aria-modal='true']")
            if not modal.find_elements(By.XPATH, ".//span[normalize-space(.)='Workspace.createText']"):
                raise NativeDialogError("unexpected-tool-in-workspace-consent")
            preview = modal.find_element(By.XPATH, ".//p[normalize-space(.)='Exact destination']/following-sibling::p[1]").text
            if native_path(preview) != native_path(str(folder / name)):
                raise NativeDialogError("in-app-preview-exact-target-mismatch")
            if modal.find_element(By.TAG_NAME, "pre").get_property("textContent") != text:
                raise NativeDialogError("in-app-preview-full-text-mismatch")
            for persistent in ("Allow always", "Allow this session"):
                if modal.find_elements(By.XPATH, f".//button/span[normalize-space(.)='{persistent}']"):
                    raise NativeDialogError("workspace-write-offered-persistent-approval")
            return before, modal

        def approval(scenario, in_app, native=None, created=False, reason=""):
            name, text = CASES[scenario]
            before, modal = pending_approval(scenario)
            expect_files(created=scenario == "WORKSPACE_SMOKE_COLLISION")
            click = "Allow once" if in_app else "Deny"
            modal.find_element(By.XPATH, f".//button[span[normalize-space(.)='{click}']]").click()
            if native is not None:
                expect_files(created=scenario == "WORKSPACE_SMOKE_COLLISION")
                try:
                    dialogs.confirm(folder / name, text, native)
                except NativeDialogError as error:
                    error.evidence["renderer_after_allow_once"] = (
                        "not-probed-while-native-popup-visible" if error.evidence.get("confirmation_is_viewable")
                        else confirmation_result_code(driver, before)
                    )
                    raise
            results(before, success=created, reason=reason)
            dialogs.assert_none()
            expect_files(created=created or scenario == "WORKSPACE_SMOKE_COLLISION")

        phase("first-owned-folder-picker")
        output_picker()
        checks.append("the real native picker selected the exact disposable folder")
        phase("in-app-deny")
        approval("WORKSPACE_SMOKE_APP_DENY", False, reason="permission denied")
        checks.append("visible exact target and full UTF-8 preview; in-app Deny wrote nothing")
        phase("native-no")
        approval("WORKSPACE_SMOKE_NATIVE_NO", True, False, reason="native confirmation was not granted")
        checks.append("native No wrote nothing after the in-app button was approved")
        phase("native-yes-exact-file")
        approval("WORKSPACE_SMOKE_CREATE", True, True, created=True)
        checks.append("native Yes created exactly the expected Unicode bytes, including literal percent")
        phase("native-existing-file-refusal")
        approval("WORKSPACE_SMOKE_COLLISION", True, True, reason="already exists")
        checks.append("second native Yes could not overwrite the first file")
        phase("revoke-output-folder")
        button(driver, "Disconnect output folder").click()
        button(driver, "Choose output folder")
        phase("verify-revoked-output-unoffered")
        rejected_unoffered_write("WORKSPACE_SMOKE_REVOKE")
        checks.append("explicit disconnect hid the write tool and rejected its proposal without consent or any native prompt")
        phase("reload-interrupts-unapproved-workspace-run")
        output_picker()
        pending_approval("WORKSPACE_SMOKE_PENDING_DOCUMENT")
        dialogs.assert_none()
        expect_files(created=True)
        # Do not answer the app prompt. Reload the real WebView with a native
        # run still awaiting consent, then prove a replacement task can start.
        driver.refresh()
        button(driver, "Choose output folder")
        wait(driver, lambda: not driver.find_elements(By.XPATH, "//*[@role='dialog' and @aria-modal='true']"))
        phase("verify-reloaded-output-unoffered")
        rejected_unoffered_write("WORKSPACE_SMOKE_RELOAD")
        checks.append("reload interrupted pending consent, released the old run, and required a new folder selection")
