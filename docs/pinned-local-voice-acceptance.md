# Optional real local speech acceptance (disposable Linux test only)

The ordinary browser smoke tests still simulate speech; this separate opt-in uses genuine local Whisper recognition and the real Manus capture/draft UI. No product code, default setup, download, or native microphone access is added. It does not certify a Windows/macOS physical microphone, universal recognition accuracy, or desktop packaging.

## Reviewed inputs

Provision and verify the unprivileged CPU-only whisper.cpp **v1.9.6**, commit [96ec4d9823e9d0211944172da35f9f29134af990](https://github.com/ggml-org/whisper.cpp/commit/96ec4d9823e9d0211944172da35f9f29134af990). Build the executable from that exact reviewed source using upstream [server instructions](https://github.com/ggml-org/whisper.cpp/blob/v1.9.6/examples/server/README.md). Record the actual build executable SHA-256 outside this test. The test checks that digest and owns the launched process; the source-build provenance is an external prerequisite, not something an arbitrary executable path or environment variable can establish.

- [Official English tiny.en Q5 model](https://huggingface.co/ggerganov/whisper.cpp/blob/fb5ed9369c26eaf08392504d8446da431e0fffb9/ggml-tiny.en-q5_1.bin), SHA-256 `c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b`.
- [Exact historical JFK speech excerpt](https://github.com/ggml-org/whisper.cpp/blob/96ec4d9823e9d0211944172da35f9f29134af990/samples/jfk.wav), 352078 bytes, SHA-256 `59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e`, Git blob `3184d372cd2f8b804d3a540c70ec50d927b335d2`, mono PCM16 16 kHz, 176000 frames (11 seconds). Original [White House Audio Collection recording JFKWHA-001](https://www.jfklibrary.org/asset-viewer/archives/JFKWHA/1961/JFKWHA-001/JFKWHA-001) is explicitly public domain. This is spoken historical material, not music.

Never use an existing user browser, user-recorded audio, or a personal microphone. Prepare all dependencies and assets in advance. Run the opt-in in a disposable unprivileged Linux network namespace containing only the `lo` interface, with a scrubbed environment (keep only necessary PATH, HOME, locale and the explicit fixture variables; no API keys, tokens or other credential-bearing variable names). The test refuses a non-loopback-only namespace or existing speech-server port. It uses the Chromium fake-file one-pass device and owns a server restricted to IPv4 127.0.0.1:8178 with two CPU threads and no conversion.

In the isolated environment, set:

```sh
export MANUS_WHISPER_PINNED_LIVE=1
export MANUS_WHISPER_SERVER_SOURCE=96ec4d9823e9d0211944172da35f9f29134af990
export MANUS_WHISPER_SERVER=/absolute/reviewed/build/bin/whisper-server
export MANUS_WHISPER_SERVER_SHA256=<verified-build-sha256>
export MANUS_WHISPER_MODEL=/absolute/ggml-tiny.en-q5_1.bin
export MANUS_WHISPER_SAMPLE=/absolute/jfk.wav
node node_modules/@playwright/test/cli.js test --config=playwright.pinned-voice.config.ts
```

Use existing pinned browser dependencies; do not auto-download a browser or speech model. The spec remains skipped under the normal configuration. It verifies actual Chromium flags before capture, the server's listener/socket ownership, one full bounded PCM multipart submission only after the explicit Transcribe click, two ordered known speech anchors, exact draft text versus the actual server response, explicit discard without a second submission, and no queued task or external page request. It emits no raw recording, transcript, screenshot, video, or trace. A pass requires actual server inference, not a health reply or a mocked recognition. Failed prerequisites remain failures.
