"""Strict loopback scripted model for the installed Windows workspace test.

This is not local AI inference. It never opens a selected file, writes workspace
files, or approves anything. Only the installed app can produce an observation.
"""
import argparse
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
from pathlib import Path
import threading
import time

MODEL = "workspace-acceptance:latest"
ORIGINS = {"http://tauri.localhost", "https://tauri.localhost"}
TARGET = "fixture-created.txt"
BODY = "Manus fixture write 100%.\n"
READ_NAME = "fixture-readable.txt"
READ_BODY = "Manus fixture read. Violet crane.\n"
WRITES = {"WINDOWS_WORKSPACE_DENY": "deny must not create a file.\n",
          "WINDOWS_WORKSPACE_NO": "native No must not create a file.\n",
          "WINDOWS_WORKSPACE_YES": BODY,
          "WINDOWS_WORKSPACE_COLLISION": "must not replace the first file.\n"}
READS = {"WINDOWS_WORKSPACE_READ_DENY", "WINDOWS_WORKSPACE_READ_ALLOW"}
TASKS = set(WRITES) | READS

@contextmanager
def service(port, status, forbidden_browse_fragment):
    if not re.fullmatch(r"manus-workspace-output-parent-[a-f0-9]{32}", forbidden_browse_fragment):
        raise ValueError("expected an exact synthetic browse marker")
    """State contains fixed case names and counts only. No raw prompt/output."""
    lock = threading.Lock()
    state = {"ready": True, "requests": {}, "observations": {}, "read_verified": False,
             # Diagnostic fixed flags only; a written HTTP response is not
             # proof that the renderer received or acted on it.
             "tool_offered": {}, "proposal_response_written": {}, "observation_response_written": {},
             "premature_read_content": False, "browse_path_leaked": False, "failed": False,
             "tags_accepted": 0, "tags_rejected": 0, "options_accepted": 0, "options_rejected": 0}
    active = None

    def save():
        # A fresh path created in the test-owned directory; atomic replacement.
        tmp = status.with_suffix(".tmp")
        tmp.write_text(json.dumps(state, sort_keys=True), encoding="utf-8")
        for attempt in range(20):
            try:
                tmp.replace(status)
                break
            except PermissionError:
                # Win32 may briefly hold the evidence file open for the UI driver.
                if attempt == 19:
                    raise
                time.sleep(0.025)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def origin(self):
            origin = self.headers.get("Origin")
            return origin if origin in ORIGINS else None

        def send(self, code, payload=b"", kind="application/json"):
            self.send_response(code)
            if self.origin():
                self.send_header("Access-Control-Allow-Origin", self.origin())
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def do_OPTIONS(self):
            allowed=bool(self.origin() and self.path in {"/api/tags", "/api/chat"})
            with lock:
                state["options_accepted" if allowed else "options_rejected"]+=1
                save()
            self.send(204 if allowed else 403)

        def do_GET(self):
            # The host-side connectivity probe never counts as model discovery.
            if self.path == "/fixture-health" and self.client_address[0]=="127.0.0.1" and self.headers.get("Origin") is None:
                self.send(200,b'{"ready":true}')
                return
            allowed=bool(self.origin() and self.path == "/api/tags")
            with lock:
                state["tags_accepted" if allowed else "tags_rejected"]+=1
                save()
            if allowed:
                self.send(200, json.dumps({"models": [{"name": MODEL}]}).encode())
            else:
                self.send(403)

        def do_POST(self):
            nonlocal active
            if not self.origin() or self.path != "/api/chat":
                self.send(403)
                return
            with lock:
                try:
                    size = int(self.headers.get("Content-Length", "0"))
                    if not 0 < size <= 96 * 1024 or sum(state["requests"].values())+sum(state["observations"].values()) >= 16:
                        raise ValueError("request limit")
                    body = json.loads(self.rfile.read(size))
                    # The actual starting parent must not occur anywhere in
                    # model requests (including system briefs/observations).
                    # Only a fixed boolean is retained; no prompt/path output.
                    if forbidden_browse_fragment.casefold() in json.dumps(body).casefold():
                        state["browse_path_leaked"] = True
                        raise ValueError("browse path leaked")
                    messages = body["messages"]
                    latest = messages[-1]["content"]
                    if body["model"] != MODEL or not isinstance(latest, str):
                        raise ValueError("fixture model mismatch")
                    is_observation = latest.startswith("Observation: ")
                    if is_observation:
                        if active is None or state["observations"].get(active):
                            raise ValueError("unexpected observation")
                        observation = latest[len("Observation: "):]
                        if active in {"WINDOWS_WORKSPACE_DENY", "WINDOWS_WORKSPACE_NO", "WINDOWS_WORKSPACE_READ_DENY"}:
                            raise ValueError("denial reached a model")
                        if active == "WINDOWS_WORKSPACE_READ_ALLOW":
                            data = json.loads(observation)
                            if data != {"path": READ_NAME, "text": READ_BODY, "nextOffset": None}:
                                raise ValueError("read did not return exact selected text")
                            state["read_verified"] = True
                        elif active == "WINDOWS_WORKSPACE_YES":
                            if json.loads(observation) != {"name": TARGET, "bytes": len(BODY.encode("utf-8"))}:
                                raise ValueError("approved creation receipt mismatch")
                        elif not observation.startswith("Error:") or "already exists" not in observation.lower():
                            raise ValueError("expected existing file refusal")
                        state["observations"][active] = 1
                        output = "Final Answer: Fixture observation received for " + active + "."
                    else:
                        candidates = [case for case in TASKS if case in latest]
                        if len(candidates) != 1 or state["requests"].get(candidates[0]):
                            raise ValueError("unexpected task")
                        active = candidates[0]
                        # Before permission, the selected read file must not be
                        # included in the request; unrelated earlier task output is excluded.
                        if any(READ_BODY.strip() in str(m.get("content", "")) for m in messages):
                            state["premature_read_content"] = True
                            raise ValueError("read content before permission")
                        state["requests"][active] = 1
                        tool_name = "Workspace.createText" if active in WRITES else "Workspace.readText"
                        first = messages[0]
                        # Match the exact system tool heading used by the
                        # agent and separately accepted Linux fixture. This
                        # is diagnostic only: don't reject or grant anything
                        # differently, and never retain system text.
                        state["tool_offered"][active] = (
                            isinstance(first, dict) and first.get("role") == "system" and isinstance(first.get("content"), str)
                            and any(line.startswith("- **" + tool_name + "**:") for line in first["content"].splitlines())
                        )
                        if active in WRITES:
                            output = "Action: Workspace.createText\nAction Input: " + json.dumps(
                                {"name": TARGET, "text": WRITES[active]})
                        else:
                            output = "Action: Workspace.readText\nAction Input: " + json.dumps({"path": READ_NAME})
                    save()
                except (KeyError, IndexError, TypeError, ValueError, AttributeError):
                    state["failed"] = True
                    save()
                    self.send(400)
                    return
                chunks = [{"done":False, "message":{"role":"assistant","content":output}}, {"done":True}]
                self.send(200, ("\n".join(map(json.dumps,chunks))+"\n").encode(), "application/x-ndjson")
                state["observation_response_written" if is_observation else "proposal_response_written"][active] = True
                save()

    class Server(ThreadingHTTPServer):
        daemon_threads=True
        def get_request(self):
            connection, address = super().get_request()
            connection.settimeout(4)
            return connection, address

    with Server(("127.0.0.1", port), Handler) as server:
        save()
        thread=threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            yield server.server_address[1], state
        finally:
            server.shutdown()
            thread.join(4)

if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--work", type=Path, required=True)
    p.add_argument("--forbidden-browse-fragment", required=True)
    args=p.parse_args()
    if os.name != "nt" or os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted" or os.environ.get("RUNNER_OS") != "Windows":
        raise SystemExit("Windows hosted fixture only.")
    work=args.work.resolve(strict=True)
    base=Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    if work.parent != base or not work.name.startswith("manus-native-"):
        raise SystemExit("Unexpected disposable fixture path.")
    status=work/"workspace-fixture-state.json"
    if status.exists():
        raise SystemExit("Expected fresh fixture state.")
    with service(11434,status,args.forbidden_browse_fragment):
        threading.Event().wait(300)
