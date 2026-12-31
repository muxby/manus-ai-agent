# Dictate into the task draft

Voice is optional and separate from Ollama/Qwen. Telegram TinyASR is the on-device path; the legacy local Whisper server is optional. An optional FreeAPI cloud path requires a separate per-recording confirmation; it is never used as a fallback. Manus does not bundle a speech model, download one at startup, keep listening for a wake word, or send a voice command automatically.

## Telegram TinyASR (no speech server or key)

Open **Voice dictation**, choose English or Urdu and **Load TinyASR**. The first
load fetches only the chosen pack (31.9 or 30.4 MiB) from a fixed upstream
GitHub revision. Manus verifies SHA-256 before using it; subsequent loads can
use the browser's cached weights offline. Where cache storage is unavailable,
the panel works for this session only. No weights download at startup.
Use **Record with TinyASR → Stop recording**, or **Choose local PCM WAV**, then
**Transcribe on device to draft**. Selecting a file never starts recognition.
The bundled single-thread WebAssembly worker processes the reviewed clip on
your device. Closing the panel, cancelling or switching chats retires the worker;
no transcript is automatically sent. This path needs WebAssembly SIMD,
DecompressionStream, and secure-context Web Crypto; it does not contact a speech
server or automatically switch providers after failure.

Runtime and detector: [TinyASR at the pinned revision](https://github.com/dkaraush/tinyasr/tree/c2e03f26442ab2e4b9e14c3919a85eede2f86d84).
See the shipped `public/licenses/tinyasr-notices.txt` for attribution.

## Optional local Whisper server

1. Install [whisper.cpp v1.9.6](https://github.com/ggml-org/whisper.cpp/tree/v1.9.6) with its **whisper-server** example. Use the [upstream build instructions](https://github.com/ggml-org/whisper.cpp/blob/v1.9.6/examples/server/README.md). Download a compatible local speech model; the English [tiny.en Q5 model](https://huggingface.co/ggerganov/whisper.cpp/blob/fb5ed9369c26eaf08392504d8446da431e0fffb9/ggml-tiny.en-q5_1.bin) is about 32 MB. SHA-256: `c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b`.
2. From the folder with the executable, run the following, replacing the model path with your own. The server does not need elevated privileges. Bind **only** to 127.0.0.1. Do not turn on ffmpeg conversion. Close the server when you finish.

   Windows PowerShell:

   ```powershell
   .\whisper-server.exe -m "E:\Models\ggml-tiny.en-q5_1.bin" --host 127.0.0.1 --port 8178
   ```

   Linux/macOS: `./whisper-server -m /path/to/ggml-tiny.en-q5_1.bin --host 127.0.0.1 --port 8178`.

3. In the task composer open **Voice dictation → Check local model**. The passive availability message checks only whether this app window supports microphone capture; it does not inspect or open a device. **Check local model** asks the fixed local service whether it reports ready without opening a microphone or performing inference. Setup guidance is available inside the microphone panel without opening a download or accessing the network. A ready reply is not proof of recognition, microphone access, model identity, or downstream handling. **Record microphone** explicitly prompts for access to the current default device. Stop manually or let the 30-second limit stop recording.
4. Close/Escape or switching sessions/views discards the current recording and stops waiting for any response. A late result cannot enter a different session. If transcription was already requested, this does not recall data already sent to your local service. After recording stops, choose **Play recording** to hear the current clip in Manus before any transfer. **Stop playback** ends it; closure, discarding, leaving the session, hiding the app, or starting transcription also ends it. Playback never requests a microphone, contacts the speech server or submits a task, and the clip remains only in this app run. If local audio playback is unavailable, transcription and discard remain available. Or choose **Transcribe to draft**. For the local Whisper path, only this action sends your clip, as mono 16 kHz PCM WAV, to your own process at `http://127.0.0.1:8178/inference`. Redirects are rejected; no provider key, cookies, or automatic remote speech fallback is used. Revisit the draft before choosing Send. Recognition can be wrong. Audio is kept in Manus memory, not saved to your workspace. The separate local speech server is under your control.
5. If you see that the model is loading, wait and check again. If capture APIs are unavailable, use a supported app window or continue typing. If you see *Local Whisper unavailable*, check that the server is running with a loaded model at the exact address above. A denied OS microphone or local-network permission will prevent capture or transcription; typed chat still works. Keyboard shortcuts only open the dictation controls.

## Choose a local WAV without a microphone

In Voice dictation, **Choose local PCM WAV** selects one local canonical recording (0.25–30 seconds, mono 16 kHz, 16-bit PCM, exactly the standard 44-byte RIFF header and sample bytes). Other codecs, resampling, extra WAV metadata chunks, multi-channel audio and larger or malformed files are not supported. The file is read once into the same in-memory audio review; the original file is unchanged. Selection only checks local bytes. It never opens the microphone, checks a service, sends audio or modifies the draft, including when microphone capture APIs are unavailable.

You can **Play recording** or discard it. For the optional Whisper pathway, explicitly choose **Check local speech model for this WAV** (only the fixed loopback health check, no audio), then **Transcribe to draft** once ready. If you separately choose optional cloud review, use the same **Review FreeAPI cloud transfer** and explicit one-time confirmation for that exact clip. A name-free canonical WAV is sent only by the chosen explicit transcription mechanism; the local file name/path is not included. No automatic fallback, resampling or external URL access occurs. Closing, switching sessions/views, hiding the app or discarding retires the exact selected clip; a late file read cannot publish it. An already delivered service request cannot be recalled. Cancelled reads occupy the selection slot until they settle; other voice recording controls remain independent.

Browser fixtures use generated PCM bytes and intercepted speech responses, not a physical device or live speech engine. Installed desktop chooser compatibility remains unverified.

## Optional FreeAPI cloud transcription

If you do not have a running local Whisper service, **Record for FreeAPI review** lets you capture the same bounded recording in Manus memory without contacting FreeAPI or checking a remote service. When local Whisper is ready, its ordinary recording can also be reviewed for cloud transfer. After stopping the mic, use **Play recording** if desired, then **Review FreeAPI cloud transfer**. Read the disclosure; **Send this recording to FreeAPI** is a separate affirmative confirmation for that exact clip. **Don't send** returns to local review without making a new request.

Only the confirmed recording (canonical 16 kHz mono PCM WAV, up to 30 seconds), a fixed filename/MIME, and fixed automatic-language/turbo options are sent to `https://freeapi.pro/api/transcribe`, as the documented JSON data URL. FreeAPI's [transcription documentation](https://freeapi.pro/transcribe) describes forwarding speech to a cloud engine. It receives audio and ordinary connection metadata; Manus cannot independently verify the provider's claims about retention or downstream handling. No chat history, draft text, provider credentials, API key, or cookies are added to the request. Redirects are refused. The browser's CORS policy remains in force; the app does not add a proxy, native HTTP bridge, or broaden desktop network permissions.

FreeAPI responses are bounded and the request waits at most 60 seconds in Manus. Failure or cancellation leaves the draft unchanged, but the service may have received a request already and can finish its processing. Every retry requires new consent. Closing the panel, hiding the app, consuming/clearing the draft, or changing sessions/views retires the recording and its pending confirmation/request. No audio or approval is intentionally persisted by Manus. A successful transcript is added only to the editable draft, never submitted as a task automatically. Review words for accuracy and avoid recording sensitive material if using the optional cloud service.

The FreeAPI regression fixtures are synthetic-only. Live provider availability, CORS compatibility in each installed desktop WebView, transcription quality and actual downstream retention are not verified. A blocked cross-origin or network request is reported honestly, without a different service or proxy fallback.

**Verification.** The opt-in Playwright test `tests/e2e/local-voice.spec.ts` uses real inference with generated speech (“The blue train stops at the station”). Start the model as above and set `MANUS_WHISPER_LIVE=1` only with Chromium's fake media device/file flags and the generated test WAV; never point the test at a physical microphone. The regular tests use generated browser audio or simulate declined microphone access without a model.

## Read an assistant answer aloud

This is separate from recording or transcription. On a short, ordinary recorded agent answer in the current workspace, choose **Read aloud**, review the exact text shown, choose a browser-reported local voice, then explicitly choose **Play this answer**. Manus passes only that answer’s exact stored text (including Markdown punctuation and literal URLs) to the browser speech synthesis API; it does not follow links, use the chat model, record audio, add another conversation message, save a voice choice or automatically speak. User/system/diagnostic and legacy unbound messages, private file and note task answers, and exact attachment reports are not offered for read aloud. Answers longer than 1,200 UTF-16 units or 4 KiB of UTF-8 text, or with unsupported invisible/control characters, are refused without truncation. Speech markup/entity delimiters (<, >, &, including compatibility equivalents) are also refused: a browser may interpret SSML rather than literal text, so Manus does not send it to the voice.

Only voices reported by the browser as local are offered, and the exact chosen voice must still be uniquely available locally when Play is pressed. If none are available, refresh the local voice list, or read the text directly. Manus does not request a default or cloud fallback, but it cannot independently verify how the operating system’s speech service works, where processing happens or whether it stays offline; use a trusted system voice. The selected voice may pronounce punctuation or formatting differently from the displayed answer. Browser availability varies across installed desktop WebViews. A speech queue already busy before Play is left alone. Browser cancellation operates on the document speech queue; Manus only requests it after owning a speech request.

**Stop read aloud** requests cancellation of this app's active speech. Closing the control, leaving the current workspace/session, losing the exact message/visible row, hiding the app or a page exit also retires it. No automatic resume or replacement voice is requested. Startup and total playback leases are bounded at 10 and 120 seconds. If stopping cannot be confirmed, reopen the app before trying again. The browser's start/end events report engine state, not proof of audible playback on your device.

**TinyASR verification:** `tests/e2e/tinyasr-voice.spec.ts` checks passive setup
and rejects a damaged pack. Its opt-in live-engine case needs
`MANUS_TINYASR_MODEL_DIR` (both pinned .tzf.gz files) and
`MANUS_TINYASR_HELLO_WAV` (canonical English “Hello world.”; generated with
FFmpeg's flite/slt voice at 16 kHz with 0.6 s trailing silence and a plain
44-byte WAV header). Playwright serves the exact downloaded model bytes locally
in place of the two GitHub GETs, and otherwise denies external requests. The
app performs real WASM inference and inserts the transcript without sending
the task. This does not test physical microphone acoustics or Urdu accuracy.

With `MANUS_TINYASR_FAKE_MIC=1`, a separate opt-in test feeds generated speech through a browser-created audio stream and exercises Record, Stop and Transcribe. It never requests physical microphone access.
