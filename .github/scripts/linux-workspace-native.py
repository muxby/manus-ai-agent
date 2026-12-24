"""Hosted installed .deb acceptance; real WebView and owned native dialogs, fixture LLM only."""
import json
import os
from contextlib import nullcontext
from pathlib import Path
import re
import socket
import subprocess
import sys
import time
import urllib.request

from selenium import webdriver
from selenium.webdriver.common.options import ArgOptions

from workspace_native_cases import configure_fixture, fixture_provider, hosted_only, run_workspace_cases, verify_webview, assert_retired_native_ipc
from workspace_native_dialog import GtkDialogs, NativeDialogError
from workflow_native_cases import WorkflowNativeError, run_manual_workflow_cases

# Default invocation remains the existing guarded GTK workspace acceptance.
# An explicitly selected workflow-only gate may reuse the same installed app
# and private host, without configuring a provider or exercising OS file IPC.
if len(sys.argv) not in (4, 5) or (len(sys.argv) == 5 and sys.argv[4] != "workflow-only"):
    raise RuntimeError("Unsupported installed-app acceptance suite")
workflow_only = len(sys.argv) == 5
work, binary, report = (Path(x) for x in sys.argv[1:4])
evidence = json.loads(report.read_text())
app_pid = None
driver = None


def save():
    report.write_text(json.dumps(evidence, indent=2) + "\n")


class Checkpoints(list):
    def append(self, label):
        super().append(label)
        save()
        print("PASS:", label, flush=True)


checks = Checkpoints(evidence["checks"])
evidence["checks"] = checks
evidence["status"] = "running"
if workflow_only:
    evidence["method"] = "installed native GTK WebView; explicit local text workflow; no model or provider fixture"


def phase(label):
    evidence["stage"] = label
    save()


def wait(probe, seconds=20):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if result := probe():
            return result
        time.sleep(0.25)
    raise RuntimeError("Hosted readiness condition did not complete")


def driver_ready(process):
    if process.poll() is not None:
        raise RuntimeError("WebKitWebDriver exited")
    try:
        with urllib.request.urlopen("http://127.0.0.1:4445/status", timeout=2) as response:
            return response.status == 200 and json.load(response).get("value", {}).get("ready")
    except OSError:
        return False


def root_window_property(name):
    raw = subprocess.check_output(["xprop", "-root", name], text=True, timeout=5)
    match = re.search(r"window id # (0x[0-9a-fA-F]+)", raw)
    return int(match[1], 16) if match else 0


def verified_focused_window_pid():
    tree = subprocess.check_output(["xwininfo", "-root", "-tree"], text=True, timeout=5)
    ids = re.findall(r'(0x[0-9a-fA-F]+) "Manus Agent"', tree)
    if len(ids) > 1:
        raise RuntimeError("Expected one mapped Manus application window")
    if not ids:
        return None
    properties = subprocess.check_output(["xprop", "-id", ids[0], "_NET_WM_PID"], text=True, timeout=5)
    pid = int(properties.rsplit("=", 1)[-1].strip())
    if Path(f"/proc/{pid}/exe").resolve(strict=True) != binary.resolve(strict=True):
        raise RuntimeError("Manus window does not own the packaged executable")
    # Let the private window manager focus the app normally. No synthetic
    # global click, focus command, or shortcut is used to get past the guard.
    return pid if root_window_property("_NET_ACTIVE_WINDOW") == int(ids[0], 16) else None


def stop_owned_process(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=4)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=4)


try:
    hosted_only()
    if {name for _, name in socket.if_nameindex()} != {"lo"}:
        raise RuntimeError("Runtime must have only loopback networking")
    phase("private-accessibility")
    subprocess.run(["gdbus", "call", "--session", "--dest", "org.a11y.Bus",
                    "--object-path", "/org/a11y/bus", "--method", "org.a11y.Bus.GetAddress"],
                   stdout=subprocess.DEVNULL, check=True, timeout=12)
    checks.append("private Xvfb/DBus accessibility and loopback-only network")
    if work / "home" != Path.cwd() or work / "home" != Path.home():
        raise RuntimeError("Installed acceptance requires private HOME and CWD")
    if workflow_only:
        runner_temp = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
        home = (work / "home").resolve(strict=True)
        if home == runner_temp or not home.is_relative_to(runner_temp):
            raise RuntimeError("Workflow acceptance requires disposable runner storage")
    else:
        phase("private-gtk-chooser-preferences")
        for key, value in (("startup-mode", "cwd"), ("location-mode", "filename-entry")):
            args = ["org.gtk.Settings.FileChooser", key]
            subprocess.run(["gsettings", "set", *args, value], check=True, timeout=6)
            observed = subprocess.check_output(["gsettings", "get", *args], text=True, timeout=6)
            if observed.strip() != repr(value):
                raise RuntimeError("Private GTK chooser preference did not take effect")
        checks.append("private GTK chooser starts in disposable HOME with visible Location entry")
    phase("installed-app")
    with (nullcontext() if workflow_only else fixture_provider()) as requests, (work / "webdriver.log").open("wb") as log:
        wm = subprocess.Popen(["openbox", "--sm-disable"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        wd = None
        try:
            wait(lambda: wm.poll() is None and root_window_property("_NET_SUPPORTING_WM_CHECK"))
            wd = subprocess.Popen(["WebKitWebDriver", "--port=4445", "--host=127.0.0.1"], stdout=log, stderr=subprocess.STDOUT)
            wait(lambda: driver_ready(wd))
            options = ArgOptions()
            options.set_capability("webkitgtk:browserOptions", {"binary": str(binary), "args": []})
            driver = webdriver.Remote(command_executor="http://127.0.0.1:4445", options=options)
            verify_webview(driver)
            if not driver.current_url.startswith(("tauri://localhost/", "tauri://localhost?")) and driver.current_url != "tauri://localhost":
                raise RuntimeError("Unexpected embedded Linux app origin")
            app_pid = wait(verified_focused_window_pid)
            dialogs = GtkDialogs(app_pid, binary)
            checks.append("exact installed executable owns the foreground native Manus view")
            if workflow_only:
                evidence["manual_workflow"] = run_manual_workflow_cases(driver, dialogs, checks, phase)
                save()
            else:
                # A disposable hosted process; no legacy function receives arguments.
                phase("native-ipc-retirement")
                rejected = assert_retired_native_ipc(driver)
                evidence["retired_required_argument_commands_rejected"] = rejected["retired"]
                evidence["native_app_acl_denied"] = rejected["app_acl_denied"]
                evidence["native_unknown_command_denied"] = rejected["unknown"]
                evidence["native_core_event_acl_denied"] = rejected["core_event_acl_denied"]
                checks.append("installed WebView IPC rejected the retired commands and unneeded core event emission by explicit ACL; both version queries still worked")
                phase("configure-fixture")
                configure_fixture(driver)
                if requests:
                    raise RuntimeError("Discovery unexpectedly requested a model answer")
                checks.append("configured deterministic local fixture using visible app settings")
                phase("native-file-actions")
                run_workspace_cases(driver, dialogs, work / "home", checks, phase)
                evidence["fixture_chat_requests"] = len(requests)
            driver.quit()
            driver = None
            wait(lambda: not Path(f"/proc/{app_pid}").exists(), 15)
            checks.append("closing WebDriver terminated the installed Manus process")
        finally:
            if driver is not None:
                try:
                    driver.quit()
                except Exception:
                    pass
            if wd is not None:
                stop_owned_process(wd)
            stop_owned_process(wm)
    evidence.update(status="passed", stage="complete")
except Exception as error:
    # Evidence intentionally excludes paths, screenshots, request bodies and raw service logs.
    evidence.update(status="failed", failure_type=type(error).__name__)
    if isinstance(error, (NativeDialogError, WorkflowNativeError)):
        evidence["failure_category"] = error.category
        if isinstance(error, NativeDialogError) and error.evidence:
            evidence["confirmation_check"] = error.evidence
    print("FAIL:", evidence["stage"], evidence.get("failure_category", type(error).__name__), flush=True)
    raise SystemExit(1)
finally:
    save()
