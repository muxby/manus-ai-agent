# Freefall dry-run on a selected window still

In Workspace → Window preview, choose one window. Once capture stops, open **Freefall guide**, select a point and add a move/click, or type up to six lines such as:

```text
move 12 10
click 46 32
```

Choose **Preview guide**, then **Next guide step**. A ring marks the selected step and a curved arrow points to it from the preceding step. Coordinates belong to the bounded local image (up to 960 × 640), not to the desktop or original window. The guide uses no provider, network request, clipboard, storage, continuous capture or OS input. A new capture, closing the guide/preview, or a revoked owner discards the plan. Editing the draft invalidates its prior preview. If the local bitmap cannot be aligned, the marker is not drawn.

## What comes directly from Freefall

Pinned source: [walidboulanouar/freefall at 9c899c04](https://github.com/walidboulanouar/freefall/tree/9c899c04a16f013cac4e5ec325580dcf4c4253e4). MIT, Copyright (c) 2026 Freefall contributors. The [complete MIT notice](../public/licenses/freefall-mit.txt) ships under `licenses/freefall-mit.txt` in the frontend distribution.

- The production Windows still sampler uses the **verbatim Rust** `Mapping` / `Mapping::to_global` excerpt from [clients/core/src/plan.rs (lines 8–30)](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/clients/core/src/plan.rs#L8-L30), blob `06bef5d2db899b80a2ed3b03e7493c062cf5a85e`. Despite that upstream function name, the only supplied rectangle is the already selected source bitmap at origin (0,0). Each downsampled pixel uses the center of its source cell rather than the top-left corner.
- The guide directly adapts Freefall's [DrawGeometry.swift arrowControl/headAngle/headCorners](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/app/Sources/FreefallCore/DrawGeometry.swift#L138-L163), blob `ee66edd095d45acc6ec8c0d6b58cd96f2e15b6b3`, to an SVG clipped to this preview. Short segments use a smaller head.
- The strictly bounded Manus text adapter supports only integer `move X Y` and `click X Y` in this dry-run. It is not Freefall’s general command parser, production brain or desktop client. No Enigo command, global coordinate or OS input can be produced by this guide. Selected-window action delivery still needs separate target-bound implementation and native verification.

## Optional local text-only guide proposal (phase two)

With an empty manual draft, open **Local AI guide suggestion**. Pick up to six different points and label each manually. Enter a short plain ASCII objective. The exact request review shows the availability GET and one proposed Ollama POST. It includes only the objective and numbered labels, not the image, frame coordinates, OCR, desktop/window metadata, chat or settings/credentials. No provider fallback. The saved primary local access point is the first network hop; on-device inference cannot be proved by that alone.

For keyboard entry of a named point, check **Enter local pixels instead of picking**, type one whole local image X Y pair (for example `20 25`, within the displayed image bounds), enter your own label, and activate **Save named point** while the source choice, point and label fields, and Save control are all visible together. Typed Save also requires the host to confirm the active modal; if that observation is unavailable, no typed point is saved. This is the same local named-point list used by the pointer path, not a separate manual route editor. It does not move the mouse, change the ordinary inspected picture point, make an OCR line selection, or send anything. The existing manual route editor, separate OCR line review and later model review/confirmation remain distinct. This choice also works on the existing static selected-image guide, without any live capture.

The model may return only a closed JSON object containing one to six strict Freefall-style `focus #N` or `click #N` lines referring to the already reviewed numbered targets. This parser adapts `element_id` and `element` from Freefall [clients/core/src/lines.rs, lines 146–164, 417–435](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/clients/core/src/lines.rs#L146-L164), blob `d3eff1896a13789a06a30e2fdfc430956c84ad26`. Manus disallows arbitrary coordinates, options, aliases, input dispatch and unknown IDs. The label/point mapping never leaves Manus. “Focus” is visual pointing only.

After seeing the exact validated proposal, choose **Use reviewed steps in draft** and separately **Preview guide**. No overlay, capture or input begins automatically. Changed model settings, review, target list, owner or still retire pending proposals. Cancellation suppresses late results, but cannot unsend a confirmed network request. This is a helper for text planning with manually identified points, not autonomous visual reasoning or desktop control. Existing Enigo permissions are unchanged.

## Selected-process liveness during Windows capture

The Windows selected-window probe also adapts `open` and `start_time` from Freefall [clients/windows/src/win/probe.rs, lines 22–67](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/clients/windows/src/win/probe.rs#L22-L67), blob `b801213f8a676f80885998c7b0790bc5a18164df`. Only the already identified PID is queried: PID 0, unavailable/terminated processes, failed waits, zero creation timestamps and invalid query results are refused. Manus adds a second nonblocking liveness check immediately after obtaining the birth time. The existing opaque, user-confirmed HWND selection and frame checks remain in place. No additional permissions for input, process memory or capture are exposed to the app or model. This closes a process-liveness gap, but does not prove target identity after return or permit desktop actions. Windows-only unit fixtures exercise the test process itself and a bounded synthetic child of the same test executable; no shell or personal desktop is involved.

## Static selected image guide (cross-platform)

Open **PNG review**, choose one static supported PNG, then **Open selected image guide**. This uses the existing local reviewed bitmap (metadata stripped, alpha flattened, bounded to 960 × 640) rather than a live application window. Use named image points or manual integer coordinates of that bitmap; an optional explicitly reviewed local Ollama request receives only a short objective and the assigned labels/IDs. The same verified-response, separate draft insertion and Preview steps apply. Neither image pixels nor filename, OCR output, coordinates, chat or task data are part of that model request. The passive guide overlay never paints on or modifies the underlying PNG review. Selecting another file, discarding, closing, hiding, session/owner change or a retired composer generation revokes the guide and cancels pending proposals. The previously selected PNG OCR and external FreeAPI vision review remain separate features with their existing approvals. This works in hosts supporting the existing local static PNG review; platform-specific installed app behavior and real Qwen planning require separate acceptance. There is no live screen or desktop input.

## Optional approximate local OCR line as a named guide point

On a window still, first check **Highlight recognized lines during the next local read** and explicitly read English text locally. Open **Freefall guide → Local AI guide suggestion**. Click inside one visible, non-overlapping highlighted line **after that exact read**; enter your own nonprivate label. Use **Review picked OCR line for named point**, inspect the line number, local center and label, then **Add reviewed OCR line point**. This adds only a named local guide point at a deterministic central pixel. No recognized text, OCR geometry, image, window handle or desktop position is sent anywhere. Incomplete or ambiguous line geometry is refused; ordinary manual point selection remains available. Changing the clicked point or label, cancelling, replacing the still or OCR result, disabling line highlights or retiring the guide owner invalidates the review. A guide derived from a confirmed OCR line is cleared when that read is retired, including on rereading the same still. Existing explicit model-request review/confirmation, suggested-step review and separate **Preview guide** are still required; no model call or input follows adding the point alone. A marker refers only to an approximate line in the still, not a live screen element, actionable control, click permission or desktop destination.


Without a picture click, choose **Choose approximate OCR line from this local read** in the same local AI guide. The optional keyboard select appears only for complete, current, non-overlapping line choices: it lists original line numbers and local centers, not OCR text. Choose a line, enter your own label, use **Review selected OCR line for named point**, and then the same **Add reviewed OCR line point**. The select, source/label fields and review controls must be visible in the active modal for review and confirmation. Choose **Pick from the picture** to return to the ordinary picture source, or use the existing typed-pixel option. A line choice does not set the ordinary inspected point, add a manual route step, read again or trigger any capture, network, model or desktop action. Changing the line/source, rereading or retiring the exact still or OCR receipt invalidates the unconfirmed review; the existing dependent-guide retirement applies after confirmation. This is Manus local keyboard UI reusing the same bounded line geometry and Freefall pixel-center guide, not Freefall's live capture or input client.

## Numbered visual rehearsal and draw-on motion

The selected current step now uses a numbered badge centered on the exact
same local pixel, following Freefall’s [DrawGeometry.swift point-step placement
(lines 70–73)](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/app/Sources/FreefallCore/DrawGeometry.swift#L70-L73)
(26 × 26 local units, anchor unchanged; a badge may be clipped at the still edge).
The passive outline and existing arrow draw in using the directly adapted
[DrawItem default duration (line 278) and shape progress (lines 298–302)](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/app/Sources/FreefallCore/DrawGeometry.swift#L278-L302):
0.45 seconds and cubic ease-out, snapping to the complete marker for Reduce
Motion or an unavailable animation clock. Both excerpts are from the pinned
MIT Freefall file blob `ee66edd095d45acc6ec8c0d6b58cd96f2e15b6b3`; the existing
complete MIT notice in `licenses/freefall-mit.txt` remains unchanged.

Only an explicit **Preview guide**, **Next guide step**, or **Replay current
guide animation** draws the already-reviewed current step. Previous shows
the selected step statically. One step completes without advancing to any
other. The frame/owner/plan/step lease and actual local layout are checked
throughout the short animation; a layout change cancels the animation, and
invalid alignment hides the marker. If restoring the layout does not produce
a size observation, a fresh explicit Replay rechecks it through the existing
alignment observer before drawing; restoration alone never restarts playback.
Editing, replacement, closing, hiding or owner retirement cancels its
scheduled frame; late callbacks cannot revive a
retired guide. Nothing paints onto the underlying bitmap, moves the system
pointer, invokes a click, captures a new frame, sends a request, or changes
permissions. This is a local visual demonstration, not Freefall’s OS overlay
or desktop-driving client.

## One explicit native button review (Windows only)

The separate **Choose a window for one control review** path is an opt-in
Windows 11 24H2+ feature. The ordinary native preview, browser/WebView
preview, selected-image guide and model-assisted guide remain read-only.
The opt-in uses the same one-window picker and one-frame capture with the OS
border, cursor and secondary-window exclusion, and confirmed stop. No other
window or desktop is captured. Its short-lived opaque lease stays local,
is consumed by one review, and is retired by discard, replacement, owner or
document change, cancellation or expiry. This lease is not permission to act.

Use **Review one control in this window**, then select a supported enabled
button with its exact bounded label in the real native Windows modal. Choose
**Invoke once** separately to confirm that action. No default selection,
keyboard text entry, editable/password controls, pointer movement, coordinate
click, general command, automatic retry, model or external provider is used.
The native worker rechecks the exact selected window, current control identity,
ancestry, visible and enabled state, consent, expiry and owner immediately
before the single semantic invocation. If the provider is unavailable,
the review is refused. A returned request is not proof of the receiving
application's effect. An uncertain or already issued request cannot be undone
by cancellation; close/restart if the native operation remains unresolved
rather than retry. After each review the existing local still is discarded;
choose a fresh snapshot explicitly to inspect the result.

The direct native UI Automation InvokePattern source is adapted from pinned
MIT Freefall [clients/windows/src/win/ax.rs L307-309](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/clients/windows/src/win/ax.rs#L307-L309)
(blob `a1cb6a69d19c2ece8afa464e5fa929fb5ab1c8a8`) and its CUIAutomation8
timeout setup from [clients/windows/src/win/input.rs L459-475](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/clients/windows/src/win/input.rs#L459-L475)
(blob `aaaa1526b9f5de187509720bf9480f264cd1f24b`). Manus restricts the
scope further to the exact picked HWND rather than all windows of a process.
The complete pinned MIT notice remains in `licenses/freefall-mit.txt`.
Enigo remains in the app's stack; its global pointer/keyboard functions are
not exposed to this selected-window action. This is not autonomous desktop
control, full Freefall Drive, native macOS/Linux capture, or a claim of
installed Windows verification. The actual product acceptance must exercise
real owned windows and the native picker/consent/capture/action path.
