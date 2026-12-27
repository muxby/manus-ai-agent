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

The model may return only a closed JSON object containing one to six strict Freefall-style `focus #N` or `click #N` lines referring to the already reviewed numbered targets. This parser adapts `element_id` and `element` from Freefall [clients/core/src/lines.rs, lines 146–164, 417–435](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/clients/core/src/lines.rs#L146-L164), blob `d3eff1896a13789a06a30e2fdfc430956c84ad26`. Manus disallows arbitrary coordinates, options, aliases, input dispatch and unknown IDs. The label/point mapping never leaves Manus. “Focus” is visual pointing only.

After seeing the exact validated proposal, choose **Use reviewed steps in draft** and separately **Preview guide**. No overlay, capture or input begins automatically. Changed model settings, review, target list, owner or still retire pending proposals. Cancellation suppresses late results, but cannot unsend a confirmed network request. This is a helper for text planning with manually identified points, not autonomous visual reasoning or desktop control. Existing Enigo permissions are unchanged.

## Selected-process liveness during Windows capture

The Windows selected-window probe also adapts `open` and `start_time` from Freefall [clients/windows/src/win/probe.rs, lines 22–67](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/clients/windows/src/win/probe.rs#L22-L67), blob `b801213f8a676f80885998c7b0790bc5a18164df`. Only the already identified PID is queried: PID 0, unavailable/terminated processes, failed waits, zero creation timestamps and invalid query results are refused. Manus adds a second nonblocking liveness check immediately after obtaining the birth time. The existing opaque, user-confirmed HWND selection and frame checks remain in place. No additional permissions for input, process memory or capture are exposed to the app or model. This closes a process-liveness gap, but does not prove target identity after return or permit desktop actions. Windows-only unit fixtures exercise the test process itself and a bounded synthetic child of the same test executable; no shell or personal desktop is involved.

## Static selected image guide (cross-platform)

Open **PNG review**, choose one static supported PNG, then **Open selected image guide**. This uses the existing local reviewed bitmap (metadata stripped, alpha flattened, bounded to 960 × 640) rather than a live application window. Use named image points or manual integer coordinates of that bitmap; an optional explicitly reviewed local Ollama request receives only a short objective and the assigned labels/IDs. The same verified-response, separate draft insertion and Preview steps apply. Neither image pixels nor filename, OCR output, coordinates, chat or task data are part of that model request. The passive guide overlay never paints on or modifies the underlying PNG review. Selecting another file, discarding, closing, hiding, session/owner change or a retired composer generation revokes the guide and cancels pending proposals. The previously selected PNG OCR and external FreeAPI vision review remain separate features with their existing approvals. This works in hosts supporting the existing local static PNG review; platform-specific installed app behavior and real Qwen planning require separate acceptance. There is no live screen or desktop input.
