# Use Manus with local Ollama

1. Install and launch [Ollama](https://ollama.com/download). If Ollama is already running, you do not need another server.
2. In PowerShell or a terminal, run `ollama pull qwen2.5:1.5b`.
3. Open Manus **Settings → AI Models**, or click **Configure AI models** beside the workspace composer after skipping setup. In **Local AI with Ollama**, choose **Find Ollama models** and then select **qwen2.5:1.5b**. This saves the model as primary without a Manus API key.
4. Go back to the workspace and try `/text What color is a ripe banana?`.

The workspace model label is a passive saved preference; it does not contact a provider or read a key. Opening **AI Models** keeps the existing selected Ollama tag check when configured. This is a model-list request, not inference. Opening or returning from settings does not submit the draft.

**Manage Endpoints** opens **API Keys & Access Points**. To change Ollama's port, save the loopback URL under **Ollama Local Access**, such as `http://localhost:11434`, without an `/api` suffix. Then return to AI Models and scan again. Saving does not contact the provider. If Ollama responds but lists no eligible model tags, pull one first. Explicit remote/cloud-backed catalog entries are excluded; a remaining tag is not proof of on-device inference. If an older unconfirmed base URL is saved, confirm the exact loopback access point before checking availability.

## Windows packaged app connection

[Tauri v2 uses `http://tauri.localhost` as the Windows production WebView origin](https://v2.tauri.app/start/migrate/from-tauri-1/#new-origin-url-on-windows). [Ollama's default allowed origins](https://github.com/ollama/ollama/blob/main/envconfig/config.go) may not include it. If `ollama list` works but the installed app cannot discover models:

- Open Windows **Edit environment variables for your account**.
- Set the user variable `OLLAMA_ORIGINS` to `http://tauri.localhost`. If already set, append this exact origin to the comma-separated list; preserve other entries.
- Quit Ollama via its system-tray icon and start it again. Then scan from Manus.

There is no need to allow all origins, expose Ollama on the network, or supply a cloud key. Manus checks the exact selected model tag at the configured loopback endpoint when you open AI Models, when onboarding saves the selection, and again before starting a task. If the endpoint is unavailable or the tag is missing or explicitly cloud-backed, Manus stops before sending the prompt to that Ollama endpoint. When Ollama is primary, Manus sends to the configured loopback endpoint and does not switch to a cloud fallback. The service may proxy requests outside this computer; online/offline inference is not verified by tag discovery. Cloud model configuration checks confirm credential presence only; they do not contact the provider or test service availability.

## Recorded usage, not billing
The sidebar and Operations Center show saved token counts, not current context-window occupancy. A completed task may have a rough task/answer text estimate instead of provider-reported counts; those estimates do not include every prompt, observation, review, or other hidden request. Loopback endpoint-checked Ollama runs use a $0 direct Manus cloud API fee estimate when the run's literal endpoint passed the model tag check. This is not proof of on-device inference or zero downstream charges. Other and older records remain unpriced, rather than guessing a model tariff. Manus does not measure invoices, costs charged downstream by a local service, hardware, or energy. Historical saved estimates are retained and not treated as current billing evidence.
