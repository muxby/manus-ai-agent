# Held native-library private stdio Qwen QA (not a provider)

This standalone fixture studies actual fixed CPU model generation using the pinned llama.cpp public C API, not llama-completion, CLI logs/footer, HTTP, a desktop command or an actual user tool. It accepts **no** user/model path, prompt, URL, command, argv, registry, receipt or credential. The only model is a known separately approved synthetic QA GGUF. The original CLI empty-output, invalid proposal and valid refusal experiments remain distinct.

## Exact assets (offline and ignored)

Pin details are in pinned-inputs.json:
- Official ggml-org/llama.cpp b13368 ref → commit 7b923e60af99239b876f33c192b736623ab573cf, tree a9bae5759585c4ddb18a0978dbae7bb74018ecb4. Seven public headers independently hashed as official Git blobs and SHA-256. MIT library; model/quantized artifact Apache-2.0 with exact license/provenance. See PRIVATE_STDIO_LIBRARY_BACKEND.md. No vendor source/binary/model downloaded or redistributed by the fixture.
- Official cached CPU release archive 24,501,903 bytes, SHA-256 20bc773e5520fd593df1cd7f51d9845f4b7e565296fbda940db739727358ba83. Stage exactly ten vendor library/relative-link leaves (one fixed libggml-cpu-x64 backend), not the CLI, server/RPC or arbitrary dynamic backend directory. The six minimal system loader/library leaves are also pinned by exact size/hash. Unsupported versions refuse, no broad host lib mount. This uses prior verified official binary libraries; does not claim a new network-free static library build from source or a vendor signature on our actual custom worker.
- Exact previously verified Qwen2.5 1.5B Instruct Q4_K_M GGUF3, 986,048,512 bytes, SHA-256 183715c435899236895da3869489cc30ac241476b4971a20285b1a462818a5b4. Its previously checksum-verified vendor manifest, license layer and actual header/template digests are pinned. Private synthetic bytes only, never an existing user's model store or data. Read-only namespace mounts and prehash establish fixed trusted staging in this disposable same-account QA boundary; they do not guarantee bytes against hostile same-UID in-place mutation, administrator/ptrace compromise or attest arbitrary runtime provenance.

### Reproduce under separate approved QA resources

Trusted unprivileged x86_64 Linux checkout with locked offline Rust dependencies, exact pinned official headers/CPU archive already obtained, reviewed local C++ compiler/linker, reviewed unshare/bubblewrap/libseccomp and supported fresh private down-loopback namespace. Stage the original exact asset bytes at the fixed ignored directory src-tauri/target/owned-stdio-library-qa/input/:
- official-cpu.tar.gz
- headers/ with the seven exact header leaves from pinned-inputs.json
- model.gguf

No paths/URLs/alternate assets supplied to the program. Verify the inputs from official pinned sources; do not stage an arbitrary system binary or user's files. From the repository root:

~~~sh
python3 src-tauri/tests/owned_stdio_library/prepare.py --stage-fixed-reviewed-assets
mkdir -p src-tauri/target/owned-stdio-library-qa/build
g++ -std=c++17 -O2 -Wall -Wextra \
  -I src-tauri/target/owned-stdio-library-qa/prepared/headers \
  -L src-tauri/target/owned-stdio-library-qa/prepared/runtime \
  -Wl,-rpath-link,src-tauri/target/owned-stdio-library-qa/prepared/runtime \
  -Wl,-rpath,'$ORIGIN' -Wl,--no-undefined \
  -o src-tauri/target/owned-stdio-library-qa/build/worker \
  src-tauri/tests/owned_stdio_library/worker.cpp \
  src-tauri/target/owned-stdio-library-qa/prepared/runtime/libllama.so.1.2.0 \
  src-tauri/target/owned-stdio-library-qa/prepared/runtime/libggml.so.1.3.0 \
  src-tauri/target/owned-stdio-library-qa/prepared/runtime/libggml-base.so.1.3.0
MANUS_FIXED_NATIVE_LIBRARY_WORKER_SHA256="$(sha256sum src-tauri/target/owned-stdio-library-qa/build/worker | cut -d' ' -f1)" \
MANUS_FIXED_NATIVE_LIBRARY_WORKER_SIZE="$(wc -c < src-tauri/target/owned-stdio-library-qa/build/worker)" \
  cargo build --offline --locked --release \
  --manifest-path src-tauri/tests/owned_stdio_library/Cargo.toml \
  --target-dir src-tauri/target/owned-stdio-library-qa/build/rust
cargo test --offline --locked --manifest-path src-tauri/tests/owned_stdio_library/Cargo.toml
# Execute only with separate approval, reviewed exact artifacts, and an
# exclusive native/model QA slot. This is the only opt-in actual model run.
python3 src-tauri/tests/owned_stdio_library/run_fixed.py --run-fixed-library-qa
~~~

Initial C++ link using -llama library search failed even though the staged exact same library was present. The revised link names the same verified versioned ELF leaves directly (all three have the expected SONAME); the first failure is not hidden or counted as a pass. Use the normal dynamic linker for the small Rust supervisor (the prior static Rust fixed-helper supervisor's child spawn EPERM remains a failed experiment, not a reason to weaken confinement). The exact observed worker digest/size is embedded in the reviewed build; no runtime caller-supplied digest. ELF needed libs, interpreter and narrow $ORIGIN worker path checked. Assets, compiled executables, libraries and raw logs stay ignored. Preparation and fixture run create fresh stage/run directories and refuse pre-existing runtime-worker staging; never overwrite or fall back.

## Actual fixed protocol and evidence

The worker uses exact b13368 llama_model_load_from_file / model metadata and template API, llama_tokenize, fixed bounded context/batch-ext/llama_process decode, direct llama sampler with greedy and prior independently reviewed generated union grammar (784 exact bytes SHA-256 9e6e453432ea68bf0ec3f998fb30c46ea298a7dba824b7bcd6d7a1d63f448a0f). No general Jinja, prompts, tools, TCP service, CLI flags or human stdout parser. Check actual model template rendered bytes against fixed no-tool ChatML boundaries (BOS/EOS and token role markers also verified). Model/grammar/template mismatch, incomplete token sequence or any unsupported API behavior refuses/fails rather than repairing values. Context 512, output max 84 tokens and 4096 raw bytes, fixed CPU threads2.

- Exact 24-byte request MLQ1, version1, fixed phase (1 liveness, 2 proposal), reserved-zero bytes, unique 16-byte correlation generated by actual supervisor; exact EOF. The worker is one-shot and no argument. Correlation is association, not native authority.
- Exactly one 32-byte MLR1 header with matching version/phase/correlation and positive bounded emitted-token count and raw body length, followed by actual model-generated bytes; no terminal/permission/audit status bit. The parent parses strict UTF-8 and complete bytes, requires exact raw single digit 7 for liveness (given-digit response is liveness, not arithmetic). The separately reviewed proposal permits use with exact offered Utility.wordCount and generic bounded text or a standalone refusal. The first actual parser test failed closed acceptance testing: the internally tagged serde unit-refusal form accepted a malformed negative. A subsequent independent review flagged sequence-style serde struct deserialization; the pinned-combination test explicitly checks that behavior and the final receiver rejects arrays/primitives via an object-only JSON structural fence before parsing the original bytes. The corrected receiver uses separate closed strict field-set structs for refusal and use and tests named duplicate (including escaped keys), unknown/null/type/extra/array/primitive negatives; the earlier failed test is retained. Strict native closed JSON/type, duplicate/extra/mismatched field rejection; exact "red blue green" only in host semantic check/input, not enforced by grammar. Actual refusal is valid no-action, never a worker success. No tool or answer path. If liveness fails no proposal. If proposal refuses or is incorrect, no retries or further phases.
- Actual fixed worker only starts after private namespace/FD/cap/read-only mount checks and exact artifact hashes. Probe observes only loopback interface, separate actual network namespace and a denied harmless AF_INET socket creation under reviewed broader network/namespace/FD-transfer restrictions. Trusted fixed launcher is not general adversarial code sandbox. Actual response/EOF accepted only once exact owned root successful status and independently observed ECHILD; root exit alone is not whole subtree. Failed post-spawn setup/stop/poll tries only exact owned cleanup and reports unknown if incomplete. The enclosing private PID namespace retires on failure; its teardown or timeout is not positive terminal evidence.
- Before any actual model spawn the separate harmless wrong-worker fixture (own benign non-program file) must be refused explicitly by native size/digest checks, not treated as pass because namespace setup failed. Verify no helper launch occurred.

No real durable marker, native plan/member/operation consent, registry invocation, audited result or production all-purpose provider ownership. No app-state access or protected paths. Unsupported private loopback and approved durable filesystem/GUI remain real blockers. Do not create a port alias for a new backend, weaken OS policy or activate this fixture as a product command. No cross-platform proof from Linux.

## Actual reviewed trial outcome

Exact code source 96c0417100dbf86cb761ff31eda290d8cfc9cd83, tree d893c03c2729ba6af4afb8aec0788a0a3adc0b43; fixed C++ worker SHA-256 1f67a390a81cfc8480246af470cb8beacd7cde115b3967b0dbab72ced94edfc4 and strict object-fenced native supervisor SHA-256 c4758495642b467e8d8a733723fb5fd6c0f15ef600f864edd476c18aa26fb8a1. Final pure protocol tests passed 3/3 with 25 named semantic negatives and explicit pinned serde sequence acceptance/refusal at the object fence. Initial link failure, failed tagged-unit-refusal test, intermediate concrete-struct pass with sequence gap, final strict source and builds remain separately recorded.

The single separately authorized QA slot actually produced:
1. Wrong-worker fixture rejected by the native pre-launch gate, before any worker.
2. Fixed C API liveness: raw exact digit 7, one sampled output token, actual exact owned worker root status 0, kernel ECHILD, zero additionally reaped descendants.
3. Conditional independent C API proposal: a genuine valid refusal, six sampled tokens, actual exact root status 0, kernel ECHILD, zero additionally reaped descendants. **Functional assignment acceptance not passed**; no tool, answer, additional generation or alternative provider. The outer fixture explicitly recognized a valid no-action refusal, not a successful worker task.

Both actual phases used distinct verified fresh private no-network namespaces and exact pinned worker/library/model, bounded inherited frames and independent real shutdown observation. The parent did not retain raw model wire or nonce; validated output disposition/token counts and actual owned-process receipts alone were retained. The verification manifest records exact source/asset/build/test/evidence digests without shipping model, executable or raw logs. No genuine app-selected provider backend, six-purpose native broker, native user consent, actual audited member result, supported durable marker or cross-platform proof exists from these facts.
