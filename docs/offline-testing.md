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
response repair through the actual browser UI with a fixture model.
