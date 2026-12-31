# Selected integrations

These tools work from an explicit selection. A tool name or reference pasted into chat is not an authorization. Use a saved primary local Ollama model and matching loopback access point for an agent task. Leave the composer empty before adding a selection. The composer receives an opaque reference, not the tool arguments or document contents.

| Source | How to prepare a task | What the agent can do | What reaches the model |
| --- | --- | --- | --- |
| Local MCP | Settings → MCP Servers → discover a saved local server → prepare, validate and preview one manual call → prepare selected MCP agent task → enter a question → add to composer | Propose that selection only. After **Allow once**, renegotiate the server contract and invoke the exact tool and arguments in a new session. An authentic unambiguous discovery receipt from both the initialize and tools/list responses is required (including the matched event when using SSE); duplicate decoded keys, unexpected envelope fields or changing/ambiguous fresh contracts prevent invocation. Legacy manual inspection is unchanged. | First, only the opaque action. An eligible real single-text result and question can go to the selected local model only after a **second** exact-body review. |
| Text document | Workspace → Browser → Read a text document → select a guide or RFC number → review the address → enter a question → add selected document task to composer | Request one reviewed credentialless GET. The allowed sources are two bundled plain-text guides at the app's HTTP(S) origin, and `https://www.rfc-editor.org/rfc/rfc<number>.txt`. | First, only the opaque action. A **second** review shows the actual source, complete byte count, truncation flag, prefix (at most 1,536 UTF-8 bytes), question, model destination and exact request body. Deny to withhold all source text from the model. |
| Local text plugin | Plugins → paste a recipe or use the example → review its steps → enable the reviewed recipe → enter text → preview one run → add selected recipe task to composer | Request approval to run the exact data-only steps on that input, once. The output is produced by the local recipe and shown as literal text, not a generated answer. | Only the opaque action. Neither the recipe input nor its output is sent to the model. |

Send the prepared task from the composer. Review each permission when it appears. A remembered category permission cannot replace these one-time approvals. Editing/replacing the document, recipe or MCP preparation **before staging** requires another review. After staging, the draft is a new snapshot; remove it from the composer to discard it. Moving to an unrelated session, leaving the view, reloading or stopping the run can retire the selection. A locally canceled request that was already dispatched may have reached its destination: the app does not claim to undo third-party work, retry it, or switch providers.

### Document reader limits

* Manual **Allow one read** fetches a document only; it does not create an agent task.
* No arbitrary URL, HTTP credentials, cookies, redirects, HTML, script execution, forms, downloaded resources, or automatic following of links. References are inert text.
* From an actual current read, up to 16 literal canonical same-origin eligible related addresses can be explicitly selected for a new address review (the two bundled guides, or canonical numeric RFC Editor `.txt` links). No automatic fetch or model transfer; every new read requires fresh permission. Copying a link or retaining a stale source does not grant authority.
* Reads have an eight-second deadline and a 128 KiB limit on decoded response bytes. Larger RFCs, non-UTF-8/unsafe text, disallowed origins, unsupported WebView schemes, CORS failures or unavailability stop the read. The two bundled guides can be tested without external Internet access. These tests do not establish that the public RFC service is reachable on any given computer.
* For local-model result transfer, the selected tag must be uniquely listed and not declared remote. The app pins the first hop to the selected loopback endpoint; it cannot guarantee what an independently running local service does with a request.

### Example recipe

```json
{
  "format": "local-text/v1",
  "name": "Count nonempty lines",
  "version": "1.0.0",
  "steps": ["trim-lines", "drop-empty-lines", "count-lines"]
}
```

With `alpha\n\n beta\n gamma` (three nonempty lines), the result is `3`. Recipes allow one to four of `trim-lines`, `drop-empty-lines`, `count-words`, `count-lines`. Recipes are limited to 2 KiB and inputs to 4 KiB plain UTF-8 text; grants exist only in memory. Unload, deny, or change input to invalidate the associated local invocation. The separate saved-manifest inventory is descriptive only; saving metadata never enables executable plugins. This implementation does not install packages, spawn programs, evaluate JavaScript, or grant arbitrary network/filesystem access.

### Reproduce checks (developer)

* Real disposable loopback MCP (no model or browser): `node --test tests/integrations/selected-mcp-http.mjs tests/integrations/selected-mcp-strict-metadata-http.mjs` on Node 24+.
* Real local document sockets and local model **protocol fixture**: `npx vitest run --maxWorkers=1 tests/unit/selected-document-reader.test.ts tests/unit/document-transfer-wire.test.ts`. The model protocol fixture is not model inference.
* UI scenarios include `agent-selected-document.spec.ts`, `selected-document-reader.spec.ts`, `agent-selected-plugin.spec.ts`, `local-text-plugin.spec.ts` and `agent-selected-mcp.spec.ts`. By default, tests with model routing use a synthetic response; a real GET or pure recipe run is a different claim from real model inference.
* The separate opt-in `selected-mcp-real-provider.spec.ts` requires an actual selected server via `MANUS_REAL_OLLAMA_URL` and installed tag via `MANUS_REAL_OLLAMA_MODEL`. It executes an actual disposable local MCP peer and permits only app GETs, that peer and the selected model tags/chat endpoints. The plugin scenario can likewise be switched to a real model with `MANUS_PLUGIN_REAL_OLLAMA_URL` and `MANUS_PLUGIN_REAL_OLLAMA_MODEL`. The document scenario accepts `MANUS_DOCUMENT_REAL_OLLAMA_URL` and `MANUS_DOCUMENT_REAL_OLLAMA_MODEL` for its real-provider path. Never treat a skipped or unexecuted check as a pass.

### Installed local data-only recipes

The **Installed local text recipes** panel is a separate local definition allowlist, not the descriptive manifest inventory or an executable package manager. Paste or choose a local UTF-8 JSON recipe (2 KiB), review exact name/version/ordered operations, canonical SHA-256 and recorded original source SHA-256 and local label, then install that reviewed definition. Canonical content is rehashed on verified reads; original source bytes are not retained, source labels and publisher are unverified and SHA-256 is not a signature. At most 16 entries and 64 KiB are stored. Canonical numeric versions must be unique per case-insensitive name; duplicate definitions are refused, not silently replaced.

An installation is inactive on every visit. Every direct or selected-agent task requires a fresh reviewed enable and exact one-use input approval. Disable/revoke, restore to inactive, and remove use a shared origin-exclusive Web Lock and immutable monotonically increasing generations; an old generation cannot regain authority on remove/reinstall. Actual storage changes and observed stale transitions retire pending enable/selected run receipts. Every installed execution rechecks the exact verified current installation inside the lock. Unsupported secure SHA-256, local storage or Web Locks fails closed without an unlocked fallback. This is not an OS sandbox or protection from arbitrary local host code that can rewrite all app state.

No arbitrary executable, script, package, dependency, download, file access or network grant is installed. The allowlist stores only recipe definitions, generation/state and provenance hashes/label, not input/output or run grants. Direct panel results are volatile; explicitly sent selected-agent output may appear in the existing ordinary session transcript retention, not in model context or as durable ordinary-chat recall. No new transcript policy.

The deterministic lifecycle/race tests use actual SHA-256 and a shared-storage lock fixture: `node --experimental-transform-types --test tests/integrations/installed-recipe-lifecycle.mjs`. The browser scenarios in `installed-local-text-recipes.spec.ts` check actual browser Web Locks, local storage, trusted gestures and pure data-only recipe execution. The model proposal in those scenarios is a protocol fixture, not inference. File picker automation does not establish native desktop picker behavior.
