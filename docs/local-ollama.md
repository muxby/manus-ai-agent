# Use Manus with local Ollama

1. Install and launch [Ollama](https://ollama.com/download). If Ollama is already running, you do not need another server.
2. In PowerShell or a terminal, run `ollama pull qwen2.5:1.5b`.
3. Open Manus **Settings → AI Models**. In **Local AI with Ollama**, choose **Find Ollama models** and then select **qwen2.5:1.5b**. This saves the model as primary without an API key.
4. Go back to the workspace and try `/text What color is a ripe banana?`.

**Manage Endpoints** opens **API Keys & Access Points**. To change Ollama's port, save the loopback URL under **Ollama Local Access**, such as `http://localhost:11434`, without an `/api` suffix. Then return to AI Models and scan again. Saving does not contact the provider. If Ollama responds but lists no installed models, pull one first.

## Windows packaged app connection

[Tauri v2 uses `http://tauri.localhost` as the Windows production WebView origin](https://v2.tauri.app/start/migrate/from-tauri-1/#new-origin-url-on-windows). [Ollama's default allowed origins](https://github.com/ollama/ollama/blob/main/envconfig/config.go) may not include it. If `ollama list` works but the installed app cannot discover models:

- Open Windows **Edit environment variables for your account**.
- Set the user variable `OLLAMA_ORIGINS` to `http://tauri.localhost`. If already set, append this exact origin to the comma-separated list; preserve other entries.
- Quit Ollama via its system-tray icon and start it again. Then scan from Manus.

There is no need to allow all origins, expose Ollama on the network, or supply a cloud key. Manus checks whether the selected model is installed when you open AI Models and again before starting a task. If Ollama is unavailable or the model is missing, it stops before sending the prompt. When Ollama is primary, tasks stay local even if cloud fallbacks are configured. Cloud model configuration checks confirm credential presence only; they do not contact the provider or test service availability.

## Recorded usage, not billing
The sidebar and Operations Center show saved token counts, not current context-window occupancy. A completed task may have a rough task/answer text estimate instead of provider-reported counts; those estimates do not include every prompt, observation, review, or other hidden request. Verified local-only Ollama runs use a $0 Manus cloud API fee estimate only when the run's literal loopback endpoint passed the local model check. Other and older records remain unpriced, rather than guessing a model tariff. Manus does not measure invoices, costs charged downstream by a local service, hardware, or energy. Historical saved estimates are retained and not treated as current billing evidence.
