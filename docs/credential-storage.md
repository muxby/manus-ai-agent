# Cloud API keys and local Ollama

* Local Ollama never needs a key. It can run from the browser or desktop with an explicitly chosen loopback endpoint.
* Cloud keys are supported only in the packaged Manus desktop application's main window using its OS keychain. The browser preview and local development server cannot save or remove keys. Key presence is checked without returning a key to Settings; “Show” reveals only what you are currently typing.
* Only the official API base for the selected cloud model can use its saved key: OpenAI `https://api.openai.com/v1`, Anthropic `https://api.anthropic.com`, or Google Gemini `https://generativelanguage.googleapis.com`. An old custom-proxy preference is not permission to send it that key. Restore the official endpoint in Settings → API Keys to continue. Custom endpoints with separate, destination-specific cloud credentials are not implemented.
* If the OS keychain is locked or unavailable, Manus reports the failed operation. It does not replace it with a file or a temporary in-memory “saved” key. Unsupported alternate storage settings are not migrated, read or erased by this change.
* This change cannot revoke previously used provider keys or retract credentials pasted in chat or included in an older export.
