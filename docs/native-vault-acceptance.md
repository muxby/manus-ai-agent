# Native Windows credential acceptance

This is an opt-in test, not a default CI check and not an installation script for a personal PC. It runs only when a same-repository **draft** PR is opened or updated from `manus-sprint-native-vault-20261223` into `main`. The job checks the current PR and immutable head before checkout, builds and installs that revision as NSIS on a disposable hosted Windows runner, and uses the actual installed app window. It never receives provider credentials.

The run requires an interactive desktop, preinstalled WebView2, an enabled firewall, a functioning Windows Credential Manager, and a completely empty test profile. After the build and installation, outbound firewall rules restrict the specific test application and WebView2 binaries before the first app launch. The test does not start inference, contact a provider, use the global mouse/keyboard, attach to other windows, inspect stored user data, or change the shipping application.

1. Confirm the one fixed QA target (the normal Anthropic slot) is absent. An existing credential aborts the test without replacement.
2. Open **Skip Setup → Application settings → API Keys**. Set one randomly generated, deliberately invalid credential in the app's password field and click **Save Anthropic access**.
3. Verify the displayed success *and* that Windows Credential Manager contains the exact synthetic bytes. Close the app and reopen the same installed executable. Confirm Settings reports presence without repopulating or revealing the credential.
4. Delete through Settings. Verify absence directly in Windows Credential Manager and again in the UI after a third launch. On failure, cleanup deletes only a slot still matching this run's exact synthetic marker, confirms absence, and removes the owned test firewall rules. No other credential slots are enumerated or edited by the test harness.

Only fixed stage labels, status, exact source SHA, and cleanup result go into the five-day `windows-vault.json` artifact. No values, database dumps, exception payloads, UI snapshots, screenshots, or app logs are collected. A blocked desktop, password field, locked/unavailable vault, stale PR, or failed cleanup is **not** a pass. A passing run is evidence for this Windows runner only, not macOS Keychain, Linux Secret Service, or live provider authentication.
