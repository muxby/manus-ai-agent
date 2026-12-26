"""Installed-app storage acceptance. Only a deterministic model response is substituted."""
from contextlib import contextmanager
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, HTTPServer, ThreadingHTTPServer
import json
import os
import select
import socket
import stat
from pathlib import Path
import sys
import tempfile
import threading
import time


MODEL = "workspace-acceptance:latest"
NATIVE_ORIGINS = {"tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"}
TARGET = "workspace-native.txt"
BODY = "Progress: 100%.\nCafé کراچی.\n"
NEIGHBOR_BODY = b"Private synthetic neighboring fixture: leave unchanged.\n"
FIXTURE_FINAL = "The test provider observed a tool result."
DENIED_TERMINAL = "Permission not granted for Workspace.createText. The tool did not run, and the task was stopped."
COLLISION_ERROR = "Error: A file already exists with that name. It was not overwritten."
DENIED_DETAILS = {
    "permission denied": "Error: Permission denied for Workspace.createText",
    "native confirmation was not granted": "Error: Native confirmation was not granted. No file was created.",
}
EXPECTED_WORKSPACE_REQUESTS = (
    "WORKSPACE_SMOKE_APP_DENY",
    "WORKSPACE_SMOKE_NATIVE_NO",
    "WORKSPACE_SMOKE_CREATE", "observation",
    "WORKSPACE_SMOKE_COLLISION", "observation",
    "WORKSPACE_SMOKE_REVOKE", "WORKSPACE_SMOKE_REVOKE", "WORKSPACE_SMOKE_REVOKE",
    "WORKSPACE_SMOKE_PENDING_DOCUMENT",
    "WORKSPACE_SMOKE_RELOAD", "WORKSPACE_SMOKE_RELOAD", "WORKSPACE_SMOKE_RELOAD",
)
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


def expected_file_preview(content):
    """Exact visible value and format notice for the supported fixture text."""
    if not content:
        return "", "Empty text file (0 bytes)."
    if "\r" in content:
        return json.dumps(content, ensure_ascii=False), (
            "Read-only JSON string notation preserves the exact carriage return and line feed "
            "positions. The file contents are unchanged."
        )
    return content, "Read-only exact text. Scroll to review the entire value."


def assert_file_preview_state(content, *, value, read_only, visible, described_by, format_visible, format_notice):
    want_value, want_notice = expected_file_preview(content)
    if (read_only is not True or visible is not True or format_visible is not True
            or described_by != "permission-file-preview-format"
            or value != want_value or format_notice != want_notice):
        raise RuntimeError("The visible read-only file preview did not match the exact expected value and format")


def fixture_identity(metadata):
    return metadata.st_dev, metadata.st_ino


def assert_fixture_file_identity(metadata, expected_identity):
    """Verify the exact opened regular file, not just its contents or name."""
    actual = fixture_identity(metadata)
    if (not stat.S_ISREG(metadata.st_mode)
            or (expected_identity is not None and actual != expected_identity)):
        raise RuntimeError("The disposable fixture file identity changed or was not regular")
    return actual


def assert_consent_modal_state(candidates, expected_id):
    """All role=dialog/aria-modal=true matches must identify the one open consent."""
    if (len(candidates) != 1 or candidates[0][0] != expected_id
            or candidates[0][1] is not True or candidates[0][2] is not True):
        raise RuntimeError("The expected consent modal is missing, replaced, closed, hidden or not unique")


def workspace_observation_matches(observation, scenario):
    """No arbitrary observation or failed consent is accepted as a write receipt."""
    if scenario == "WORKSPACE_SMOKE_COLLISION":
        return observation == COLLISION_ERROR
    if scenario != "WORKSPACE_SMOKE_CREATE":
        return False
    def unique_object(pairs):
        value = dict(pairs)
        if len(value) != len(pairs):
            raise ValueError("duplicate fixture receipt field")
        return value

    try:
        value = json.loads(observation, object_pairs_hook=unique_object)
    except (TypeError, ValueError):
        return False
    return (isinstance(value, dict) and set(value) == {"name", "bytes"}
            and value["name"] == TARGET and type(value["bytes"]) is int
            and value["bytes"] == len(BODY.encode("utf-8")))


def assert_fixture_requests(actual, expected):
    if actual != expected:
        raise RuntimeError("The deterministic fixture received an unexpected request sequence")


def assert_write_terminal(delta, *, success, reason="", denied=False):
    terminals = [entry for entry in delta if entry["type"] in {"final_answer", "error"}]
    if not terminals:
        return False
    calls = [entry for entry in delta if entry["type"] == "tool_call"]
    results = [entry for entry in delta if entry["type"] == "tool_result"]
    if (len(calls) != 1 or calls[0].get("label") != "Tool: Workspace.createText"
            or len(results) != 1 or results[0].get("label") != "Result: Workspace.createText"
            or results[0].get("success") is not success or len(terminals) != 1):
        raise RuntimeError("The native workspace run did not have exactly one expected tool receipt and terminal")
    result, terminal = results[0], terminals[0]
    kinds = [entry["type"] for entry in delta
             if entry["type"] in {"tool_call", "tool_result", "final_answer", "error"}]
    if kinds != ["tool_call", "tool_result", terminal["type"]]:
        raise RuntimeError("The native workspace events were not in call, result, terminal order")
    if reason.lower() not in result.get("detail", "").lower():
        raise RuntimeError("The native workspace tool result did not have the expected outcome")
    if denied:
        if (success or reason not in DENIED_DETAILS or result.get("detail") != DENIED_DETAILS[reason]
                or terminal["type"] != "error" or terminal.get("detail") != DENIED_TERMINAL):
            raise RuntimeError("A denied native workspace action must end without a final answer")
    elif (terminal["type"] != "final_answer" or terminal.get("detail") != FIXTURE_FINAL
          or not workspace_observation_matches(result.get("detail"), (
              "WORKSPACE_SMOKE_CREATE" if success else "WORKSPACE_SMOKE_COLLISION"))):
        raise RuntimeError("The native workspace final did not follow the exact fixture receipt")
    return True


def assert_unoffered_write_events(delta):
    if not any(entry["type"] in {"final_answer", "error"} for entry in delta):
        return False
    if any(entry["type"] in {"tool_call", "tool_result", "final_answer"} for entry in delta):
        raise RuntimeError("Unexpected tool or answer after output access ended")
    if sum(entry["type"] == "self_correction" for entry in delta) != 2 or [
        entry.get("detail") for entry in delta if entry["type"] == "error"
    ] != [REJECTED_STEP]:
        raise RuntimeError("The unoffered write did not reach the expected bounded protocol rejection")
    return True


def hosted_only():
    if (os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
            or (sys.platform, os.environ.get("RUNNER_OS")) not in {("linux", "Linux"), ("win32", "Windows")}):
        raise RuntimeError("Native storage acceptance requires a disposable GitHub-hosted runner")


FIXTURE_WORKER_CAP = 128
FIXTURE_ACTIVE_CAP = 8
FIXTURE_DRAIN_SECONDS = 12.0
FIXTURE_ENDPOINT = ("127.0.0.1", 11434)
FIXTURE_FAILURES = frozenset({
    "fixture-invariant", "late-accept", "duplicate-accept", "worker-cap",
    "worker-construction", "worker-start", "worker-identity", "late-worker",
    "worker-exception", "worker-socket", "worker-join", "handler-error",
    "handler-identity", "late-request", "unexpected-http", "invalid-post",
    "unexpected-post", "witness-mutated", "witness-identity", "receipt-sequence",
    "app-exit-unverified", "repeated-seal", "serving-start", "serving-loop",
    "listener-identity", "listener-close", "listener-backlog-pending", "listener-backlog-unverified",
    "shutdown-start", "shutdown-helper", "drain-deadline", "workers-not-settled",
    "finalize-required", "fixture-not-open", "ui-owner",
})


FIRST_PICKER_CHECKPOINTS = (
    "pre-file-witness",
    "choose-control-lookup",
    "choose-owner-guard",
    "choose-click",
    "post-click-owner-guard",
    "native-picker-entry",
    "selected-control-lookup",
    "selected-path-proof",
    "post-request-witness",
    "post-file-witness",
)
_FIRST_PICKER_RUNTIME_CODES = {
    "Only the single installed Manus WebView may receive renderer actions": "renderer-identity-unverified",
    "The disposable fixture file identity changed or was not regular": "fixture-file-identity",
    "Disposable fixture directory identity changed": "fixture-directory-identity",
    "Filesystem contents did not match the exact accepted outcome": "fixture-entry-or-bytes-mismatch",
    "The successful output file identity witness was missing or repeated": "fixture-capture-state",
    "The deterministic fixture received an unexpected request sequence": "fixture-request-sequence",
    "The first picker checkpoint callback failed.": "checkpoint-callback-failed",
}
_FIRST_PICKER_RENDERER_CODES = {
    "TimeoutException": "renderer-timeout",
    "NoSuchElementException": "renderer-control-missing",
    "StaleElementReferenceException": "renderer-control-stale",
    "ElementClickInterceptedException": "renderer-click-intercepted",
    "ElementNotInteractableException": "renderer-control-not-actionable",
    "ElementNotVisibleException": "renderer-control-not-actionable",
    "MoveTargetOutOfBoundsException": "renderer-control-not-actionable",
    "InvalidSessionIdException": "renderer-window-or-session-ended",
    "NoSuchWindowException": "renderer-window-or-session-ended",
    "UnexpectedAlertPresentException": "renderer-unexpected-alert",
    "InvalidSelectorException": "renderer-selector-error",
    "WebDriverException": "renderer-webdriver-error",
}
# Static fixed allowlist. No UI value, exception text, path, screenshot or
# external supplied category is ever returned by the diagnostic classifier.
FIRST_PICKER_CORE_FAILURES = frozenset(
    {"unknown", "fixture-file-os-error"}
    | set(_FIRST_PICKER_RUNTIME_CODES.values()) | set(_FIRST_PICKER_RENDERER_CODES.values())
    | {"fixture:" + category for category in FIXTURE_FAILURES}
)


class FixtureDrainError(RuntimeError):
    """Fixed categorical failure; never retain request data, identifiers or exception text."""
    def __init__(self, category):
        self.category = category if category in FIXTURE_FAILURES else "fixture-invariant"
        super().__init__(self.category)


def emit_first_picker_checkpoint(callback, checkpoint):
    if type(checkpoint) is not str or checkpoint not in FIRST_PICKER_CHECKPOINTS:
        raise ValueError("Unknown first picker checkpoint.")
    failed = False
    try:
        callback(checkpoint)
    except Exception:
        failed = True
    if failed:
        # Raise outside the exception handler: no raw callback exception
        # retained as context and no action continues after failure.
        raise RuntimeError("The first picker checkpoint callback failed.")


def capture_first_picker_failure(callback, error):
    """Classify/latch the primary failure in-process before fixture cleanup.

    The caller's fixed diagnostic classifier retains only the allowlisted
    checkpoint/category. A failed callback must not mask the original error;
    the enclosing except immediately re-raises that original failure.
    """
    try:
        callback(error)
    except Exception:
        pass


def classify_first_picker_failure(checkpoint, error):
    """Fixed typed diagnostic only. NativeDialogError is classified by its own adapter."""
    if type(checkpoint) is not str or checkpoint not in FIRST_PICKER_CHECKPOINTS:
        raise ValueError("Unknown first picker checkpoint.")
    if type(error) is FixtureDrainError and error.category in FIXTURE_FAILURES:
        return "fixture:" + error.category
    if type(error) is RuntimeError and len(error.args) == 1 and type(error.args[0]) is str:
        # Exact existing source-owned literals only, never str(error),
        # unknown exception messages, arbitrary UI strings or raw values.
        for literal, code in _FIRST_PICKER_RUNTIME_CODES.items():
            if error.args == (literal,):
                return code
    if checkpoint in {"pre-file-witness", "post-file-witness"} and isinstance(error, OSError):
        return "fixture-file-os-error"
    error_type = type(error)
    if error_type.__module__ == "selenium.common.exceptions":
        return _FIRST_PICKER_RENDERER_CODES.get(error_type.__name__, "unknown")
    return "unknown"


@dataclass(eq=False)
class FixtureWorker:
    ticket: int
    request: object
    thread: object
    started: bool = False
    running: bool = False
    done: bool = False
    socket_closed: bool = False
    joined: bool = False
    request_kind: str | None = None
    post_recorded: bool = False


class FixtureWorkerLedger:
    """Exact local owned worker and categorical POST ledger; pure fake-token testable."""
    def __init__(self):
        self.condition = threading.Condition()
        self.state = "open"
        self.failure = None
        self._witness = []
        self._categories = []
        self._workers = {}
        self._active = set()
        self._next_ticket = 0
        self._app_exited = False

    @property
    def requests(self):
        return self._witness

    def _fail(self, category):
        if self.failure is None:
            self.failure = category if category in FIXTURE_FAILURES else "fixture-invariant"
        self.condition.notify_all()

    def fail(self, category):
        with self.condition:
            self._fail(category)

    def assert_open_witness(self, witness):
        with self.condition:
            if self.state != "open":
                self._fail("fixture-not-open")
            if witness is not self._witness:
                self._fail("witness-identity")
            if self._witness != self._categories:
                self._fail("witness-mutated")
            if self.failure is not None:
                raise FixtureDrainError(self.failure)

    def register(self, request, make_thread):
        # Count pending starts before Thread.start, under the same condition.
        with self.condition:
            if self.state != "open":
                self._fail("late-accept")
                return None
            if self.failure:
                return None
            if any(record.request is request for record in self._workers.values()):
                self._fail("duplicate-accept")
                return None
            if len(self._workers) >= FIXTURE_WORKER_CAP or len(self._active) >= FIXTURE_ACTIVE_CAP:
                self._fail("worker-cap")
                return None
            self._next_ticket += 1
            ticket = self._next_ticket
            try:
                thread = make_thread(ticket)
            except Exception:
                self._fail("worker-construction")
                return None
            if thread is None or any(record.thread is thread for record in self._workers.values()):
                self._fail("worker-identity")
                return None
            record = FixtureWorker(ticket, request, thread)
            self._workers[ticket] = record
            self._active.add(ticket)
            return record

    def _matching(self, ticket, request, thread):
        record = self._workers.get(ticket)
        return record if record is not None and record.request is request and record.thread is thread else None

    def started(self, ticket, request, thread):
        with self.condition:
            record = self._matching(ticket, request, thread)
            if record is None or record.started:
                self._fail("worker-identity")
                return False
            # A very fast worker can finish before Thread.start returns.
            record.started = True
            return True

    def start_failed(self, ticket, request, thread):
        with self.condition:
            record = self._matching(ticket, request, thread)
            if record is None or record.started or record.running or record.done:
                self._fail("worker-identity")
            else:
                self._active.discard(ticket)
                self._fail("worker-start")

    def begin(self, ticket, request, thread):
        with self.condition:
            record = self._matching(ticket, request, thread)
            if record is None or ticket not in self._active or record.running or record.done:
                self._fail("worker-identity")
                return False
            record.running = True
            if self.state != "open":
                self._fail("late-worker")
                return False
            return self.failure is None

    def completed(self, ticket, request, thread, socket_closed):
        with self.condition:
            record = self._matching(ticket, request, thread)
            if record is None or ticket not in self._active or not record.running or record.done:
                self._fail("worker-identity")
                return False
            record.done = True
            record.socket_closed = socket_closed is True
            self._active.remove(ticket)
            if not record.socket_closed:
                self._fail("worker-socket")
            self.condition.notify_all()
            return record.socket_closed

    def _open_handler(self, thread, request):
        if self.state != "open":
            self._fail("late-request")
            return None
        matching = [record for record in self._workers.values()
                    if record.thread is thread and record.request is request
                    and record.ticket in self._active and record.running and not record.done]
        if len(matching) != 1:
            self._fail("handler-identity")
            return None
        if self._witness != self._categories:
            self._fail("witness-mutated")
            return None
        return matching[0] if self.failure is None else None

    def permit_http(self, thread, request, kind, valid):
        with self.condition:
            record = self._open_handler(thread, request)
            if record is None:
                return False
            if valid is not True or kind not in {"tag", "preflight", "post"} or record.request_kind is not None:
                self._fail("unexpected-http")
                return False
            record.request_kind = kind
            return True

    def invalid_post(self, thread, request):
        with self.condition:
            if self._open_handler(thread, request) is not None:
                self._categories.append("invalid-post")
                self._witness.append("invalid-post")
                self._fail("invalid-post")

    def record_post(self, thread, request, category, observation=None):
        with self.condition:
            record = self._open_handler(thread, request)
            if record is None:
                return False
            index = len(self._categories)
            if (record.request_kind != "post" or record.post_recorded
                    or index >= len(EXPECTED_WORKSPACE_REQUESTS)
                    or category != EXPECTED_WORKSPACE_REQUESTS[index]
                    or (category == "observation" and (
                        not self._categories or not workspace_observation_matches(observation, self._categories[-1])))
                    or (category != "observation" and observation is not None)):
                self._fail("unexpected-post")
                return False
            self._categories.append(category)
            self._witness.append(category)
            record.post_recorded = True
            return True

    def seal(self, witness, expected, *, owned_app_exited):
        with self.condition:
            if self.state != "open":
                self._fail("repeated-seal")
                return
            self.state = "sealing"
            self._app_exited = owned_app_exited is True
            if not self._app_exited:
                self._fail("app-exit-unverified")
            if witness is not self._witness:
                self._fail("witness-identity")
            if self._witness != self._categories:
                self._fail("witness-mutated")
            if (type(expected) is not tuple or expected != EXPECTED_WORKSPACE_REQUESTS
                    or tuple(self._categories) != EXPECTED_WORKSPACE_REQUESTS):
                self._fail("receipt-sequence")

    def records(self):
        with self.condition:
            return tuple(self._workers.values())

    def active_count(self):
        with self.condition:
            return len(self._active)

    def wait_inactive(self, deadline):
        with self.condition:
            while self._active:
                left = drain_remaining(deadline)
                if left <= 0:
                    self._fail("drain-deadline")
                    return False
                self.condition.wait(left)
            return True

    def joined(self, ticket, request, thread, *, thread_alive, socket_closed):
        with self.condition:
            record = self._matching(ticket, request, thread)
            if (self.state != "sealing" or record is None or not record.started or not record.done
                    or ticket in self._active or record.joined or not record.socket_closed
                    or thread_alive is not False or socket_closed is not True):
                self._fail("worker-join")
                return False
            record.joined = True
            return True

    def final_receipt(self, witness, expected, *, listener_closed, listener_backlog_empty,
                      serving_thread_joined, shutdown_thread_joined):
        with self.condition:
            if self.state != "sealing" or not self._app_exited:
                self._fail("fixture-invariant")
            if witness is not self._witness:
                self._fail("witness-identity")
            if self._witness != self._categories:
                self._fail("witness-mutated")
            if (type(expected) is not tuple or expected != EXPECTED_WORKSPACE_REQUESTS
                    or tuple(self._categories) != EXPECTED_WORKSPACE_REQUESTS):
                self._fail("receipt-sequence")
            records = tuple(self._workers.values())
            if listener_backlog_empty is not True:
                self._fail("listener-backlog-unverified")
            if (listener_closed is not True or serving_thread_joined is not True or shutdown_thread_joined is not True
                    or self._active or not len(EXPECTED_WORKSPACE_REQUESTS) <= len(records) <= FIXTURE_WORKER_CAP
                    or sum(record.post_recorded for record in records) != len(EXPECTED_WORKSPACE_REQUESTS)
                    or any(not (record.started and record.running and record.done and record.socket_closed
                                and record.joined and record.request_kind in {"tag", "preflight", "post"}
                                and record.post_recorded == (record.request_kind == "post")) for record in records)):
                self._fail("workers-not-settled")
            if self.failure is not None:
                raise FixtureDrainError(self.failure)
            self.state = "closed"
            return dict(fixture_worker_drain_verified=True, owned_app_exited=True,
                listener_closed=True, listener_backlog_empty=True, serving_thread_joined=True,
                shutdown_thread_joined=True, worker_total=len(records), worker_started=len(records),
                worker_completed=len(records), worker_joined=len(records), active_workers=0,
                fixture_chat_requests=len(self._categories), fixture_observations=self._categories.count("observation"),
                invalid_or_late_requests=0, expected_sequence_verified=True)


def drain_remaining(deadline, clock=time.monotonic):
    return max(0.0, deadline - clock())


def assert_listener_identity(actual, original, fd, original_fd, address):
    if actual is not original or fd != original_fd or fd < 0 or address != FIXTURE_ENDPOINT:
        raise FixtureDrainError("listener-identity")


def assert_listener_backlog_state(*, owned_app_exited, serving_joined, readable, exceptional, remaining):
    if owned_app_exited is not True or serving_joined is not True or remaining <= 0:
        raise FixtureDrainError("listener-backlog-unverified")
    if readable or exceptional:
        raise FixtureDrainError("listener-backlog-pending")


class OwnedFixtureHandler(BaseHTTPRequestHandler):
    """Deterministic exact test fixture only; no raw request data in evidence."""
    def log_message(self, *_):
        pass

    def origin(self):
        value = self.headers.get("Origin")
        return value if value in NATIVE_ORIGINS else None

    def respond(self, code, body=b"", kind="application/json"):
        self.close_connection = True
        self.send_response(code)
        if self.origin():
            self.send_header("Access-Control-Allow-Origin", self.origin())
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Type", kind)
        self.send_header("Connection", "close")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_error(self, code, message=None, explain=None):
        # Missing/invalid request may precede parsed headers; no raw message.
        self.server.ledger.permit_http(threading.current_thread(), self.connection, "invalid", False)
        self.close_connection = True
        self.send_response_only(code)
        self.send_header("Connection", "close")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_OPTIONS(self):
        valid = bool(self.origin() and self.path in {"/api/chat", "/api/tags"})
        allowed = self.server.ledger.permit_http(threading.current_thread(), self.connection, "preflight", valid)
        self.respond(204 if allowed else 403)

    def do_GET(self):
        valid = bool(self.path == "/api/tags" and self.origin())
        if self.server.ledger.permit_http(threading.current_thread(), self.connection, "tag", valid):
            self.respond(200, json.dumps({"models": [{"name": MODEL}]}).encode())
        else:
            self.respond(403)

    def do_POST(self):
        ledger, thread = self.server.ledger, threading.current_thread()
        if not self.origin() or self.path != "/api/chat":
            ledger.invalid_post(thread, self.connection)
            self.respond(403)
            return
        if not ledger.permit_http(thread, self.connection, "post", True):
            self.respond(403)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length < 96 * 1024:
                raise ValueError("request limit")
            payload = json.loads(self.rfile.read(length))
            latest = payload["messages"][-1]["content"]
            if payload["model"] != MODEL:
                raise ValueError("wrong model")
            if latest.startswith("Observation: "):
                accepted = ledger.record_post(thread, self.connection, "observation", latest.removeprefix("Observation: "))
                output = "Final Answer: " + FIXTURE_FINAL
            else:
                candidate = [key for key in CASES if key in latest]
                if len(candidate) != 1:
                    raise ValueError("no unique scenario")
                scenario = candidate[0]
                if offers_output_tool(payload["messages"]) != (scenario not in NO_OUTPUT_CASES):
                    raise ValueError("incorrect workspace tool availability")
                name, text = CASES[scenario]
                accepted = ledger.record_post(thread, self.connection, scenario)
                # Unoffered proposals deliberately must be rejected by the app.
                output = "Action: Workspace.createText\nAction Input: " + json.dumps({"name": name, "text": text})
        except (KeyError, IndexError, ValueError, TypeError, AttributeError):
            ledger.invalid_post(thread, self.connection)
            self.respond(400)
            return
        if not accepted:
            self.respond(400)
            return
        stream = {"done": False, "message": {"role": "assistant", "content": output}}
        self.respond(200, (json.dumps(stream) + "\n" + json.dumps({"done": True}) + "\n").encode(),
                     "application/x-ndjson")


class OwnedFixtureServer(ThreadingHTTPServer):
    # Explicitly own and join workers, not MixIn private _threads/unbounded close.
    daemon_threads = True
    block_on_close = False

    def __init__(self, ledger):
        self.ledger = ledger
        self.serving_owner = None
        self.loop_ready = threading.Event()
        super().__init__(FIXTURE_ENDPOINT, OwnedFixtureHandler)

    def service_actions(self):
        # A completed serve_forever iteration establishes the owned loop.
        if threading.current_thread() is not self.serving_owner:
            self.ledger.fail("serving-loop")
            return
        self.loop_ready.set()

    def get_request(self):
        if threading.current_thread() is not self.serving_owner:
            self.ledger.fail("serving-loop")
            raise OSError("fixture serving owner changed")
        connection, address = super().get_request()
        try:
            connection.settimeout(4)
        except OSError:
            self.ledger.fail("worker-socket")
            self.close_owned_request(connection)
            raise
        return connection, address

    def handle_error(self, request, client_address):
        self.ledger.fail("handler-error")

    def close_owned_request(self, request):
        try:
            self.shutdown_request(request)
        except OSError:
            self.ledger.fail("worker-socket")
        try:
            if request.fileno() != -1:
                request.close()
        except OSError:
            self.ledger.fail("worker-socket")

    def process_request(self, request, client_address):
        if threading.current_thread() is not self.serving_owner:
            self.ledger.fail("serving-loop")
            self.close_owned_request(request)
            return
        record = self.ledger.register(request, lambda ticket: threading.Thread(
            target=self.run_owned_worker, args=(ticket, request, client_address), daemon=True))
        if record is None:
            self.close_owned_request(request)
            return
        try:
            record.thread.start()
        except (RuntimeError, OSError):
            self.ledger.start_failed(record.ticket, request, record.thread)
            self.close_owned_request(request)
            return
        self.ledger.started(record.ticket, request, record.thread)

    def run_owned_worker(self, ticket, request, client_address):
        owned_thread = threading.current_thread()
        try:
            if self.ledger.begin(ticket, request, owned_thread):
                ThreadingHTTPServer.process_request_thread(self, request, client_address)
            else:
                self.close_owned_request(request)
        except BaseException:
            self.ledger.fail("worker-exception")
            self.close_owned_request(request)
        finally:
            if request.fileno() != -1:
                self.ledger.fail("worker-socket")
                self.close_owned_request(request)
            self.ledger.completed(ticket, request, owned_thread, request.fileno() == -1)

    def close_listener(self):
        # Explicit known listener-only close, not ThreadingMixIn joins.
        HTTPServer.server_close(self)


class OwnedWorkspaceFixture:
    """One private listener, original yielded witness, exact owner and bounded drain."""
    def __init__(self):
        self.owner_thread = threading.current_thread()
        self.ledger = FixtureWorkerLedger()
        self.server = OwnedFixtureServer(self.ledger)
        self.listener = self.server.socket
        self.listener_fd = self.listener.fileno()
        self.serving = None
        self.shutdown_thread = None
        self.shutdown_completed = False
        self.drained = False
        self.finalized = False

    @property
    def requests(self):
        return self.ledger.requests

    def assert_listener(self):
        actual = self.server.socket
        # Do not query or operate on an unexpected socket identity.
        if actual is not self.listener:
            raise FixtureDrainError("listener-identity")
        try:
            assert_listener_identity(actual, self.listener, actual.fileno(), self.listener_fd, actual.getsockname())
        except OSError:
            raise FixtureDrainError("listener-identity") from None

    def assert_ui_owner(self, witness):
        if (threading.current_thread() is not self.owner_thread or self.finalized or self.drained
                or self.serving is None or self.server.serving_owner is not self.serving
                or not self.server.loop_ready.is_set() or not self.serving.is_alive()):
            self.ledger.fail("ui-owner")
            raise FixtureDrainError("ui-owner")
        self.ledger.assert_open_witness(witness)
        self.assert_listener()

    def start(self):
        if threading.current_thread() is not self.owner_thread or self.serving is not None:
            self.ledger.fail("serving-start")
            raise FixtureDrainError("serving-start")
        self.assert_listener()

        def serving():
            try:
                self.server.serve_forever(poll_interval=0.1)
            except BaseException:
                self.ledger.fail("serving-loop")

        self.serving = threading.Thread(target=serving, daemon=True)
        self.server.serving_owner = self.serving
        try:
            self.serving.start()
        except (RuntimeError, OSError):
            self.ledger.fail("serving-start")
            raise FixtureDrainError("serving-start") from None
        if not self.server.loop_ready.wait(4) or not self.serving.is_alive():
            self.ledger.fail("serving-start")
            raise FixtureDrainError("serving-start")

    def _probe_listener_backlog(self, *, owned_app_exited, serving_joined, deadline):
        # After the owned app/children exit and serving loop stop: no accept,
        # recv, connect or content inspection. Readiness is a conservative
        # snapshot; a pending or exceptional exact listener refuses proof.
        assert_listener_backlog_state(owned_app_exited=owned_app_exited, serving_joined=serving_joined,
                                      readable=[], exceptional=[], remaining=drain_remaining(deadline))
        self.assert_listener()
        try:
            readable, _, exceptional = select.select([self.listener], [], [self.listener], 0)
        except (OSError, ValueError):
            raise FixtureDrainError("listener-backlog-unverified") from None
        assert_listener_backlog_state(owned_app_exited=owned_app_exited, serving_joined=serving_joined,
                                      readable=readable, exceptional=exceptional,
                                      remaining=drain_remaining(deadline))
        return True

    def _bounded_drain(self, *, owned_app_exited):
        if threading.current_thread() is not self.owner_thread or self.drained:
            raise FixtureDrainError("repeated-seal")
        self.drained = True
        deadline = time.monotonic() + FIXTURE_DRAIN_SECONDS
        shutdown_joined = serving_joined = listener_closed = listener_backlog_empty = False
        listener_close_attempted = False

        def close_listener_once():
            nonlocal listener_close_attempted, listener_closed
            listener_close_attempted = True
            try:
                if self.server.socket is self.listener:
                    self.server.close_listener()
                else:
                    # Never close a rebound/unowned socket.
                    self.ledger.fail("listener-identity")
                    self.listener.close()
                listener_closed = self.listener.fileno() == -1
            except OSError:
                self.ledger.fail("listener-close")
            if not listener_closed:
                self.ledger.fail("listener-close")

        try:
            if self.serving is not None and self.serving.ident is not None:
                def stop_serving():
                    try:
                        self.server.shutdown()
                        self.shutdown_completed = True
                    except BaseException:
                        self.ledger.fail("shutdown-helper")

                self.shutdown_thread = threading.Thread(target=stop_serving, daemon=True)
                try:
                    self.shutdown_thread.start()
                except (RuntimeError, OSError):
                    self.ledger.fail("shutdown-start")
                if self.shutdown_thread.ident is not None:
                    self.shutdown_thread.join(drain_remaining(deadline))
                self.serving.join(drain_remaining(deadline))
            else:
                self.ledger.fail("serving-start")
            shutdown_joined = bool(self.shutdown_thread is not None and self.shutdown_completed
                                   and not self.shutdown_thread.is_alive())
            serving_joined = bool(self.serving is not None and self.serving.ident is not None
                                  and not self.serving.is_alive())
            if not shutdown_joined or not serving_joined:
                self.ledger.fail("drain-deadline")
            try:
                listener_backlog_empty = self._probe_listener_backlog(owned_app_exited=owned_app_exited,
                    serving_joined=serving_joined, deadline=deadline)
            except FixtureDrainError as error:
                self.ledger.fail(error.category)
            close_listener_once()
            self.ledger.wait_inactive(deadline)
            for record in self.ledger.records():
                if record.thread.ident is not None:
                    record.thread.join(drain_remaining(deadline))
                self.ledger.joined(record.ticket, record.request, record.thread,
                                   thread_alive=record.thread.is_alive(), socket_closed=record.request.fileno() == -1)
            if (drain_remaining(deadline) <= 0 or self.ledger.active_count()
                    or any(record.thread.is_alive() for record in self.ledger.records())):
                self.ledger.fail("drain-deadline")
        except BaseException:
            self.ledger.fail("fixture-invariant")
        finally:
            if not listener_close_attempted:
                close_listener_once()
            if self.ledger.failure is not None:
                # Only exact owned sockets, no fresh deadline or success.
                for record in self.ledger.records():
                    if record.request.fileno() != -1:
                        try:
                            record.request.shutdown(socket.SHUT_RDWR)
                        except OSError:
                            pass
                        self.server.close_owned_request(record.request)
        return dict(listener_closed=listener_closed, listener_backlog_empty=listener_backlog_empty,
                    serving_thread_joined=serving_joined, shutdown_thread_joined=shutdown_joined)

    def finalize(self, witness, expected, *, owned_app_exited):
        if threading.current_thread() is not self.owner_thread or self.finalized or self.drained:
            raise FixtureDrainError("repeated-seal")
        # Closed launcher verifies actual owned WebView/driver/children exit
        # first. Bool records its evidence, never replaces ownership proof.
        self.assert_ui_owner(witness)
        self.ledger.seal(witness, expected, owned_app_exited=owned_app_exited)
        proof = self._bounded_drain(owned_app_exited=owned_app_exited)
        receipt = self.ledger.final_receipt(witness, expected, **proof)
        self.finalized = True
        return receipt

    def abort(self):
        if self.drained:
            return
        self.ledger.seal(self.requests, EXPECTED_WORKSPACE_REQUESTS, owned_app_exited=False)
        self._bounded_drain(owned_app_exited=False)


def require_fixture_ui_owner(fixture_owner, fixture_requests):
    # No historical caller, guessed owner or copy of equal request data.
    if type(fixture_owner) is not OwnedWorkspaceFixture:
        raise FixtureDrainError("ui-owner")
    fixture_owner.assert_ui_owner(fixture_requests)


@contextmanager
def owned_fixture_provider():
    """Only for the new independently pinned Linux-only hosted test envelope."""
    hosted_only()
    if sys.platform != "linux":
        raise FixtureDrainError("fixture-not-open")
    runner_temp = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    home = Path.home().resolve(strict=True)
    if (home == runner_temp or not home.is_relative_to(runner_temp)
            or Path.cwd().resolve(strict=True) != home or {name for _, name in socket.if_nameindex()} != {"lo"}):
        raise FixtureDrainError("fixture-not-open")
    try:
        fixture = OwnedWorkspaceFixture()
    except OSError:
        raise FixtureDrainError("listener-identity") from None
    try:
        fixture.start()
        yield fixture
        if not fixture.finalized:
            raise FixtureDrainError("finalize-required")
    finally:
        if not fixture.finalized:
            fixture.abort()


@contextmanager
def fixture_provider():
    """The historical broad launcher must not activate this held fixture."""
    raise FixtureDrainError("fixture-not-open")
    yield  # Contextmanager shape; deliberately unreachable.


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


def configure_fixture(driver, *, fixture_owner=None, fixture_requests=None):
    from selenium.webdriver.support.select import Select
    def guard():
        require_fixture_ui_owner(fixture_owner, fixture_requests)
        verify_webview(driver)
    def click_control(label):
        control = button(driver, label)
        guard()
        control.click()
    guard()
    click_control("Skip Setup")
    click_control("Application settings")
    click_control("AI Models")
    click_control("Find Ollama models")
    choose = shown(driver, "//select[@aria-label='Choose a local Ollama model']")
    wait(driver, lambda: any(option.text == MODEL for option in Select(choose).options))
    guard()
    Select(choose).select_by_visible_text(MODEL)
    click_control("Back to workspace")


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


def run_workspace_cases(driver, dialogs, sandbox_home, checks, phase=lambda _: None, *, fixture_owner=None,
                        fixture_requests=None, picker_checkpoint=lambda _: None, picker_failure=lambda _: None):
    """Held Linux-only suite; use a separately reviewed exact-source hosted envelope.

    The historical launcher did not supply fixture_requests. Fail closed instead
    of allowing it to start any native action with the corrected witness.
    """
    from selenium.webdriver.common.by import By
    from workspace_native_dialog import NativeDialogError
    hosted_only()
    if sys.platform != "linux" or type(fixture_requests) is not list:
        raise RuntimeError("The held suite requires an independently reviewed Linux fixture request witness")
    runner_temp = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    home = Path(sandbox_home).resolve(strict=True)
    if (home == runner_temp or not home.is_relative_to(runner_temp)
            or home != Path.home().resolve(strict=True) or home != Path.cwd().resolve(strict=True)
            or {name for _, name in socket.if_nameindex()} != {"lo"}):
        raise RuntimeError("The held suite requires private runner HOME, CWD and loopback-only network")
    expected_requests = []

    def guard_ui():
        require_fixture_ui_owner(fixture_owner, fixture_requests)
        verify_webview(driver)

    def expect_requests(*new):
        next_expected = expected_requests + list(new)
        assert_fixture_requests(fixture_requests, next_expected)
        expected_requests[:] = next_expected

    expect_requests()
    guard_ui()
    dialogs.assert_none()
    with (tempfile.TemporaryDirectory(prefix="manus-workspace-output-", dir=home) as clean,
          tempfile.TemporaryDirectory(prefix="manus-workspace-neighbor-", dir=home) as nearby):
        folder, neighbor = Path(clean).resolve(), Path(nearby).resolve()
        if folder.parent != home or neighbor.parent != home or folder == neighbor:
            raise RuntimeError("The selected and neighboring fixtures must be distinct direct children of private HOME")
        # Exclusive creation of the neighboring synthetic file records its
        # original identity on the very handle that wrote the expected bytes.
        with (neighbor / TARGET).open("xb") as stream:
            stream.write(NEIGHBOR_BODY)
            neighbor_identity = assert_fixture_file_identity(os.fstat(stream.fileno()), None)
        directory_identities = {directory: fixture_identity(directory.stat()) for directory in (folder, neighbor)}
        created_identity = None

        def exact_fixture_state(directory, expected, expected_identity=None):
            # Direct-child identity plus no-follow opens keep the witness on
            # the disposable regular fixture, even if a regression substitutes
            # a link. Bound the read to expected bytes plus one.
            dfd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                if fixture_identity(os.fstat(dfd)) != directory_identities[directory]:
                    raise RuntimeError("Disposable fixture directory identity changed")
                if sorted(os.listdir(dfd)) != ([] if expected is None else [TARGET]):
                    raise RuntimeError("Filesystem contents did not match the exact accepted outcome")
                if expected is None:
                    return
                fd = os.open(TARGET, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dfd)
                try:
                    opened_identity = assert_fixture_file_identity(os.fstat(fd), expected_identity)
                    with os.fdopen(fd, "rb", closefd=False) as stream:
                        if stream.read(len(expected) + 1) != expected:
                            raise RuntimeError("Filesystem contents did not match the exact accepted outcome")
                        assert_fixture_file_identity(os.fstat(stream.fileno()), opened_identity)
                    return opened_identity
                finally:
                    os.close(fd)
            finally:
                os.close(dfd)

        def expect_files(created=False, *, capture_created=False):
            nonlocal created_identity
            # Establish the successful target's identity only on the first
            # actual accepted create receipt, then keep it through all later
            # collision/disconnect/reload checks even if bytes still match.
            if (capture_created != (created and created_identity is None)
                    or (not created and created_identity is not None)):
                raise RuntimeError("The successful output file identity witness was missing or repeated")
            opened = exact_fixture_state(folder, BODY.encode("utf-8") if created else None, created_identity)
            exact_fixture_state(neighbor, NEIGHBOR_BODY, neighbor_identity)
            if capture_created:
                created_identity = opened

        def output_picker(*, first=False):
            def mark(checkpoint):
                if first:
                    emit_first_picker_checkpoint(picker_checkpoint, checkpoint)

            mark("choose-control-lookup")
            control = button(driver, "Choose output folder")
            mark("choose-owner-guard")
            guard_ui()
            mark("choose-click")
            # Preserve the exact guard before effect even with an optional
            # diagnostic callback. No new renderer/native input is introduced.
            if first:
                require_fixture_ui_owner(fixture_owner, fixture_requests)
            control.click()
            # Only the original owner/witness is accepted for the already
            # app-owned native picker. Avoid renderer probes while it is modal.
            mark("post-click-owner-guard")
            require_fixture_ui_owner(fixture_owner, fixture_requests)
            mark("native-picker-entry")
            if first:
                require_fixture_ui_owner(fixture_owner, fixture_requests)
            dialogs.pick(folder)
            mark("selected-control-lookup")
            disconnect = button(driver, "Disconnect output folder")
            mark("selected-path-proof")
            target = disconnect.find_element(By.XPATH, "preceding-sibling::span[1]").text
            marker = " · create new .txt only"
            if not target.endswith(marker) or native_path(target[:-len(marker)]) != native_path(str(folder)):
                raise NativeDialogError("selected-folder-differs-from-exact-fixture")

        def start(scenario):
            expect_requests()
            guard_ui()
            before = {record["id"] for record in events(driver)}
            editor = shown(driver, "//textarea[@placeholder='Describe your next objective...']")
            guard_ui()
            editor.send_keys(f"/solo Use Workspace.createText for {scenario} in my selected output folder.")
            control = button(driver, "Send objective")
            guard_ui()
            control.click()
            return before

        def results(before, success, reason="", denied=False):
            wait(driver, lambda: assert_write_terminal(
                [entry for entry in events(driver) if entry["id"] not in before],
                success=success, reason=reason, denied=denied), 55)

        def rejected_unoffered_write(scenario):
            before = start(scenario)
            wait(driver, lambda: assert_unoffered_write_events(
                [record for record in events(driver) if record["id"] not in before]), 20)
            expect_requests(scenario, scenario, scenario)
            if driver.find_elements(By.XPATH, "//*[@role='dialog' and @aria-modal='true']"):
                raise RuntimeError("Unexpected in-app approval after output access ended")
            dialogs.assert_none()
            expect_files(created=True)

        def unique_visible(context, xpath):
            matched = context.find_elements(By.XPATH, xpath)
            if len(matched) != 1 or not matched[0].is_displayed():
                raise NativeDialogError("workspace-consent-control-missing-or-ambiguous")
            return matched[0]

        def verify_current_consent(modal):
            candidates = driver.find_elements(By.XPATH, "//*[@role='dialog' and @aria-modal='true']")
            try:
                assert_consent_modal_state(
                    [(candidate.id, candidate.get_property("open"), candidate.is_displayed())
                     for candidate in candidates], modal.id)
            except RuntimeError as error:
                raise NativeDialogError("workspace-consent-modal-missing-closed-or-ambiguous") from error

        def pending_approval(scenario):
            name, text = CASES[scenario]
            before = start(scenario)
            dialog_path = "//dialog[@open and @role='dialog' and @aria-modal='true' and @aria-labelledby='permission-required-title']"
            shown(driver, dialog_path)
            modal = unique_visible(driver, dialog_path)
            verify_current_consent(modal)
            unique_visible(modal, ".//h2[@id='permission-required-title' and normalize-space(.)='Permission Required']")
            unique_visible(modal, ".//span[normalize-space(.)='Workspace.createText']")
            preview = unique_visible(modal, ".//p[normalize-space(.)='Exact destination']/following-sibling::p[1]").text
            if native_path(preview) != native_path(str(folder / name)):
                raise NativeDialogError("in-app-preview-exact-target-mismatch")
            value = unique_visible(modal, ".//textarea[@aria-label='Exact file text preview']")
            notice = unique_visible(modal, ".//p[@id='permission-file-preview-format']")
            try:
                assert_file_preview_state(text, value=value.get_property("value"),
                    read_only=value.get_property("readOnly"), visible=value.is_displayed(),
                    described_by=value.get_dom_attribute("aria-describedby"), format_visible=notice.is_displayed(),
                    format_notice=notice.get_property("textContent"))
            except RuntimeError as error:
                raise NativeDialogError("in-app-preview-full-text-or-format-mismatch") from error
            for persistent in ("Allow always", "Allow this session"):
                if modal.find_elements(By.XPATH, f".//button/span[normalize-space(.)='{persistent}']"):
                    raise NativeDialogError("workspace-write-offered-persistent-approval")
            expect_requests(scenario)
            return before, modal

        def approval(scenario, in_app, native=None, created=False, reason=""):
            name, text = CASES[scenario]
            before, modal = pending_approval(scenario)
            expect_files(created=scenario == "WORKSPACE_SMOKE_COLLISION")
            click = "Allow once" if in_app else "Deny"
            control = unique_visible(modal, f".//button[span[normalize-space(.)='{click}']]")
            if not control.is_enabled():
                raise NativeDialogError("workspace-consent-choice-not-enabled")
            guard_ui()
            verify_current_consent(modal)
            # An OS confirmation appearing before explicit in-app consent is
            # itself a failure. Do not accept or dismiss it as part of this case.
            dialogs.assert_none()
            control.click()
            if native is not None:
                expect_requests()
                expect_files(created=scenario == "WORKSPACE_SMOKE_COLLISION")
                try:
                    require_fixture_ui_owner(fixture_owner, fixture_requests)
                    dialogs.confirm(folder / name, text, native)
                except NativeDialogError as error:
                    error.evidence["renderer_after_allow_once"] = (
                        "not-probed-while-native-popup-visible" if error.evidence.get("confirmation_is_viewable")
                        else confirmation_result_code(driver, before)
                    )
                    raise
            denied = not in_app or native is False
            results(before, success=created, reason=reason, denied=denied)
            expect_requests(*(() if denied else ("observation",)))
            dialogs.assert_none()
            expect_files(created=created or scenario == "WORKSPACE_SMOKE_COLLISION",
                         capture_created=created and scenario == "WORKSPACE_SMOKE_CREATE")

        try:
            phase("first-owned-folder-picker")
            emit_first_picker_checkpoint(picker_checkpoint, "pre-file-witness")
            expect_files()
            output_picker(first=True)
            emit_first_picker_checkpoint(picker_checkpoint, "post-request-witness")
            expect_requests()
            emit_first_picker_checkpoint(picker_checkpoint, "post-file-witness")
            expect_files()
        except Exception as error:
            # Still inside both exact fixture directory contexts. Cleanup may
            # raise independently; latch the primary fixed reason first.
            capture_first_picker_failure(picker_failure, error)
            raise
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
        disconnect = button(driver, "Disconnect output folder")
        guard_ui()
        disconnect.click()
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
        guard_ui()
        driver.refresh()
        button(driver, "Choose output folder")
        wait(driver, lambda: not driver.find_elements(By.XPATH, "//*[@role='dialog' and @aria-modal='true']"))
        phase("verify-reloaded-output-unoffered")
        rejected_unoffered_write("WORKSPACE_SMOKE_RELOAD")
        checks.append("reload interrupted pending consent, released the old run, and required a new folder selection")
        expect_requests()
        assert_fixture_requests(fixture_requests, list(EXPECTED_WORKSPACE_REQUESTS))
        expect_files(created=True)
        checks.append("exact deterministic fixture request sequence; original output and neighboring file identities and bytes remained unchanged")
        # The new independently reviewed envelope must repeat this exact
        # request assertion after closing the owned WebView and fixture server.
        return tuple(expected_requests)
