# Windows native window preview acceptance

Run **Windows native window preview acceptance** manually from GitHub Actions on the candidate branch. The dedicated same-repository draft PR on `manus-sprint-native-capture-20261223` also runs when opened or updated; both entry points verify the exact event commit before running repository code. This is not a replacement for the existing Windows 2022 install/startup check. Its Windows Server 2025 hosted session must report build 26100 or newer and expose an interactive WebView2 desktop and Windows Graphics Capture. Build success, a missing display, or an unavailable capture feature is **not** a capture pass.

The harness installs the exact candidate NSIS payload in the runner's temporary directory. It opens two fixture-owned windows with distinct synthetic text. A verified topmost decoy covers the target's entire screen rectangle. The fixture uses UI Automation or a verified native radio control inside the **Manus-owned Win32 modal**, then activates its normal Task Dialog consent button. It never guesses a window or radio ID, and verifies the exact owner HWND and process again before each native control action. The production capture path remains unchanged. Manually approving a real user's capture is not part of this harness: user sessions and self-hosted runners are rejected.

Pass criteria:

1. Cancel and confirm without an explicit radio selection both return no snapshot.
2. The selected native frame is visible in the installed WebView2. The existing local OCR reads the covered target marker, not the topmost decoy. This is a representative isolation test, not a claim that OCR proves every pixel.
3. Close the chosen synthetic target while its picker is open, then start a different process with the same title, content and bounds. Confirming the stale grant must return a refusal, neither the replacement nor the decoy.
4. The test uses only app-rooted UI Automation, controls on the verified Manus-owned dialog, and known fixture HWNDs; it never injects pointer/keyboard input, changes the capture indicator, captures the whole desktop, uses Enigo or calls a model. Stored evidence is JSON with status, build, runtime, and checks, not captured images or recognized text.

If hosted WGC or its UI Automation provider cannot exercise these steps, report the exact unavailable step. Then repeat the same cases in a clean, interactive Windows 11 24H2+ session: use disposable title/text windows only, keep the decoy above the target, select in the native picker, verify OCR and visible sharing indicator while sharing, and confirm a stale choice never yields a frame. Do not substitute a desktop screenshot, browser fixture, or test-only capture bypass for this result.
