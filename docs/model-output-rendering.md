# Model output rendering

Assistant answers and streamed Markdown use the same local, inert renderer. Links are not navigation commands: only bounded, unambiguous absolute HTTP(S) destinations are displayed as selectable text; unsupported, relative, credential-bearing and custom-scheme destinations are blocked. The app does not open any link from model text. Markdown images show an alt-text/source placeholder without loading the image or any remote resource. Raw markup is escaped, not executed.

Normal Markdown text, tables, lists and code remain readable and selectable. Fenced code is highlighted once when the language is supported; unknown or very long code is shown as literal code. The explicit **Copy response text** button copies the original message text, including Markdown syntax, to the clipboard only when clicked. The app reports a copy only after the browser's write succeeds, and does not read the clipboard.

The separate [recorded execution graph](recorded-execution.md) is a read-only activity view with fixed plain-text labels. It does not render model-authored Mermaid, SVG or other diagrams.
