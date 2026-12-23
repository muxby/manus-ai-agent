# Cloud API keys and local Ollama

* Local Ollama never needs a key. It can run from the browser or desktop with an explicitly chosen loopback endpoint.
* Cloud keys are supported only in the packaged Manus desktop application's main window using its OS keychain. The browser preview and local development server cannot save or remove keys. Key presence is checked without returning a key to Settings; “Show” reveals only what you are currently typing.
* Only the official API base for the selected cloud model can use its saved key: OpenAI `https://api.openai.com/v1`, Anthropic `https://api.anthropic.com`, or Google Gemini `https://generativelanguage.googleapis.com`. An old custom-proxy preference is not permission to send it that key. Restore the official endpoint in Settings → API Keys to continue. Custom endpoints with separate, destination-specific cloud credentials are not implemented.
* If the OS keychain is locked or unavailable, Manus reports the failed operation. It does not replace it with a file or a temporary in-memory “saved” key. Unsupported alternate storage settings are not migrated, read or erased by this change.
* This change cannot revoke previously used provider keys or retract credentials pasted in chat or included in an older export.

* The default Gemini agent uses the official [streamGenerateContent REST endpoint](https://ai.google.dev/api/generate-content#method:-models.streamgeneratecontent). The provider key is sent in the request header, never the URL. The text adapter rejects redirects, omits cookies, limits each event to 1,048,576 decoded characters, limits the full response to 8 MiB, and stops after 120 seconds. Automated tests use synthetic credentials and mocked responses; they do not verify a paid account or model availability.
