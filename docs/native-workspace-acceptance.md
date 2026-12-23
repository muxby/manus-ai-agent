# Installed workspace output acceptance

Run this as its **own** acceptance job after the desktop-output feature is included in a package. The existing native Qwen smoke remains unchanged. This job checks real native picker and confirmation dialogs, real package IPC and file writes. It uses a **deterministic loopback model fixture**, not model-quality evidence. It is not a browser-only or a physical-device result. The existing package workflow invokes the separate Linux launcher only when an exact same-repository draft PR from `manus-sprint-native-workspace-20261223` into `main` is first opened. A separate evidence artifact identifies that commit and outcome. The Windows dialog adapter is available for later hosted integration; it does not run automatically.

## Launcher prerequisites

- Standard, disposable GitHub-hosted **Ubuntu** or **Windows** job. Require the package's exact source commit, verify the installed executable against that artifact, and record both before launching it. Do not run on a developer or user's desktop.
- Use a new profile below the runner's temporary directory. Start no personal apps or sessions, expose no credentials, and keep automation/provider endpoints loopback-only. The SQLite/WebView file profile and output directory must be disposable.
- **Linux:** reuse the existing Ubuntu installed-app prerequisites and verified WebKitWebDriver launch in `.github/scripts/linux-qwen-native.py` and `.sh`. Add `python3-gi`, `gir1.2-atspi-2.0`, and `at-spi2-core`. Keep private Xvfb, D-Bus, and loopback-only network. The Linux fixture starts Openbox in its isolated display so normal window-manager focus reaches Manus, then verifies the active window belongs to the installed process. It does not send a desktop focus command or global input. Set the isolated `HOME` and CWD to a new temporary profile directory; set `GTK_USE_PORTAL=0` so an external portal cannot own a dialog. Do not set `NO_AT_BRIDGE=1`. Capture the PID of the unique native Manus window and verify `/proc/PID/exe` as the existing launcher does. If the launcher clears the environment, whitelist only the four runner identity/temp variables (`GITHUB_ACTIONS`, `RUNNER_ENVIRONMENT`, `RUNNER_OS`, `RUNNER_TEMP`) in addition to its existing safe runtime variables. Start accessibility in the same private D-Bus session before opening the app.
- **Windows:** reuse the installed executable and isolated-profile identity checks in `.github/scripts/windows-startup.ps1`. Start it as an owned process and capture that PID. Attach a matching Microsoft Edge WebDriver to the app's WebView2 using a process-only loopback debugging port and private WebView user-data folder, with WebView mode enabled. Do not set a global registry policy or launch unrelated Edge/Chrome tabs. Use the interactive hosted session; a noninteractive runner is an infrastructure failure, not a pass.
- Reject any unknown origin, extra WebView, PID/executable mismatch, ambiguous accessibility selector, external/native system dialog, or missing native driver. There is no `SendKeys`, desktop click or global keyboard fallback.

## Acceptance body

Put `.github/scripts` on Python's import path from the hosted launcher. The following calls run **inside the already isolated launcher**, reusing its verified installed-app WebDriver startup:

```python
from workspace_native_cases import fixture_provider, configure_fixture, run_workspace_cases
from workspace_native_dialog import GtkDialogs, WindowsDialogs

with fixture_provider() as model_requests:
    driver, app_pid = launch_verified_installed_app()
    try:
        dialogs = (WindowsDialogs if is_windows else GtkDialogs)(app_pid, installed_executable)
        configure_fixture(driver)  # visible Setup and AI Models controls only
        run_workspace_cases(driver, dialogs, disposable_home, report['checks'])
        report['status'] = 'passed'
    finally:
        driver.quit()
```

`launch_verified_installed_app`, `installed_executable`, `disposable_home` and `report` are provided by the launcher. Close the owned app and test driver even on failure; report the last successful stage and failure type, not raw UI or model payloads. Clean up only the temporary profile. The assertion code itself creates one temporary fixture directory beneath that profile.

The suite checks native selection of that exact folder, full in-app preview and **Deny**, native **No**, native **Yes** writing exact UTF-8 bytes, refusal to overwrite on a second **Yes**, disconnect, and reload. Each native dialog action requires the verified app's PID and expected title; on Windows the helper also requires the main Manus HWND as the owner. Linux uses owned accessibility actions and never sends a global focus or input command. For confirmation it independently verifies the exact foreground X11 title and installed process PID. GTK3 may expose a Warning alert under its default accessibility name, so it also requires the exact primary title, complete confirmation body and both unique Yes/No controls before acting. A generic warning alone is never accepted. The Linux launcher configures just the disposable profile’s GTK chooser to start in its isolated CWD and expose the Location entry. The scoped GTK adapter requires a labelled, app-owned editable Location entry or the exact selectable fixture directory row. It fails closed if neither can be identified, and verifies the selected app UI path before approving any action. CI evidence records the specific stage and a fixed failure category, not raw desktop data. Windows uses the Common Item Dialog's owned filename Edit and **Select Folder** or the owned confirmation's **Yes/No**. The first hosted run should validate those exact platform selectors before this becomes a required check.

References: [Tauri native WebDriver setup](https://tauri.app/develop/tests/webdriver/) and [WebView2 launch/attach automation](https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/webdriver).
