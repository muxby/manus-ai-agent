# Manual browser panel
The Browser tab is a manual reference viewer, not an in-app browser or an agent browsing tool. The previous remote iframe and nonfunctional watch/navigation/annotation modes are not used.

In a focused, packaged Manus desktop app, enter an explicit HTTP(S) address and click **Open** to request the system browser. The existing native opener rejects local file paths, custom protocols, credential-bearing addresses, ambiguous whitespace/control characters and untrusted/unfocused app windows. It does not verify that the external page loaded, follow that browser, or run agent actions. Ordinary browser preview disables this system-browser control rather than opening a popup. No address opens on typing or label edit.

Choose a static PNG or JPEG with **Add image**. Each file is limited to 4 MiB, 4096 pixels per side and 8.5 million pixels; the review holds up to four files within an overall 12 MiB and 16.7 million pixel budget. File format, dimensions, and browser decoding must pass before a reference is available. Use the previous/next controls or history thumbnail buttons to select actual imported references. An optional image source label is plain text, never navigation. Remove or clear review releases local preview URLs, not original files. Closing/leaving the panel or changing sessions also releases references and cancels pending import. They are not persisted, uploaded, shared with the model, or made available as file/workspace tools.

## Read a selected reference locally

After selecting an imported reference, choose **Read reference text locally**.
Manus samples the already-displayed, decoded local image into a new bounded
opaque canvas (at most 960 × 640 pixels, white background), and uses the same
bundled local English OCR engine as Window Preview. It does not load a website,
capture a screen, fetch the image again, submit a task, send pixels to a model
or make a new tool available. The fresh canvas is discarded after reading;
there is no provider or CDN fallback. Recognition may be wrong and the text
may be bounded/truncated (disclosed in the panel).

Select an exact excerpt in the read-only result (up to 2,048 UTF-16 units and
4 KiB, excluding unsupported hidden controls), then choose **Review selected
reference text for draft**. Inspect the exact text and destination, and choose
**Add reviewed reference text to current draft**. This appends only the
reviewed excerpt to that session's locally saved editable draft if it is still
the same draft and selection. It does not add the source label, filename,
image, URL or file grant. No model or tool is called. Image text may contain
untrusted instructions; inspect and edit it before your separate Send, which
uses the normal chosen-model flow and can share/store the resulting draft.
Cancelling, replacing or reselecting a reference, editing its saved source
label, leaving the Browser tab/workspace/session, hiding the document or page
exit retires pending OCR and draft confirmation. A changed draft retires its
review or is refused at the guarded write; it is never overwritten. An older
worker's late result cannot populate another selection.
