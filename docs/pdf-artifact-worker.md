# PDF artifacts and attachments

The legacy artifact card has a first-page PDF viewer. Its renderer and worker
must use the same locked PDF.js version. The build packages the actual worker
from React-PDF's installed dependency, preserves its license and accompanying
notices, and loads the worker from the application's own origin. There is no
CDN fallback. The development server serves the same bytes. The viewer does
not register a PDF-reading tool or grant access to a file.

**This does not add PDF or Word attachments to chat.** To send text from a
document, export the relevant passage as a supported UTF-8 text file (up to
4 KiB), select it, and approve the named read. For a scanned page, export a
supported PNG and use local PNG review/OCR; only an explicitly reviewed
selection can be inserted into a draft. Sending that draft is separate.
The original document, its links and its metadata are not processed by
either of these workarounds.

The worker fixture uses a synthetic one-page document in memory. It checks
an actual Chromium worker, not the native file URL reader, the normal chat
attachment path or an installed Windows/macOS/Linux viewer. It does not
claim all PDFs are safe to parse or that arbitrary PDF contents stay offline.
