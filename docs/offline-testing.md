# Offline regression tests

Install the locked dependencies with `npm ci --ignore-scripts`, then run
`npm exec -- vitest run`. These tests use synthetic data and do not need model
credentials. `npm run lint` checks TypeScript.

The ReAct parser matrix checks 102,400 distinct wire inputs: 16 response
shapes × eight header styles × four line-ending/fence layouts × 200 payloads.
It checks complete parsed results, including rejection of mixed action and
final-answer responses, round-trip preservation of escaped strings, and support
for multiline, fenced, and Unicode content. Failures report the scenario and
reproduction coordinates. The suite rejects duplicate inputs rather than
counting them again.

Generated cases exercise specific code paths. They do not represent separate
native desktop sessions, live model calls, or comprehensive app coverage.
The Chromium composer tests separately exercise approval, denial, and model
response repair through the actual browser UI with a fixture model. GitHub
Actions runs the composer and permission smoke specs in a separate Chromium
job. It starts a loopback Vite server, intercepts model requests without
contacting a provider, and needs no keys. These four browser cases are not part
of either generated matrix.

Run `MANUS_STREAM_CAMPAIGN=1 npm exec -- vitest run` (PowerShell:
`$env:MANUS_STREAM_CAMPAIGN = "1"; npm.cmd exec -- vitest run`) to enable
the same extended suite used by GitHub Actions. The Ollama decoder matrix adds 131,072 streams across valid replies, truncated
replies, unexpected data after the final record, and invalid UTF-8. Each
scenario varies record layout and byte boundaries, including boundaries inside
multibyte characters. The focused decoder tests also cover maximum record size,
stream cleanup, and completion timeout. Together the two matrices generate
233,472 distinct offline cases without credentials or network calls.
