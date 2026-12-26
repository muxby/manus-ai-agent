# Dictate into the task draft

Voice is optional and separate from Ollama/Qwen. Manus does not bundle a speech model, download one at startup, keep listening for a wake word, or send a voice command automatically.

1. Install [whisper.cpp v1.9.6](https://github.com/ggml-org/whisper.cpp/tree/v1.9.6) with its **whisper-server** example. Use the [upstream build instructions](https://github.com/ggml-org/whisper.cpp/blob/v1.9.6/examples/server/README.md). Download a compatible local speech model; the English [tiny.en Q5 model](https://huggingface.co/ggerganov/whisper.cpp/blob/fb5ed9369c26eaf08392504d8446da431e0fffb9/ggml-tiny.en-q5_1.bin) is about 32 MB. SHA-256: `c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b`.
2. From the folder with the executable, run the following, replacing the model path with your own. The server does not need elevated privileges. Bind **only** to 127.0.0.1. Do not turn on ffmpeg conversion. Close the server when you finish.

   Windows PowerShell:

   ```powershell
   .\whisper-server.exe -m "E:\Models\ggml-tiny.en-q5_1.bin" --host 127.0.0.1 --port 8178
   ```

   Linux/macOS: `./whisper-server -m /path/to/ggml-tiny.en-q5_1.bin --host 127.0.0.1 --port 8178`.

3. In the task composer open **Voice dictation → Check local model**. The passive availability message checks only whether this app window supports microphone capture; it does not inspect or open a device. **Check local model** asks the fixed local service whether it reports ready without opening a microphone or performing inference. Setup guidance is available inside the microphone panel without opening a download or accessing the network. A ready reply is not proof of recognition, microphone access, model identity, or downstream handling. **Record microphone** explicitly prompts for access to the current default device. Stop manually or let the 30-second limit stop recording.
4. Close/Escape or switching sessions/views discards the current recording and stops waiting for any response. A late result cannot enter a different session. If transcription was already requested, this does not recall data already sent to your local service. After recording stops, choose **Play recording** to hear the current clip in Manus before any transfer. **Stop playback** ends it; closure, discarding, leaving the session, hiding the app, or starting transcription also ends it. Playback never requests a microphone, contacts the speech server or submits a task, and the clip remains only in this app run. If local audio playback is unavailable, transcription and discard remain available. Or choose **Transcribe to draft**. Only this action sends your clip, as mono 16 kHz PCM WAV, to your own process at `http://127.0.0.1:8178/inference`. Redirects are rejected; no provider key, cookies, or remote speech fallback is used. Revisit the draft before choosing Send. Recognition can be wrong. Audio is kept in Manus memory, not saved to your workspace. The separate local speech server is under your control.
5. If you see that the model is loading, wait and check again. If capture APIs are unavailable, use a supported app window or continue typing. If you see *Local Whisper unavailable*, check that the server is running with a loaded model at the exact address above. A denied OS microphone or local-network permission will prevent capture or transcription; typed chat still works. Keyboard shortcuts only open the dictation controls.

**Verification.** The opt-in Playwright test `tests/e2e/local-voice.spec.ts` uses real inference with generated speech (“The blue train stops at the station”). Start the model as above and set `MANUS_WHISPER_LIVE=1` only with Chromium's fake media device/file flags and the generated test WAV; never point the test at a physical microphone. The regular tests use generated browser audio or simulate declined microphone access without a model.
